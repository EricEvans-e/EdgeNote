import io
import json
import sys
import zipfile
import types
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1] / 'apps/server'))


def test_store_survives_restart_and_claim_is_exclusive(tmp_path):
    from edgenote.store import Store
    db = Store(tmp_path)
    first = db.create({'title': '测试', 'options': {}})
    assert db.claim()['id'] == first['id']
    assert db.claim() is None
    Store(tmp_path).recover()
    assert db.get(first['id'])['status'] == 'interrupted'
    db.update(first['id'], status='queued')
    assert db.claim()['id'] == first['id']


def test_recovery_scans_running_jobs_older_than_the_list_page(tmp_path):
    from edgenote.store import Store
    db = Store(tmp_path)
    old = db.create({'title': 'old', 'options': {}})
    db.claim()
    for index in range(205):
        db.create({'title': str(index), 'options': {}})
    assert old['id'] not in {row['id'] for row in db.list()}
    db.recover()
    assert db.get(old['id'])['status'] == 'interrupted'


def test_settings_never_returns_or_writes_secrets(tmp_path):
    from edgenote.settings import Settings
    manager = Settings(tmp_path, {})
    manager.update({'base_url': 'https://example.com/v1', 'model': 'test-model',
                    'api_key': 'PRIVATE_TEST_TOKEN', 'cookie': 'session=PRIVATE_TEST_COOKIE',
                    'reasoning_effort': 'xhigh'})
    assert manager.public()['has_api_key']
    assert manager.public()['reasoning_effort'] == 'xhigh'
    assert 'PRIVATE_TEST' not in json.dumps(manager.public())
    assert 'PRIVATE_TEST' not in (tmp_path / 'settings.json').read_text('utf8')
    manager.update({'model': 'new-model', 'api_key': ''})
    assert manager.private()['api_key'] == 'PRIVATE_TEST_TOKEN'
    manager.update({'clear_key': True, 'clear_cookie': True})
    assert not manager.public()['has_api_key']
    assert not manager.public()['has_cookie']


def test_saving_nonsecret_settings_does_not_touch_os_keyring(tmp_path, monkeypatch):
    from edgenote.settings import Settings
    fake = types.SimpleNamespace(errors=types.SimpleNamespace(PasswordDeleteError=KeyError),
        get_password=lambda *args: None,
        set_password=lambda *args: (_ for _ in ()).throw(AssertionError('keyring should not be touched')),
        delete_password=lambda *args: (_ for _ in ()).throw(AssertionError('keyring should not be touched')))
    monkeypatch.setitem(sys.modules, 'keyring', fake)
    manager = Settings(tmp_path, {})
    manager.update({'model': 'new-model', 'persist_key': False})
    assert manager.public()['model'] == 'new-model'


@pytest.fixture
def client(tmp_path):
    from edgenote.app import create_app
    app = create_app(workspace=tmp_path, start_worker=False)
    with TestClient(app) as c:
        yield c


def test_upload_is_queued_with_original_and_mapping(client):
    response = client.post('/api/jobs', data={'title': '剪辑', 'timeline': 'offset',
                          'offset_seconds': '30', 'diagrams': '["mindmap"]'},
                          files={'file': ('示例.srt', b'1\n00:00:00,000 --> 00:00:02,000\nhello\n')})
    assert response.status_code == 200, response.text
    job = response.json()
    assert job['status'] == 'queued'
    assert job['options']['offset_ms'] == 30000
    assert job['original_filename'] == '示例.srt'
    assert client.get('/api/jobs').json()[0]['id'] == job['id']


def test_supplement_input_clears_body_edit_guard(client):
    job = client.app.state.store.create({
        'title': '已有修订', 'status': 'ready', 'markdown': '# 已修订',
        'manual_edited': True, 'body_edited': True, 'note': {'title': '旧笔记'},
    })
    response = client.post(
        f'/api/jobs/{job["id"]}/input',
        files={'file': ('补充.srt', b'1\n00:00:00,000 --> 00:00:01,000\nnew source\n')},
        data={'timeline': 'local', 'offset_seconds': '0'},
    )
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated['manual_edited'] is False
    assert updated['body_edited'] is False
    assert updated['note'] is None


def test_mkv_is_accepted_by_the_upload_api(client):
    response = client.post('/api/jobs', data={'title': '视频'},
        files={'file': ('课堂.mkv', b'not transcoded at intake')})
    assert response.status_code == 200, response.text
    assert response.json()['original_filename'] == '课堂.mkv'


def test_rejects_invalid_upload_and_path_names(client):
    assert client.post('/api/jobs', data={'input': ''}).status_code == 422
    assert client.post('/api/jobs', files={'file': ('../../evil.exe', b'x')}).status_code == 422
    assert client.post('/api/jobs', data={'input': 'http://127.0.0.1/internal'}).status_code == 422


def test_cancel_and_retry_are_durable(client):
    j = client.post('/api/jobs', data={'input': 'BV1wbcdeWENh'}).json()
    assert client.post(f'/api/jobs/{j["id"]}/cancel').json()['status'] == 'cancelled'
    assert client.post(f'/api/jobs/{j["id"]}/retry').json()['status'] == 'queued'


