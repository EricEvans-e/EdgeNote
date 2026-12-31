import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps' / 'server'))

from edgenote import notes
from edgenote import notes_transport


SEGMENTS = [
    {'segment_id': 's0001', 'start_ms': 0, 'end_ms': 1000, 'text': '缓存保存近期使用的数据。'},
    {'segment_id': 's0002', 'start_ms': 1200, 'end_ms': 2200, 'text': '命中缓存可以减少重复读取。'},
]
SETTINGS = {'base_url': 'https://model.invalid/v1', 'api_key': 'test-secret', 'model': 'user-model', 'api_mode': 'chat', 'stream': False}
OPTIONS = {'depth': 'standard', 'diagrams': []}


def valid_note(segment=SEGMENTS[0]):
    sid = segment['segment_id']
    return {
        'title': '理解缓存', 'summary': '问题：怎样减少重复读取？缓存保存近期数据。',
        'sections': [
            {'heading': '核心问题与结论', 'kind': 'conclusion', 'claims': [{'claim_id': 'c1', 'text': segment['text'], 'kind': 'source_claim', 'segment_ids': [sid], 'evidence': [dict(segment_id=sid, start_ms=segment['start_ms'], end_ms=segment['end_ms'], quote=segment['text'])]}]},
            {'heading': '原理解释', 'kind': 'mechanism', 'claims': [{'claim_id': 'c2', 'text': '可把已取出的内容留在近处，避免重复工作。', 'kind': 'explanation', 'segment_ids': [sid], 'evidence': []}]},
            {'heading': '例子与应用', 'kind': 'example', 'claims': [{'claim_id': 'c3', 'text': '缓存就像放在手边的常用书。', 'kind': 'analogy', 'segment_ids': [sid], 'evidence': []}]},
        ],
        'questions': [{'question': '为什么保留近期数据？', 'answer': '减少重复获取的工作。', 'segment_ids': [sid]}, {'question': '书桌类比有哪些局限？', 'answer': '类比不等于具体缓存实现。', 'segment_ids': [sid]}],
        'limitations': ['字幕未说明替换策略；不据此推断具体架构。'], 'tags': ['缓存'],
        'diagram_specs': [],
    }


class Response:
    def __init__(self, data):
        self.data = data
    def read(self, size=-1):
        return self.data if size == -1 else self.data[:size]
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


def mock_model(monkeypatch, payloads=None, inspect=None):
    calls = []
    queue = list(payloads or [valid_note()])
    def request(req, timeout):
        body = json.loads(req.data)
        calls.append(body)
        if inspect:
            inspect(body)
        value = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(value, Exception):
            raise value
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(value, ensure_ascii=False)}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    return calls


def test_generation_uses_user_endpoint_and_model_and_grounded_prompt(monkeypatch, tmp_path):
    calls = mock_model(monkeypatch)
    note = notes.generate_note({'title': '缓存', 'url': 'https://example.invalid/v'}, SEGMENTS, OPTIONS, SETTINGS, checkpoint_dir=tmp_path)
    assert note['title'] == '理解缓存'
    assert calls[0]['model'] == 'user-model'
    assert 's0001' in calls[0]['messages'][-1]['content']
    assert 'source_claim' in calls[0]['messages'][0]['content']
    assert note['coverage']['visuals_reviewed'] is False
    assert '未查看视频画面' in note['coverage']['notice']
    checkpoints = list(tmp_path.rglob('*.json'))
    assert checkpoints
    assert all('test-secret' not in p.read_text('utf-8') for p in checkpoints)


def test_body_prompt_requires_scannable_hierarchy_and_source_safe_examples():
    from edgenote.notes_support import SYSTEM_PROMPT
    assert '正文版式规则' in SYSTEM_PROMPT
    assert '核心结论' in SYSTEM_PROMPT and '阅读路径' in SYSTEM_PROMPT
    assert '每节只回答一个主要问题' in SYSTEM_PROMPT
    assert '比较内容必须沿同一组维度并列' in SYSTEM_PROMPT
    assert '正文不得出现' in SYSTEM_PROMPT and '编辑旁白' in SYSTEM_PROMPT
    assert '不要用“第N批/第N部分”作为正文标题' in SYSTEM_PROMPT
    assert 'summary回答“这是什么、结论是什么、适用条件是什么”' in SYSTEM_PROMPT
    assert '每节只回答一个主要问题' in SYSTEM_PROMPT
    assert '不要返回时间字段' in SYSTEM_PROMPT


def test_diagram_prompt_requires_labeled_logic_not_decorative_cards():
    from edgenote.notes_support import DIAGRAM_SYSTEM_PROMPT
    assert '图示排版规则' in DIAGRAM_SYSTEM_PROMPT
    assert '所有可见连线标签必须说明真实关系' in DIAGRAM_SYSTEM_PROMPT
    assert '互斥分支' in DIAGRAM_SYSTEM_PROMPT
    assert '不得把互斥分支串成先后步骤' in DIAGRAM_SYSTEM_PROMPT
    assert '不得用“相关/关联/连接/下一步”充当关系说明' in DIAGRAM_SYSTEM_PROMPT
    assert 'shape' in DIAGRAM_SYSTEM_PROMPT
    assert '也不得把两条路径的结果混写' in DIAGRAM_SYSTEM_PROMPT
    assert '并行数据分发节点不自动判为 decision' in DIAGRAM_SYSTEM_PROMPT


def test_diagram_schema_requires_an_explicit_semantic_node_shape():
    from edgenote.notes_schema import validate_structured_output
    result = {'diagram_specs': [{
        'kind': 'process', 'title': '条件分支', 'groups': [],
        'nodes': [
            {'id': 'test', 'label': '条件', 'kind': 'source_claim', 'claim_refs': ['c1'], 'shape': 'decision'},
            {'id': 'path_a', 'label': '满足', 'kind': 'source_claim', 'claim_refs': ['c1'], 'shape': 'process'},
        ],
        'edges': [{'from': 'test', 'to': 'path_a', 'label': '满足条件'}],
        'example': '输入示例', 'steps': [
            {'node_id': 'test', 'action': '作判断', 'data': 'a > 10'},
            {'node_id': 'path_a', 'action': '按条件计算', 'data': 'a+5'},
        ],
    }], 'reason': ''}
    assert validate_structured_output(result, 'process') is result
    result['diagram_specs'][0]['nodes'][0]['shape'] = 'card'
    with pytest.raises(ValueError, match='shape'):
        validate_structured_output(result, 'process')


def test_missing_configuration_never_produces_fake_note():
    with pytest.raises(notes.NoteGenerationError, match='配置'):
        notes.generate_note({}, SEGMENTS, OPTIONS, {})


@pytest.mark.parametrize('mutation', ['unknown_id', 'wrong_quote', 'no_evidence', 'unknown_kind'])
def test_model_output_rejects_invalid_citation_semantics(monkeypatch, mutation):
    bad = valid_note()
    claim = bad['sections'][0]['claims'][0]
    if mutation == 'unknown_id':
        claim['segment_ids'] = ['invented']
    elif mutation == 'wrong_quote':
        claim['evidence'][0]['quote'] = '编造引文'
    elif mutation == 'no_evidence':
        claim['evidence'] = []
    else:
        claim['kind'] = 'fact'
    calls = mock_model(monkeypatch, [bad])
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 1})
    assert len(calls) == 2


def test_source_quote_gets_authoritative_time_without_a_model_retry(monkeypatch):
    bad=valid_note()
    bad['sections'][0]['claims'][0]['evidence'][0]['start_ms']=7
    calls=mock_model(monkeypatch,[bad])
    result=notes.generate_note({},SEGMENTS,OPTIONS,{**SETTINGS,'max_retries':1})
    evidence=result['sections'][0]['claims'][0]['evidence'][0]
    assert len(calls)==1
    assert evidence['start_ms']==0 and evidence['end_ms']==1000
    assert evidence['time_boundary_review']['start_ms']=={'provided':7,'normalized':0}


def test_asr_matching_quote_uses_known_segment_boundary_and_records_correction(monkeypatch):
    segments=[dict(s,source_kind='local_asr') for s in SEGMENTS]
    bad=valid_note(segments[0])
    bad['sections'][0]['claims'][0]['evidence'][0]['start_ms']=7
    calls=mock_model(monkeypatch,[bad])
    result=notes.generate_note({},segments,dict(OPTIONS,diagrams=[]),SETTINGS)
    evidence=result['sections'][0]['claims'][0]['evidence'][0]
    assert len(calls)==1
    assert evidence['start_ms']==0
    assert evidence['time_boundary_review']['start_ms']=={'provided':7,'normalized':0}
    markdown=notes.render_markdown({},segments,result)
    assert '时间范围与原文片段不符' in markdown
    assert 'None' not in markdown
    assert '起点 7 → 0 ms' in markdown


