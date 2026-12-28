import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps' / 'server'))

from edgenote import diagrams


def spec(kind='mindmap'):
    return {'kind': kind, 'title': '缓存原理', 'nodes': [{'id': 'root', 'label': '缓存'}, {'id': 'a', 'label': '近期数据'}, {'id': 'b', 'label': '减少重复读取'}], 'edges': [{'from': 'root', 'to': 'a', 'label': '保留'}, {'from': 'a', 'to': 'b', 'label': '命中时'}]}


def test_structured_mindmap_has_content_hierarchy_and_editable_source(monkeypatch, tmp_path):
    def render(source, out_path):
        Path(out_path).write_text('<svg xmlns="http://www.w3.org/2000/svg"><text>缓存</text></svg>', encoding='utf-8')
    monkeypatch.setattr(diagrams, 'render_diagram', render)
    result = diagrams.build_diagrams({'diagram_specs': [spec()]}, ['mindmap'], tmp_path)
    assert result[0]['status'] == 'ready'
    assert '近期数据' in result[0]['source']
    assert (tmp_path / result[0]['filename']).read_text('utf-8') == result[0]['source']
    assert (tmp_path / result[0]['svg_filename']).is_file()


def test_graph_renderer_rejects_readability_overflow_by_graph_type():
    from edgenote.notes_schema import schema_for

    large = spec()
    large['nodes'] = [{'id': f'n{index}', 'label': f'节点 {index}'} for index in range(17)]
    large['edges'] = [{'from': f'n{index}', 'to': f'n{index + 1}', 'label': '传入下一个状态'}
                      for index in range(16)]
    with pytest.raises(diagrams.DiagramError, match='2—16'):
        diagrams._diagram_source(dict(large, kind='process', groups=[], example='示例',
                                      steps=[{'node_id': 'n0', 'action': '输入', 'data': '数值 1'},
                                             {'node_id': 'n1', 'action': '处理', 'data': '得到数值 2'}]),
                                 'process')
    assert schema_for('mindmap')['properties']['diagram_specs']['items']['properties']['nodes']['maxItems'] == 40
    assert schema_for('structure')['properties']['diagram_specs']['items']['properties']['nodes']['maxItems'] == 16


def test_structure_requires_nested_internal_detail(monkeypatch, tmp_path):
    result = diagrams.build_diagrams({'diagram_specs': [spec('structure')]}, ['structure'], tmp_path)
    assert result[0]['status'] == 'failed'
    assert '内部' in result[0]['error']


def test_process_requires_concrete_data_changes(monkeypatch, tmp_path):
    result = diagrams.build_diagrams({'diagram_specs': [spec('process')]}, ['process'], tmp_path)
    assert result[0]['status'] == 'failed'
    assert '步骤' in result[0]['error']


def test_process_layout_keeps_mutually_exclusive_branches_without_fake_sequence():
    value = {
        'kind': 'process',
        'title': 'SIMT 条件分支',
        'direction': 'TD',
        'nodes': [
            {'id': 'input', 'label': 'a = 3, 12, 5, 20', 'shape': 'start_end'},
            {'id': 'judge', 'label': '判断 a > 10', 'shape': 'decision'},
            {'id': 'plus5', 'label': '满足：计算 a + 5', 'shape': 'process'},
            {'id': 'plus3', 'label': '不满足：计算 a + 3', 'shape': 'process'},
            {'id': 'result', 'label': '按线程位置合并结果', 'shape': 'end'},
        ],
        'edges': [
            {'from': 'input', 'to': 'judge', 'label': '输入各线程'},
            {'from': 'judge', 'to': 'plus5', 'label': '满足条件：线程 2、4'},
            {'from': 'judge', 'to': 'plus3', 'label': '不满足条件：线程 1、3'},
            {'from': 'plus5', 'to': 'result', 'label': '得到 17、25'},
            {'from': 'plus3', 'to': 'result', 'label': '得到 6、8'},
        ],
        'groups': [],
        'example': '四个示意线程的输入依次为 3、12、5、20，条件为 a > 10。',
        'steps': [
            {'node_id': 'plus3', 'action': '不满足条件的线程', 'data': '3+3=6；5+3=8'},
            {'node_id': 'plus5', 'action': '满足条件的线程', 'data': '12+5=17；20+5=25'},
        ],
    }
    source = diagrams._diagram_source(value, 'process')
    assert source.startswith('flowchart TD\n')
    assert 'n_judge{"判断 a #62; 10"}' in source
    assert 'n_judge -->|"满足条件：线程 2、4"| n_plus5' in source
    assert 'n_judge -->|"不满足条件：线程 1、3"| n_plus3' in source
    assert 'n_plus5 -->|"得到 17、25"| n_result' in source
    assert 'step_1 -->|"下一步"| step_2' not in source
    assert '%% 示例说明：' in source
    assert '%% 演算步骤 1·不满足：计算 a + 3·不满足条件的线程·数据：3+3=6；5+3=8' in source
    assert '示例明细' not in source
    diagrams.validate_mermaid(source)


