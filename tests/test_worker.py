import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / 'apps/server'))


def test_inline_diagram_revision_preserves_author_caption_and_later_sections():
    from edgenote.worker import replace_diagrams
    old = dict(kind='process', title='生成的标题', filename='old.mmd', svg_filename='old.svg')
    new = dict(old, status='ready', filename='new.mmd', svg_filename='new.svg')
    text = '## 机制\n\n![保留我的说明](old.svg)\n\n[源图](old.mmd)\n\n## 边界\n\n保留限制。\n'
    revised = replace_diagrams(text, [old], [new])
    assert revised == text.replace('old.', 'new.')


def test_inline_diagram_revision_keeps_multiple_authored_references_in_place():
    from edgenote.worker import replace_diagrams
    old = dict(kind='mindmap', title='Generated title', filename='old.mmd', svg_filename='old.svg')
    new = dict(old, status='ready', filename='new.mmd', svg_filename='new.svg')
    text = ('# Note\\n\\n## Main idea\\n\\n![My caption](old.svg)\\n\\n'
            '## Details\\n\\n![The same figure in the explanation](old.svg)\\n')
    revised = replace_diagrams(text, [old], [new])
    assert revised == text.replace('old.', 'new.')


def test_cancelled_extraction_cannot_replace_a_newer_subtitle_upload(tmp_path, monkeypatch):
    from edgenote import acquisition, worker
    from edgenote.store import Store

    entered = threading.Event()
    release = threading.Event()
    old_segments = [{'segment_id': 's0001', 'start_ms': 0, 'end_ms': 1000, 'text': 'old transcript'}]

    def delayed_fetch(_source, cookie='', asset_dir=None, track_id=None):
        entered.set()
        assert release.wait(3)
        return old_segments, {'method': 'platform subtitle'}

    monkeypatch.setattr(acquisition, 'fetch_subtitles', delayed_fetch)
    store = Store(tmp_path / '.edgenote')
    source = {'title': 'Video', 'bvid': 'BV1234567890', 'page': 1, 'url': 'https://www.bilibili.com/video/BV1234567890'}
    created = store.create({'title': 'Video', 'source': source, 'input': '', 'page': 1,
                            'options': {'diagrams': [], 'allow_asr': False}, 'status': 'queued'})
    original_run = store.claim()
    thread = threading.Thread(target=worker.run_job, args=(tmp_path, store, original_run,
        {'base_url': 'https://example.test/v1', 'model': 'test', 'api_key': 'test', 'api_mode': 'responses'}))
    thread.start()
    assert entered.wait(3)

    store.update(created['id'], status='cancelled', message='cancelled')
    store.update(created['id'], status='queued', segments=[], upload_path='inputs/new.srt',
                 original_filename='new.srt', message='new subtitle uploaded')
    newer_run = store.claim()
    assert newer_run['run_id'] != original_run['run_id']
    release.set()
    thread.join(3)
    assert not thread.is_alive()

    current = store.get(created['id'])
    assert current['upload_path'] == 'inputs/new.srt'
    assert current['segments'] == []
    assert current['run_id'] == newer_run['run_id']


def test_offset_cannot_be_mapped_past_known_video_duration(tmp_path, monkeypatch):
    from edgenote import acquisition, worker
    from edgenote.store import Store
    store = Store(tmp_path / '.edgenote')
    j = store.create({'title': 'Video', 'source': {'title': 'Video', 'duration_seconds': 2},
        'upload_path': 'inputs/clip.srt', 'original_filename': 'clip.srt',
        'options': {'timeline': 'offset', 'offset_ms': 5000, 'diagrams': []}})
    folder = tmp_path / '.edgenote/jobs' / j['id'] / 'inputs'
    folder.mkdir(parents=True)
    (folder / 'clip.srt').write_text('1\n00:00:00,000 --> 00:00:01,000\nhello\n', 'utf8')
    worker.run_job(tmp_path, store, store.claim(), {})
    current = store.get(j['id'])
    assert current['status'] == 'waiting_input'
    assert current['error_code'] == 'invalid_timeline'
    assert current['segments'] == []