def test_platform_subtitle_matching_quote_normalizes_estimated_end_time(monkeypatch):
    segments=[dict(s,source_kind='platform_subtitle') for s in SEGMENTS]
    bad=valid_note(segments[0])
    bad['sections'][0]['claims'][0]['evidence'][0]['end_ms']=1800
    calls=mock_model(monkeypatch,[bad])
    result=notes.generate_note({},segments,OPTIONS,SETTINGS)
    evidence=result['sections'][0]['claims'][0]['evidence'][0]
    assert len(calls)==1
    assert evidence['start_ms']==0
    assert evidence['end_ms']==1000
    assert evidence['time_boundary_review']['end_ms']=={'provided':1800,'normalized':1000}


def test_asr_time_normalization_never_accepts_an_invented_quote(monkeypatch):
    segments=[dict(s,source_kind='local_asr') for s in SEGMENTS]
    bad=valid_note(segments[0])
    bad['sections'][0]['claims'][0]['evidence'][0].update(start_ms=7,quote='不存在的原话')
    mock_model(monkeypatch,[bad])
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({},segments,dict(OPTIONS,diagrams=[]),dict(SETTINGS,max_retries=0))


def test_retry_can_repair_invalid_json_output(monkeypatch):
    bad = valid_note()
    bad['sections'][0]['claims'][0]['evidence'][0]['quote'] = '不存在'
    calls = mock_model(monkeypatch, [bad, valid_note()])
    result = notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 1})
    assert result['sections'][0]['claims'][0]['evidence'][0]['quote'] == SEGMENTS[0]['text']
    assert len(calls) == 2


def test_cancel_before_model_request(monkeypatch):
    calls = mock_model(monkeypatch)
    with pytest.raises(notes.GenerationCancelled):
        notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS, cancelled=lambda: True)
    assert calls == []


def test_completed_checkpoint_reuses_note_without_network(monkeypatch, tmp_path):
    calls = mock_model(monkeypatch)
    first = notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS, checkpoint_dir=tmp_path)
    second = notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS, checkpoint_dir=tmp_path)
    assert second == first
    assert len(calls) == 1


def test_body_cache_version_invalidates_legacy_prompt_checkpoint(monkeypatch, tmp_path):
    import hashlib
    legacy = valid_note()
    legacy['title'] = '旧版提示布局'
    legacy_source = {key: {}.get(key) for key in ('title', 'author', 'url', 'source_published_at', 'duration_seconds', 'timeline')}
    legacy_segments = [{key: segment[key] for key in ('segment_id', 'start_ms', 'end_ms', 'text')} for segment in SEGMENTS]
    config = notes._configuration(SETTINGS, OPTIONS['depth'])
    legacy_identity = {
        'version': 5, 'source': legacy_source, 'segments': legacy_segments,
        'depth': OPTIONS['depth'], 'model': config['model'], 'endpoint': config['endpoint'],
        'api_mode': config['mode'], 'stream': config['stream'],
        'structured_output': config['structured_output'],
        'structured_output_fallback': config['structured_output_fallback'],
        'budget': config['budget'], 'output': config['output'],
        'output_limit': config['output_limit'], 'context': config['context'],
        'batch_chars': config['batch_chars'], 'batch_segments': config['batch_segments'],
    }
    legacy_dir = tmp_path / hashlib.sha256(notes.compact_json(legacy_identity).encode()).hexdigest()[:24]
    legacy_dir.mkdir(parents=True)
    for name in ('batch-0000', 'body'):
        (legacy_dir / f'{name}.json').write_text(notes.compact_json(legacy), 'utf8')
    fresh = valid_note()
    fresh['title'] = '新版提示布局'
    calls = []

    def request(req, timeout):
        calls.append(req)
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(fresh, ensure_ascii=False)}}]}).encode())

    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS, checkpoint_dir=tmp_path)
    assert result['title'] == '新版提示布局'
    assert len(calls) == 1


def test_chunking_preserves_all_text_and_caps_serialized_batches():
    segments = [{'segment_id': 'long', 'start_ms': 0, 'end_ms': 2000, 'text': '甲乙丙丁' * 2000}]
    batches = notes.chunk_segments(segments, 1000)
    assert len(batches) > 1
    assert ''.join(row['text'] for batch in batches for row in batch) == segments[0]['text']
    assert all(len(json.dumps(batch, ensure_ascii=False)) <= 1000 for batch in batches)


def test_markdown_distinguishes_claim_types_and_gives_time_and_coverage():
    source = {'title': '缓存', 'author': '作者', 'url': 'https://example.invalid/v', 'source_published_at': None}
    markdown = notes.render_markdown(source, SEGMENTS, valid_note(), [{'kind': 'mindmap', 'title': '缓存关系', 'source': 'mindmap\n  root((缓存))', 'filename': 'mindmap.mmd', 'svg_filename': 'mindmap.svg', 'status': 'ready'}])
    assert '![缓存关系](mindmap.svg)' in markdown
    assert '```mermaid' in markdown
    assert '00:00.000' in markdown
    assert '**来源主张**' not in markdown and '**我的加工·' not in markdown
    assert '**待核查**' not in markdown and '我的加工：' not in markdown
    assert '未查看视频画面' in markdown
    assert '未知' in markdown


def test_failed_diagram_is_not_advertised_as_preview():
    text = notes.render_markdown({}, SEGMENTS, valid_note(), [{'title': '图', 'kind': 'mindmap', 'source': 'mindmap\n  root((缓存))', 'filename': 'mindmap.mmd', 'svg_filename': None, 'status': 'failed', 'error': '浏览器缺失'}])
    assert '![' not in text
    assert '浏览器缺失' in text


