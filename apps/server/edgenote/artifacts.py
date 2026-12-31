"""Portable exports and recoverable, non-overwriting knowledge-base archives.

Only declared public assets and received/source materials cross the runtime
boundary. A journal is a safe snapshot, never a dump of the worker's job state.
"""
import hashlib
import io
import json
import re
import threading
import uuid
import zipfile
from pathlib import Path, PurePosixPath, PureWindowsPath
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from .experiments import verified_experiments
from .store import now

_archive_lock = threading.Lock()
_MARKER = '.edgenote-archive.json'
_MEDIA = {'.mp3', '.mp4', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus', '.webm', '.mkv', '.mov'}
_SECRET_KEY = re.compile(r'(^|_)(api_?key|key|cookie|cookies|authorization|password|secret|token|headers?|credentials?|auth_key)(_|$)', re.I)


def atomic_text(path: Path, content: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    temporary.write_text(content, encoding='utf8')
    temporary.replace(path)


def _is_link(path):
    return path.is_symlink() or (hasattr(path, 'is_junction') and path.is_junction())


def _valid_component(name):
    return (isinstance(name, str) and bool(name) and name not in ('.', '..') and
            not re.search(r'[<>:"/\\|?*\x00-\x1f]', name) and name == name.rstrip(' .') and
            not re.fullmatch(r'(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', name, re.I))


def _child(root, relative):
    """Reject absolute paths, traversal and links on Windows and POSIX alike."""
    name = str(relative).replace('\\', '/')
    parts = PurePosixPath(name).parts
    if not parts or PureWindowsPath(name).drive or name.startswith('/') or any(not _valid_component(p) for p in parts):
        raise ValueError('原始材料或归档路径无效')
    path = Path(root)
    for part in parts:
        path = path / part
        if _is_link(path):
            raise ValueError('原始材料或归档路径不能经过符号链接')
    try:
        path.resolve().relative_to(Path(root).resolve())
    except ValueError:
        raise ValueError('原始材料或归档路径超出任务目录') from None
    return path


def job_dir(workspace: Path, job_id: str):
    if not re.fullmatch(r'[0-9a-f]{32}', job_id):
        raise ValueError('任务编号无效')
    directory = _child(workspace, '.edgenote/jobs/' + job_id)
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _safe_url(value):
    try:
        parsed = urlsplit(value)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname:
            return ''
        host = parsed.hostname
        netloc = host + (f':{parsed.port}' if parsed.port else '')
        # A source's selected page/time remain useful; CDN signatures do not.
        query = urlencode([(k, v) for k, v in parse_qsl(parsed.query)
                           if host in ('www.bilibili.com', 'bilibili.com') and k in ('p', 't') and v.isdigit()])
        return urlunsplit((parsed.scheme, netloc, parsed.path, query, ''))
    except ValueError:
        return ''


def _safe(value):
    if isinstance(value, dict):
        result = {}
        for key, item in value.items():
            words = re.sub(r'([a-z0-9])([A-Z])', r'\1_\2', str(key))
            normalized = re.sub(r'[^a-z0-9]+', '_', words.lower())
            if (_SECRET_KEY.search(normalized) or normalized in ('base_url', 'endpoint', 'settings', 'config',
                    'run_id', 'raw_subtitle', 'raw_payload', 'sessdata', 'bili_jct', 'csrf', 'dede_user_id',
                    'dedeuserid', 'path', 'filepath', 'directory') or normalized.endswith(('_path', '_dir', '_directory'))):
                continue
            if not isinstance(item, (dict, list, str, int, float, bool, type(None))):
                continue
            result[str(key)] = _safe(item)
        return result
    if isinstance(value, list):
        return [_safe(item) for item in value if isinstance(item, (dict, list, str, int, float, bool, type(None)))]
    if isinstance(value, str):
        return re.sub(r'https?://[^\s<>\[\]()"\']+', lambda match: _safe_url(match[0]), value)
    return value


def _classification(job):
    note = job.get('note') or job.get('classification') or {}
    def strings(field):
        value = note.get(field, [])
        return list(dict.fromkeys(str(item) for item in value if isinstance(item, str) and item.strip())) if isinstance(value, list) else []
    topic = note.get('primary_topic') or job.get('primary_topic') or '待分类'
    return dict(primary_topic=str(topic), related_topics=strings('related_topics'), tags=strings('tags'), uses=strings('uses'))


def _segments(job):
    fields = ('segment_id', 'start_ms', 'end_ms', 'text', 'source_kind', 'timeline_id',
              'mapped_to_original', 'source_offset_ms', 'timing_origin', 'confidence', 'language', 'speaker',
              'alignment_warning', 'alignment_method', 'model_start_ms', 'model_end_ms',
              'recognizer_runs', 'boundary_method', 'boundary_deduplicated_characters')
    # Source text is evidence, not runtime metadata. Preserve its exact contents,
    # including example URLs, while excluding undeclared worker/config fields.
    return [{key: segment[key] for key in fields if key in segment} for segment in job.get('segments', [])]


def _reading_spec(spec, sections):
    result = {k: spec[k] for k in ('id', 'kind', 'title', 'nodes', 'edges', 'groups', 'steps', 'example') if k in spec}
    if spec.get('kind') == 'process' and 'experiments' in spec:
        result['experiments'] = verified_experiments(spec['experiments'], sections)
    return result


def manifest(job, *, original_assets=None, related_entries=None):
    result = {key: _safe(job.get(key)) for key in ('id', 'title', 'revision', 'manual_edited',
        'created_at', 'updated_at', 'error_code', 'coverage', 'original_filename', 'mode', 'verification_status')}
    result['segments'] = _segments(job)
    # Keep the teaching steps portable without persisting model or worker state.
    result['body_edited'] = job.get('body_edited', job.get('manual_edited', False))
    if not result['body_edited'] and job.get('note'):
        note = job['note']
        result['reading_note'] = _safe({
            'organization': {'status': (note.get('organization') or {}).get('status')},
            'diagram_specs': [_reading_spec(d, note.get('sections', []))
                              for d in note.get('diagram_specs', []) if d.get('status') != 'failed'
                              and not any(g.get('manual_edited') and g.get('kind') == d.get('kind')
                                          for g in job.get('diagrams', []))],
            'sections': [dict(heading=s.get('heading'), claims=[
                {k: c[k] for k in ('claim_id', 'kind', 'text', 'segment_ids') if k in c}
                for c in s.get('claims', [])]) for s in note.get('sections', [])],
        })
    source = job.get('source') or {}
    result['source'] = _safe({key: source[key] for key in ('bvid', 'aid', 'cid', 'page', 'pages', 'title',
        'author', 'duration_seconds', 'source_published_at', 'url', 'cover', 'coverage') if key in source})
    result['options'] = _safe({key: value for key, value in (job.get('options') or {}).items()
        if key in ('depth', 'diagrams', 'allow_asr', 'timeline', 'offset_ms', 'subtitle_track_id')})
    result['diagrams'] = [_safe({key: d[key] for key in ('id', 'kind', 'title', 'source', 'filename',
        'svg_filename', 'png_filename', 'status') if key in d and
        (not key.endswith('filename') or _valid_component(d[key]))}) for d in job.get('diagrams', [])]
    result['illustrations'] = [_safe({key: item[key] for key in (
        'id', 'filename', 'section_heading', 'segment_ids', 'model', 'sha256', 'created_at', 'accepted_at'
    ) if key in item and (key != 'filename' or _valid_component(item[key]))})
        for item in job.get('illustrations', []) if isinstance(item, dict)]
    result['classification'] = _classification(job)
    # Callers supply relocated records. Never serialize runtime original_assets paths.
    result['original_assets'] = original_assets or []
    result['related_entries'] = related_entries if related_entries is not None else job.get('related_entries', [])
    return result


def public_assets(workspace, job):
    base = _child(job_dir(workspace, job['id']), 'assets')
    seen = set()
    for diagram in job.get('diagrams', []):
        for field in ('filename', 'svg_filename', 'png_filename'):
            name = diagram.get(field)
            if not _valid_component(name) or name in seen or Path(name).suffix.lower() not in ('.mmd', '.svg', '.png'):
                continue
            path = _child(base, name)
            if path.is_file():
                seen.add(name)
                yield name, path


def _validated_assets(workspace, job):
    assets = list(public_assets(workspace, job))
    available = {name for name, _ in assets}
    for diagram in job.get('diagrams', []):
        if diagram.get('status') == 'ready':
            declared = [diagram.get(key) for key in ('filename', 'svg_filename', 'png_filename') if diagram.get(key)]
            if not declared or any(name not in available for name in declared):
                raise ValueError('图示资源缺失或路径无效，请重新渲染图示后导出或归档')
    return assets


def _originals(workspace, job, *, include_media):
    work = job_dir(workspace, job['id'])
    found, seen, aliases = [], set(), {}
    inputs = _child(work, 'inputs')
    if inputs.exists():
        def visit(directory):
            for path in sorted(directory.iterdir()):
                _child(work, path.relative_to(work))
                if path.is_dir():
                    yield from visit(path)
                elif path.is_file():
                    yield path
        for path in visit(inputs):
            found.append((path, 'input', '收到的材料/' + path.relative_to(inputs).as_posix(), {}))
            seen.add(path.resolve())
    for index, asset in enumerate(job.get('original_assets') or [], 1):
        if not isinstance(asset, dict) or not asset.get('path'):
            raise ValueError('原始材料清单无效')
        path = _child(work, asset['path'])
        if not path.is_file():
            raise ValueError('原始材料清单中的文件缺失，请保留运行目录并重新获取材料')
        alias = asset.get('markdown_path')
        if alias:
            if not isinstance(alias, str) or PureWindowsPath(alias).drive or alias.startswith(('/', '\\')) or urlsplit(alias).scheme:
                raise ValueError('原始材料的正文相对链接无效')
            aliases.setdefault(path.resolve(), []).append(alias.replace('\\', '/'))
        if path.resolve() in seen:
            continue
        seen.add(path.resolve())
        kind = asset.get('kind', 'source')
        if kind not in ('input', 'audio', 'video', 'metadata', 'platform_metadata', 'platform_subtitle',
                        'transcript', 'source', 'generated_illustration'):
            raise ValueError('原始材料清单中的类型无效')
        name = asset.get('original_filename') or path.name
        if not _valid_component(name):
            raise ValueError('原始材料文件名无效')
        found.append((path, kind, f'平台材料/{index:03d}/{name}', asset.get('source') or {}))
    records, files = [], []
    for path, kind, relative, origin in found:
        media = kind in ('audio', 'video') or path.suffix.lower() in _MEDIA
        content = None
        sanitized = kind in ('metadata', 'platform_metadata')
        if sanitized:
            try:
                content = json.dumps(_safe(json.loads(path.read_text('utf-8-sig'))), ensure_ascii=False, indent=2).encode('utf8')
            except (ValueError, UnicodeError):
                raise ValueError('原始材料中的平台元数据不是有效 JSON，不能安全归档') from None
        digest = hashlib.sha256()
        if content is not None:
            digest.update(content)
            size = len(content)
        else:
            with path.open('rb') as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(block)
            size = path.stat().st_size
        record = dict(path=relative, kind=kind, original_filename=PurePosixPath(relative).name, sha256=digest.hexdigest(),
                      size_bytes=size, included=include_media or not media, source=_safe(origin or job.get('source') or {}))
        if path.resolve() in aliases:
            record['markdown_paths'] = list(dict.fromkeys(aliases[path.resolve()]))
        if sanitized:
            record['sanitized'] = True
        if not record['included']:
            record['omitted_reason'] = '音频/视频原材料默认不放入下载包；需要时显式选择包含原材料'
        records.append(record)
        files.append((record, path, content))
    return records, files


def _copy_material(record, path, content, target):
    digest = hashlib.sha256()
    origin = io.BytesIO(content) if content is not None else path.open('rb')
    with origin:
        while block := origin.read(1024 * 1024):
            digest.update(block)
            target.write(block)
    if digest.hexdigest() != record['sha256']:
        raise ValueError('原始材料在整理清单后发生变化；请重新导出或归档，不会关联不一致的材料')


def _statuses(job):
    extraction = '部分' if job.get('segments') else '待提取'
    processing = '待补充' if any(d.get('status') != 'ready' for d in job.get('diagrams', [])) else '已整理'
    verification = job.get('verification_status')
    if verification not in ('未核查', '部分核查', '已核查', '有争议'):
        verification = '未核查'
    return extraction, processing, verification


def _portable_markdown(job, entry_id, source_prefix, related_entries=(), records=()):
    source = manifest(job)['source']
    classification = _classification(job)
    extraction, processing, verification = _statuses(job)
    fields = dict(entry_kind='knowledge', id=entry_id, title=job.get('title', '未知'), **classification,
        collected_at=(job.get('created_at') or now())[:10], updated_at=now()[:10],
        source_published_at=source.get('source_published_at') or '未知',
        source_type='B站视频' if source.get('bvid') else '用户导入材料', author=source.get('author') or '未知',
        source_location=source.get('url') or source_prefix + '/提取记录.md',
        bvid=source.get('bvid'), cid=source.get('cid'), extraction_status=extraction,
        processing_status=processing, verification_status=verification)
    frontmatter = '---\n' + ''.join(f'{key}: {json.dumps(value, ensure_ascii=False)}\n' for key, value in fields.items()) + '---\n\n'
    body = job.get('markdown') or ''
    if body.startswith('---\n'):
        body = re.sub(r'\A---\n.*?\n---\n?', '', body, count=1, flags=re.S).lstrip('\n')
    for asset in records:
        for alias in asset.get('markdown_paths', []):
            destination = source_prefix + '/' + asset['path']
            for old in ('](' + alias + ')', '](<' + alias + '>)'):
                if asset['included']:
                    body = body.replace(old, '](' + destination + ')')
                else:
                    body = body.replace(old, ']（音视频原材料未包含在下载包中，见来源清单）')
    lines = [body.rstrip(), '', '## 本地来源与关联', '',
        f'- [提取记录]({source_prefix}/提取记录.md)',
        f'- [来源与原始材料清单]({source_prefix}/来源与提取.json)',
        f'- [完整字幕片段与时间定位]({source_prefix}/字幕或转写.json)']
    if related_entries:
        lines.append('- 疑似重复：以下条目具有相同 BVID 与 cid，保留独立材料与修订：')
        lines.extend(f'  - [{entry}](../{entry}/笔记.md)' for entry in related_entries)
    else:
        lines.append('- 当前未发现同 BVID 与 cid 的已归档条目。')
    return frontmatter + '\n'.join(lines) + '\n'


def _extraction_record(job, records):
    source = manifest(job)['source']
    lines = ['# 提取记录', '', f'来源：{source.get("url") or "用户导入材料（无平台地址）"}', '',
        f'模式：{job.get("mode", "generated")}', '',
        '覆盖：' + json.dumps(_safe(job.get('coverage', {})), ensure_ascii=False), '',
        '仅按所取得的字幕/转写处理；未逐帧阅读视频。来源主张未全面核查。', '', '## 原始材料', '']
    if not records:
        lines.append('当前任务没有可保留的原始输入文件；已保留提取出的完整字幕片段与来源元信息。')
    for asset in records:
        label = asset['path'].replace('[', '（').replace(']', '）')
        lines.append(f'- [{label}](<{asset["path"]}>)' if asset['included'] else f'- {label}：{asset["omitted_reason"]}')
    lines.extend(['', '平台元数据清除凭据、内部路径与 URL 签名后保留安全快照；字幕与用户导入文件保持原始字节。', ''])
    return '\n'.join(lines)


def export_zip(workspace, job, *, include_originals=False):
    records, files = _originals(workspace, job, include_media=include_originals)
    assets = _validated_assets(workspace, job)
    snapshot = manifest(job, original_assets=records)
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('笔记.md', _portable_markdown(job, job.get('entry_id') or job['id'], '原始资料', records=records))
        archive.writestr('manifest.json', json.dumps(snapshot, ensure_ascii=False, indent=2))
        segments = json.dumps(_segments(job), ensure_ascii=False, indent=2)
        archive.writestr('来源片段.json', segments)
        archive.writestr('原始资料/字幕或转写.json', segments)
        archive.writestr('原始资料/来源与提取.json', json.dumps(snapshot, ensure_ascii=False, indent=2))
        archive.writestr('原始资料/提取记录.md', _extraction_record(job, records))
        for record, path, content in files:
            if record['included']:
                name = '原始资料/' + record['path']
                with archive.open(name, 'w', force_zip64=True) as target:
                    _copy_material(record, path, content, target)
        for name, path in assets:
            archive.write(path, name)
    return output.getvalue()


def _clean_cell(value):
    return str(value).replace('|', '／').replace('\n', ' ').replace('[', '（').replace(']', '）')


def _managed(text, key, content):
    start, end = f'<!-- edgenote:{key}:start -->', f'<!-- edgenote:{key}:end -->'
    block = start + '\n' + content.rstrip() + '\n' + end
    pattern = re.escape(start) + r'.*?' + re.escape(end)
    return re.sub(pattern, lambda _: block, text, count=1, flags=re.S) if start in text and end in text else text.rstrip() + '\n\n' + block + '\n'


def _update_topics(workspace, entry_id, job):
    topic = _classification(job)['primary_topic']
    if topic == '待分类':
        return None
    slug = re.sub(r'[^\w\u4e00-\u9fff-]+', '-', topic).strip('-')[:40] or '主题'
    filename = slug + '-' + hashlib.sha256(topic.encode('utf8')).hexdigest()[:8] + '.md'
    path = _child(workspace, '专题/主题索引/' + filename)
    text = path.read_text('utf8') if path.exists() else f'# {_clean_cell(topic)}：主题条目索引\n\n自动维护条目入口；此页不是跨来源综合结论。\n'
    row = f'- [{_clean_cell(job["title"])}](../../笔记/{entry_id}/笔记.md)'
    marker = f'<!-- edgenote:entry:{entry_id} -->'
    if marker not in text:
        text += '\n' + marker + '\n' + row + '\n'
        atomic_text(path, text)
    return topic, '专题/主题索引/' + filename


def update_index(workspace: Path, entry_id: str, job):
    path = _child(workspace, '索引.md')
    text = path.read_text('utf8') if path.exists() else (
        '# 知识索引\n\n正式知识条目：**0**。\n\n## 知识条目\n\n'
        '| 条目 ID | 标题与笔记 | 主主题 | 标签 | 提取状态 | 整理状态 | 核查状态 | 收藏日期 |\n'
        '| --- | --- | --- | --- | --- | --- | --- | --- |\n\n## 专题\n\n')
    classification = _classification(job)
    if not re.search(r'^\| ' + re.escape(entry_id) + r' \|', text, re.M):
        extraction, processing, verification = _statuses(job)
        extraction += '（既有案例副本）' if job.get('mode') == 'demo' else '（字幕/转写；画面未读取）'
        if job.get('manual_edited'):
            processing += '（人工修订，引用待复核）'
        date = (job.get('created_at') or now())[:10]
        row = (f'| {entry_id} | [{_clean_cell(job["title"])}](笔记/{entry_id}/笔记.md) | '
               f'{_clean_cell(classification["primary_topic"])} | {"、".join(_clean_cell(v) for v in classification["tags"]) or "待分类"} | '
               f'{extraction} | {processing} | {verification} | {date} |\n')
        lines = text.splitlines(keepends=True)
        header = next((i for i, line in enumerate(lines) if line.startswith('| 条目 ID |')), None)
        if header is None or header + 1 >= len(lines) or not lines[header + 1].lstrip().startswith('| ---'):
            raise ValueError('索引表结构无法识别；条目已保存，修复索引后再次归档可恢复')
        insert = header + 2
        while insert < len(lines) and lines[insert].lstrip().startswith('|'):
            insert += 1
        lines.insert(insert, row)
        text = ''.join(lines)
    topic = _update_topics(workspace, entry_id, job)
    if topic:
        label, link = topic
        # Preserve the user's section prose and other topic links.
        key = hashlib.sha256(label.encode('utf8')).hexdigest()[:12]
        content = f'- [{_clean_cell(label)}：主题条目索引]({link})'
        section = re.search(r'(^## 专题\s*\n)(.*?)(?=^## |\Z)', text, re.M | re.S)
        if section:
            text = text[:section.start(2)] + _managed(section[2], 'topic-' + key, content) + '\n' + text[section.end(2):]
        else:
            text += '\n## 专题\n\n' + _managed('', 'topic-' + key, content)
    section = text[text.find('## 知识条目'):].split('\n## ', 1)[0]
    count = len(re.findall(r'^\| (?!条目 ID|---)[^|\n]+ \|', section, re.M))
    text = re.sub(r'正式知识条目：\*\*\d+\*\*', f'正式知识条目：**{count}**', text)
    text = re.sub(r'更新日期：\d{4}-\d{2}-\d{2}', f'更新日期：{now()[:10]}', text)
    atomic_text(path, text)


def _related_entries(workspace, job):
    source = job.get('source') or {}
    if not source.get('bvid') or source.get('cid') is None:
        return []
    related = []
    parent = _child(workspace, '笔记')
    if parent.is_dir():
        for folder in sorted(parent.iterdir()):
            if _is_link(folder) or not folder.is_dir() or folder.name.startswith('.'):
                continue
            path = _child(folder, 'manifest.json')
            if not path.is_file():
                continue
            try:
                old = json.loads(path.read_text('utf8')).get('source', {})
            except (ValueError, OSError, AttributeError):
                continue
            if old.get('bvid') == source['bvid'] and str(old.get('cid')) == str(source['cid']):
                related.append(folder.name)
    return related


def _finish_journal(workspace, store, journal_path):
    journal = json.loads(journal_path.read_text('utf8'))
    entry_id, job_id, token = journal.get('entry_id', ''), journal.get('job_id', ''), journal.get('transaction_id', '')
    if (not re.fullmatch(r'[0-9a-f]{32}', job_id) or not re.fullmatch(r'[0-9a-f]{32}', token) or
            not re.fullmatch(r'\d{8}-[\w\u4e00-\u9fff-]{1,100}', entry_id)):
        raise ValueError('归档恢复记录无效；不会覆盖已有材料')
    snapshot = journal.get('job', {})
    if snapshot.get('id') != job_id or not isinstance(snapshot.get('revision'), int):
        raise ValueError('归档恢复记录与任务不一致')
    moves = []
    # Validate both destinations before moving either side of the transaction.
    for folder in ('原始资料', '笔记'):
        temporary = _child(workspace, folder + '/.pending-' + token)
        final = _child(workspace, folder + '/' + entry_id)
        if final.exists() and temporary.exists():
            raise ValueError('归档目标已被占用；不会覆盖已有材料')
        owned = final if final.exists() else temporary
        marker = _child(owned, _MARKER)
        try:
            identity = json.loads(marker.read_text('utf8'))
        except (OSError, ValueError):
            raise ValueError('归档恢复缺少本事务产物；不会关联或覆盖已有材料') from None
        if identity != dict(transaction_id=token, job_id=job_id, entry_id=entry_id, folder=folder):
            raise ValueError('归档目标不属于本事务；不会覆盖已有材料')
        moves.append((temporary, final))
    for temporary, final in moves:
        if not final.exists():
            temporary.rename(final)
    update_index(workspace, entry_id, snapshot)
    store.update(job_id, archived_path=str(workspace / '笔记' / entry_id / '笔记.md'),
                 archived_revision=snapshot['revision'], entry_id=entry_id,
                 related_entries=snapshot.get('related_entries', []))
    journal_path.unlink()


def archive_job(workspace: Path, store, job):
    workspace = Path(workspace)
    with _archive_lock:
        journals = _child(workspace, '.edgenote/archive-journals')
        journals.mkdir(parents=True, exist_ok=True)
        for pending in sorted(journals.glob('*.json')):
            if _is_link(pending):
                raise ValueError('归档恢复记录不能是符号链接')
            _finish_journal(workspace, store, pending)
        job = store.get(job['id'])
        if job.get('archived_path') and job.get('archived_revision') == job.get('revision'):
            return dict(entry_id=job['entry_id'], path=job['archived_path'], duplicate=True,
                        related_entries=job.get('related_entries', []))
        if not job.get('markdown'):
            raise ValueError('笔记尚未生成，不能归档')
        records, files = _originals(workspace, job, include_media=True)
        assets = _validated_assets(workspace, job)
        related = _related_entries(workspace, job)
        slug = re.sub(r'[^\w\u4e00-\u9fff-]+', '-', job['title'], flags=re.UNICODE).strip('-')[:40] or '视频笔记'
        prefix = now()[:10].replace('-', '') + '-' + slug
        entry_id, number = prefix, 1
        while _child(workspace, '笔记/' + entry_id).exists() or _child(workspace, '原始资料/' + entry_id).exists():
            number += 1
            entry_id = f'{prefix}-{number:02d}'
        token = uuid.uuid4().hex
        source_temp = _child(workspace, '原始资料/.pending-' + token)
        note_temp = _child(workspace, '笔记/.pending-' + token)
        source_temp.mkdir(parents=True, exist_ok=False)
        note_temp.mkdir(parents=True, exist_ok=False)
        snapshot = manifest(job, original_assets=records, related_entries=related)
        for record, path, content in files:
            destination = source_temp / record['path']
            destination.parent.mkdir(parents=True, exist_ok=True)
            # Exclusive destination preserves every uploaded basename/version;
            # digest the bytes actually copied, not a later reread of the input.
            with destination.open('xb') as target:
                _copy_material(record, path, content, target)
        atomic_text(source_temp / '来源与提取.json', json.dumps(snapshot, ensure_ascii=False, indent=2))
        atomic_text(source_temp / '字幕或转写.json', json.dumps(_segments(job), ensure_ascii=False, indent=2))
        atomic_text(source_temp / '提取记录.md', _extraction_record(job, records))
        atomic_text(note_temp / '笔记.md', _portable_markdown(job, entry_id, '../../原始资料/' + entry_id, related, records))
        atomic_text(note_temp / 'manifest.json', json.dumps(snapshot, ensure_ascii=False, indent=2))
        for name, path in assets:
            (note_temp / name).write_bytes(path.read_bytes())
        atomic_text(note_temp / '原始资料.md', f'# 原始资料\n\n[来源与提取记录](../../原始资料/{entry_id}/提取记录.md)\n')
        for folder, temporary in (('原始资料', source_temp), ('笔记', note_temp)):
            atomic_text(temporary / _MARKER, json.dumps(dict(transaction_id=token, job_id=job['id'], entry_id=entry_id, folder=folder)))
        pending = journals / (token + '.json')
        atomic_text(pending, json.dumps(dict(entry_id=entry_id, job_id=job['id'], transaction_id=token, job=snapshot), ensure_ascii=False))
        _finish_journal(workspace, store, pending)
        return dict(entry_id=entry_id, path=str(workspace / '笔记' / entry_id / '笔记.md'), duplicate=False, related_entries=related)