def test_process_walkthrough_stays_editable_without_adding_duplicate_visual_nodes():
    value = {
        'kind': 'process', 'title': '在线 Softmax 双块演算',
        'nodes': [{'id': 'block_a', 'label': '块 A', 'shape': 'start_end'},
                  {'id': 'merge', 'label': '更新累计统计', 'shape': 'process'},
                  {'id': 'output', 'label': '输出 u / ℓ', 'shape': 'end'}],
        'edges': [{'from': 'block_a', 'to': 'merge', 'label': '逐块计算最大值与分母分子'},
                  {'from': 'merge', 'to': 'output', 'label': '全部键块完成后归一化'}],
        'example': '分数 0、ln 2 和 ln 4、ln 8',
        'steps': [{'node_id': 'block_a', 'action': '初始最大值 m 为 ln 2', 'data': '旧状态 ℓ=1.5，u=3.5'},
                  {'node_id': 'merge', 'action': '新最大值为 ln 8', 'data': '旧状态乘 1/4 后加入新块'}],
    }
    source = diagrams._diagram_source(value, 'process')
    assert '%% 示例说明：' in source
    assert '%% 演算步骤 2·更新累计统计·新最大值为 ln 8·数据：旧状态乘 1/4 后加入新块' in source
    assert '示例明细' not in source
    diagrams.validate_mermaid(source)


def test_process_walkthrough_rejects_extra_mermaid_syntax_in_comments():
    source = 'flowchart TD\n A["输入"]\n B["输出"]\n A -->|"发送数据"| B\n %% click A "https://evil.invalid"\n'
    with pytest.raises(diagrams.DiagramError):
        diagrams.validate_mermaid(source)


def test_flowchart_rejects_generic_labels_for_logic_relations():
    source = 'flowchart TD\n  A["条件"]\n  B["路径 A"]\n  C["路径 B"]\n  A -->|"关联"| B\n  A -->|"关联"| C\n'
    with pytest.raises(diagrams.DiagramError, match='关系标签'):
        diagrams.validate_mermaid(source)


def test_flowchart_accepts_explicit_decision_and_rounded_endpoint_shapes():
    source = 'flowchart LR\n  A(["输入"])\n  B{"满足条件？"}\n  C["路径 A"]\n  A -->|"提交数据"| B\n  B -->|"满足"| C\n'
    diagrams.validate_mermaid(source)


def test_parallel_data_distribution_is_not_forced_into_a_decision():
    source = 'flowchart LR\n  A["共享输入"]\n  B["计算单元一"]\n  C["计算单元二"]\n  A -->|"分发输入"| B\n  A -->|"分发输入"| C\n'
    assert diagrams.validate_mermaid(source) == source