@pytest.mark.parametrize('mode,path', [('chat', '/v1/chat/completions'), ('responses', '/v1/responses')])
@pytest.mark.parametrize('base', ['https://custom.invalid', 'https://custom.invalid/v1/'])
def test_both_protocols_use_expected_endpoint_and_content(monkeypatch, mode, path, base):
    requests = []
    settings = {**SETTINGS, 'base_url': base, 'api_mode': mode, 'reasoning_effort': 'xhigh'}
    def request(req, timeout):
        requests.append(req)
        body = json.loads(req.data)
        assert body['stream'] is False
        assert body['model'] == 'user-model'
        if mode == 'responses':
            assert body['input'][0]['content'][0]['type'] == 'input_text'
            assert 's0001' in body['input'][1]['content'][0]['text']
            assert body['reasoning'] == {'effort': settings['reasoning_effort']}
            response = {'output': [{'type': 'reasoning', 'summary': []}, {'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(valid_note(), ensure_ascii=False)}]}]}
        else:
            response = {'choices': [{'message': {'content': json.dumps(valid_note(), ensure_ascii=False)}}]}
        return Response(json.dumps(response).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note({}, SEGMENTS, OPTIONS, settings)
    assert requests[0].full_url == 'https://custom.invalid' + path
    if mode == 'chat':
        assert json.loads(requests[0].data)['reasoning_effort'] == 'xhigh'
    assert result['processing']['api_mode'] == mode


def test_long_input_batches_and_resumes_completed_fragments(monkeypatch, tmp_path):
    segments = [{'segment_id': f's{i:04d}', 'start_ms': i * 1000, 'end_ms': (i + 1) * 1000, 'text': f'第{i}段讨论缓存。' + '解释原理与边界。' * 130} for i in range(14)]
    inspected, call_count = [], [0]
    def request(req, timeout):
        call_count[0] += 1
        if call_count[0] == 2:
            raise notes.GenerationCancelled()
        prompt = json.loads(req.data)['messages'][1]['content']
        data = json.loads(prompt.split('资料 JSON：\n', 1)[1])
        assert len(json.dumps(data, ensure_ascii=False, separators=(',', ':'))) <= 4000
        if isinstance(data, dict):
            inspected.extend(s['segment_id'] for s in data['segments'])
            first = data['segments'][0]
        else:
            evidence = data[0]['sections'][0]['claims'][0]['evidence'][0]
            first = next(s for s in segments if s['segment_id'] == evidence['segment_id'])
        value = valid_note(first)
        value['sections'][0]['claims'][0]['text'] = '来源讨论缓存原理。'
        value['sections'][0]['claims'][0]['evidence'][0]['quote'] = first['text'][:15]
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(value)}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    settings = {**SETTINGS, 'input_budget_chars': 4000}
    with pytest.raises(notes.GenerationCancelled):
        notes.generate_note({}, segments, OPTIONS, settings, checkpoint_dir=tmp_path)
    assert len(list(tmp_path.rglob('batch-0000.json'))) == 1
    first_calls = len(inspected)
    result = notes.generate_note({}, segments, OPTIONS, settings, checkpoint_dir=tmp_path)
    assert result['processing']['batch_count'] > 1
    assert len(inspected) == len(segments)
    assert first_calls > 0
    assert set(inspected) == {s['segment_id'] for s in segments}


def test_full_video_generation_runs_one_lossless_global_editorial_pass(monkeypatch):
    segments = [
        {'segment_id': f's{i:04d}', 'start_ms': i * 1000, 'end_ms': (i + 1) * 1000, 'text': f'第{i}段说明缓存主题{i}。'}
        for i in range(2)
    ]
    calls = []

    def request(req, timeout):
        payload = json.loads(req.data)
        prompt = payload['messages'][1]['content']
        data = json.loads(prompt.split('资料 JSON：\n', 1)[1])
        if 'sections' in data:
            calls.append('editorial')
            catalog = data['sections']
            by_kind = {}
            for section in catalog:
                ids = by_kind.setdefault(section['kind'], [])
                ids.extend(claim['claim_id'] for claim in section['claims'])
            summary = by_kind.get('conclusion', [])
            plan = {
                'sections': [
                    {'heading': f'主题：{kind}', 'kind': kind, 'claim_ids': claim_ids}
                    for kind, claim_ids in by_kind.items()
                ],
                'summary_claim_ids': summary[:2],
            }
            output = plan
        else:
            calls.append('batch')
            item = data['segments'][0]
            output = valid_note(item)
        response = {'choices': [{'message': {'content': json.dumps(output, ensure_ascii=False)}}]}
        return Response(json.dumps(response, ensure_ascii=False).encode('utf-8'))

    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note(
        {'title': '长视频'},
        segments,
        OPTIONS,
        {**SETTINGS, 'batch_segment_limit': 1},
    )
    assert calls == ['batch', 'batch', 'editorial']
    assert result['processing']['batch_count'] == 2
    assert result['processing']['organization']['status'] == 'ready'
    assert result['processing']['all_segments_processed'] is True


def test_editorial_failure_keeps_all_source_claims_and_fails_visibly(monkeypatch):
    segments = [
        {'segment_id': f's{i:04d}', 'start_ms': i * 1000, 'end_ms': (i + 1) * 1000, 'text': f'第{i}段说明缓存主题{i}。'}
        for i in range(2)
    ]
    outputs = []

    def request(req, timeout):
        payload = json.loads(req.data)
        prompt = payload['messages'][1]['content']
        data = json.loads(prompt.split('资料 JSON：\n', 1)[1])
        if 'sections' in data:
            outputs.append('editorial')
            return Response(json.dumps({'choices': [{'message': {'content': json.dumps({
                'sections': [{'heading': '错误主题', 'kind': 'mechanism', 'claim_ids': ['unknown']}],
                'summary_claim_ids': ['unknown'],
            })}}]}).encode())
        outputs.append('batch')
        value = valid_note(data['segments'][0])
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(value, ensure_ascii=False)}}]}).encode('utf-8'))

    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note(
        {'title': '长视频'},
        segments,
        OPTIONS,
        {**SETTINGS, 'batch_segment_limit': 1, 'max_retries': 0},
    )
    assert outputs == ['batch', 'batch', 'editorial']
    assert result['processing']['organization']['status'] == 'fallback'
    assert result['processing']['organization']['method'] == 'lossless_batch_assembly'
    assert sum(len(section['claims']) for section in result['sections']) == 6


def test_assembled_full_note_scopes_batch_limitations_and_never_claims_partial_video():
    fragments=[]
    for batch in range(1,8):
        value=valid_note(SEGMENTS[0])
        value['title']='全片内容'
        value['summary']=f'本批batch {batch}核心内容'
        value['limitations']=[f'本笔记仅覆盖第{batch}/7批字幕，未涉及本批之后的内容。']
        fragments.append(value)
    note=notes._assemble_body(fragments,[[{}] for _ in fragments],{'title':'全片'} )
    assert len(note['sections']) == 3
    assert sum(len(section['claims']) for section in note['sections']) == 21
    local_limits = [item for section in note['sections'] for item in section.get('batch_limitations', [])]
    assert len(local_limits) == 7
    assert not any('本笔记仅覆盖第' in item for item in note['limitations'])
    assert all(f'第{i}部分的局部证据边界：' in item for i,item in enumerate(local_limits,1))
    assert all(not section['heading'].startswith('第') for section in note['sections'])
    assert note['sections'][0]['batch_indices'] == list(range(1, 8))


def test_malformed_top_level_api_response_becomes_clear_error(monkeypatch):
    monkeypatch.setattr(notes_transport, '_open_request', lambda *args, **kwargs: Response(b'[]'))
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'api_mode': 'responses', 'max_retries': 0})


def test_no_credentials_from_provider_error_are_echoed(monkeypatch):
    from io import BytesIO
    from urllib.error import HTTPError
    monkeypatch.setattr(notes_transport, '_open_request', lambda *args, **kwargs: (_ for _ in ()).throw(HTTPError('https://custom.invalid', 401, 'test-secret', {}, BytesIO(b'test-secret'))))
    with pytest.raises(notes.NoteGenerationError) as caught:
        notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS)
    assert '401' in str(caught.value)
    assert 'test-secret' not in str(caught.value)


def test_local_timeline_uses_acquisition_metadata(monkeypatch):
    mock_model(monkeypatch)
    source = {'coverage': {'timeline': 'local', 'method': '用户导入字幕'}}
    result = notes.generate_note(source, SEGMENTS, OPTIONS, SETTINGS)
    assert result['coverage']['timeline'] == 'local'
    assert result['coverage']['method'] == '用户导入字幕'


def test_unconfigured_model_has_recoverable_worker_code():
    with pytest.raises(notes.NoteGenerationError) as caught:
        notes.generate_note({}, SEGMENTS, OPTIONS, {})
    assert caught.value.code == 'model_not_configured'


def test_context_budget_rejects_note_with_huge_source_metadata(monkeypatch):
    calls = mock_model(monkeypatch)
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({'title': '超长' * 10000}, SEGMENTS, OPTIONS, {**SETTINGS, 'input_budget_chars': 2500})
    assert calls == []


@pytest.mark.parametrize('mode', ['responses', 'chat'])
def test_truncated_api_output_retries_with_larger_safe_output_budget(monkeypatch, mode):
    calls = []
    def request(req, timeout):
        body = json.loads(req.data)
        calls.append(body)
        assert timeout == 300
        if mode == 'responses':
            response = {'status': 'incomplete' if len(calls) == 1 else 'completed', 'incomplete_details': {'reason': 'max_output_tokens'}, 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': '{"broken":' if len(calls) == 1 else json.dumps(valid_note())}]}]}
        else:
            response = {'choices': [{'finish_reason': 'length' if len(calls) == 1 else 'stop', 'message': {'content': '{"broken":' if len(calls) == 1 else json.dumps(valid_note())}}]}
        return Response(json.dumps(response).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'api_mode': mode, 'max_output_tokens': 5000})
    key = 'max_output_tokens' if mode == 'responses' else 'max_tokens'
    assert result['title'] == '理解缓存'
    assert calls[1][key] > calls[0][key]
    assert calls[1][key] <= 128000 - len(notes.SYSTEM_PROMPT) - 2000


def test_exhausted_truncation_is_reported_without_json_parse_error(monkeypatch):
    payload = {'status': 'incomplete', 'incomplete_details': {'reason': 'max_output_tokens'}, 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': '{"title":'}]}]}
    monkeypatch.setattr(notes_transport, '_open_request', lambda *args, **kwargs: Response(json.dumps(payload).encode()))
    with pytest.raises(notes.NoteGenerationError) as caught:
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'api_mode': 'responses', 'max_retries': 1})
    assert caught.value.code == 'model_output_incomplete'
    assert 'max_output_tokens' in str(caught.value)
    assert 'Expecting' not in str(caught.value)


@pytest.mark.parametrize('status', ['failed', 'cancelled', 'in_progress', 'queued'])
def test_noncompleted_response_status_cannot_become_success(monkeypatch, status):
    payload = {'status': status, 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(valid_note())}]}]}
    monkeypatch.setattr(notes_transport, '_open_request', lambda *args, **kwargs: Response(json.dumps(payload).encode()))
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'api_mode': 'responses', 'max_retries': 0})