def test_manual_edit_marks_evidence_and_zip_is_portable(client):
    app = client.app
    job = app.state.store.create({'title': '手工检查', 'markdown': '# 内容\n原稿', 'status': 'ready',
                                  'source': {}, 'segments': [], 'options': {}, 'note': {'title': '内容'}})
    edited = client.put(f'/api/jobs/{job["id"]}/markdown', json={'markdown': '# 内容\n新结论'}).json()
    assert edited['manual_edited'] is True
    assert edited['revision'] == 2
    assert '人工修订' in edited['markdown']
    export = client.get(f'/api/jobs/{job["id"]}/download?format=zip')
    assert export.status_code == 200
    with zipfile.ZipFile(io.BytesIO(export.content)) as z:
        assert '笔记.md' in z.namelist()
        manifest = json.loads(z.read('manifest.json'))
        assert manifest['manual_edited'] is True
        assert '人工修订' in z.read('笔记.md').decode('utf8')


def test_archive_preserves_existing_and_prevents_duplicate_write(client, tmp_path):
    (tmp_path / '索引.md').write_text('# 知识索引\n\n正式知识条目：**1**。\n\n## 知识条目\n\n'
        '| 条目 ID | 标题与笔记 | 主主题 | 标签 | 提取状态 | 整理状态 | 核查状态 | 收藏日期 |\n'
        '| --- | --- | --- | --- | --- | --- | --- | --- |\n'
        '| old | 旧条目 | 技术 | 测试 | 完整 | 完成 | 未核查 | 2026-11-17 |\n\n## 专题\n', 'utf8')
    job = client.app.state.store.create({'title': '测试归档', 'markdown': '# 测试归档\n内容',
              'status': 'ready', 'source': {'bvid': 'BV1234567890', 'cid': 1}, 'options': {},
              'segments': [], 'diagrams': [], 'note': {'tags': ['测试']}})
    first = client.post(f'/api/jobs/{job["id"]}/archive')
    assert first.status_code == 200, first.text
    result = first.json()
    assert Path(result['path']).exists()
    again = client.post(f'/api/jobs/{job["id"]}/archive').json()
    assert again['duplicate']
    index = (tmp_path / '索引.md').read_text('utf8')
    assert '| old |' in index
    assert result['entry_id'] in index
    assert '正式知识条目：**2**' in index


def test_assets_not_in_manifest_and_cross_origin_writes_blocked(client):
    j = client.app.state.store.create({'title': '测试'})
    assert client.get(f'/api/jobs/{j["id"]}/assets/secrets.json').status_code == 404
    assert client.post('/api/jobs', data={'input': 'BV1wbcdeWENh'},
                       headers={'Origin': 'https://attacker.example'}).status_code == 403


def test_job_history_can_page_beyond_two_hundred_entries(client):
    for i in range(205):
        client.app.state.store.create({'title': str(i), 'status': 'ready'})
    first = client.get('/api/jobs?limit=50&offset=0').json()
    second = client.get('/api/jobs?limit=50&offset=50').json()
    last = client.get('/api/jobs?limit=50&offset=200').json()
    assert len(first) == len(second) == 50
    assert len(last) == 5
    assert not {x['id'] for x in first} & {x['id'] for x in second}


def test_input_validation_handles_invalid_ports_without_server_error(client):
    for link in ('https://www.bilibili.com:abc/video/BV1wbcdeWENh',
                 'https://www.bilibili.com:999999/video/BV1wbcdeWENh'):
        assert client.post('/api/jobs', data={'input': link}).status_code == 422


def test_advanced_model_settings_are_validated_without_returning_key(client):
    r = client.put('/api/settings', json={'stream': True, 'timeout_seconds': 120,
          'context_window_tokens': 64000, 'max_output_tokens_limit': 20000,
          'reasoning_effort': 'xhigh'})
    assert r.status_code == 200, r.text
    assert r.json()['stream'] is True
    assert r.json()['timeout_seconds'] == 120
    assert r.json()['reasoning_effort'] == 'xhigh'
    assert client.put('/api/settings', json={'context_window_tokens': 2}).status_code == 422
    assert client.put('/api/settings', json={'reasoning_effort': 'unbounded'}).status_code == 422


def test_diagram_only_edits_still_allow_model_regeneration(client):
    j=client.app.state.store.create({'title':'保留修订','status':'ready','note':{'title':'知识'},
        'markdown':'# 原内容\n正文保持','manual_edited':True,'body_edited':False,'options':{'diagrams':['mindmap']}})
    r=client.post(f'/api/jobs/{j["id"]}/diagrams/regenerate',json={'kinds':['structure']})
    assert r.status_code == 200, r.text
    assert r.json()['markdown']==j['markdown']
    assert r.json()['status']=='queued'
    assert r.json()['regenerate_diagrams']==['structure']