def test_process_parallel_edges_use_vertical_main_flow_layout():
    value = {
        'kind': 'process',
        'title': '条件分支',
        'nodes': [
            {'id': 'start', 'label': '输入', 'shape': 'start_end'},
            {'id': 'judge', 'label': '满足条件？', 'shape': 'decision'},
            {'id': 'yes', 'label': '路径甲', 'shape': 'process'},
            {'id': 'no', 'label': '路径乙', 'shape': 'process'},
            {'id': 'end', 'label': '汇合输出', 'shape': 'end'},
        ],
        'edges': [
            {'from': 'start', 'to': 'judge', 'label': '提交数据'},
            {'from': 'judge', 'to': 'yes', 'label': '满足条件'},
            {'from': 'judge', 'to': 'no', 'label': '不满足条件'},
            {'from': 'yes', 'to': 'end', 'label': '生成甲结果'},
            {'from': 'no', 'to': 'end', 'label': '生成乙结果'},
        ],
        'groups': [], 'example': '输入条件数据',
        'steps': [
            {'node_id': 'yes', 'action': '条件成立', 'data': '生成甲结果'},
            {'node_id': 'no', 'action': '条件不成立', 'data': '生成乙结果'},
        ],
    }
    assert diagrams._diagram_source(value, 'process').startswith('flowchart TD\n')


def test_grouped_decisions_keep_their_shape():
    graph = spec('structure')
    graph['nodes'][1]['shape'] = 'decision'
    graph['groups'] = [{'id': 'core', 'label': '单元内部', 'node_ids': ['a', 'b']}]
    assert 'n_a{"近期数据"}' in diagrams._diagram_source(graph, 'structure')


def test_failure_is_per_diagram_and_keeps_mermaid(monkeypatch, tmp_path):
    monkeypatch.setattr(diagrams, 'render_diagram', lambda *args: (_ for _ in ()).throw(RuntimeError('渲染超时')))
    result = diagrams.build_diagrams({'diagram_specs': [spec()]}, ['mindmap', 'structure'], tmp_path)
    assert len(result) == 2
    assert all(item['status'] == 'failed' for item in result)
    assert (tmp_path / result[0]['filename']).exists()


@pytest.mark.parametrize('source', [
    'flowchart TD\n A[正常]\n click A "https://evil.invalid"',
    '%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n A[正常]',
    'flowchart TD\n A[<script>alert(1)</script>]',
    'flowchart TD\n A[正常]\n style A fill:red',
    'sequenceDiagram\n A->>B: 不允许语法',
    'flowchart TD\n A[正常]\n A --> B[新语法未声明]',
])
def test_editor_source_rejects_non_whitelisted_syntax(source, tmp_path):
    with pytest.raises(diagrams.DiagramError):
        diagrams.render_diagram(source, tmp_path / 'test.svg')


def test_renderer_calls_node_script_with_same_mermaid(monkeypatch, tmp_path):
    source = 'flowchart TD\n  A["缓存"]\n  B["内存"]\n  A -->|"未命中时读取"| B\n'
    calls = []
    def run(command, **kwargs):
        calls.append(command)
        assert Path(command[-2]).read_text('utf-8') == source
        Path(command[-1]).write_text('<svg xmlns="http://www.w3.org/2000/svg"/>', encoding='utf-8')
        return SimpleNamespace(returncode=0, stdout='', stderr='')
    monkeypatch.setattr(diagrams.subprocess, 'run', run)
    diagrams.render_diagram(source, tmp_path / 'test.svg')
    assert calls[0][-3].endswith('render-diagram.mjs')
    assert (tmp_path / 'test.mmd').read_text('utf-8') == source


def test_rendered_svg_must_actually_exist(monkeypatch, tmp_path):
    monkeypatch.setattr(diagrams.subprocess, 'run', lambda *args, **kwargs: SimpleNamespace(returncode=0, stdout='', stderr=''))
    with pytest.raises(diagrams.DiagramError, match='SVG'):
        diagrams.render_diagram('mindmap\n  root((缓存))\n    近期数据\n', tmp_path / 'test.svg')


def test_structure_and_process_emit_explicit_teaching_limits(monkeypatch, tmp_path):
    structure = spec('structure')
    structure['groups'] = [{'id': 'cache', 'label': '缓存内部', 'node_ids': ['a', 'b']}]
    process = spec('process')
    process['example'] = '读取地址 0x10'
    process['steps'] = [{'node_id': 'root', 'action': '输入地址 0x10', 'data': '地址 0x10'}, {'node_id': 'a', 'action': '查找标签', 'data': '命中 → 返回数据 7'}]
    def render(source, path):
        Path(path).write_text('<svg/>', encoding='utf-8')
    monkeypatch.setattr(diagrams, 'render_diagram', render)
    result = diagrams.build_diagrams({'diagram_specs': [structure, process]}, ['structure', 'process'], tmp_path)
    assert all(x['status'] == 'ready' for x in result), [x.get('error') for x in result]
    assert all('教学概念示意' in x['source'] for x in result)
    assert '0x10' in result[1]['source'] and '返回数据 7' in result[1]['source']