@pytest.mark.parametrize('depth,minimum', [('quick', 8000), ('standard', 10000), ('deep', 14000)])
def test_default_budget_handles_reasoning_and_structured_output(monkeypatch, depth, minimum):
    calls = mock_model(monkeypatch)
    notes.generate_note({}, SEGMENTS, dict(OPTIONS, depth=depth), SETTINGS)
    assert calls[0]['max_tokens'] >= minimum
    config = notes._configuration(SETTINGS, depth)
    assert config['context'] >= 65536
    assert config['budget'] + config['output'] + len(notes.SYSTEM_PROMPT) < config['context']


def test_output_growth_never_exceeds_remaining_context(monkeypatch):
    calls = []
    def request(req, timeout):
        body = json.loads(req.data)
        calls.append(body)
        prompt_chars = sum(len(message['content']) for message in body['messages'])
        assert body['max_tokens'] + prompt_chars + 256 <= 18000
        return Response(json.dumps({'choices': [{'finish_reason': 'length', 'message': {'content': '{}'}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    with pytest.raises(notes.NoteGenerationError) as caught:
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'context_window_tokens': 18000, 'max_output_tokens': 5000, 'max_retries': 2})
    assert caught.value.code == 'model_output_incomplete'
    assert 1 <= len(calls) <= 3


def test_escaped_json_error_retries_as_json_repair_without_echoing_source(monkeypatch):
    calls = []
    broken = json.dumps(valid_note(), ensure_ascii=False).replace('理解缓存', 'cache\\q')
    def request(req, timeout):
        body = json.loads(req.data)
        calls.append(body)
        content = broken if len(calls) == 1 else json.dumps(valid_note(), ensure_ascii=False)
        return Response(json.dumps({'choices': [{'finish_reason': 'stop', 'message': {'content': content}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    assert notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS)['title'] == '理解缓存'
    assert len(calls) == 2
    assert 'JSON' in calls[1]['messages'][1]['content']
    assert 'cache\\q' not in calls[1]['messages'][1]['content']


def test_long_complete_json_is_not_treated_as_truncation(monkeypatch):
    value = valid_note()
    value['sections'][1]['claims'].extend({'claim_id': f'extended{i}', 'text': '原理解释。' * 200, 'kind': 'explanation', 'segment_ids': ['s0001'], 'evidence': []} for i in range(20))
    assert len(json.dumps(value, ensure_ascii=False)) > 20000
    calls = mock_model(monkeypatch, [value])
    assert len(notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS)['sections'][1]['claims']) == 21
    assert len(calls) == 1


@pytest.mark.parametrize('bad_refs', [[], ['missing_claim']])
def test_diagram_node_claim_refs_are_validated(monkeypatch, bad_refs):
    value = valid_note()
    value['diagram_specs'] = [{'kind': 'mindmap', 'title': '缓存关系', 'nodes': [{'id': 'a', 'label': '缓存', 'kind': 'inference', 'claim_refs': bad_refs, 'shape': 'process'}, {'id': 'b', 'label': '近期数据', 'kind': 'source_claim', 'claim_refs': ['c1'], 'shape': 'process'}], 'edges': [{'from': 'a', 'to': 'b', 'label': '保留'}]}]
    mock_model(monkeypatch, [valid_note(), {'diagram_specs': value['diagram_specs'], 'reason': ''}])
    result = notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['mindmap']}, {**SETTINGS, 'max_retries': 0})
    assert result['diagram_specs'][0]['status'] == 'failed'
    assert 'claim_refs' in result['diagram_specs'][0]['error']
    assert result['sections'] == valid_note()['sections']


def test_diagram_nodes_can_reference_marked_inferences(monkeypatch):
    value = valid_note()
    value['diagram_specs'] = [{'kind': 'mindmap', 'title': '缓存关系', 'nodes': [{'id': 'a', 'label': '缓存', 'kind': 'inference', 'claim_refs': ['c1', 'c2'], 'shape': 'process'}, {'id': 'b', 'label': '近期数据', 'kind': 'source_claim', 'claim_refs': ['c1'], 'shape': 'process'}], 'edges': [{'from': 'a', 'to': 'b', 'label': '保留'}]}]
    mock_model(monkeypatch, [valid_note(), {'diagram_specs': value['diagram_specs'], 'reason': ''}])
    assert notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['mindmap']}, SETTINGS)['diagram_specs'][0]['nodes'][0]['kind'] == 'inference'


def test_invalid_key_header_is_rejected_without_echoing_value(monkeypatch):
    calls = mock_model(monkeypatch)
    with pytest.raises(notes.NoteGenerationError) as caught:
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'api_key': 'test-secret\r\ninjected'})
    assert 'test-secret' not in str(caught.value)
    assert calls == []


def test_malformed_chat_choice_is_wrapped_as_owned_error(monkeypatch):
    monkeypatch.setattr(notes_transport, '_open_request', lambda *args, **kwargs: Response(b'{"choices": [null]}'))
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 0})


def test_explicit_section_kind_allows_content_titles_without_magic_words(monkeypatch):
    value = valid_note()
    value['sections'][1].update(heading='Why proximity changes the cost', kind='mechanism')
    value['sections'][2].update(heading='A repeated lookup', kind='application')
    value['sections'][2]['claims'][0]['kind'] = 'explanation'
    mock_model(monkeypatch, [value])
    result = notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': []}, SETTINGS)
    assert result['sections'][2]['kind'] == 'application'


def test_independent_diagram_failure_keeps_body_and_retries_only_failed_diagram(monkeypatch, tmp_path):
    from urllib.error import HTTPError
    calls = []
    failed = [True]
    spec = {'kind': 'mindmap', 'title': '缓存关系', 'nodes': [{'id': 'a', 'label': '缓存', 'kind': 'source_claim', 'claim_refs': ['c1'], 'shape': 'process'}, {'id': 'b', 'label': '近期数据', 'kind': 'explanation', 'claim_refs': ['c2'], 'shape': 'process'}], 'edges': [{'from': 'a', 'to': 'b', 'label': '保留'}]}
    def request(req, timeout):
        body = json.loads(req.data)
        prompt = body['messages'][1]['content']
        calls.append(prompt)
        if '全篇知识总览' in prompt:
            if failed[0]:
                raise HTTPError('https://model.invalid', 503, 'secret-service-body', {}, None)
            value = {'diagram_specs': [spec], 'reason': ''}
        else:
            value = valid_note()
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(value)}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    settings = {**SETTINGS, 'max_retries': 0}
    first = notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['mindmap']}, settings, checkpoint_dir=tmp_path)
    assert first['sections'] == valid_note()['sections']
    assert first['diagram_specs'][0]['status'] == 'failed'
    assert '503' in first['diagram_specs'][0]['error']
    assert 'secret-service-body' not in json.dumps(first)
    failed[0] = False
    second = notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['mindmap']}, settings, checkpoint_dir=tmp_path)
    assert second['diagram_specs'][0]['status'] == 'ready'
    assert len([prompt for prompt in calls if '全篇知识总览' not in prompt]) == 1
    assert len(calls) == 3


def test_long_video_retains_every_batch_body_instead_of_summary_merging(monkeypatch, tmp_path):
    segments = [{'segment_id': f's{i:04d}', 'start_ms': i * 1000, 'end_ms': (i + 1) * 1000, 'text': f'独立条件{i}：缓存需要验证有效性。'} for i in range(212)]
    seen, progress = [], []
    def request(req, timeout):
        prompt = json.loads(req.data)['messages'][1]['content']
        data = json.loads(prompt.split('资料 JSON：\n', 1)[1])
        batch = data['segments']
        seen.extend(s['segment_id'] for s in batch)
        value = valid_note(batch[0])
        value['sections'][0]['claims'] = [dict(claim_id=f'c{i}', text=s['text'], kind='source_claim', segment_ids=[s['segment_id']], evidence=[dict(segment_id=s['segment_id'], start_ms=s['start_ms'], end_ms=s['end_ms'], quote=s['text'])]) for i, s in enumerate(batch)]
        value['sections'][1]['claims'][0]['claim_id'] = 'explain'
        value['sections'][2]['claims'][0]['claim_id'] = 'example'
        batch_index = int(batch[0]['segment_id'][1:]) // 32 + 1
        value['limitations'] = [f'本笔记只覆盖第{batch_index}/7批，尚未解释该部分机制。', '具体架构条件以来源实际描述为准。', '来源事实尚未外部核查。']
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(value)}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note({}, segments, {'depth': 'deep', 'diagrams': []}, SETTINGS, checkpoint_dir=tmp_path, progress=progress.append)
    assert len(seen) == len(segments) and set(seen) == {s['segment_id'] for s in segments}
    assert result['processing']['batch_count'] >= 6
    assert result['processing']['processed_segment_ids'] == seen
    assert result['processing']['all_segments_processed'] is True
    assert result['coverage']['segment_count'] == len(segments)
    assert result['generated_at'] == result['processing']['generated_at']
    assert all(f'本笔记只覆盖第{i}/7批' not in '\n'.join(result['limitations']) for i in range(1, 8))
    assert '具体架构条件以来源实际描述为准。' in result['limitations']
    assert '来源事实尚未外部核查。' in result['limitations']
    assert sum(len(section.get('batch_limitations', [])) for section in result['sections']) == result['processing']['batch_count']
    retained = [c['segment_ids'][0] for section in result['sections'] for c in section['claims'] if c['kind'] == 'source_claim']
    assert retained == seen
    claim_ids = [c['claim_id'] for section in result['sections'] for c in section['claims']]
    assert len(claim_ids) == len(set(claim_ids))
    assert any(item.get('stage') == 'body' and item.get('completed_batches') for item in progress)


