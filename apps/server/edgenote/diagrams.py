"""Structured Mermaid diagrams; editable source and SVG always share one input.

Only a deliberately small Mermaid grammar is accepted for manual edits. Renderer
security settings are a second boundary, never a substitute for this validation.
"""
from pathlib import Path
import re
import subprocess
import uuid
import xml.etree.ElementTree as ET


class DiagramError(RuntimeError):
    pass


KINDS = {'mindmap': '思维导图', 'structure': '内部结构图', 'process': '工作过程图'}
_ID = r'[A-Za-z][A-Za-z0-9_]{0,63}'
_GENERIC_RELATIONS = {'关联', '相关', '连接', '下一步', '步骤', '过程'}
_SHAPES = {'process', 'decision', 'start_end', 'end'}
_TEACHING_NOTICE = '%% 教学概念示意：结构与数量仅作说明，不代表实测布局或性能。'
_LABEL = r'[^"<>\r\n`]{1,500}'


def _label(value):
    if not isinstance(value, str) or not value.strip():
        raise DiagramError('图示标签必须是非空文字')
    if len(value) > 500:
        raise DiagramError('单个图示标签过长，请拆分内容')
    return ''.join({'&': '#38;', '"': '#34;', '<': '#60;', '>': '#62;', '|': '#124;', '`': '#96;', '\n': ' ', '\r': ' '}.get(c, c) for c in value.strip())


def _graph_label(value, field, limit):
    label = _label(value)
    if len(value.strip()) > limit:
        raise DiagramError(f'{field} 过长，请缩短标签并把解释放在正文或步骤说明中')
    return label