def test_failed_edit_preserves_previous_good_svg_and_source(monkeypatch, tmp_path):
    out = tmp_path / 'test.svg'
    original = 'flowchart TD\n  A["原始内容"]\n'
    out.write_text('<svg>原预览</svg>', encoding='utf-8')
    out.with_suffix('.mmd').write_text(original, encoding='utf-8')
    monkeypatch.setattr(diagrams.subprocess, 'run', lambda *args, **kwargs: SimpleNamespace(returncode=1, stdout='', stderr='渲染失败'))
    with pytest.raises(diagrams.DiagramError):
        diagrams.render_diagram('flowchart TD\n  A["编辑内容"]\n', out)
    assert out.read_text('utf-8') == '<svg>原预览</svg>'
    assert out.with_suffix('.mmd').read_text('utf-8') == original
    assert sorted(p.name for p in tmp_path.iterdir()) == ['test.mmd', 'test.svg']


@pytest.mark.parametrize('bad_svg', ['<svg><script>alert(1)</script></svg>', '<svg><foreignObject>HTML</foreignObject></svg>', '<svg><a href="https://evil.invalid"/></svg>'])
def test_unsafe_renderer_output_is_not_installed(monkeypatch, tmp_path, bad_svg):
    def run(command, **kwargs):
        Path(command[-1]).write_text(bad_svg, encoding='utf-8')
        return SimpleNamespace(returncode=0, stdout='', stderr='')
    monkeypatch.setattr(diagrams.subprocess, 'run', run)
    out = tmp_path / 'unsafe.svg'
    with pytest.raises(diagrams.DiagramError):
        diagrams.render_diagram('flowchart TD\n  A["内容"]\n', out)
    assert not out.exists()
    assert list(tmp_path.iterdir()) == []


def test_missing_source_explains_regeneration_is_needed(tmp_path):
    with pytest.raises(diagrams.DiagramError, match='重新加工'):
        diagrams.render_diagram('', tmp_path / 'test.svg')


def test_success_installs_companion_png_and_lists_it_in_diagram(monkeypatch, tmp_path):
    png_bytes = b'\x89PNG\r\n\x1a\nnew-preview'
    def run(command, **kwargs):
        output = Path(command[-1])
        output.write_text('<svg xmlns="http://www.w3.org/2000/svg"/>', encoding='utf-8')
        output.with_suffix('.png').write_bytes(png_bytes)
        return SimpleNamespace(returncode=0, stdout='', stderr='')
    monkeypatch.setattr(diagrams.subprocess, 'run', run)
    result = diagrams.build_diagrams({'diagram_specs': [spec()]}, ['mindmap'], tmp_path)
    assert result[0]['status'] == 'ready'
    assert result[0]['png_filename'] == 'mindmap.png'
    assert (tmp_path / 'mindmap.png').read_bytes() == png_bytes
    assert sorted(p.name for p in tmp_path.iterdir()) == ['mindmap.mmd', 'mindmap.png', 'mindmap.svg']


def test_failed_svg_validation_preserves_existing_png(monkeypatch, tmp_path):
    png = tmp_path / 'test.png'
    png.write_bytes(b'previous-good-preview')
    def run(command, **kwargs):
        output = Path(command[-1])
        output.write_text('<svg><script>unsafe</script></svg>', encoding='utf-8')
        output.with_suffix('.png').write_bytes(b'new-unverified-preview')
        return SimpleNamespace(returncode=0, stdout='', stderr='')
    monkeypatch.setattr(diagrams.subprocess, 'run', run)
    with pytest.raises(diagrams.DiagramError):
        diagrams.render_diagram('flowchart TD\n  A["内容"]\n', tmp_path / 'test.svg')
    assert png.read_bytes() == b'previous-good-preview'
    assert sorted(p.name for p in tmp_path.iterdir()) == ['test.png']