def test_default_transport_is_responses_streaming_without_global_configuration():
    config = notes._configuration({key: SETTINGS[key] for key in ('base_url', 'api_key', 'model')}, 'deep')
    assert config['mode'] == 'responses'
    assert config['stream'] is True
    assert config['endpoint'] == 'https://model.invalid/v1/responses'


def test_missing_example_semantics_is_still_rejected_even_with_magic_title(monkeypatch):
    value = valid_note()
    value['sections'][2]['claims'][0]['kind'] = 'explanation'
    value['sections'][2].pop('kind')
    mock_model(monkeypatch, [value])
    with pytest.raises(notes.NoteGenerationError, match='section.kind'):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 0, 'structured_output': False})


def test_body_checkpoint_is_reused_when_requested_diagram_kinds_change(monkeypatch, tmp_path):
    calls = mock_model(monkeypatch)
    body = notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS, checkpoint_dir=tmp_path)
    result = notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['structure']}, {**SETTINGS, 'max_retries': 0}, checkpoint_dir=tmp_path)
    assert body['sections'] == result['sections']
    assert result['diagram_specs'][0]['status'] == 'failed'
    assert len(calls) == 2


@pytest.mark.parametrize('mode', ['responses', 'chat'])
def test_strict_schema_is_sent_using_each_protocols_output_format(monkeypatch, mode):
    captured = []
    def request(req, timeout):
        payload = json.loads(req.data)
        captured.append(payload)
        value = json.dumps(valid_note())
        response = {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': value}]}]} if mode == 'responses' else {'choices': [{'message': {'content': value}}]}
        return Response(json.dumps(response).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'api_mode': mode})
    output_format = captured[0]['text']['format'] if mode == 'responses' else captured[0]['response_format']['json_schema']
    assert output_format['strict'] is True
    assert output_format['name'] == 'edgenote_body'
    schema = output_format['schema']
    claim = schema['properties']['sections']['items']['properties']['claims']['items']
    assert set(claim['properties']['kind']['enum']) == {'source_claim', 'explanation', 'analogy', 'inference', 'unresolved'}
    def visit(node):
        if isinstance(node, dict):
            if node.get('type') == 'object':
                assert node['additionalProperties'] is False
                assert set(node['required']) == set(node['properties'])
            for child in node.values():
                visit(child)
        elif isinstance(node, list):
            for child in node:
                visit(child)
    visit(schema)


def test_prompt_kind_examples_are_real_values_instead_of_union_literals():
    import re
    for prompt in (notes.SYSTEM_PROMPT, notes.DIAGRAM_SYSTEM_PROMPT):
        assert all('|' not in kind for kind in re.findall(r'"kind":"([^"]+)"', prompt))


def test_http_400_schema_fallback_occurs_once_and_is_recorded(monkeypatch):
    from urllib.error import HTTPError
    calls, progress = [], []
    def request(req, timeout):
        payload = json.loads(req.data)
        calls.append(payload)
        if len(calls) == 1:
            raise HTTPError('https://model.invalid', 400, 'never-expose-schema-error-body', {}, None)
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(valid_note())}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    result = notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS, progress=progress.append)
    assert calls[0]['response_format']['type'] == 'json_schema'
    assert calls[1]['response_format'] == {'type': 'json_object'}
    assert result['processing']['output_format'] == 'json_object'
    assert result['processing']['structured_output_fallback_used'] is True
    assert any(event.get('format_fallback') for event in progress)
    assert 'never-expose' not in json.dumps(result)


def test_strict_schema_fallback_can_be_disabled(monkeypatch):
    from urllib.error import HTTPError
    calls = []
    def request(req, timeout):
        calls.append(json.loads(req.data))
        raise HTTPError('https://model.invalid', 400, 'not-supported', {}, None)
    monkeypatch.setattr(notes_transport, '_open_request', request)
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'structured_output_fallback': 'none'})
    assert len(calls) == 1


def test_literal_kind_union_is_rejected_without_promoting_it_to_source_claim(monkeypatch):
    value = valid_note()
    value['sections'][0]['claims'][0]['kind'] = 'source_claim|explanation|analogy|inference|unresolved'
    mock_model(monkeypatch, [value])
    with pytest.raises(notes.NoteGenerationError, match='kind'):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 0})


def test_editorial_pass_reorders_by_topic_and_preserves_every_claim(monkeypatch):
    fragments = [valid_note(), valid_note(SEGMENTS[1])]
    assembled = notes._assemble_body(fragments, [SEGMENTS[:1], SEGMENTS[1:]], {'title': '缓存'})
    claims = [claim for section in assembled['sections'] for claim in section['claims']]
    conclusions = [claim for claim in claims if claim['kind'] == 'source_claim']
    explanations = [claim for claim in claims if claim['kind'] == 'explanation']
    analogies = [claim for claim in claims if claim['kind'] == 'analogy']
    plan = {
        'sections': [
            {'heading': '先理解关键机制', 'kind': 'mechanism', 'claim_ids': [claim['claim_id'] for claim in explanations]},
            {'heading': '再看具体例子', 'kind': 'example', 'claim_ids': [claim['claim_id'] for claim in analogies]},
            {'heading': '核心结论', 'kind': 'conclusion', 'claim_ids': [claim['claim_id'] for claim in conclusions]},
        ],
        'summary_claim_ids': [conclusions[0]['claim_id'], conclusions[-1]['claim_id']],
    }
    calls = mock_model(monkeypatch, [plan])
    result = notes._organize_full_note(
        assembled,
        notes._configuration(SETTINGS, 'standard'),
        None,
        lambda: False,
        lambda _event: None,
    )
    organized = [claim for section in result['sections'] for claim in section['claims']]
    assert [section['heading'] for section in result['sections']] == ['先理解关键机制', '再看具体例子', '核心结论']
    assert {claim['claim_id'] for claim in organized} == {claim['claim_id'] for claim in claims}
    assert len(organized) == len(claims)
    assert result['summary'] == '\n\n'.join([conclusions[0]['text'], conclusions[-1]['text']])
    assert result['organization']['status'] == 'ready'
    assert calls[0]['response_format']['json_schema']['schema']['properties']['sections']['maxItems'] == 2000


def test_editorial_plan_rejects_missing_or_repeated_claim_ids():
    note = notes._assemble_body([valid_note(), valid_note(SEGMENTS[1])], [[], []], {'title': '缓存'})
    conclusion_id = next(claim['claim_id'] for section in note['sections'] if section['kind'] == 'conclusion' for claim in section['claims'])
    first_section = note['sections'][0]
    malformed = {
        'sections': [
            {
                'heading': first_section['heading'],
                'kind': first_section['kind'],
                'claim_ids': [first_section['claims'][0]['claim_id'], first_section['claims'][0]['claim_id']],
            },
            *[
                {
                    'heading': section['heading'],
                    'kind': section['kind'],
                    'claim_ids': [claim['claim_id'] for claim in section['claims']],
                }
                for section in note['sections'][1:]
            ],
        ],
        'summary_claim_ids': [conclusion_id],
    }
    with pytest.raises(ValueError, match='只能使用每条原始主张一次'):
        notes._validate_editorial_plan(malformed, note)


def test_editorial_summary_must_represent_the_beginning_and_end_of_the_video():
    note = notes._assemble_body([valid_note() for _ in range(4)], [[{}] for _ in range(4)], {'title': '缓存'})
    conclusion = next(section for section in note['sections'] if section['kind'] == 'conclusion')
    plan = {
        'sections': [{
            'heading': section['heading'],
            'kind': section['kind'],
            'claim_ids': [claim['claim_id'] for claim in section['claims']],
        } for section in note['sections']],
        'summary_claim_ids': [conclusion['claims'][0]['claim_id'], conclusion['claims'][1]['claim_id']],
    }
    with pytest.raises(ValueError, match='兼顾最早与最晚批次'):
        notes._validate_editorial_plan(plan, note)