def _diagram_source(spec, kind):
    nodes = spec.get('nodes')
    edges = spec.get('edges')
    node_limit = {'mindmap': 40, 'structure': 16, 'process': 16}[kind]
    edge_limit = {'mindmap': 39, 'structure': 32, 'process': 32}[kind]
    if not isinstance(nodes, list) or not 2 <= len(nodes) <= node_limit:
        raise DiagramError(f'{KINDS[kind]}需要 2—{node_limit} 个简洁节点；内容过密时按主题拆开')
    if not isinstance(edges, list) or not edges or len(edges) > edge_limit:
        raise DiagramError('图示需要有效关系连线')
    labels, shapes = {}, {}
    for item in nodes:
        if not isinstance(item, dict) or not re.fullmatch(_ID, str(item.get('id', ''))):
            raise DiagramError('图示节点 ID 格式无效')
        if item['id'] in labels:
            raise DiagramError('图示节点 ID 重复')
        labels[item['id']] = _graph_label(item.get('label'), '节点标签', 80)
        shape = item.get('shape', 'process')
        if shape not in _SHAPES:
            raise DiagramError('节点 shape 必须是 process、decision、start_end 或 end')
        shapes[item['id']] = shape
    cleaned_edges = []
    for edge in edges:
        if not isinstance(edge, dict) or edge.get('from') not in labels or edge.get('to') not in labels:
            raise DiagramError('图示连线引用了不存在的节点')
        if edge['from'] == edge['to']:
            raise DiagramError('图示不接受自指连线')
        cleaned_edges.append((edge['from'], edge['to'], _graph_label(edge.get('label', '关联'), '关系标签', 70)))

    if kind == 'mindmap':
        children = {key: [] for key in labels}
        parents = {}
        for start, end, _ in cleaned_edges:
            if end in parents:
                raise DiagramError('思维导图必须有清楚的树状层级，每个分支只有一个父节点')
            parents[end] = start
            children[start].append(end)
        roots = [key for key in labels if key not in parents]
        if len(roots) != 1:
            raise DiagramError('思维导图需要一个中心主题并覆盖全部节点')
        lines = ['mindmap']
        seen = set()
        def visit(node, depth):
            if node in seen or depth > 8:
                raise DiagramError('思维导图存在循环或层级过深')
            seen.add(node)
            shape = f'n_{node}(("{labels[node]}"))' if depth == 1 else f'n_{node}["{labels[node]}"]'
            lines.append('  ' * depth + shape)
            for child in children[node]:
                visit(child, depth + 1)
        visit(roots[0], 1)
        if len(seen) != len(labels):
            raise DiagramError('思维导图存在未连接的分支')
        return '\n'.join(lines) + '\n'

    outgoing = {}
    for start, _end, relation in cleaned_edges:
        outgoing.setdefault(start, []).append(relation)
    if kind in ('structure', 'process'):
        if any(relation.strip().casefold() in _GENERIC_RELATIONS for _, _, relation in cleaned_edges):
            raise DiagramError('结构/流程图关系标签必须说明真实的数据、控制、依赖或条件关系')
        for source, relations in outgoing.items():
            if len(relations) > 1 and shapes[source] == 'decision':
                normalized = [relation.strip().casefold() for relation in relations]
                if len(set(normalized)) != len(normalized):
                    raise DiagramError('分支出边必须标注不同且明确的条件或结果')
    lines = ['flowchart TD', _TEACHING_NOTICE]
    def declaration(node_id):
        label, shape = labels[node_id], shapes[node_id]
        if shape == 'decision':
            return f'  n_{node_id}{{"{label}"}}'
        if shape in ('start_end', 'end'):
            return f'  n_{node_id}(["{label}"])'
        return f'  n_{node_id}["{label}"]'
    groups = spec.get('groups', [])
    if kind == 'structure' and not groups:
        raise DiagramError('内部结构图需要 groups 表达单元内部层级，不能仅排列模块卡片')
    grouped = set()
    group_ids = set()
    for group in groups:
        if not isinstance(group, dict) or not re.fullmatch(_ID, str(group.get('id', ''))):
            raise DiagramError('内部结构分组 ID 格式无效')
        if group['id'] in group_ids:
            raise DiagramError('内部结构分组 ID 重复')
        group_ids.add(group['id'])
        ids = group.get('node_ids', [])
        if (not isinstance(ids, list) or len(ids) < 2 or any(i not in labels or i in grouped for i in ids)
                or len(set(ids)) != len(ids)):
            raise DiagramError('内部结构分组必须包含至少两个不同的有效单元')
        if not any(a in ids and b in ids for a, b, _ in cleaned_edges):
            raise DiagramError('内部结构分组必须表现单元之间的内部关系')
        grouped.update(ids)
        lines.append(f'  subgraph g_{group["id"]}["{_graph_label(group.get("label"), "分组标签", 80)}"]')
        lines.extend(declaration(i) for i in ids)
        lines.append('  end')
    lines.extend(declaration(i) for i in labels if i not in grouped)
    lines.extend(f'  n_{a} -->|"{label}"| n_{b}' for a, b, label in cleaned_edges)
    if kind == 'process':
        steps = spec.get('steps')
        if not isinstance(steps, list) or not 2 <= len(steps) <= 15 or not spec.get('example'):
            raise DiagramError('工作过程图需要具体例子与至少两个数据变化步骤')
        # Preserve the example values beside real graph steps without drawing
        # extra boxes that repeat the nodes and their labeled relationships.
        lines.append(f'%% 示例说明：{_label(spec["example"])}')
        for i, step in enumerate(steps):
            if not isinstance(step, dict) or step.get('node_id') not in labels:
                raise DiagramError('工作步骤必须定位到结构中的有效节点')
            action, data = _label(step.get('action')), _label(step.get('data'))
            lines.append(f'%% 演算步骤 {i + 1}·{labels[step["node_id"]]}·{action}·数据：{data}')
    return '\n'.join(lines) + '\n'