def test_graph_regeneration_uses_current_claims_and_preserves_manual_body(tmp_path, monkeypatch):
    from edgenote import worker, notes, diagrams
    from edgenote.store import Store
    from edgenote.artifacts import job_dir
    store=Store(tmp_path/'.edgenote')
    current_note={'title':'当前知识','summary':'保留','sections':[{'heading':'原理','claims':[
        {'claim_id':'old_c1','text':'当前解释','kind':'explanation','segment_ids':['s0001']}]}],
        'diagram_specs':[],'tags':[],'limitations':[],'questions':[]}
    source={'title':'当前知识','duration_seconds':1}
    j=store.create({'title':'当前知识','source':source,'segments':[
        {'segment_id':'s0001','start_ms':0,'end_ms':1000,'text':'原字幕'}],
        'note':current_note,'markdown':'# 原稿\n\nMANUAL UNIQUE BODY\n','manual_edited':True,'body_edited':False,
        'regenerate_diagrams':['mindmap'],'options':{'diagrams':[]},'status':'queued'})
    def forbidden_body(*args,**kwargs):
        raise AssertionError('单独补图不可重新生成正文')
    def regenerate(note,kinds,settings,**kwargs):
        assert note['sections'][0]['claims'][0]['claim_id']=='old_c1'
        return [{'kind':'mindmap','status':'ready','title':'当前图','nodes':[
            {'id':'a','label':'当前解释','kind':'explanation','claim_refs':['old_c1']}],'edges':[]}]
    def render(note,kinds,out_dir):
        out_dir.mkdir(parents=True,exist_ok=True)
        (out_dir/'mindmap.mmd').write_text('mindmap\n  root((当前解释))\n','utf8')
        (out_dir/'mindmap.svg').write_text('<svg/>','utf8')
        return [{'id':'mindmap','kind':'mindmap','title':'当前图','source':'mindmap\n  root((当前解释))\n',
            'filename':'mindmap.mmd','svg_filename':'mindmap.svg','status':'ready'}]
    monkeypatch.setattr(notes,'generate_note',forbidden_body)
    monkeypatch.setattr(notes,'regenerate_diagrams',regenerate)
    monkeypatch.setattr(diagrams,'build_diagrams',render)
    worker.run_job(tmp_path,store,store.claim(),{'base_url':'https://example.test','model':'m','api_key':'fake'})
    result=store.get(j['id'])
    assert result['status']=='ready'
    assert 'MANUAL UNIQUE BODY' in result['markdown']
    assert result['note']['sections'][0]['claims'][0]['claim_id']=='old_c1'
    assert (job_dir(tmp_path,j['id'])/'revisions/0001.md').read_text('utf8')==j['markdown']


def test_queued_legacy_body_edits_never_send_stale_note_to_model(tmp_path, monkeypatch):
    from edgenote import worker, notes
    from edgenote.store import Store
    store = Store(tmp_path / '.edgenote')
    j = store.create({'title': '新稿', 'source': {'title': '原来源'},
        'segments': [{'segment_id': 's0001', 'start_ms': 0, 'end_ms': 1000, 'text': '旧知识'}],
        'note': {'title': '旧结构'}, 'markdown': '# 旧知识已被删除', 'manual_edited': True,
        'regenerate_diagrams': ['mindmap'], 'status': 'queued'})
    calls = []
    monkeypatch.setattr(notes, 'regenerate_diagrams', lambda *args, **kwargs: calls.append(args) or [])
    worker.run_job(tmp_path, store, store.claim(), {'base_url': 'https://example.test', 'model': 'm'})
    result = store.get(j['id'])
    assert calls == []
    assert result['error_code'] == 'manual_body_changed'
    assert result['markdown'] == j['markdown']
