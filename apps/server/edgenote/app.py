"""Loopback-only HTTP application; a spawned worker owns long computations."""
import asyncio
import hashlib
import json
import multiprocessing as mp
import os
import re
import shutil
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import quote, urlparse

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, Query
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from . import imagegen
from .artifacts import archive_job, atomic_text, export_zip, job_dir, public_assets
from .illustrations import IllustrationError, build_illustration_context, insert_illustration
from .settings import Settings
from .library import catalog, read_entry
from .reader import render_html
from .store import Store, now, body_was_edited

WORKSPACE = Path(__file__).resolve().parents[3]
MAX_UPLOAD = 500 * 1024 * 1024
ALLOWED_EXTENSIONS = {'.srt', '.vtt', '.json', '.txt', '.mp3', '.wav', '.m4a', '.mp4', '.m4s', '.webm', '.ogg', '.flac', '.aac', '.mov', '.mkv'}


class MarkdownEdit(BaseModel):
    markdown: str = Field(min_length=1, max_length=2_000_000)


class DiagramEdit(BaseModel):
    source: str = Field(min_length=1, max_length=50000)


class DiagramRegenerate(BaseModel):
    kinds: list[str] = Field(min_length=1, max_length=3)


class ResolveRequest(BaseModel):
    input: str = Field(min_length=1, max_length=4000)
    page: int | None = Field(default=None, ge=1, le=10000)


class SettingsEdit(BaseModel):
    model_config = ConfigDict(extra='forbid')
    base_url: str | None = Field(default=None, max_length=2000)
    model: str | None = Field(default=None, max_length=200)
    api_mode: str | None = None
    api_key: str | None = Field(default=None, max_length=4000)
    cookie: str | None = Field(default=None, max_length=16000)
    asr_model: str | None = None
    persist_key: bool | None = None
    clear_key: bool = False
    clear_cookie: bool = False
    stream: bool | None = None
    timeout_seconds: int | None = Field(default=None, ge=5, le=300)
    context_window_tokens: int | None = Field(default=None, ge=4096, le=1000000)
    max_output_tokens_limit: int | None = Field(default=None, ge=1000, le=65536)
    structured_output: bool | None = None
    structured_output_fallback: str | None = None
    reasoning_effort: str | None = None


def validate_input(text):
    if not text:
        return
    if len(text) > 4000:
        raise HTTPException(422, '分享内容过长')
    urls = re.findall(r'https?://[^\s<>"\u3000]+', text)
    if urls:
        for url in urls:
            try:
                p = urlparse(url.rstrip('，。；）)'))
                valid = p.hostname in ('bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv') and not p.username and not p.password and p.port in (None, 80, 443)
            except ValueError:
                valid = False
            if not valid:
                raise HTTPException(422, '请使用 B 站视频链接或 BV 号')
    elif not re.search(r'BV[0-9A-Za-z]{10}', text):
        raise HTTPException(422, '未识别到 B 站视频链接或 BV 号')


