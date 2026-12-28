"""Single independent worker process with durable, resumable stage artifacts."""
import hashlib
import json
import multiprocessing
import os
import re
import time
from pathlib import Path

from .artifacts import atomic_text, job_dir
from .store import Store, body_was_edited


def run_job(workspace: Path, store: Store, job: dict, settings: dict, stopping=lambda: False):
    from .acquisition import (AcquisitionError, resolve_video, fetch_subtitles,
                              parse_subtitles, acquire_audio, transcribe_audio)
    from .notes import generate_note, regenerate_diagrams, render_markdown
    from .note_contract import revision
    from .diagrams import build_diagrams

    identifier = job['id']
    directory = job_dir(workspace, identifier)
    token = job.get('run_id')
    run_dir = directory / 'runs' / str(token)
    run_dir.mkdir(parents=True, exist_ok=True)

    def cancelled():
        parent = multiprocessing.parent_process()
        if stopping() or (parent is not None and not parent.is_alive()):
            return True
        current = store.get(identifier)
        return current['status'] != 'running' or current.get('run_id') != token

    def progress(stage, amount, message, **data):
        if cancelled():
            raise AcquisitionError('cancelled', '任务已取消')
        store.heartbeat()
        return update(stage=stage, progress=amount, message=message, **data)

    def update(**data):
        result = store.update_run(identifier, token, **data)
        if result is None:
            raise AcquisitionError('cancelled', '任务已取消或被新的输入替代')
        return result

    try:
        if job.get('regenerate_diagrams') and body_was_edited(job):
            raise AcquisitionError('manual_body_changed', '正文已自由修订，不能使用旧内容自动补图；可编辑现有图示源码并重新渲染。')
        source = job.get('source') or {}
        segments = job.get('segments') or []
        originals = list(job.get('original_assets') or [])
        cookie = settings.get('cookie', '')
        if not source:
            progress('resolving', 5, '识别视频信息与分 P')
            if job.get('input'):
                source = resolve_video(job['input'], page=job.get('page'), cookie=cookie)
            else:
                source = dict(title=job['title'], author='未知', source_published_at='未知',
                              url='', duration_seconds=None, page=1)
            update(source=source, title=job.get('custom_title') or source.get('title') or job['title'])
        elif source.get('metadata_origin') == 'user_provided' and job.get('input') and not source.get('metadata_attempted'):
            # Imported subtitles remain usable when the platform is unavailable.
            try:
                resolved = resolve_video(job['input'], page=job.get('page'), cookie=cookie)
                source.update(resolved, metadata_origin='platform', metadata_attempted=True)
            except AcquisitionError:
                source['metadata_attempted'] = True
            update(source=source, title=job.get('custom_title') or source.get('title') or job['title'])
        metadata_path = run_dir / 'metadata.json'
        atomic_text(metadata_path, json.dumps(source, ensure_ascii=False, indent=2))
        originals.append(dict(path=str(metadata_path.relative_to(directory)), kind='metadata',
                              original_filename='metadata.json'))
        update(original_assets=originals)
        if not segments:
            progress('extracting', 15, '读取字幕；字幕与媒体分别获取')
            source_kind = 'imported_subtitle'
            timeline = job['options'].get('timeline', 'original')
            offset = job['options'].get('offset_ms', 0) if timeline == 'offset' else 0
            upload = job.get('upload_path')
            if upload:
                path = directory / upload
                if path.suffix.lower() in ('.srt', '.vtt', '.json', '.txt'):
                    segments = parse_subtitles(path.read_bytes(), path.name)
                    coverage = dict(method='用户导入字幕', filename=job['original_filename'], visuals_read=False)
                else:
                    progress('transcribing', 20, '本地语音识别；首次使用会下载所选模型')
                    segments = transcribe_audio(path, directory / 'asr-cache', settings.get('asr_model', 'small'),
                        cancelled=cancelled, progress=lambda p: progress('transcribing', 20 + int(p.get('progress', 0) * 30), p.get('message', '本地转写中')),
                        model_dir=workspace / '.edgenote/models')
                    source_kind = 'local_asr'
                    coverage = dict(method='本地语音识别', visuals_read=False, model=settings.get('asr_model', 'small'))
            else:
                try:
                    subtitle_dir = run_dir / 'originals'
                    segments, coverage = fetch_subtitles(source, cookie=cookie, asset_dir=subtitle_dir,
                                                        track_id=job['options'].get('subtitle_track_id'))
                    if coverage.get('original_filename'):
                        subtitle_file = subtitle_dir / coverage['original_filename']
                        originals.append(dict(path=str(subtitle_file.relative_to(directory)), kind='platform_subtitle',
                                              original_filename=subtitle_file.name))
                    timeline, offset, source_kind = 'original', 0, 'platform_subtitle'
                except AcquisitionError as exc:
                    if (job['options'].get('subtitle_track_id') or exc.code not in ('no_subtitle', 'needs_login')
                            or not job['options'].get('allow_asr')):
                        raise
                    progress('extracting', 18, '字幕不可用，按选项尝试获取可访问的音轨')
                    audio = acquire_audio(source, directory / 'media', cookie=cookie, cancelled=cancelled)
                    originals.append(dict(path=str(audio.relative_to(directory)), kind='audio', original_filename=audio.name))
                    update(original_assets=originals)
                    progress('transcribing', 20, '音轨已取得，开始本地转写')
                    segments = transcribe_audio(audio, directory / 'asr-cache', settings.get('asr_model', 'small'),
                        cancelled=cancelled, progress=lambda p: progress('transcribing', 20 + int(p.get('progress', 0) * 30), p.get('message', '本地转写中')),
                        model_dir=workspace / '.edgenote/models')
                    timeline, offset, source_kind = 'original', 0, 'local_asr'
                    coverage = dict(method='本地语音识别', visuals_read=False, model=settings.get('asr_model', 'small'))
            if not segments:
                raise AcquisitionError('empty_transcript', '没有取得有效字幕/语音文字，请导入材料后重试')
            mapped = []
            for s in segments:
                item = dict(s)
                item.update(start_ms=int(s['start_ms']) + offset, end_ms=int(s['end_ms']) + offset,
                            timeline_id='local' if timeline == 'local' else 'original',
                            mapped_to_original=timeline != 'local', source_offset_ms=offset,
                            source_kind=source_kind, timing_origin='user_provided' if upload else 'source_native')
                mapped.append(item)
            segments = mapped
            duration = source.get('duration_seconds')
            if timeline != 'local' and isinstance(duration, (int, float)) and duration > 0:
                if any(s['end_ms'] > round(duration * 1000) + 1000 for s in segments):
                    raise AcquisitionError('invalid_timeline', '导入片段的映射时间超过已知视频时长，请修正片段起点或使用本地时间')
            coverage.update(start_ms=min(s['start_ms'] for s in segments), end_ms=max(s['end_ms'] for s in segments),
                            segment_count=len(segments), timeline='local' if timeline == 'local' else 'original',
                            visuals_read=False, externally_verified=False)
            warnings = [dict(segment_id=s['segment_id'], warning=s['alignment_warning'])
                        for s in segments if s.get('alignment_warning')]
            if warnings:
                coverage['alignment_warnings'] = warnings
            source['coverage'] = coverage
            if cancelled():
                return
            atomic_text(run_dir / 'transcript.json', json.dumps(segments, ensure_ascii=False, indent=2))
            originals.append(dict(path=str((run_dir / 'transcript.json').relative_to(directory)),
                                  kind='transcript', original_filename='transcript.json'))
            if source_kind == 'local_asr':
                for checkpoint in (directory / 'asr-cache').glob('asr-*/checkpoint.json'):
                    originals.append(dict(path=str(checkpoint.relative_to(directory)), kind='transcript',
                                          original_filename='asr-checkpoint.json'))
            update(segments=segments, coverage=coverage, source=source, original_assets=originals)
        if not settings.get('base_url') or not settings.get('model'):
            raise AcquisitionError('model_not_configured', '字幕已保留。请先在设置中配置文本模型，然后继续任务')
        identity = {k: settings.get(k) for k in ('base_url', 'model', 'api_mode', 'stream', 'context_window_tokens',
                    'max_output_tokens_limit', 'structured_output', 'structured_output_fallback', 'reasoning_effort')}
        identity['rules'] = [revision('body'), revision('editorial')]
        config_id = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()[:16]
        current = store.get(identifier)
        note = current.get('note') if current.get('note_config_id') == config_id and current.get('note_complete', True) else None
        regenerate = current.get('regenerate_diagrams') or []
        if not note or regenerate:
            progress('organizing', 55, f'根据 {len(segments)} 段来源整理知识与证据')
            generation_options = dict(job['options'], diagrams=regenerate) if regenerate else job['options']

            def generation_progress(event):
                if event.get('stage') == 'body_ready' and not regenerate and isinstance(event.get('note'), dict):
                    partial = event['note']
                    update(note=partial, note_config_id=config_id, note_complete=False,
                           markdown=render_markdown(source, segments, partial, []))
                progress('organizing', min(84, max(55, int(event.get('progress', 0) * 29 + 55))),
                         event.get('message', '整理知识与图示'))

            if regenerate and current.get('note'):
                specs = regenerate_diagrams(current['note'], regenerate, settings, cancelled=cancelled,
                    checkpoint_dir=directory / 'diagram-cache' / current.get('regen_request_id', str(token)),
                    progress=generation_progress)
                note = dict(current['note'])
                prior = [s for s in note.get('diagram_specs', []) if s.get('kind') not in regenerate]
                note['diagram_specs'] = prior + specs
            else:
                note = generate_note(source, segments, generation_options, settings, cancelled=cancelled,
                                     checkpoint_dir=directory / ('notes-cache-' + config_id),
                                     progress=generation_progress)
            from .classification import suggest_topic
            note.setdefault('primary_topic', suggest_topic(note.get('title'), note.get('tags', [])))
            note.setdefault('uses', ['理解原理', '复习巩固'])
            if any(s.get('alignment_warning') for s in segments):
                note.setdefault('limitations', []).append('部分语音转写片段的词级时间对齐存在不确定性，已在来源片段标记；相关术语、重复文字及时间定位需要对照音频复核。')
            asr_ids = {s['segment_id'] for s in segments if s.get('source_kind') == 'local_asr'}
            for section in note.get('sections', []):
                for claim in section.get('claims', []):
                    ids = set(claim.get('segment_ids', []))
                    if asr_ids.intersection(ids):
                        claim['requires_review'] = True
                        claim['review_reason'] = '依据自动语音转写，文字及专业术语尚未人工校对'
                    if any(e.get('time_boundary_review') for e in claim.get('evidence', [])):
                        claim['requires_review'] = True
                        claim['review_reason'] = '引文匹配原转写文本，但模型提供的时间边界不是完整字幕范围；已归一化时间，需对照音频复核'
            if cancelled():
                return
            update(note=note, note_config_id=config_id, note_complete=True)
        progress('rendering', 85, '构建所选图示与可编辑预览')
        run_assets = run_dir / 'assets'
        diagrams = build_diagrams(note, regenerate or job['options'].get('diagrams', []), run_assets)
        if cancelled():
            return
        published_assets = directory / 'assets'
        published_assets.mkdir(parents=True, exist_ok=True)
        for diagram in diagrams:
            for field in ('filename', 'svg_filename', 'png_filename'):
                name = diagram.get(field)
                if not name:
                    continue
                origin = run_assets / name
                if not origin.is_file():
                    continue
                published_name = f'{Path(name).stem}-{token[:8]}{Path(name).suffix}'
                destination = published_assets / published_name
                origin.replace(destination)
                diagram[field] = published_name
        if regenerate:
            old_diagrams = current.get('diagrams', [])
            markdown = replace_diagrams(current['markdown'], old_diagrams, diagrams)
            diagrams = [d for d in old_diagrams if d.get('kind') not in regenerate] + diagrams
            revision = current['revision'] + 1
            atomic_text(directory / 'revisions' / f'{current["revision"]:04d}.md', current['markdown'])
        else:
            markdown = render_markdown(source, segments, note, diagrams)
            revision = current['revision']
        atomic_text(run_dir / '笔记.md', markdown)
        failed = sum(d.get('status') != 'ready' for d in diagrams)
        update(stage='ready', progress=100,
               message='笔记已完成' + (f'；{failed} 张图待重试' if failed else ''),
               status='ready', note=note, markdown=markdown, diagrams=diagrams, error_code=None,
               revision=revision, regenerate_diagrams=[],
               options=dict(current['options'], diagrams=list(dict.fromkeys(current['options'].get('diagrams', []) + regenerate))))
    except Exception as exc:
        if cancelled():
            return
        code = getattr(exc, 'code', 'processing_error')
        # Only application-owned errors expose messages. Raw network/model errors may contain secrets.
        safe_message = getattr(exc, 'message', None)
        if not safe_message:
            safe_message = str(exc) if isinstance(exc, ValueError) and len(str(exc)) < 350 and 'http' not in str(exc) and 'sk-' not in str(exc) else '处理未完成，请检查模型连接或导入材料后重试'
        waiting = code in ('needs_login', 'no_subtitle', 'restricted', 'unavailable', 'model_not_configured', 'empty_transcript', 'invalid_timeline')
        store.update_run(identifier, token, status='waiting_input' if waiting else 'failed', error_code=code,
                         message=safe_message)


