import json
import re
from pathlib import Path

from fastapi.testclient import TestClient
from edgenote.app import create_app
from edgenote.artifacts import archive_job, job_dir
from edgenote import reader


def test_read_only_library_with_no_media_and_portable_export(tmp_path, monkeypatch):
    # The API contract can be checked without a Node build.
    monkeypatch.setattr(reader, '__file__', str(tmp_path / 'apps/server/edgenote/reader.py'))
    dist = tmp_path / 'apps/web/dist/reader'
    dist.mkdir(parents=True)
    (dist / 'reader.js').write_text('void 0', 'utf8')
    (dist / 'reader.css').write_text('body{}', 'utf8')
    app = create_app(tmp_path, start_worker=False)
    with TestClient(app) as client:
        store = app.state.store
        segment = dict(segment_id='s0001', start_ms=10, end_ms=2500, text='测试文本')
        note = dict(sections=[dict(heading='原理', claims=[dict(claim_id='c1', kind='source_claim',
                         text='跨层传输，设独立尝试的成功概率为 0.4，比较 3 次和 5 次。', segment_ids=['s0001'])])],
                    diagram_specs=[dict(kind='process', steps=[dict(action='搬运', data='9', node_id='a')],
                      experiments=[dict(op='independent_trials.v1', claim_id='c1', inputs=['0.4','3','5'], expected='0.92224')])])
        job = store.create(dict(status='ready', title='传输教学', source={}, segments=[segment],
                                note=note, markdown='# 测试\n\n## 单元\n\n跨层传输</script>\n\n![图](flow.svg)',
                                input='PRIVATE_USER_INPUT', diagrams=[dict(id='flow', status='ready', kind='process',
                                filename='flow.mmd', svg_filename='flow.svg', source='flowchart TD')]))
        assets = job_dir(tmp_path, job['id']) / 'assets'
        assets.mkdir()
        (assets / 'flow.svg').write_text('<svg/>')
        (assets / 'flow.mmd').write_text('flowchart TD')
        archive_job(tmp_path, store, job)
        entry, = client.get('/api/library', params={'q':'跨层'}).json()
        assert not client.get('/api/library', params={'q':'不存在'}).json()
        path = '/api/jobs/' + entry['id']
        assert client.get(path).json()['segments'][0]['text'] == '测试文本'
        assert client.get(path + '/assets/flow.svg').status_code == 200
        assert client.get(path + '/assets/manifest.json').status_code == 404
        assert client.put(path + '/markdown', json={'markdown':'替换'}).status_code == 404
        for key in (entry['id'], job['id']):
            response = client.get('/api/jobs/' + key + '/download?format=html')
            assert response.status_code == 200
            assert 'PRIVATE_USER_INPUT' not in response.text
            assert '跨层传输</script>' not in response.text
            data = json.loads(re.search(r'id="reading-data">(.*?)</script>', response.text, re.S)[1])
            assert data['images']['flow.svg'].startswith('data:image/svg+xml;base64,')
            assert data['job']['note']['diagram_specs'][0]['steps'][0]['action'] == '搬运'
            assert data['job']['note']['diagram_specs'][0]['experiments'][0]['expected'] == '0.92224'
            assert len(data['job']['segments']) == 1
        store.update(job['id'], body_edited=True, manual_edited=True, markdown='# 修订正文')
        revised = client.get('/api/jobs/' + job['id'] + '/download?format=html')
        assert '跨层传输' not in revised.text and '搬运' not in revised.text
        assert len(store.list()) == 1