def validate_mermaid(source):
    """Validate the full allowlisted grammar before invoking any browser."""
    if not isinstance(source, str) or not source.strip():
        raise DiagramError('此图尚无可渲染的 Mermaid 源码；请重新加工补充图示，或先填写源码后保存。重试渲染不会自动补造内容。')
    if len(source) > 70000:
        raise DiagramError('Mermaid 内容过长')
    if any(char in source for char in ('<', '>', '`', '\x00')):
        # '>' is permitted only as part of the exact arrow token below.
        residue = source.replace('-->', '')
        if any(char in residue for char in ('<', '>', '`', '\x00')):
            raise DiagramError('图示含不允许的 HTML、脚本或语法')
    lines = [line.rstrip() for line in source.splitlines() if line.strip()]
    if len(lines) > 500 or lines[0].strip() not in ('mindmap', 'flowchart TD', 'flowchart LR'):
        raise DiagramError('仅支持受限的 mindmap / flowchart TD / flowchart LR 语法')
    if lines[0].strip() == 'mindmap':
        previous = 0
        for i, line in enumerate(lines[1:]):
            indent = len(line) - len(line.lstrip(' '))
            content = line.strip()
            safe_shape = re.fullmatch(rf'{_ID}(?:\["{_LABEL}"\]|\(\("{_LABEL}"\)\)|\(\([^\[\](){{}}"<>`]+\)\))', content)
            safe_plain = re.fullmatch(r'[^\[\](){}<>"`:%;=|]{1,500}', content)
            if indent < 2 or indent % 2 or (i == 0 and indent != 2) or indent > previous + 2 or not (safe_shape or safe_plain):
                raise DiagramError('思维导图语法超出安全白名单')
            if re.match(r'(?i)^(?:click|style|class|classDef|linkStyle|script|init|subgraph|end)\b', content):
                raise DiagramError('思维导图不允许脚本或样式指令')
            previous = indent
        if len(lines) < 2:
            raise DiagramError('思维导图缺少中心主题')
        return source
    declared, group_ids, references, shapes = set(), set(), [], {}
    open_group = False
    for line in lines[1:]:
        content = line.strip()
        if re.fullmatch(r'%% (?:示例说明：.{1,500}|演算步骤 \d+·.{1,1200})', content):
            continue
        if content == _TEACHING_NOTICE:
            continue
        if match := re.fullmatch(rf'({_ID})\["({_LABEL})"\]', content):
            if match[1] in declared:
                raise DiagramError('节点 ID 重复')
            declared.add(match[1])
            shapes[match[1]] = 'process'
        elif match := re.fullmatch(rf'({_ID}){{"({_LABEL})"}}', content):
            if match[1] in declared:
                raise DiagramError('节点 ID 重复')
            declared.add(match[1])
            shapes[match[1]] = 'decision'
        elif match := re.fullmatch(rf'({_ID})\(\["({_LABEL})"\]\)', content):
            if match[1] in declared:
                raise DiagramError('节点 ID 重复')
            declared.add(match[1])
            shapes[match[1]] = 'start_end'
        elif match := re.fullmatch(rf'subgraph ({_ID})\["({_LABEL})"\]', content):
            if open_group or match[1] in group_ids:
                raise DiagramError('结构分组层级或 ID 无效')
            group_ids.add(match[1])
            open_group = True
        elif content == 'end' and open_group:
            open_group = False
        elif match := re.fullmatch(rf'({_ID}) -->(?:\|"({_LABEL})"\|)? ({_ID})', content):
            references.append((match[1], match[2] or '', match[3]))
        else:
            raise DiagramError('图示语法超出安全白名单；不支持脚本、交互、样式或内联声明')
    if open_group or not declared or any(a not in declared or b not in declared for a, _relation, b in references):
        raise DiagramError('图示分组未闭合，或连线引用未声明节点')
    outgoing = {}
    for start, relation, _end in references:
        if not relation or relation.strip().casefold() in _GENERIC_RELATIONS:
            raise DiagramError('流程图关系标签必须说明真实逻辑，不能只写“关联/下一步”')
        outgoing.setdefault(start, []).append(relation.strip().casefold())
    for source_id, relations in outgoing.items():
        if len(relations) > 1 and shapes.get(source_id) == 'decision':
            if len(set(relations)) != len(relations):
                raise DiagramError('分支出边必须标注不同且明确的条件或结果')
    return source


