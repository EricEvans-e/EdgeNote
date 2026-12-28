"""Read-only views over archived notes. The Markdown on disk stays authoritative."""
from hashlib import sha256
import json
from pathlib import Path
import re

from fastapi import HTTPException
from .artifacts import _child

CASES = {'20261117-CPU-GPU-NPU': 'library-cpu',
         '20261125-FlashAttention-显存与速度优化机制': 'library-flash'}
IMAGE = {'.svg', '.png', '.jpg', '.jpeg', '.webp'}


def entries(root):
    folder = _child(root, '笔记')
    if not folder.is_dir():
        return
    for path in sorted(folder.iterdir(), reverse=True):
        if path.name.startswith('.'):
            continue
        try:
            md = _child(root, path.relative_to(root) / '笔记.md')
            if not md.is_file():
                continue
            body = md.read_bytes().decode('utf-8-sig').replace('\r\r\n', '\n').replace('\r\n', '\n')
        except (ValueError, OSError):
            continue
        identity = CASES.get(path.name, 'library-' + sha256(path.name.encode()).hexdigest()[:24])
        yield identity, path, body


def field(body, name):
    match = re.search(r'^' + name + r':[ \t]*(.*)$', body[:3000], re.M)
    return match[1].strip(' "\t') if match else ''


def catalog(root, query=''):
    for identity, folder, body in entries(root):
        text = re.sub(r'^\s*---\n.*?\n---\n|^' + r'```mermaid.*?^```', '', body, flags=re.S | re.M)
        text = text.split('\n## 字幕定位\n')[0]
        start = text.lower().find(query.lower())
        if query and start == -1 and query.lower() not in body.lower():
            continue
        if not query:
            lead = re.search(r'^(?:## 核心结论|> \*\*先看结论\*\*)[ \t]*\n+([^\n]+)', text, re.M)
            if lead:
                text = lead[1]
        summary = re.sub(r'\[([^\]]+)\]\([^)]+\)|[#>*`]', '', text[max(0, start - 28):])
        yield dict(id=identity, title=field(body, 'title') or folder.name, author=field(body, 'author'),
                   date=field(body, 'collected_at'), excerpt=' '.join(summary.split())[:110])


def read_entry(root, entry):
    for identity, folder, body in entries(root):
        if entry != identity:
            continue
        raw = _child(root, '原始资料/' + folder.name)
        manifest = _child(folder, 'manifest.json')
        data = json.loads(manifest.read_text('utf8')) if manifest.is_file() else {}
        source = data.get('source') or dict(title=field(body, 'title'), author=field(body, 'author'),
                                           source_published_at=field(body, 'source_published_at'))
        segments = data.get('segments', [])
        if identity == 'library-cpu':
            from .acquisition import parse_subtitles
            subtitle = _child(raw, '字幕-ai-zh.json')
            if subtitle.is_file():
                segments = parse_subtitles(subtitle.read_bytes(), subtitle.name)
                for segment in segments:
                    segment.update(timeline_id='original', mapped_to_original=True, source_kind='platform_subtitle')
            source.update(url='https://www.bilibili.com/video/BV1wbcdeWENh', bvid='BV1wbcdeWENh', page=1,
                          duration_seconds=458, coverage=dict(visuals_read=True))
        diagrams, assets, originals = [], {}, []
        recorded = {d.get('filename'): d for d in data.get('diagrams', [])}
        for path in sorted(folder.glob('*.mmd'), key=lambda p: (p.stem != '思维导图', p.name)):
            path = _child(folder, path.name)
            syntax = path.read_text('utf8')
            spec = recorded.get(path.name, {})
            kind = spec.get('kind') or ('mindmap' if syntax.strip().startswith('mindmap') else 'process')
            assets[path.name] = path
            for suffix in ('.svg', '.png'):
                image = _child(folder, path.stem + suffix)
                if image.is_file():
                    assets[image.name] = image
            svg = path.stem + '.svg'
            png = path.stem + '.png'
            diagrams.append(dict(id=spec.get('id') or path.stem, kind=kind, filename=path.name, source=syntax,
                                 title=spec.get('title') or path.stem, status='ready' if svg in assets else 'failed',
                                 svg_filename=svg if svg in assets else None, png_filename=png if png in assets else None))
        prefix = '../../原始资料/' + folder.name + '/'
        paths = []
        for image_path in dict.fromkeys(re.findall(r'!?\[[^\]\n]*\]\(<?([^>\n)]+)>?\)', body)):
            if not image_path.startswith(prefix):
                continue
            relative = image_path[len(prefix):]
            if Path(relative).suffix.lower() not in (IMAGE - {'.svg'}) | {'.txt', '.md', '.srt', '.vtt'}:
                continue
            try:
                path = _child(raw, relative)
            except ValueError:
                continue
            if path.is_file():
                paths.append(path)
                originals.append(dict(path=path.name, original_filename=path.name, markdown_path=image_path))
        title = field(body, 'title') or folder.name
        item = dict(id=identity, title=title, source=source, status='ready', stage='ready', progress=100,
                    message='知识库 · 只读归档', read_only=True, revision=data.get('revision', 1),
                    manual_edited=data.get('manual_edited', False), body_edited=data.get('body_edited', data.get('manual_edited', False)),
                    markdown=body, segments=segments, diagrams=diagrams, original_assets=originals,
                    created_at=field(body, 'collected_at'), updated_at=field(body, 'updated_at'),
                    options=data.get('options', {}), note=data.get('reading_note') or dict(title=title))
        return item, assets, paths
    raise HTTPException(404, '未找到已归档的笔记')
