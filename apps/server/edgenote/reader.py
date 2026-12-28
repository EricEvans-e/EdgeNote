"""Portable HTML includes only note data, verified visuals and the reader bundle."""
import base64
import html
import json
from pathlib import Path

from fastapi import HTTPException

from .artifacts import _child, job_dir, manifest, public_assets
from .library import IMAGE, read_entry


def render_html(root, job):
    dist = Path(__file__).resolve().parents[2] / 'web/dist/reader'
    if not (dist / 'reader.js').is_file() or not (dist / 'reader.css').is_file():
        raise HTTPException(503, '离线阅读器尚未构建，请在 apps/web 运行 npm run build')
    snapshot = manifest(job)
    item = {k: snapshot.get(k) for k in ('id', 'title', 'revision', 'manual_edited', 'created_at', 'options', 'diagrams')}
    item.update(markdown=job['markdown'], source={k: snapshot['source'].get(k) for k in
                ('title', 'author', 'url', 'page', 'bvid', 'duration_seconds', 'source_published_at')},
                segments=[{k: s[k] for k in ('segment_id', 'text', 'start_ms', 'end_ms',
                           'timeline_id', 'mapped_to_original', 'source_kind') if k in s} for s in snapshot['segments']],
                note=snapshot.get('reading_note'), body_edited=snapshot.get('body_edited'),
                status='ready', original_assets=[], read_only=True)
    if job['id'].startswith('library-'):
        _, files, original_paths = read_entry(root, job['id'])
    else:
        files = dict(public_assets(root, job))
        directory = job_dir(root, job['id'])
        original_paths = [None] * len(job.get('original_assets', []))
        for i, record in enumerate(job.get('original_assets', [])):
            if record.get('markdown_path') and Path(record['path']).suffix.lower() in IMAGE - {'.svg'}:
                original_paths[i] = _child(directory, record['path'])
    images = {}
    for i, path in enumerate(original_paths):
        if not path or path.suffix.lower() not in IMAGE:
            continue
        alias = job['original_assets'][i].get('markdown_path')
        if alias and alias in job['markdown']:
            item['original_assets'].append(dict(markdown_path=alias, path=path.name))
            files[alias] = path
    types = {'.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
             '.png': 'image/png', '.webp': 'image/webp', '.mmd': 'text/plain'}
    for name, path in files.items():
        if name not in job['markdown'] and path.suffix != '.mmd':
            continue
        if not path.is_file():
            raise HTTPException(409, '部分图片资源已缺失，请检查后重试')
        mime = types[path.suffix.lower()]
        images[name] = 'data:' + mime + ';base64,' + base64.b64encode(path.read_bytes()).decode()
    payload = json.dumps(dict(job=item, images=images), ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    js = (dist / 'reader.js').read_text('utf8').replace('</script', r'<\/script')
    css = (dist / 'reader.css').read_text('utf8')
    return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
<title>{html.escape(job['title'])} · EdgeNote</title><style>{css}</style></head>
<body><div id="root"></div><noscript>请启用 JavaScript 查看这份离线交互笔记。</noscript>
<script type="application/json" id="reading-data">{payload}</script><script>{js}</script></body></html>"""