def build_diagrams(note, kinds, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    specs = note.get('diagram_specs', [])
    result = []
    for kind in dict.fromkeys(kinds):
        if kind not in KINDS:
            continue
        item = dict(id=kind, kind=kind, title=KINDS[kind], source='', filename=f'{kind}.mmd', svg_filename=None, status='failed', error=None)
        try:
            spec = next((s for s in specs if isinstance(s, dict) and s.get('kind') == kind), None)
            if spec is None:
                raise DiagramError('模型未提供此类型的内容图示，请重新加工或补充来源')
            if spec.get('status') == 'failed':
                raise DiagramError(spec.get('error') or '此图结构生成失败，可单独重新生成')
            item['title'] = str(spec.get('title') or KINDS[kind])
            item['source'] = _diagram_source(spec, kind)
            validate_mermaid(item['source'])
            (out_dir / item['filename']).write_text(item['source'], encoding='utf-8')
            svg_path = out_dir / f'{kind}.svg'
            render_diagram(item['source'], svg_path)
            if not svg_path.is_file():
                raise DiagramError('渲染器未生成 SVG 文件')
            item.update(svg_filename=svg_path.name, status='ready')
            png_path = svg_path.with_suffix('.png')
            if png_path.is_file():
                item['png_filename'] = png_path.name
        except Exception as exc:
            item['error'] = str(exc)[:700] or '图示处理失败'
        result.append(item)
    return result


def render_diagram(source, out_path):
    validate_mermaid(source)
    out_path = Path(out_path)
    if out_path.suffix.lower() != '.svg':
        raise DiagramError('图示预览输出必须为 SVG')
    out_path.parent.mkdir(parents=True, exist_ok=True)
    input_path = out_path.with_suffix('.mmd')
    nonce = uuid.uuid4().hex
    # Keep the real extensions: render-diagram.mjs validates `.svg` explicitly.
    temporary_mmd = input_path.with_name(f'.{input_path.stem}.{nonce}.mmd')
    temporary_svg = out_path.with_name(f'.{out_path.stem}.{nonce}.svg')
    temporary_png = temporary_svg.with_suffix('.png')
    temporary_mmd.write_text(source, encoding='utf-8')
    temporary_svg.unlink(missing_ok=True)
    script = Path(__file__).resolve().parents[2] / 'web' / 'scripts' / 'render-diagram.mjs'
    try:
        try:
            process = subprocess.run(['node', str(script), str(temporary_mmd), str(temporary_svg)], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=45, check=False)
        except subprocess.TimeoutExpired as exc:
            raise DiagramError('图示渲染超时（45 秒），可单独重试') from exc
        except OSError as exc:
            raise DiagramError('无法启动图示渲染器，请检查 Node 与前端依赖安装') from exc
        if process.returncode != 0:
            raise DiagramError('SVG 渲染失败：' + (process.stderr or process.stdout or '渲染器返回错误').strip()[-700:])
        if not temporary_svg.is_file() or temporary_svg.stat().st_size > 8_000_000:
            raise DiagramError('渲染器未生成有效 SVG 文件或文件过大')
        try:
            root = ET.fromstring(temporary_svg.read_text('utf-8'))
        except (ET.ParseError, UnicodeError) as exc:
            raise DiagramError('渲染结果不是有效 SVG') from exc
        if root.tag not in ('svg', '{http://www.w3.org/2000/svg}svg'):
            raise DiagramError('渲染结果不是 SVG')
        for node in root.iter():
            if node.tag.rsplit('}', 1)[-1].lower() in ('script', 'foreignobject', 'iframe'):
                raise DiagramError('SVG 含不允许的可执行或外部内容')
            if any(key.lower().rsplit('}', 1)[-1].startswith('on') or key.lower().rsplit('}', 1)[-1] == 'href' and not str(value).startswith('#') for key, value in node.attrib.items()):
                raise DiagramError('SVG 含不允许的交互或外部链接')
        # Install source and preview only after both have passed validation. A
        # failed edit therefore cannot destroy a previous good preview.
        temporary_mmd.replace(input_path)
        temporary_svg.replace(out_path)
        if temporary_png.is_file():
            temporary_png.replace(out_path.with_suffix('.png'))
    finally:
        # Keep no temporary source or SVG after either success or failure.
        temporary_mmd.unlink(missing_ok=True)
        temporary_svg.unlink(missing_ok=True)
        temporary_png.unlink(missing_ok=True)