def create_app(workspace: Path | None = None, start_worker=True):
    root = Path(workspace or os.getenv('EDGENOTE_WORKSPACE', str(WORKSPACE))).resolve()
    root.mkdir(parents=True, exist_ok=True)
    store = Store(root / '.edgenote')

    @asynccontextmanager
    async def lifespan(app):
        manager = None
        worker = None
        stop = None
        if start_worker:
            context = mp.get_context('spawn')
            manager = context.Manager()
            shared = manager.dict()
        else:
            shared = {}
        app.state.settings = Settings(root / '.edgenote', shared)
        if start_worker:
            from .worker import worker_main
            stop = context.Event()
            worker = context.Process(target=worker_main, args=(str(root), shared, stop), name='EdgeNote-worker', daemon=True)
            worker.start()
        app.state.worker = worker
        try:
            yield
        finally:
            if stop:
                stop.set()
            if worker:
                worker.join(timeout=2)
                if worker.is_alive():
                    worker.terminate()
                    worker.join(timeout=5)
            if manager:
                manager.shutdown()

    app = FastAPI(title='EdgeNote', version=__version__, lifespan=lifespan)
    app.state.store = store
    app.state.workspace = root
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=['localhost', '127.0.0.1', '[::1]', 'testserver'])

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request, exc):
        # Pydantic's default error includes the submitted value, including secrets.
        return JSONResponse({'detail': '输入格式或范围无效', 'fields': [
            {'loc': list(e['loc']), 'type': e['type']} for e in exc.errors()]}, status_code=422)

    @app.middleware('http')
    async def origin_guard(request, call_next):
        if request.method not in ('GET', 'HEAD', 'OPTIONS'):
            origin = request.headers.get('origin')
            allowed = {f'{request.url.scheme}://{request.headers.get("host", "")}',
                       'http://localhost:5173', 'http://127.0.0.1:5173'}
            if origin and origin not in allowed:
                return JSONResponse({'detail': '不允许从其他网站操作本机工具'}, status_code=403)
            try:
                if int(request.headers.get('content-length', '0')) > MAX_UPLOAD + 1_000_000:
                    return JSONResponse({'detail': '文件超过 500 MB 上限'}, status_code=413)
            except ValueError:
                return JSONResponse({'detail': '请求长度无效'}, status_code=400)
        response = await call_next(request)
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'no-referrer'
        if request.url.path.startswith('/api'):
            response.headers['Cache-Control'] = 'no-store'
        return response

    def get_job(identifier):
        try:
            return store.get(identifier)
        except KeyError:
            raise HTTPException(404, '任务不存在') from None

    def require_editable(job):
        if job.get('mode') == 'demo':
            raise HTTPException(409, '既有案例为只读预览，请用原字幕创建新任务')
        if job['status'] in ('running', 'queued'):
            raise HTTPException(409, '请先取消或等待当前任务完成')

    async def save_upload(identifier, upload):
        name = (upload.filename or '').replace('\\', '/').split('/')[-1]
        if not name or name in ('.', '..') or re.search(r'[<>:"|?*\x00-\x1f]', name) or Path(name).suffix.lower() not in ALLOWED_EXTENSIONS:
            raise HTTPException(422, '请选择 SRT/VTT/JSON 字幕或常见音视频文件')
        if '/' in (upload.filename or '') or '\\' in (upload.filename or ''):
            raise HTTPException(422, '文件名不能包含目录')
        relative = Path('inputs') / uuid.uuid4().hex[:10] / name
        path = job_dir(root, identifier) / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        size = 0
        try:
            with path.open('wb') as output:
                while chunk := await upload.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_UPLOAD:
                        raise HTTPException(413, '文件超过 500 MB 上限')
                    output.write(chunk)
            if size == 0:
                raise HTTPException(422, '上传文件为空')
            if path.suffix.lower() in ('.srt', '.vtt', '.json', '.txt'):
                if size > 8 * 1024 * 1024:
                    raise HTTPException(413, '字幕文件超过 8 MB 上限')
                from .acquisition import parse_subtitles, AcquisitionError
                try:
                    parse_subtitles(path.read_bytes(), name)
                except (ValueError, AcquisitionError):
                    raise HTTPException(422, '字幕文件格式或时间范围无效，请使用 SRT/VTT/平台 JSON') from None
        except BaseException:
            if path.exists():
                path.unlink()
            raise
        finally:
            await upload.close()
        return str(relative), name

    @app.get('/api/health')
    def health():
        worker = app.state.worker
        return dict(status='ok', version=__version__, worker_alive=bool(worker and worker.is_alive()),
                    heartbeat=store.last_heartbeat())

    @app.get('/api/jobs')
    def jobs(limit: int = Query(200, ge=1, le=500), offset: int = Query(0, ge=0)):
        # Lists omit large note bodies, but retain every field needed for navigation.
        return [{**j, 'segments': [], 'markdown': '', 'note': None} for j in store.list(limit, offset)]

    @app.get('/api/library')
    def library(q: str = Query('', max_length=200)):
        return list(catalog(root, q.strip()))

    @app.get('/api/jobs/{identifier}')
    def job(identifier: str):
        if identifier.startswith('library-'):
            return read_entry(root, identifier)[0]
        item = get_job(identifier)
        if item.get('mode') == 'demo' and item['source'].get('bvid') == 'BV1wbcdeWENh':
            # Read current prose without replacing the original demo snapshot.
            current = root / '笔记/20261117-CPU-GPU-NPU/笔记.md'
            if current.is_file() and not current.is_symlink():
                item['markdown'] = current.read_text('utf-8-sig')
        return item

    @app.post('/api/resolve')
    def resolve(values: ResolveRequest):
        validate_input(values.input)
        from .acquisition import resolve_video, list_subtitle_tracks, AcquisitionError
        try:
            cookie = app.state.settings.private().get('cookie', '')
            source = resolve_video(values.input, page=values.page, cookie=cookie)
            try:
                source['subtitle_tracks'] = list_subtitle_tracks(source, cookie=cookie)
                source['subtitle_status'] = 'available'
            except AcquisitionError as exc:
                source['subtitle_tracks'] = []
                source['subtitle_status'] = exc.code
            return source
        except AcquisitionError as exc:
            raise HTTPException(400, exc.message) from None

    @app.post('/api/jobs')
    async def create_job(input: str = Form(''), title: str = Form(''), page: int | None = Form(None),
                         depth: str = Form('standard'), diagrams: str = Form('["mindmap"]'),
                         allow_asr: bool = Form(False), timeline: str = Form('local'),
                         offset_seconds: float = Form(0), subtitle_track_id: str = Form(''), file: UploadFile | None = File(None)):
        validate_input(input)
        if not input.strip() and not file:
            raise HTTPException(422, '请粘贴 B 站链接或导入字幕/媒体')
        try:
            kinds = json.loads(diagrams)
        except (TypeError, ValueError):
            raise HTTPException(422, '图示选择无效') from None
        if not isinstance(kinds, list) or any(k not in ('mindmap', 'structure', 'process') for k in kinds):
            raise HTTPException(422, '图示类型无效')
        if depth not in ('quick', 'standard', 'deep') or timeline not in ('original', 'local', 'offset') or (page is not None and (page < 1 or page > 10000)) or not 0 <= offset_seconds <= 604800:
            raise HTTPException(422, '笔记、时间轴或分 P 选项无效')
        if len(subtitle_track_id) > 100 or any(ord(c) < 32 for c in subtitle_track_id):
            raise HTTPException(422, '字幕轨选择无效')
        j = store.create(dict(input=input.strip(), title=title.strip()[:200] or '正在识别视频',
            custom_title=title.strip()[:200], page=page, mode='generated', status='uploading',
            options=dict(depth=depth, diagrams=list(dict.fromkeys(kinds)), allow_asr=allow_asr,
                         timeline=timeline, offset_ms=round(offset_seconds * 1000),
                         subtitle_track_id=subtitle_track_id or None)))
        try:
            if file:
                upload, filename = await save_upload(j['id'], file)
                # User-provided material can proceed independently of platform metadata access.
                bv = re.search(r'BV[0-9A-Za-z]{10}', input)
                from urllib.parse import parse_qs
                link = re.search(r'https?://[^\s]+', input)
                url_page = parse_qs(urlparse(link[0]).query).get('p', ['1'])[0] if link else '1'
                selected_page = page or (int(url_page) if url_page.isdigit() and 1 <= int(url_page) <= 10000 else 1)
                source = dict(title=title.strip() or Path(filename).stem, author='未知',
                    source_published_at='未知', bvid=bv[0] if bv else None, page=selected_page,
                    url=f'https://www.bilibili.com/video/{bv[0]}?p={selected_page}' if bv else '',
                    duration_seconds=None, metadata_origin='user_provided')
                return store.update(j['id'], status='queued', title=source['title'], source=source,
                                    upload_path=upload, original_filename=filename,
                                    original_assets=[dict(path=upload, kind='input', original_filename=filename)])
            return store.update(j['id'], status='queued', page=page)
        except HTTPException as exc:
            store.update(j['id'], status='failed', message=str(exc.detail), error_code='invalid_upload')
            raise

    @app.post('/api/jobs/{identifier}/cancel')
    def cancel(identifier: str):
        j = get_job(identifier)
        if j['status'] == 'ready':
            return j
        return store.update(identifier, status='cancelled', message='任务已取消；已有材料保留')

    @app.post('/api/jobs/{identifier}/retry')
    def retry(identifier: str):
        j = get_job(identifier)
        if j['status'] in ('running', 'queued'):
            return j
        if j.get('manual_edited') and j.get('markdown'):
            raise HTTPException(409, '人工修订任务不能整体重跑；请重试失败的图示或新建任务')
        return store.update(identifier, status='queued', message='已排队，从保存的阶段继续', error_code=None)

    @app.post('/api/jobs/{identifier}/input')
    async def supply_input(identifier: str, file: UploadFile = File(...), timeline: str = Form('local'), offset_seconds: float = Form(0)):
        j = get_job(identifier)
        require_editable(j)
        if timeline not in ('original', 'local', 'offset') or not 0 <= offset_seconds <= 604800:
            raise HTTPException(422, '时间映射无效')
        upload, filename = await save_upload(identifier, file)
        options = dict(j['options'], timeline=timeline, offset_ms=round(offset_seconds * 1000))
        return store.update(identifier, upload_path=upload, original_filename=filename, options=options,
            status='queued', segments=[], note=None, markdown='', diagrams=[], note_config_id=None,
            original_assets=j.get('original_assets', []) + [dict(path=upload, kind='input', original_filename=filename)],
            revision=j['revision'] + 1, manual_edited=False, body_edited=False,
            message='补充材料已接收', error_code=None)

    @app.post('/api/jobs/{identifier}/diagrams/regenerate')
    def regenerate_diagrams(identifier: str, values: DiagramRegenerate):
        j = get_job(identifier)
        require_editable(j)
        if j.get('mode') == 'demo':
            raise HTTPException(409, '既有案例为只读预览，请用原字幕创建新任务')
        if not j.get('note') or not j.get('markdown'):
            raise HTTPException(409, '请先完成正文生成')
        if body_was_edited(j):
            raise HTTPException(409, '正文已自由修订，自动补图已停用，避免使用旧内容。仍可编辑现有图示源码并重新渲染。')
        if any(k not in ('mindmap', 'structure', 'process') for k in values.kinds):
            raise HTTPException(422, '图示类型无效')
        kinds = list(dict.fromkeys(values.kinds))
        return store.update(identifier, status='queued', regenerate_diagrams=kinds,
                            regen_request_id=uuid.uuid4().hex,
                            message='已排队，仅重新生成所选图示', error_code=None)

    @app.put('/api/jobs/{identifier}/markdown')
    def edit_markdown(identifier: str, values: MarkdownEdit):
        j = get_job(identifier)
        require_editable(j)
        directory = job_dir(root, identifier)
        atomic_text(directory / 'revisions' / f'{j["revision"]:04d}.md', j.get('markdown', ''))
        notice = '> 人工修订：修改后的内容及原引用待重新核查。\n\n'
        text = values.markdown if '人工修订：' in values.markdown else notice + values.markdown
        atomic_text(directory / '笔记.md', text)
        return store.update(identifier, markdown=text, revision=j['revision'] + 1,
                            manual_edited=True, body_edited=True, verification_status='人工修订，证据待复核')

    def modify_diagram(identifier, diagram_id, source=None):
        from .diagrams import render_diagram
        j = get_job(identifier)
        require_editable(j)
        diagrams = j.get('diagrams', [])
        d = next((d for d in diagrams if d['id'] == diagram_id), None)
        if d is None:
            raise HTTPException(404, '图示不存在')
        directory = job_dir(root, identifier)
        new_source = source if source is not None else d['source']
        if not new_source.strip():
            raise HTTPException(422, '此图尚无源码，请使用“补全 / 重新生成图示”或先填写 Mermaid 源码')
        # A new revision never overwrites the prior revision's image/source.
        stem = f'{diagram_id}-r{j["revision"] + 1}-{uuid.uuid4().hex[:8]}'
        svg_filename, mmd_filename = stem + '.svg', stem + '.mmd'
        out = directory / 'assets' / svg_filename
        try:
            render_diagram(new_source, out)
        except Exception:
            raise HTTPException(422, '图示语法无效或渲染未完成，请检查 Mermaid 源码后重试') from None
        atomic_text(directory / 'assets' / mmd_filename, new_source)
        d.update(source=new_source, filename=mmd_filename, svg_filename=svg_filename, status='ready', error=None)
        if out.with_suffix('.png').exists():
            d['png_filename'] = out.with_suffix('.png').name
        else:
            d.pop('png_filename', None)
        if source is not None:
            d.update(manual_edited=True, evidence_status='人工修订，证据待复核')
        # Update only the matching Mermaid block from the prior revision.
        previous = store.get(identifier)
        old_d = next(x for x in previous['diagrams'] if x['id'] == diagram_id)
        from .worker import replace_diagrams
        old = replace_diagrams(j.get('markdown', ''), [old_d], [d])
        if source is not None and '人工修订：' not in old:
            old = '> 人工修订：图示已修改，图中关系与原引用待复核。\n\n' + old
        atomic_text(directory / 'revisions' / f'{j["revision"]:04d}.md', j.get('markdown', ''))
        atomic_text(directory / '笔记.md', old)
        return store.update(identifier, diagrams=diagrams, markdown=old, revision=j['revision'] + 1,
                            manual_edited=j.get('manual_edited') or source is not None,
                            body_edited=body_was_edited(j),
                            verification_status='人工修订，证据待复核' if source is not None else j.get('verification_status', '未核查'))

    @app.put('/api/jobs/{identifier}/diagrams/{diagram_id}')
    def edit_diagram(identifier: str, diagram_id: str, values: DiagramEdit):
        return modify_diagram(identifier, diagram_id, values.source)

    @app.post('/api/jobs/{identifier}/diagrams/{diagram_id}/retry')
    def retry_diagram(identifier: str, diagram_id: str):
        return modify_diagram(identifier, diagram_id)

    @app.get('/api/jobs/{identifier}/assets/{filename}')
    def asset(identifier: str, filename: str):
        if identifier.startswith('library-'):
            path = read_entry(root, identifier)[1].get(filename)
            if path:
                return FileResponse(path, headers={'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"})
            raise HTTPException(404, '归档图示不存在')
        j = get_job(identifier)
        for name, path in public_assets(root, j):
            if name == filename:
                return FileResponse(path)
        raise HTTPException(404, '图示资源不存在')

    @app.get('/api/imagegen/status')
    def imagegen_status():
        try:
            config = imagegen.load_imagegen_config()
        except imagegen.ImageGenConfigError:
            return dict(configured=False, message='图片服务尚未配置。')
        return dict(configured=True, model=config.model)

    def illustration_preview(job, preview_id):
        if not re.fullmatch(r'[a-f0-9]{32}', preview_id):
            raise HTTPException(404, '配图预览不存在')
        preview = next((item for item in job.get('illustration_previews', [])
                        if item.get('id') == preview_id and item.get('status') == 'pending'), None)
        if preview is None:
            raise HTTPException(404, '配图预览不存在')
        filename = preview.get('preview_filename', '')
        if not re.fullmatch(r'edgenote-[a-f0-9]{8}-[a-f0-9]{8}\.png', filename):
            raise HTTPException(404, '配图预览不存在')
        try:
            config = imagegen.load_imagegen_config()
        except imagegen.ImageGenConfigError:
            raise HTTPException(409, '图片服务配置不可用，无法读取配图预览') from None
        directory = config.preview_directory.resolve()
        path = directory / filename
        try:
            target = path.resolve(strict=True)
            if path.is_symlink() or not target.is_relative_to(directory) or not target.is_file():
                raise ValueError()
            if target.stat().st_size > imagegen.MAX_IMAGE_BYTES:
                raise ValueError()
            with target.open('rb') as source:
                if source.read(len(imagegen.PNG_SIGNATURE)) != imagegen.PNG_SIGNATURE:
                    raise ValueError()
        except (OSError, ValueError):
            raise HTTPException(404, '配图预览文件不存在或格式无效') from None
        return preview, target

    @app.post('/api/jobs/{identifier}/illustrations/previews')
    async def generate_illustration_preview(identifier: str, section_heading: str = Form(...),
                                            direction: str = Form(''),
                                            reference_image: UploadFile | None = File(None)):
        job = get_job(identifier)
        require_editable(job)
        if job.get('mode') == 'demo' or job.get('status') != 'ready':
            raise HTTPException(409, '请先完成一个可编辑的视频笔记，再生成配图。')
        body_edited = body_was_edited(job)
        if not section_heading.strip() or len(section_heading) > 300:
            raise HTTPException(422, '请选择有效的笔记章节。')
        if len(direction) > 1000:
            raise HTTPException(422, '构图说明不能超过 1,000 个字符。')
        try:
            context = build_illustration_context(job, section_heading, direction,
                                                 markdown=job.get('markdown') if body_edited else None)
        except IllustrationError as exc:
            raise HTTPException(422, str(exc)) from None
        try:
            config = imagegen.load_imagegen_config()
        except imagegen.ImageGenConfigError:
            raise HTTPException(409, '图片服务尚未配置，请先配置 ImageGen。') from None

        image_bytes, filename = None, 'reference.png'
        if reference_image is not None:
            filename = Path(reference_image.filename or '').name or 'reference.png'
            image_bytes = await reference_image.read(imagegen.MAX_REFERENCE_BYTES + 1)
            await reference_image.close()
            if imagegen.validate_reference_image(image_bytes, filename) is None:
                raise HTTPException(422, '参考图必须是小于等于 15 MiB 的 PNG、JPEG 或 WebP 文件。')
        try:
            png = await imagegen.generate_image(config, context['prompt'], reference_image=image_bytes,
                                                reference_filename=filename)
        except imagegen.ImageGenConfigError:
            raise HTTPException(409, '图片服务配置不可用。') from None
        except imagegen.ImageGenError as exc:
            raise HTTPException(502, str(exc)) from None

        preview_id = uuid.uuid4().hex
        preview_name = f'edgenote-{identifier[:8]}-{preview_id[:8]}.png'
        try:
            config.preview_directory.mkdir(parents=True, exist_ok=True)
            directory = config.preview_directory.resolve()
            preview_path = directory / preview_name
            if not preview_path.resolve().is_relative_to(directory):
                raise OSError('invalid preview directory')
            with preview_path.open('xb') as destination:
                destination.write(png)
                destination.flush()
                os.fsync(destination.fileno())
        except OSError:
            raise HTTPException(500, '无法保存本机配图预览。') from None

        record = dict(id=preview_id, status='pending', preview_filename=preview_name,
                      section_heading=context['section_heading'], annotations=context['annotations'],
                      direction=context['direction'], model=config.model,
                      source_revision=job.get('revision', 1), created_at=now())
        previews = list(job.get('illustration_previews') or [])
        previews.append(record)
        updated = store.update(identifier, illustration_previews=previews)
        return dict(job=updated, preview=dict(
            id=preview_id, section_heading=context['section_heading'], annotations=context['annotations'],
            model=config.model,
            preview_url=f'/api/jobs/{identifier}/illustrations/previews/{preview_id}',
            reference_image_included=reference_image is not None))

    @app.get('/api/jobs/{identifier}/illustrations/previews/{preview_id}')
    def get_illustration_preview(identifier: str, preview_id: str):
        job = get_job(identifier)
        _preview, target = illustration_preview(job, preview_id)
        return FileResponse(target, media_type='image/png', filename='illustration-preview.png')

    @app.post('/api/jobs/{identifier}/illustrations/previews/{preview_id}/reject')
    def reject_illustration_preview(identifier: str, preview_id: str):
        job = get_job(identifier)
        require_editable(job)
        if job.get('mode') == 'demo' or job.get('status') != 'ready':
            raise HTTPException(409, '请先完成一个可编辑的视频笔记，再处理配图预览。')
        illustration_preview(job, preview_id)
        previews = list(job.get('illustration_previews') or [])
        for preview in previews:
            if preview.get('id') == preview_id:
                preview['status'] = 'rejected'
                preview.pop('preview_filename', None)
        return store.update(identifier, illustration_previews=previews)

    @app.post('/api/jobs/{identifier}/illustrations/previews/{preview_id}/accept')
    def accept_illustration_preview(identifier: str, preview_id: str):
        job = get_job(identifier)
        require_editable(job)
        if job.get('mode') == 'demo' or job.get('status') != 'ready':
            raise HTTPException(409, '请先完成一个可编辑的视频笔记，再加入配图。')
        body_edited = body_was_edited(job)
        preview, preview_path = illustration_preview(job, preview_id)
        if preview.get('source_revision') != job.get('revision', 1):
            raise HTTPException(409, '笔记在生成预览后已有新修订；请基于新修订重新生成配图。')
        try:
            context = build_illustration_context(job, preview['section_heading'], preview.get('direction', ''),
                                                 markdown=job.get('markdown') if body_edited else None)
            if context['annotations'] != preview.get('annotations'):
                raise IllustrationError('来源主张已变更。')
        except (IllustrationError, KeyError, TypeError):
            raise HTTPException(409, '所选章节或来源已变化，请重新生成配图预览。') from None
        try:
            config = imagegen.load_imagegen_config()
        except imagegen.ImageGenConfigError:
            raise HTTPException(409, '图片服务配置不可用，无法确认配图。') from None

        filename = f'edgenote-{identifier[:8]}-{preview_id[:8]}.png'
        try:
            config.final_directory.mkdir(parents=True, exist_ok=True)
            final_dir = config.final_directory.resolve()
            final_path = final_dir / filename
            if final_path.exists() or final_path.is_symlink():
                suffix = 2
                while True:
                    candidate = final_dir / f'edgenote-{identifier[:8]}-{preview_id[:8]}-{suffix:02d}.png'
                    if not candidate.exists() and not candidate.is_symlink():
                        break
                    suffix += 1
                filename = f'edgenote-{identifier[:8]}-{preview_id[:8]}-{suffix:02d}.png'
                final_path = candidate
            revised_markdown = insert_illustration(
                job.get('markdown', ''), preview['section_heading'],
                'generated/' + filename,
                '手绘配图：' + preview['section_heading'], preview['annotations'], preview_id)
            if preview_path.is_symlink() or not preview_path.resolve(strict=True).is_relative_to(config.preview_directory.resolve()):
                raise OSError('invalid preview path')
            source_hash = hashlib.sha256(preview_path.read_bytes()).hexdigest()
            if not preview_path.read_bytes().startswith(imagegen.PNG_SIGNATURE):
                raise OSError('invalid preview content')
            with final_path.open('xb') as output, preview_path.open('rb') as source_file:
                for block in iter(lambda: source_file.read(1024 * 1024), b''):
                    output.write(block)
                output.flush()
                os.fsync(output.fileno())
            if hashlib.sha256(final_path.read_bytes()).hexdigest() != source_hash:
                final_path.unlink(missing_ok=True)
                raise OSError('preview copy integrity check failed')

            job_directory = job_dir(root, identifier).resolve()
            asset_directory = job_directory / 'assets' / 'illustrations'
            asset_directory.mkdir(parents=True, exist_ok=True)
            job_asset = asset_directory / filename
            with job_asset.open('xb') as output, final_path.open('rb') as source_file:
                for block in iter(lambda: source_file.read(1024 * 1024), b''):
                    output.write(block)
                output.flush()
                os.fsync(output.fileno())
            if hashlib.sha256(job_asset.read_bytes()).hexdigest() != source_hash:
                job_asset.unlink(missing_ok=True)
                raise OSError('job asset integrity check failed')
        except (OSError, RuntimeError):
            raise HTTPException(500, '无法安全保存配图；原预览仍保留，可稍后重试。') from None

        revision = int(job.get('revision', 1))
        directory = job_dir(root, identifier)
        note_path = directory / '笔记.md'
        revision_path = directory / 'revisions' / f'{revision:04d}.md'
        previous_note = note_path.read_bytes() if note_path.is_file() else None
        previous_revision = revision_path.read_bytes() if revision_path.is_file() else None
        try:
            atomic_text(revision_path, job.get('markdown', ''))
            atomic_text(note_path, revised_markdown)
            source = dict(job.get('source') or {})
            origin = {key: source[key] for key in ('bvid', 'aid', 'cid', 'page', 'title', 'url') if key in source}
            origin.update(section_heading=preview['section_heading'],
                          segment_ids=list(dict.fromkeys(source['segment_id'] for item in preview['annotations']
                                                          for source in item.get('evidence', [item]))),
                          image_model=preview['model'], accepted_at=now())
            original_assets = list(job.get('original_assets') or [])
            original_assets.append(dict(path=f'assets/illustrations/{filename}', kind='generated_illustration',
                                        original_filename=filename, markdown_path=f'generated/{filename}',
                                        source=origin))
            illustrations = list(job.get('illustrations') or [])
            illustrations.append(dict(id=preview_id, filename=filename,
                                      section_heading=preview['section_heading'],
                                      segment_ids=origin['segment_ids'], annotations=preview['annotations'],
                                      model=preview['model'],
                                      sha256=source_hash, created_at=preview['created_at'], accepted_at=origin['accepted_at']))
            previews = list(job.get('illustration_previews') or [])
            for item in previews:
                if item.get('id') == preview_id:
                    item.update(status='accepted', accepted_filename=filename)
                    item.pop('preview_filename', None)
                elif item.get('status') == 'pending':
                    item['status'] = 'stale'
            updated = store.update(identifier, markdown=revised_markdown, revision=revision + 1,
                                   original_assets=original_assets, illustrations=illustrations,
                                   illustration_previews=previews)
        except Exception:
            # Keep the confirmed final image for recovery; the pending preview is retained too.
            try:
                job_asset.unlink(missing_ok=True)
            except OSError:
                pass
            try:
                if previous_note is None:
                    note_path.unlink(missing_ok=True)
                else:
                    note_path.write_bytes(previous_note)
                if previous_revision is None:
                    revision_path.unlink(missing_ok=True)
                else:
                    revision_path.write_bytes(previous_revision)
            except OSError:
                pass
            raise HTTPException(500, '配图已保存到图片库，但笔记修订未完成；原预览保留，可重试确认。') from None
        try:
            preview_path.unlink(missing_ok=True)
        except OSError:
            pass
        return updated

    @app.get('/api/jobs/{identifier}/originals/{index}')
    def original_asset(identifier: str, index: int):
        if identifier.startswith('library-'):
            paths = read_entry(root, identifier)[2]
            if 0 <= index < len(paths):
                return FileResponse(paths[index])
            raise HTTPException(404, '来源文件不存在')
        j = get_job(identifier)
        assets = j.get('original_assets', [])
        if index < 0 or index >= len(assets):
            raise HTTPException(404, '来源文件不存在')
        item = assets[index]
        relative = Path(item.get('path', ''))
        directory = job_dir(root, identifier).resolve()
        target = directory / relative
        if relative.is_absolute() or '..' in relative.parts or not target.resolve().is_relative_to(directory) or target.is_symlink() or not target.is_file():
            raise HTTPException(404, '来源文件不存在')
        if item.get('kind') == 'generated_illustration' and target.suffix.lower() == '.png':
            return FileResponse(target, media_type='image/png')
        media_type = 'image/webp' if target.suffix.lower() == '.webp' else None
        return FileResponse(target, filename=Path(item.get('original_filename') or target.name).name,
                            media_type=media_type)

    @app.get('/api/jobs/{identifier}/download')
    def download(identifier: str, format: str = 'md', include_originals: bool = False):
        j = job(identifier)
        if not j.get('markdown'):
            raise HTTPException(409, '笔记尚未生成')
        if format == 'html':
            return Response(render_html(root, j), media_type='text/html',
                            headers={'Content-Disposition': "attachment; filename*=UTF-8''" + quote(j['title'][:70] + '.html')})
        if identifier.startswith('library-') and format != 'md':
            raise HTTPException(422, '归档条目支持 HTML 和 Markdown 下载')
        if format == 'zip':
            return Response(export_zip(root, j, include_originals=True) if include_originals else export_zip(root, j), media_type='application/zip',
                            headers={'Content-Disposition': "attachment; filename*=UTF-8''" + quote(j['title'][:70] + '.zip')})
        if format != 'md':
            raise HTTPException(422, '不支持的导出格式')
        return Response(j['markdown'], media_type='text/markdown; charset=utf-8',
                        headers={'Content-Disposition': "attachment; filename*=UTF-8''" + quote(j['title'][:70] + '.md')})

    @app.post('/api/jobs/{identifier}/archive')
    def archive(identifier: str):
        j = get_job(identifier)
        require_editable(j)
        try:
            return archive_job(root, store, j)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from None

    @app.get('/api/settings')
    def settings():
        return app.state.settings.public()

    @app.put('/api/settings')
    def update_settings(values: SettingsEdit):
        try:
            return app.state.settings.update(values.model_dump(exclude_none=True, exclude_unset=True))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

    @app.post('/api/settings/test')
    def test_settings():
        s = app.state.settings.private()
        if not s.get('base_url') or not s.get('model'):
            return dict(ok=False, message='请先保存服务地址与模型名')
        base = s['base_url'].rstrip('/')
        if not urlparse(base).path.rstrip('/'):
            base += '/v1'
        responses = s.get('api_mode') == 'responses'
        body = dict(model=s['model'], input='Reply with OK.', stream=False) if responses else dict(
            model=s['model'], messages=[{'role': 'user', 'content': 'Reply with OK.'}], stream=False)
        effort = s.get('reasoning_effort', 'default')
        if effort != 'default':
            if responses:
                body['reasoning'] = {'effort': effort}
            else:
                body['reasoning_effort'] = effort
        headers = {'Authorization': 'Bearer ' + s['api_key']} if s.get('api_key') else {}
        try:
            with httpx.Client(timeout=httpx.Timeout(90, connect=15), follow_redirects=False) as client:
                r = client.post(base + ('/responses' if responses else '/chat/completions'), json=body, headers=headers)
            if r.is_success:
                data = r.json()
                valid = any(x.get('type') == 'message' for x in data.get('output', [])) if responses else bool(data.get('choices'))
                return dict(ok=valid, message='模型连接成功' if valid else '服务返回成功状态，但内容格式不符合所选协议')
            return dict(ok=False, message=f'模型服务返回 HTTP {r.status_code}，请检查协议、模型和密钥')
        except Exception:
            return dict(ok=False, message='模型连接失败或超时，请检查服务地址与网络')

    @app.post('/api/demo')
    def demo():
        original = root / '笔记/20261117-CPU-GPU-NPU'
        raw = root / '原始资料/20261117-CPU-GPU-NPU'
        if not (original / '笔记.md').exists():
            raise HTTPException(404, '本知识库没有预置案例，请导入字幕开始')
        entry, _, _ = read_entry(root, 'library-cpu')
        segments = entry['segments']
        source = entry['source']
        source.setdefault('coverage', dict(method='内置示例：章节定位与图解'))
        content = (original / '笔记.md').read_text('utf8')
        j = store.create(dict(title='案例 · CPU、GPU、NPU', mode='demo', status='ready', stage='ready',
            progress=100, message='既有案例，只读加载副本；非本次生成', source=source, segments=segments,
            markdown=content, note=dict(title=source['title'], tags=['计算机体系结构']), options=dict(diagrams=['mindmap']),
            coverage=source['coverage']))
        directory = job_dir(root, j['id']) / 'assets'
        directory.mkdir(parents=True, exist_ok=True)
        diagrams = []
        original_assets = []
        # Existing prose keeps exact source anchors; copy only directly referenced
        # materials, never the large video track or unrelated workspace files.
        for material in raw.rglob('*'):
            if not material.is_file() or material.is_symlink():
                continue
            relative = material.relative_to(raw)
            markdown_path = '../../原始资料/20261117-CPU-GPU-NPU/' + relative.as_posix()
            if markdown_path not in content:
                continue
            copied = job_dir(root, j['id']) / 'inputs/demo-source' / relative
            copied.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(material, copied)
            original_assets.append(dict(path=str(copied.relative_to(job_dir(root, j['id']))), kind='input',
                original_filename=material.name, markdown_path=markdown_path))
        for stem, kind in [('思维导图', 'mindmap'), ('处理器选择逻辑', 'process'), ('GPU分支分歧', 'process')]:
            for ext in ('.mmd', '.svg', '.png'):
                p = original / (stem + ext)
                if p.exists():
                    shutil.copy2(p, directory / p.name)
            diagram_id = 'selection' if stem == '处理器选择逻辑' else ('gpu-branch' if stem == 'GPU分支分歧' else 'mindmap')
            diagrams.append(dict(id=diagram_id, kind=kind, title=stem, filename=stem + '.mmd',
                svg_filename=stem + '.svg', png_filename=stem + '.png', source=(original / (stem + '.mmd')).read_text('utf8'),
                status='ready', error=None))
        return store.update(j['id'], diagrams=diagrams, options=dict(diagrams=['mindmap', 'process']),
                            original_assets=original_assets, is_demo=True, read_only=True)

    dist = root / 'apps/web/dist'
    if dist.exists():
        app.mount('/', StaticFiles(directory=dist, html=True), name='web')
    else:
        @app.get('/')
        def missing_frontend():
            return JSONResponse({'message': '前端尚未构建，请运行 scripts/start-local.ps1'}, status_code=503)
    return app