@pytest.mark.parametrize('flags', [{'manual_edited': True}, {'manual_edited': True, 'body_edited': True}])
def test_model_diagrams_reject_changed_body_including_legacy_edits(client, flags):
    store = client.app.state.store
    j = store.create({'title': '人工新稿', 'status': 'ready', 'note': {'title': '旧结构'},
        'markdown': '# 已删除旧知识的新正文', **flags})
    response = client.post(f'/api/jobs/{j["id"]}/diagrams/regenerate', json={'kinds': ['mindmap']})
    assert response.status_code == 409
    assert '正文' in response.json()['detail']
    assert store.get(j['id'])['status'] == 'ready'
    assert store.get(j['id'])['markdown'] == j['markdown']


def test_markdown_edit_records_body_change_separately(client):
    j = client.app.state.store.create({'title': '修订', 'status': 'ready', 'markdown': '# 旧正文'})
    response = client.put(f'/api/jobs/{j["id"]}/markdown', json={'markdown': '# 新正文'})
    assert response.status_code == 200
    assert response.json()['body_edited'] is True


def test_original_download_only_reads_manifest_files_in_job(client, tmp_path):
    from edgenote.artifacts import job_dir
    j=client.app.state.store.create({'title':'原始资料'})
    directory=job_dir(tmp_path,j['id'])
    (directory/'data.srt').write_text('source text','utf8')
    client.app.state.store.update(j['id'],original_assets=[
        {'path':'data.srt','original_filename':'字幕.srt'}, {'path':'../../secrets','original_filename':'secrets'}])
    response=client.get(f'/api/jobs/{j["id"]}/originals/0')
    assert response.status_code==200 and response.text=='source text'
    assert client.get(f'/api/jobs/{j["id"]}/originals/1').status_code==404


def test_webp_original_is_served_with_image_mime_type(client, tmp_path):
    from edgenote.artifacts import job_dir
    job = client.app.state.store.create({'title': '动画素材'})
    directory = job_dir(tmp_path, job['id'])
    (directory / 'animation.webp').write_bytes(b'RIFF\x04\x00\x00\x00WEBP')
    client.app.state.store.update(job['id'], original_assets=[
        {'path': 'animation.webp', 'kind': 'source', 'original_filename': 'animation.webp'}
    ])

    response = client.get(f'/api/jobs/{job["id"]}/originals/0')

    assert response.status_code == 200
    assert response.headers['content-type'] == 'image/webp'


def test_validation_errors_never_echo_submitted_credentials(client):
    credential='SECRET_'+'x'*4001
    response=client.put('/api/settings',json={'api_key':credential})
    assert response.status_code==422
    assert 'SECRET_' not in response.text


def test_retry_never_overwrites_manual_body_after_cancel(client):
    j=client.app.state.store.create({'title':'修订','status':'cancelled','markdown':'# 人工新稿',
        'manual_edited':True,'note':{'title':'旧结构'}})
    response=client.post(f'/api/jobs/{j["id"]}/retry')
    assert response.status_code==409
    assert client.get(f'/api/jobs/{j["id"]}').json()['markdown']=='# 人工新稿'


def test_existing_case_demo_loads_new_selection_and_branch_charts(client, tmp_path):
    from pathlib import Path
    note_dir = tmp_path / '笔记/20261117-CPU-GPU-NPU'
    raw_dir = tmp_path / '原始资料/20261117-CPU-GPU-NPU'
    note_dir.mkdir(parents=True)
    raw_dir.mkdir(parents=True)
    (raw_dir / '字幕-ai-zh.json').write_text('{"body":[{"from":0,"to":1,"content":"原视频片段"}]}', 'utf8')
    (note_dir / '笔记.md').write_text('# 案例\n\n![选择](处理器选择逻辑.png)\n\n![分支](GPU分支分歧.png)', 'utf8')
    for stem in ('思维导图', '处理器选择逻辑', 'GPU分支分歧'):
        (note_dir / f'{stem}.mmd').write_text(f'mindmap\n  root(({stem}))\n', 'utf8')
        (note_dir / f'{stem}.svg').write_text('<svg/>', 'utf8')
        (note_dir / f'{stem}.png').write_bytes(b'\x89PNG\r\n\x1a\nexample')
    response = client.post('/api/demo')
    assert response.status_code == 200, response.text
    demo = response.json()
    assert demo['read_only'] is True
    assert not demo['markdown'].startswith('> 既有案例预览')
    assert {diagram['id'] for diagram in demo['diagrams']} == {'mindmap', 'selection', 'gpu-branch'}
    assert '处理器选择逻辑.png' in demo['markdown']
    assert 'GPU分支分歧.png' in demo['markdown']
    endpoint = '/api/jobs/' + demo['id']
    (note_dir / '笔记.md').write_text('# 处理器分工', 'utf8')
    assert client.get(endpoint).json()['markdown'] == '# 处理器分工'
    assert client.get(endpoint + '/download').text == '# 处理器分工'
    (note_dir / '笔记.md').unlink()
    assert client.get(endpoint).json()['markdown'] == demo['markdown']
