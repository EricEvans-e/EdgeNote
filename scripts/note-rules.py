"""Package the actual prompts and run the portable F example without any model calls."""
import argparse
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps/server'))
from edgenote import notes
from edgenote.acquisition import parse_subtitles
from edgenote.diagrams import build_diagrams
from edgenote.note_contract import INSTRUCTIONS, VERSION, revision, stage_contract
from edgenote.notes_schema import validate_structured_output
from edgenote.notes_support import validate_note, validate_segments

WORKFLOW = ROOT / 'docs/workflow'
GRAPHS = ('mindmap', 'structure', 'process')


def trials():
    text = (WORKFLOW / 'model-trials.md').read_text('utf-8')
    cases = {}
    for name, cues in re.findall(r'文件名\*\*[：:\s]*\x60([a-z0-9-]+\.txt)\x60\s+\x60{3}text\n(.*?)\n\x60{3}', text, re.S):
        segments = parse_subtitles(cues, name)
        validate_segments(segments)
        cases[name[0]] = (name, cues + '\n', segments)
    if set(cases) != set('abcdef'):
        raise ValueError('试跑集应包含 A–F 六份可导入字幕')
    return cases


def check_outline(sections):
    """Review trial titles without making a style issue discard a live note."""
    seen = set()
    for index, section in enumerate(sections):
        parts = [part.strip() for part in section['heading'].split('｜')]
        topic = re.sub(r'^(?:\d{2}　|\d{2}\s+·\s+)', '', parts[0]).strip()
        location = f'sections[{index}].heading'
        if not topic or len(parts) > 2 or not all(parts) or re.search(r'[?？\r\n]', topic):
            raise ValueError(f'{location} 请写知识点名称，问题放在全角竖线「｜」之后')
        key = re.sub(r'\s+', '', topic).casefold()
        if key in seen:
            raise ValueError(f'{location} 导航短名重复，请加上区分对象、条件或机制')
        seen.add(key)
    print(f'阅读导航：{len(seen)} 个独立短名；术语及语义另行核对。')


def check(segments, folder, graphs):
    """Check raw provider content, before EdgeNote adds provenance metadata."""
    def load(stage):
        data = json.loads((folder / (stage + '.json')).read_text('utf-8-sig'))
        return validate_structured_output(data, stage)
    body = load('body')
    validate_note(body, validate_segments(segments))
    notes.validate_generated_body(body)
    check_outline(body['sections'])
    for kind in graphs:
        response = load(kind)
        catalog = notes._diagram_input(body, 36000, kind)
        requested = sum(len(spec.get('experiments', [])) for spec in response['diagram_specs'])
        notes.validate_generated_diagram(response, kind, catalog)
        if requested:
            accepted = sum(len(spec.get('experiments', [])) for spec in response['diagram_specs'])
            print(f'可复算实验：{accepted}/{requested}。')
            if accepted != requested:
                raise ValueError('试跑实验有降级：请复核运算类型、来源输入、参数顺序及期望值。')
        body['diagram_specs'].extend(response['diagram_specs'])
    print('通过本地结构与引用校验', len(segments), '段，', len(graphs), '图。语义与数值另按试跑集复核。')
    return body


def package(path, cases):
    # Explicit file list only. Never include workspace jobs, settings or trial answers in prompts.
    def encode(obj):
        return json.dumps(obj, ensure_ascii=False, indent=2) + '\n'
    path.parent.mkdir(exist_ok=True, parents=True)
    with ZipFile(path, 'w', compression=ZIP_DEFLATED) as archive:
        for name in ('model-independent-note-standard.md', 'knowledge-note-layout.md', 'visual-learning-plan.md',
                     'workflow/model-trials.md', 'workflow/model-playbook.md', 'workflow/motion-playbook.md'):
            archive.write(ROOT / 'docs' / name, 'docs/' + name)
        for stage in INSTRUCTIONS:
            archive.writestr('contracts/' + stage + '.json', encode(stage_contract(stage)))
        for name, cues, segments in cases.values():
            archive.writestr('inputs/' + name, cues)
            archive.writestr('inputs/' + name.replace('.txt', '.json'), encode({
                'source': {'title': name, 'timeline': 'local'}, 'segments': segments}))
        for stage in ('body', *GRAPHS):
            name = stage + '.json'
            archive.write(WORKFLOW / 'example' / name, 'docs/workflow/example/' + name)
        archive.writestr('versions.json', encode({'version': VERSION,
                          'stages': {s: revision(s) for s in INSTRUCTIONS}}))
        archive.writestr('README.md', '# EdgeNote ' + VERSION + '\n\n从 [跨模型执行手册](docs/workflow/model-playbook.md) 开始。'
                         ' contracts/ 为运行时指令和 Schema，inputs/ 为合成测试输入。'
                         '复核时再打开 docs/workflow/model-trials.md 和 example/。运行脚本需要项目源码。\n')
    print(path)


def preview(path, segments, body):
    from edgenote.reader import render_html
    source = dict(title=body['title'], author='EdgeNote · 合成教学材料', timeline='local')
    with TemporaryDirectory() as temp:
        workspace = Path(temp)
        identifier = 'f' * 32
        assets = workspace / '.edgenote/jobs' / identifier / 'assets'
        diagrams = build_diagrams(body, GRAPHS, assets)
        for diagram in diagrams:
            if diagram['status'] != 'ready':
                raise ValueError(diagram['error'])
        job = dict(id=identifier, status='ready', revision=1, manual_edited=False, body_edited=False,
                   title=body['title'], source=source, segments=segments, note=body, diagrams=diagrams,
                   options=dict(diagrams=list(GRAPHS)), markdown=notes.render_markdown(source, segments, body, diagrams))
        result = render_html(workspace, job)
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(result, 'utf-8')
        print(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', type=Path, help='导出当前版本规则包')
    parser.add_argument('--html', type=Path, help='用已构建的阅读器离线渲染试例')
    parser.add_argument('--responses', type=Path, help='候选模型的原始正文与图示 JSON 文件夹')
    parser.add_argument('--case', choices=list('abcdef'), default='f')
    parser.add_argument('--graphs', nargs='*', choices=GRAPHS, default=list(GRAPHS))
    args = parser.parse_args()
    if not args.responses and args.case != 'f':
        parser.error('除内置 F 示例之外，请提供对应的 --responses 目录')
    cases = trials()
    segments = cases[args.case][2]
    graphs = list(dict.fromkeys(args.graphs))
    if args.html and set(graphs) != set(GRAPHS):
        parser.error('完整 HTML 预览需要三张图')
    body = check(segments, args.responses or WORKFLOW / 'example', graphs)
    if args.zip:
        if args.responses or set(graphs) != set(GRAPHS):
            check(cases['f'][2], WORKFLOW / 'example', GRAPHS)
        package(args.zip, cases)
    if args.html:
        preview(args.html, segments, body)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, notes.NoteGenerationError) as error:
        sys.exit(str(error))
