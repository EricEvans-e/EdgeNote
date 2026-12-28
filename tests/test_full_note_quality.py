import re

from edgenote.notes import _assemble_body


def _fragment(index):
    return {
        'title': '完整视频', 'summary': f'第{index}批的实质知识',
        'sections': [
            {'heading':'原理','kind':'mechanism','claims':[{'claim_id':'c1','text':'解释', 'kind':'explanation','segment_ids':[],'evidence':[]}]},
            {'heading':'例子','kind':'example','claims':[{'claim_id':'c2','text':'例子', 'kind':'analogy','segment_ids':[],'evidence':[]}]},
        ],
        'questions':[{'question':'为什么','answer':'解释','segment_ids':[]},{'question':'怎么用','answer':'应用','segment_ids':[]}],
        'limitations':[f'本笔记仅依据第{index}/7批字幕展开。尚未解释后续材料。', '没有外部核查性能数字。'],
        'tags':['知识'], 'diagram_specs':[],
    }


def test_full_note_global_limitations_do_not_claim_only_one_batch():
    note=_assemble_body([_fragment(i) for i in range(1,8)], [[{}]]*7, {'title':'完整视频'})
    assert not any(re.search(r'本笔记.*第\s*\d+\s*/\s*\d+\s*批|尚未解释后续', x) for x in note['limitations'])
    local=[x for s in note['sections'] for x in s.get('batch_limitations',[])]
    assert len(local)>=7
    assert '没有外部核查性能数字。' in note['limitations']


def test_full_note_groups_repeated_topics_without_dropping_claims_or_guides():
    fragments = [_fragment(1), _fragment(2)]
    fragments[0]['sections'][0]['claims'][0]['text'] = '第一处机制的解释'
    fragments[1]['sections'][0]['claims'][0]['text'] = '第二处机制补充条件'
    note = _assemble_body(fragments, [[{}], [{}]], {'title': '完整主题'})
    assert len(note['sections']) == 2
    assert [s['heading'] for s in note['sections']] == ['原理', '例子']
    claims = [c for section in note['sections'] for c in section['claims']]
    assert len(claims) == 4
    assert len({c['claim_id'] for c in claims}) == 4
    assert '第二处机制补充条件' in {c['text'] for c in claims}
    assert all('第' not in section['heading'] for section in note['sections'])
    guide = '\n'.join(s.get('batch_summary', '') for s in note['sections'])
    assert fragments[0]['summary'] in guide and fragments[1]['summary'] in guide
    assert '第1部分' not in note['summary']


def test_single_batch_opening_uses_conclusion_claims_not_batch_summary():
    fragment = _fragment(1)
    fragment['summary'] = '本批介绍了若干内容，后续内容未覆盖。'
    fragment['sections'].insert(0, {
        'heading': '结论', 'kind': 'conclusion',
        'claims': [
            {'claim_id': 'c0', 'text': '独立且规则的计算适合批量并行。', 'kind': 'source_claim', 'segment_ids': [], 'evidence': []},
            {'claim_id': 'c3', 'text': '结论的适用条件是任务之间没有数据依赖。', 'kind': 'inference', 'segment_ids': [], 'evidence': []},
        ],
    })
    claims_before = [claim.copy() for section in fragment['sections'] for claim in section['claims']]

    note = _assemble_body([fragment], [[{}]], {'title': '并行计算'})

    assert note['title'] == fragment['title']
    assert note['summary'] == '独立且规则的计算适合批量并行。\n\n结论的适用条件是任务之间没有数据依赖。'
    assert '本批' not in note['summary']
    assert [claim for section in note['sections'] for claim in section['claims']] == claims_before


def test_single_batch_keeps_model_summary_when_no_conclusion_section_exists():
    fragment = _fragment(1)
    note = _assemble_body([fragment], [[{}]], {'title': '完整视频'})
    assert note['summary'] == fragment['summary']