def test_editorial_plan_cannot_mix_different_section_roles():
    note = notes._assemble_body([valid_note(), valid_note(SEGMENTS[1])], [[], []], {'title': '缓存'})
    conclusion = next(section for section in note['sections'] if section['kind'] == 'conclusion')
    mechanism = next(section for section in note['sections'] if section['kind'] == 'mechanism')
    example = next(section for section in note['sections'] if section['kind'] == 'example')
    plan = {
        'sections': [
            {'heading': '混淆语义的标题', 'kind': 'mechanism', 'claim_ids': [claim['claim_id'] for claim in conclusion['claims'] + mechanism['claims']]},
            {'heading': '案例', 'kind': 'example', 'claim_ids': [claim['claim_id'] for claim in example['claims']]},
        ],
        'summary_claim_ids': [claim['claim_id'] for claim in conclusion['claims']],
    }
    with pytest.raises(ValueError, match='保留每条主张所属章节的语义类型'):
        notes._validate_editorial_plan(plan, note)


def test_diagram_catalog_samples_topics_and_caps_graph_brief():
    sections = []
    for topic in range(80):
        sections.append({
            'heading': f'机制主题 {topic}',
            'kind': 'mechanism',
            'claims': [
                {'claim_id': f't{topic}_c{claim}', 'text': f'主张 {topic} {claim}。' * 20, 'kind': 'source_claim', 'segment_ids': []}
                for claim in range(8)
            ],
        })
    note = {'title': '长笔记', 'summary': '主题总览', 'sections': sections, 'limitations': []}
    result = notes._diagram_input(note, 100_000, 'structure')
    headings = [section['heading'] for section in result['sections']]
    assert len(headings) == 12
    assert headings[0] == '机制主题 0'
    assert headings[-1] == '机制主题 79'
    assert len({claim['claim_id'] for section in result['sections'] for claim in section['claims']}) <= 24
    assert all(section['claims'] for section in result['sections'])
    assert len(notes.compact_json(result)) <= 28_000


def test_process_diagram_brief_prefers_examples_and_numeric_evidence():
    note = valid_note()
    note['sections'] = [
        {'heading': '背景', 'kind': 'concept', 'claims': [
            {'claim_id': f'c{i}', 'text': f'背景主张 {i}', 'kind': 'source_claim', 'segment_ids': ['s0001']}
            for i in range(3)
        ]},
        {'heading': '运行机制', 'kind': 'mechanism', 'claims': [
            {'claim_id': 'm1', 'text': '处理单元收到地址并查询缓存。', 'kind': 'source_claim',
             'segment_ids': ['s0001'], 'evidence': [{'segment_id': 's0001'}]},
        ]},
        {'heading': '抽象示例', 'kind': 'example', 'claims': [
            {'claim_id': 'e0', 'text': '讲者举例说明缓存读取。',
             'kind': 'source_claim', 'segment_ids': ['s0002'],
             'evidence': [{'segment_id': 's0002', 'quote': '讲者举例说明缓存读取。'}]},
        ]},
        {'heading': '计算实例', 'kind': 'example', 'claims': [
            {'claim_id': 'e1', 'text': '输入地址 10，缓存命中并返回数值 7。',
             'kind': 'source_claim', 'segment_ids': ['s0002'],
             'evidence': [{'segment_id': 's0002', 'quote': '输入地址 10，缓存命中并返回数值 7。'}]},
            {'claim_id': 'e2', 'text': '地址 10 命中后读取缓存项，并把数值 7 返回给处理器。',
             'kind': 'explanation', 'segment_ids': ['s0002'], 'evidence': []},
        ]},
    ]
    result = notes._diagram_input(note, 100_000, 'process')
    assert [section['heading'] for section in result['sections']][:2] == ['计算实例', '抽象示例']
    refs = {claim['claim_id'] for section in result['sections'] for claim in section['claims']}
    assert {'e1', 'e2'} <= refs
    example = next(claim for section in result['sections'] for claim in section['claims'] if claim['claim_id'] == 'e1')
    assert example['evidence'] == [{'segment_id': 's0002', 'quote': '输入地址 10，缓存命中并返回数值 7。'}]
    assert len(refs) <= 20


def test_diagram_renders_inside_the_topic_that_its_claims_explain():
    from copy import deepcopy

    note = valid_note()
    note['diagram_specs'] = [{
        'kind': 'mindmap', 'title': '缓存主题',
        'nodes': [
            {'id': 'root', 'label': '缓存', 'kind': 'source_claim', 'claim_refs': ['c2']},
            {'id': 'recent', 'label': '近期数据', 'kind': 'explanation', 'claim_refs': ['c2']},
        ],
        'edges': [{'from': 'root', 'to': 'recent', 'label': '保留'}],
    }]
    diagram = {
        'id': 'mindmap', 'kind': 'mindmap', 'title': '缓存主题',
        'source': 'mindmap', 'filename': 'mindmap.mmd',
        'svg_filename': 'mindmap.svg', 'status': 'ready',
    }
    markdown = notes.render_markdown({}, SEGMENTS, deepcopy(note), [diagram])
    assert markdown.index('## 原理解释') < markdown.index('## 缓存主题') < markdown.index('## 例子与应用')


def test_missing_evidence_retry_identifies_exact_claim_and_preserves_invalid_output(monkeypatch):
    value = valid_note()
    value['sections'][0]['claims'][0]['segment_ids'] = ['s0001', 's0002']
    calls = mock_model(monkeypatch, [value, valid_note()])
    result = notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS)
    repair = calls[1]['messages'][1]['content'].split('资料 JSON：\n', 1)[0]
    assert 'sections[0].claims[0]' in repair
    assert 'c1' in repair and 's0002' in repair
    assert '补齐' in repair
    assert '先前未通过校验的JSON' in repair
    assert '"segment_ids":["s0001","s0002"]' in repair
    assert result['sections'][0]['claims'][0]['segment_ids'] == ['s0001']


def test_strict_schema_rejects_extra_fields_instead_of_silently_accepting_them(monkeypatch):
    value = valid_note()
    value['sections'][0]['claims'][0]['unrequested_field'] = 'private-provider-text'
    mock_model(monkeypatch, [value])
    with pytest.raises(notes.NoteGenerationError) as caught:
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 0})
    assert '额外字段' in str(caught.value)
    assert 'private-provider-text' not in str(caught.value)


def test_structured_output_can_be_explicitly_disabled(monkeypatch):
    calls = mock_model(monkeypatch)
    result = notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'structured_output': False})
    assert 'response_format' not in calls[0] and 'text' not in calls[0]
    assert result['processing']['output_format'] == 'prompt'
    assert result['processing']['structured_output'] is False


@pytest.mark.parametrize('strict', [True, False])
@pytest.mark.parametrize('defect', ['extra', 'no_anchor', 'unbound', 'duplicate_question'])
def test_text_providers_share_evidence_and_field_checks(monkeypatch, strict, defect):
    value = valid_note()
    if defect == 'extra':
        value['html'] = 'extra-provider-field'
    elif defect == 'no_anchor':
        value['sections'][0]['claims'][0]['kind'] = 'explanation'
    elif defect == 'unbound':
        value['sections'][1]['claims'][0]['segment_ids'] = []
    else:
        value['questions'][1]['question'] = value['questions'][0]['question']
    mock_model(monkeypatch, [value])
    with pytest.raises(notes.NoteGenerationError):
        notes.generate_note({}, SEGMENTS, OPTIONS, dict(SETTINGS, structured_output=strict, max_retries=0))


@pytest.mark.parametrize('defect', ['untraceable', 'orphan', 'choice', 'missing_result', 'duplicate_marker'])
def test_process_failure_keeps_body_and_only_rejects_current_figure(monkeypatch, defect):
    spec = dict(kind='process', title='查找一本书', groups=[], example='检查书架上是否有指定图书',
                nodes=[dict(id='shelf', label='书架', kind='source_claim', shape='process', claim_refs=['c1']),
                       dict(id='desk', label='书桌', kind='analogy', shape='end', claim_refs=['c3'])],
                edges=[{'from': 'shelf', 'to': 'desk', 'label': '取出书'}],
                steps=[dict(node_id='shelf', action='找书', data='输入：书名 运算：按名称查找 输出：目标书'),
                       dict(node_id='desk', action='放书', data='输入：目标书 操作：放在手边 输出：可随时翻阅')])
    if defect == 'untraceable':
        spec['nodes'][0]['claim_refs'] = ['c3']
    elif defect == 'orphan':
        spec['nodes'].append(dict(spec['nodes'][0], id='unused'))
    elif defect == 'choice':
        spec['nodes'][0]['shape'] = 'decision'
    elif defect == 'missing_result':
        spec['steps'][0]['data'] = '输入：书名 运算：找书 输出：'
    else:
        spec['steps'][1]['data'] += ' 输出：没有书'
    mock_model(monkeypatch, [valid_note(), dict(diagram_specs=[spec], reason='')])
    result = notes.generate_note({}, SEGMENTS, dict(OPTIONS, diagrams=['process']), dict(SETTINGS, max_retries=0))
    assert result['diagram_specs'][0]['status'] == 'failed'
    assert result['sections'][0]['claims'][0]['text'] == SEGMENTS[0]['text']