def worker_main(workspace: str, shared, stop):
    root = Path(workspace)
    lock_path = root / '.edgenote/worker.lock'
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    lock = lock_path.open('a+b')
    try:
        lock.seek(0)
        if os.name == 'nt':
            import msvcrt
            if not lock_path.stat().st_size:
                lock.write(b'0')
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock.close()
        return
    store = Store(root / '.edgenote')
    store.recover()
    while not stop.is_set():
        parent = multiprocessing.parent_process()
        if parent is not None and not parent.is_alive():
            break
        store.heartbeat()
        job = store.claim()
        if job:
            try:
                current_settings = dict(shared)
            except (EOFError, BrokenPipeError, OSError):
                break
            run_job(root, store, job, current_settings, stopping=stop.is_set)
        else:
            stop.wait(0.5)
    lock.close()


def replace_diagrams(markdown, old_diagrams, new_diagrams):
    """Replace complete graph sections while retaining manually edited prose."""
    for diagram in new_diagrams:
        title = str(diagram.get('title') or diagram['kind']).replace('\n', ' ')
        lines = [f'## {title}', '']
        if diagram.get('status') == 'ready':
            lines += [f'![{title}]({diagram["svg_filename"]})', '']
        else:
            lines += [f'图示待补充：{diagram.get("error") or "生成失败"}', '']
        if diagram.get('source'):
            lines += [f'[可编辑源码]({diagram["filename"]})', '', '```mermaid', diagram['source'].rstrip(), '```', '']
        if diagram.get('kind') in ('structure', 'process'):
            lines += ['教学概念示意；架构与数量仅用于说明，不代表实测布局或性能。', '']
        replacement = '\n'.join(lines) + '\n'
        previous = next((d for d in old_diagrams if d.get('kind') == diagram['kind']), None)
        # An edited note may place a figure inline with a custom caption.
        # Preserve that paragraph and refresh its assets instead of appending
        # a duplicate diagram after the transcript.
        if previous and not re.search(r'^## ' + re.escape(str(previous.get('title'))) + r'\s*$', markdown, re.M):
            image_fields = ('svg_filename', 'png_filename')
            if any(previous.get(key) and diagram.get(key) and f']({previous[key]})' in markdown
                   for key in image_fields):
                for key in (*image_fields, 'filename'):
                    if previous.get(key) and diagram.get(key):
                        markdown = markdown.replace(f']({previous[key]})', f']({diagram[key]})')
                continue
        pattern = r'^## ' + re.escape(str(previous.get('title'))) + r'\s*\n[\s\S]*?(?=^## |\Z)' if previous else None
        if pattern and re.search(pattern, markdown, re.M):
            markdown = re.sub(pattern, lambda _m: replacement, markdown, count=1, flags=re.M)
        else:
            markdown = markdown.rstrip() + '\n\n' + replacement
    return markdown
