import pytest

from edgenote.experiments import verified_experiments
from edgenote.artifacts import manifest


@pytest.mark.parametrize('op,inputs,expected,claim', [
    ('rope_shift.v1', ['0','1','2','3'], '1', 'RoPE 两组位置为 (0,1)、(2,3)。'),
    ('kv_groups.v1', ['8','2'], '0.25', 'GQA 的 8 个查询头共享 2 组 KV。'),
    ('gated_width.v1', ['2','3','4'], '2.66666667', 'SwiGLU 由 2 块变成 3 块，原宽度为 4 倍。'),
])
def test_motion_export_and_edit_guards(op, inputs, expected, claim):
    lab = dict(op=op, inputs=inputs, expected=expected, claim_id='c1')
    sections = [dict(heading='例子', claims=[dict(claim_id='c1', text=claim, kind='explanation', segment_ids=['s1'])])]
    labs = [dict(lab, expected='77'), dict(lab, claim_id='missing'), lab]
    assert verified_experiments(labs, sections) == [lab]
    job = dict(note=dict(sections=sections, diagram_specs=[dict(kind='process', experiments=labs)]),
               diagrams=[dict(kind='process')])
    assert manifest(job)['reading_note']['diagram_specs'][0]['experiments'] == [lab]
    job['diagrams'][0]['manual_edited'] = True
    assert not manifest(job)['reading_note']['diagram_specs']
    job['body_edited'] = True
    assert 'reading_note' not in manifest(job)


@pytest.mark.parametrize('op,values,expected', [
    ('rope_shift.v1', ['0','1','2','4'], '1'),
    ('kv_groups.v1', ['8','3'], '0.375'),
    ('kv_groups.v1', ['8','0'], '0'),
    ('gated_width.v1', ['2','3','4'], '2.67'),
])
def test_no_unjustified_interpolation(op,values,expected):
    claim = dict(claim_id='c1', text='RoPE GQA SwiGLU '+', '.join(values), kind='inference', segment_ids=['s1'])
    lab = dict(op=op, inputs=values, expected=expected, claim_id='c1')
    assert verified_experiments([lab], [dict(claims=[claim])]) == []