@pytest.mark.parametrize('strict', [True, False])
def test_process_lab_recomputed_from_scoped_evidence_without_losing_the_graph(monkeypatch, strict):
    body = valid_note()
    body['sections'][1]['claims'][0]['text'] = '设读数 72，达到阈值 ≥ 70 就触发。'
    lab = dict(op='threshold_ge.v1', inputs=['72', '70'], expected='1', claim_id='c2')
    graph = dict(kind='process', title='阈值判断', groups=[], example='读数 72，阈值 70',
                 nodes=[dict(id=k, label=t, kind='explanation', shape='process', claim_refs=['c2'])
                        for k, t in [('read', '采集'), ('compare', '比较')]],
                 edges=[{'from': 'read', 'to': 'compare', 'label': '传入读数'}],
                 steps=[dict(node_id='read', action='采样', data='输入：当前信号 操作：读数 输出：72'),
                        dict(node_id='compare', action='比较', data='输入：72 操作：比较阈值 70 输出：触发')],
                 experiments=[dict(lab, expected='0'), dict(lab, op='script.v1', code='arbitrary'), lab])
    calls = mock_model(monkeypatch, [body, dict(diagram_specs=[graph], reason='')])
    result = notes.generate_note({}, SEGMENTS, dict(OPTIONS, diagrams=['process']), dict(SETTINGS, structured_output=strict))
    assert len(calls) == 2
    assert result['diagram_specs'][0]['status'] == 'ready'
    assert result['diagram_specs'][0]['experiments'] == [lab]


def test_markdown_claim_audit_keeps_review_detail_out_of_reading_path():
    source = dict(SEGMENTS[0], source_kind='local_asr')
    note = valid_note(source)
    note['sections'][0]['claims'][0].update(requires_review=True, review_reason='核对同音字')
    markdown = notes.render_markdown({}, [source], note)
    body, audit = markdown.split('## 引文与复核记录')
    assert '核对同音字' not in body and '字幕原文（' not in body and '(#s0001)' in body
    assert '尚未人工校对' in audit and '**待核查**' not in audit and '字幕原文（s0001）' in audit and 'c1' in audit


def test_markdown_renderer_cleans_legacy_type_labels_without_dropping_reasoning():
    note = valid_note()
    note['sections'][0]['claims'][0]['text'] = '整理者推导。由给定前提计算，结果为 42。'
    markdown = notes.render_markdown({}, SEGMENTS, note)
    assert '整理者推导' not in markdown
    assert '由给定前提计算，结果为 42。' in markdown


@pytest.mark.parametrize('text', [
    '**来源主张**：缓存有效。',
    '**我的加工·解释**：缓存可以有效。',
    '**我的加工·推导**：所以节省时间。',
    '**整理者推导**。输入相同，结果不同。',
    '**待核查**：具体数值。',
    '整理者推导，结果为 42。',
    '因此我把它整理为一个例子。',
    '视频用一个例子讲缓存。',
    '原视频将缓存比作书桌。',
    '下图是**整理者的候选筛选框架**。',
    '缓存（ ）更快。',
    '下面的具体数值是，不是原例。',
])
def test_generated_note_rejects_editorial_kind_labels_and_narration(monkeypatch, text):
    value = valid_note()
    value['sections'][0]['claims'][0]['text'] = text
    mock_model(monkeypatch, [value])
    with pytest.raises(notes.NoteGenerationError, match='分类标签或编辑旁白'):
        notes.generate_note({}, SEGMENTS, OPTIONS, {**SETTINGS, 'max_retries': 0})


def test_schema_fallback_is_not_repeated_after_retryable_failure(monkeypatch):
    from urllib.error import HTTPError
    calls = []
    def request(req, timeout):
        calls.append(json.loads(req.data))
        if len(calls) <= 2:
            raise HTTPError('https://model.invalid', 400 if len(calls) == 1 else 503, 'private', {}, None)
        return Response(json.dumps({'choices': [{'message': {'content': json.dumps(valid_note())}}]}).encode())
    monkeypatch.setattr(notes_transport, '_open_request', request)
    notes.generate_note({}, SEGMENTS, OPTIONS, SETTINGS)
    assert [p['response_format']['type'] for p in calls] == ['json_schema', 'json_object', 'json_object']


@pytest.mark.parametrize('cancel_after_body', [False, True])
def test_body_ready_callback_delivers_independent_complete_body_before_diagrams(monkeypatch, cancel_after_body):
    calls = mock_model(monkeypatch)
    events, cancelled = [], [False]
    def progress(event):
        events.append(event)
        if event.get('stage') == 'body_ready' and cancel_after_body:
            cancelled[0] = True
    if cancel_after_body:
        with pytest.raises(notes.GenerationCancelled):
            notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['mindmap']}, {**SETTINGS, 'max_retries': 0}, cancelled=lambda: cancelled[0], progress=progress)
        assert len(calls) == 1
    else:
        result = notes.generate_note({}, SEGMENTS, {**OPTIONS, 'diagrams': ['mindmap']}, {**SETTINGS, 'max_retries': 0}, progress=progress)
        assert result['diagram_specs'][0]['status'] == 'failed'
    ready = next(event for event in events if event.get('stage') == 'body_ready')
    assert ready['progress'] == 0.7
    assert ready['note']['sections'] == valid_note()['sections']
    assert ready['note']['coverage']['segment_count'] == len(SEGMENTS)
    assert ready['note']['processing']['all_segments_processed'] is True
    assert ready['note']['diagram_specs'] == []
    assert events.index(ready) < next((i for i, event in enumerate(events) if event.get('stage') == 'diagram'), len(events))


def current_body_and_mindmap(prefix='current_'):
    value = valid_note()
    for section in value['sections']:
        for claim in section['claims']:
            claim['claim_id'] = prefix + claim['claim_id']
    spec = {'kind': 'mindmap', 'title': '当前正文的缓存关系', 'nodes': [{'id': 'a', 'label': '缓存', 'kind': 'source_claim', 'claim_refs': [prefix + 'c1'], 'shape': 'process'}, {'id': 'b', 'label': '减少重复工作', 'kind': 'explanation', 'claim_refs': [prefix + 'c2'], 'shape': 'process'}], 'edges': [{'from': 'a', 'to': 'b', 'label': '作用'}]}
    return value, spec


def test_regenerate_diagrams_uses_current_claim_ids_without_generating_or_mutating_body(monkeypatch):
    from copy import deepcopy
    value, spec = current_body_and_mindmap()
    original = deepcopy(value)
    calls = mock_model(monkeypatch, [{'diagram_specs': [spec], 'reason': ''}])
    monkeypatch.setattr(notes, 'generate_note', lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError('body generation must not run')))
    result = notes.regenerate_diagrams(value, ['mindmap'], SETTINGS)
    assert result[0]['status'] == 'ready'
    assert result[0]['nodes'][0]['claim_refs'] == ['current_c1']
    assert len(calls) == 1
    assert calls[0]['response_format']['json_schema']['name'] == 'edgenote_mindmap'
    prompt = calls[0]['messages'][1]['content']
    assert '全篇知识总览' in prompt and 'current_c1' in prompt
    assert value == original


def test_regenerate_diagrams_rejects_refs_from_a_new_body_and_continues_other_kinds(monkeypatch):
    from urllib.error import HTTPError
    value, spec = current_body_and_mindmap()
    calls = mock_model(monkeypatch, [HTTPError('https://model.invalid', 503, 'private-error', {}, None), {'diagram_specs': [spec], 'reason': ''}])
    result = notes.regenerate_diagrams(value, ['structure', 'mindmap'], {**SETTINGS, 'max_retries': 0})
    assert [item['status'] for item in result] == ['failed', 'ready']
    assert '503' in result[0]['error'] and 'private-error' not in result[0]['error']
    assert len(calls) == 2
    spec['nodes'][0]['claim_refs'] = ['new_body_claim']
    mock_model(monkeypatch, [{'diagram_specs': [spec], 'reason': ''}])
    failed = notes.regenerate_diagrams(value, ['mindmap'], {**SETTINGS, 'max_retries': 0})
    assert failed[0]['status'] == 'failed'
    assert 'claim_refs' in failed[0]['error']


@pytest.mark.parametrize('structured_output', [True, False])
def test_regenerate_mindmap_repairs_noncontract_style_fields_in_both_output_modes(monkeypatch, structured_output):
    from copy import deepcopy
    value, spec = current_body_and_mindmap()
    styled = deepcopy(spec)
    styled['nodes'][0]['color'] = '#fff'
    calls = mock_model(monkeypatch, [
        {'diagram_specs': [styled], 'reason': ''},
        {'diagram_specs': [spec], 'reason': ''},
    ])

    result = notes.regenerate_diagrams(value, ['mindmap'], {**SETTINGS, 'structured_output': structured_output})

    assert notes.validate_diagram_specs(result, {'current_c1', 'current_c2'}) == result
    assert result[0]['status'] == 'ready'
    assert result[0]['nodes'] == spec['nodes']
    assert len(calls) == 2
    assert 'output.diagram_specs[0].nodes[0] 包含 JSON Schema 不允许的额外字段' in calls[1]['messages'][1]['content']


def test_regenerate_diagram_cache_is_bound_to_current_body_and_model_not_key(monkeypatch, tmp_path):
    value, spec = current_body_and_mindmap()
    changed, changed_spec = current_body_and_mindmap('changed_')
    calls = mock_model(monkeypatch, [{'diagram_specs': [spec], 'reason': ''}, {'diagram_specs': [changed_spec], 'reason': ''}])
    first = notes.regenerate_diagrams(value, ['mindmap'], SETTINGS, checkpoint_dir=tmp_path)
    second = notes.regenerate_diagrams(value, ['mindmap'], {**SETTINGS, 'api_key': 'rotated-secret'}, checkpoint_dir=tmp_path)
    assert first == second and len(calls) == 1
    third = notes.regenerate_diagrams(changed, ['mindmap'], SETTINGS, checkpoint_dir=tmp_path)
    assert third[0]['nodes'][0]['claim_refs'] == ['changed_c1'] and len(calls) == 2
    notes.regenerate_diagrams(changed, ['mindmap'], {**SETTINGS, 'model': 'another-configured-model'}, checkpoint_dir=tmp_path)
    assert len(calls) == 3
    assert all('test-secret' not in path.read_text('utf-8') and 'rotated-secret' not in path.read_text('utf-8') for path in tmp_path.rglob('*.json'))


def test_regenerate_diagrams_cancellation_and_invalid_current_claim_ids(monkeypatch):
    value, spec = current_body_and_mindmap()
    calls = mock_model(monkeypatch, [{'diagram_specs': [spec], 'reason': ''}])
    with pytest.raises(notes.GenerationCancelled):
        notes.regenerate_diagrams(value, ['mindmap'], SETTINGS, cancelled=lambda: True)
    value['sections'][1]['claims'][0]['claim_id'] = value['sections'][0]['claims'][0]['claim_id']
    with pytest.raises(notes.NoteGenerationError, match='claim_id'):
        notes.regenerate_diagrams(value, ['mindmap'], SETTINGS)
    assert calls == []


def test_diagram_prompt_requires_internal_units_and_running_example_not_selection_cards():
    prompt = notes.DIAGRAM_SYSTEM_PROMPT
    assert '真实组成' in prompt and '内部层级' in prompt and '接口' in prompt
    assert '条件、优点、部署、选型只能作旁注' in prompt
    assert '不能充当内部单元' in prompt
    assert '不补造来源未提供' in prompt
    assert '3—6步' in prompt and '具体输入数值' in prompt
    assert '中间状态' in prompt and '运算：规则和代入值或动作。输出：新的数值或状态。' in prompt
    assert '不能以判断选型、部署或知识总结代替机制运行' in prompt
    assert '30个中文字符' in prompt
    assert 'A(1,1)' not in prompt and 'Tensor' not in prompt


def test_batch_scope_limitations_stay_local_while_real_boundaries_remain_global():
    fragments, batches = [], []
    for index in range(7):
        fragment = valid_note()
        fragment['summary'] = f'第{index + 1}批核心内容。'
        fragment['limitations'] = [
            f'本笔记只覆盖第{index + 1}/7批，尚未解释该部分机制。',
            f'本笔记仅依据第{index + 1}/7批字幕展开，缺少其他部分证据。',
            '具体架构条件仅适用于该来源说明的处理器实现。',
            '来源事实尚未外部核查。',
        ]
        fragments.append(fragment)
        batches.append([{'segment_id': f's{index:02d}', 'text': '说明。', 'start_ms': index, 'end_ms': index + 1}])
    note = notes._assemble_body(fragments, batches, {'title': '长篇说明'})
    global_text = '\n'.join(note['limitations'])
    assert all(f'本笔记只覆盖第{i}/7批' not in global_text for i in range(1, 8))
    assert all(f'本笔记仅依据第{i}/7批' not in global_text for i in range(1, 8))
    assert '具体架构条件仅适用于该来源说明的处理器实现。' in global_text
    assert '来源事实尚未外部核查。' in global_text
    boundaries = [item for section in note['sections'] for item in section.get('batch_limitations', [])]
    assert note['sections'][0]['batch_indices'] == list(range(1, 8))
    for index in range(1, 8):
        assert any(item.startswith(f'第{index}部分的局部证据边界：该部分只覆盖第{index}/7批') for item in boundaries)
    note['coverage'] = {'start_ms': 0, 'end_ms': 7, 'notice': '测试覆盖', 'timeline': 'test'}
    markdown = notes.render_markdown({}, [], note)
    assert '局部证据边界' in markdown
    assert '本笔记只覆盖第1/7批' not in '\n'.join(line for line in markdown.splitlines() if line.startswith('- '))
    assert note['body_generated_at']


def test_legacy_batch_metadata_migrates_without_changing_body_claims():
    from copy import deepcopy
    legacy = valid_note()
    legacy['sections'] = []
    for batch in range(1, 3):
        section = deepcopy(valid_note()['sections'][0])
        section['heading'] = f'第{batch}部分 · 知识结构'
        section['batch_index'] = batch
        legacy['sections'].append(section)
    legacy['limitations'] = [
        '第1部分的局部边界：该部分只覆盖第1/2批，尚未解释NPU路径。',
        '第1部分的局部边界：该实现依赖其来源所述的访存条件。',
        '第2部分的局部边界：来源事实尚未外部核查。',
    ]
    legacy['generated_at'] = '2026-11-18T01:00:00+00:00'
    before_claims = deepcopy([section['claims'] for section in legacy['sections']])
    migrated = notes.normalize_batch_metadata(legacy)
    assert [section['claims'] for section in migrated['sections']] == before_claims
    assert migrated['sections'][0]['batch_limitations'] == ['第1部分的局部证据边界：该部分只覆盖第1/2批，尚未解释NPU路径。']
    assert migrated['sections'][1].get('batch_limitations', []) == []
    assert migrated['limitations'] == ['该实现依赖其来源所述的访存条件。', '来源事实尚未外部核查。']
    assert migrated['generated_at'] == legacy['generated_at']
    assert legacy['limitations'][0].startswith('第1部分的局部边界：')


def test_direct_style_preserves_negative_conditions_code_and_verbatim_evidence():
    source = dict(SEGMENTS[0], text='视频用缓存打比方。')
    note = valid_note(source)
    note['sections'][0]['claims'][0]['text'] = '视频用户调用 `read()`。缓存未命中时不能直接返回旧值。'
    notes.validate_generated_body(note)
    assert '视频用缓存打比方。' in notes.render_markdown({}, [source], note)
    note['questions'][0]['answer'] = '原片把书桌比作缓存。'
    with pytest.raises(ValueError, match=r'questions\[0\].answer'):
        notes.validate_generated_body(note)


def test_diagram_labels_follow_direct_style():
    import json
    from pathlib import Path
    folder = Path(__file__).resolve().parents[1] / 'docs/workflow/example'
    body = json.loads((folder / 'body.json').read_text('utf8'))
    graph = json.loads((folder / 'process.json').read_text('utf8'))
    graph['diagram_specs'][0]['steps'][0]['action'] = '视频将热量传递给温控装置。'
    with pytest.raises(ValueError, match=r'steps\[0\].action'):
        notes.validate_generated_diagram(graph, 'process', notes._diagram_input(body, 36000, 'process'))
