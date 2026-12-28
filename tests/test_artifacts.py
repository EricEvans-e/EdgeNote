import io
import json
import zipfile
from pathlib import Path

import pytest

from edgenote import artifacts
from edgenote.store import Store


def ready_job(tmp_path, **values):
    store = Store(tmp_path / '.edgenote')
    job = store.create(dict(title='处理器知识', markdown='# 处理器知识\n\n[字幕](#s0001)\n',
        status='ready', source={'bvid': 'BV1234567890', 'cid': 7,
            'url': 'https://www.bilibili.com/video/BV1234567890?p=2', 'author': '作者',
            'source_published_at': '2025-01-02'},
        segments=[{'segment_id': 's0001', 'start_ms': 0, 'end_ms': 1000, 'text': '知识'}],
        note={'tags': ['处理器'], 'primary_topic': '技术与工具'}, **values))
    return store, job


def put(work, name, content):
    target = work / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    return target


def test_manifest_never_exports_runtime_paths_credentials_or_signed_urls(tmp_path):
    _, job = ready_job(tmp_path)
    job['source'].update(cookie='PRIVATE_COOKIE', subtitle_url='https://cdn.test/a?auth_key=PRIVATE_SIGN',
                         local_path='C:/private/cache')
    job['options'] = {'depth': 'standard', 'api_key': 'PRIVATE_KEY', 'base_url': 'https://private.test/v1'}
    job['coverage'] = {'raw_subtitle_path': 'C:/private/cache.json', 'method': 'platform_subtitle'}
    encoded = json.dumps(artifacts.manifest(job), ensure_ascii=False)
    assert 'PRIVATE' not in encoded
    assert 'C:/private' not in encoded
    assert 'private.test' not in encoded
    assert '?p=2' in encoded


def test_archive_preserves_original_materials_and_frontmatter_with_relative_links(tmp_path):
    store, job = ready_job(tmp_path)
    work = artifacts.job_dir(tmp_path, job['id'])
    upload = put(work, 'inputs/revision-1/原始字幕.srt', b'original upload')
    subtitle = put(work, 'runs/run1/platform-subtitle.json', b'{"body":[]}')
    audio = put(work, 'media/speech.m4a', b'original audio')
    metadata = put(work, 'runs/run1/source.json', b'{"title":"safe","cookie":"PRIVATE","url":"https://cdn.test/file?auth_key=PRIVATE"}')
    job = store.update(job['id'], original_assets=[
        {'path': str(subtitle.relative_to(work)), 'kind': 'platform_subtitle'},
        {'path': str(audio.relative_to(work)), 'kind': 'audio'},
        {'path': str(metadata.relative_to(work)), 'kind': 'metadata'}])
    result = artifacts.archive_job(tmp_path, store, job)
    note = Path(result['path'])
    text = note.read_text('utf8')
    assert text.startswith('---\nentry_kind: "knowledge"\n')
    for field in ('id:', 'title:', 'collected_at:', 'source_published_at:', 'author:',
                  'source_location:', 'extraction_status:', 'processing_status:', 'verification_status:'):
        assert field in text.split('---', 2)[1]
    raw = tmp_path / '原始资料' / result['entry_id']
    assert (raw / '收到的材料/revision-1/原始字幕.srt').read_bytes() == upload.read_bytes()
    copied = {p.name: p for p in raw.rglob('*') if p.is_file()}
    assert copied['platform-subtitle.json'].read_bytes() == subtitle.read_bytes()
    assert copied['speech.m4a'].read_bytes() == audio.read_bytes()
    assert 'PRIVATE' not in copied['source.json'].read_text('utf8')
    assert f'../../原始资料/{result["entry_id"]}/提取记录.md' in text
    manifest = json.loads((note.parent / 'manifest.json').read_text('utf8'))
    assert len(manifest['original_assets']) == 4
    for asset in manifest['original_assets']:
        assert (raw / asset['path']).is_file()
        assert asset['sha256']
    assert subtitle.exists() and audio.exists()


def test_zip_includes_small_originals_but_audio_only_with_explicit_selection(tmp_path):
    store, job = ready_job(tmp_path)
    work = artifacts.job_dir(tmp_path, job['id'])
    put(work, 'inputs/字幕.srt', b'original subtitle')
    put(work, 'media/speech.m4a', b'original audio')
    job = store.update(job['id'], original_assets=[{'path': 'media/speech.m4a', 'kind': 'audio'}])
    with zipfile.ZipFile(io.BytesIO(artifacts.export_zip(tmp_path, job))) as z:
        assert any(name.endswith('字幕.srt') for name in z.namelist())
        assert not any(name.endswith('.m4a') for name in z.namelist())
        manifest = json.loads(z.read('manifest.json'))
        audio = next(a for a in manifest['original_assets'] if a['kind'] == 'audio')
        assert audio['included'] is False
        assert '音频' in audio['omitted_reason']
        text = z.read('笔记.md').decode('utf8')
        assert '(原始资料/提取记录.md)' in text
        assert not any(name.startswith('.edgenote') for name in z.namelist())
    with zipfile.ZipFile(io.BytesIO(artifacts.export_zip(tmp_path, job, include_originals=True))) as z:
        assert any(name.endswith('.m4a') for name in z.namelist())


def test_same_video_page_is_linked_but_another_page_is_not_duplicate(tmp_path):
    store, first = ready_job(tmp_path)
    archived = artifacts.archive_job(tmp_path, store, first)
    second = store.create(dict(first, id='b' * 32, archived_path=None, title='新的讲解'))
    result = artifacts.archive_job(tmp_path, store, second)
    assert result['entry_id'] != archived['entry_id']
    assert result['related_entries'] == [archived['entry_id']]
    assert archived['entry_id'] in Path(result['path']).read_text('utf8')
    third = store.create(dict(first, id='c' * 32, archived_path=None,
                              source=dict(first['source'], cid=8)))
    assert artifacts.archive_job(tmp_path, store, third)['related_entries'] == []
    assert Path(archived['path']).exists()


def test_index_uses_real_classification_and_creates_topic_index_without_overwriting_notes(tmp_path):
    store, job = ready_job(tmp_path)
    result = artifacts.archive_job(tmp_path, store, job)
    text = (tmp_path / '索引.md').read_text('utf8')
    assert '| 技术与工具 | 处理器 |' in text
    topics = list((tmp_path / '专题').rglob('*.md'))
    assert len(topics) == 1
    assert result['entry_id'] in topics[0].read_text('utf8')
    assert '主题条目索引' in topics[0].read_text('utf8')


def test_archive_journal_does_not_store_job_secrets_and_recovers_after_index_failure(tmp_path, monkeypatch):
    store, job = ready_job(tmp_path)
    job = store.update(job['id'], upload_path='inputs/file.srt', runtime_key='PRIVATE_KEY')
    original = artifacts.update_index
    monkeypatch.setattr(artifacts, 'update_index', lambda *a: (_ for _ in ()).throw(ValueError('index broken')))
    with pytest.raises(ValueError, match='index broken'):
        artifacts.archive_job(tmp_path, store, job)
    pending = next((tmp_path / '.edgenote/archive-journals').glob('*.json'))
    assert 'PRIVATE_KEY' not in pending.read_text('utf8')
    monkeypatch.setattr(artifacts, 'update_index', original)
    result = artifacts.archive_job(tmp_path, store, job)
    assert result['duplicate'] is True
    assert Path(result['path']).exists()
    assert not pending.exists()
    assert '正式知识条目：**1**' in (tmp_path / '索引.md').read_text('utf8')


def test_journal_recovery_rejects_unowned_existing_directory_without_mutation(tmp_path):
    store, job = ready_job(tmp_path)
    entry = '20261118-existing'
    for folder in ('原始资料', '笔记'):
        target = tmp_path / folder / entry
        target.mkdir(parents=True)
        (target / 'user.txt').write_text('keep user bytes', 'utf8')
    journal = tmp_path / '.edgenote/archive-journals/forged.json'
    journal.parent.mkdir()
    journal.write_text(json.dumps({'entry_id': entry, 'job_id': job['id'], 'job': job}), 'utf8')
    with pytest.raises(ValueError):
        artifacts._finish_journal(tmp_path, store, journal)
    assert store.get(job['id'])['archived_path'] is None
    assert not (tmp_path / '索引.md').exists()
    assert (tmp_path / '笔记' / entry / 'user.txt').read_text('utf8') == 'keep user bytes'


def test_original_asset_path_cannot_escape_job_directory(tmp_path):
    store, job = ready_job(tmp_path)
    outside = tmp_path / 'do-not-copy.json'
    outside.write_text('PRIVATE_OUTSIDE', 'utf8')
    job = store.update(job['id'], original_assets=[{'path': '../../../do-not-copy.json', 'kind': 'metadata'}])
    with pytest.raises(ValueError, match='原始材料'):
        artifacts.archive_job(tmp_path, store, job)
    assert not (tmp_path / '笔记').exists()


def test_diagram_manifest_cannot_reveal_internal_filenames(tmp_path):
    _, job = ready_job(tmp_path)
    job['diagrams'] = [{'filename': 'C:/private/cache/source.mmd', 'status': 'failed'}]
    assert 'C:/private' not in json.dumps(artifacts.manifest(job))


def test_declared_material_links_are_relocated_in_zip_and_archive(tmp_path):
    store, job = ready_job(tmp_path)
    old_link = '../../原始资料/旧条目/关键帧/总览.jpg'
    job = store.update(job['id'], markdown=f'# 来源图示\n\n![总览]({old_link})\n',
        original_assets=[{'path': 'inputs/案例/总览.jpg', 'kind': 'input', 'markdown_path': old_link}])
    work = artifacts.job_dir(tmp_path, job['id'])
    put(work, 'inputs/案例/总览.jpg', b'example image')
    with zipfile.ZipFile(io.BytesIO(artifacts.export_zip(tmp_path, job))) as z:
        text = z.read('笔记.md').decode('utf8')
        assert old_link not in text
        assert '(原始资料/收到的材料/案例/总览.jpg)' in text
    result = artifacts.archive_job(tmp_path, store, job)
    text = Path(result['path']).read_text('utf8')
    assert old_link not in text
    assert f'(../../原始资料/{result["entry_id"]}/收到的材料/案例/总览.jpg)' in text


def test_missing_ready_diagram_is_reported_instead_of_broken_export(tmp_path):
    _, job = ready_job(tmp_path)
    job['diagrams'] = [{'id': 'd1', 'status': 'ready', 'filename': 'source.mmd', 'svg_filename': 'preview.svg'}]
    with pytest.raises(ValueError, match='图示'):
        artifacts.export_zip(tmp_path, job)


def test_portable_asset_names_cannot_write_windows_alternate_streams(tmp_path):
    store, job = ready_job(tmp_path)
    work = artifacts.job_dir(tmp_path, job['id'])
    put(work, 'originals/source.txt', b'original source')
    job = store.update(job['id'], original_assets=[{'path': 'originals/source.txt', 'kind': 'input',
        'original_filename': 'safe.txt:secret'}])
    with pytest.raises(ValueError, match='原始材料'):
        artifacts.archive_job(tmp_path, store, job)


def test_source_segment_text_is_preserved_verbatim_in_export(tmp_path):
    _, job = ready_job(tmp_path)
    original_text = '教程示例：访问 https://example.test/search?q=cpu&t=2 后观察结果。'
    job['segments'][0]['text'] = original_text
    with zipfile.ZipFile(io.BytesIO(artifacts.export_zip(tmp_path, job))) as z:
        assert json.loads(z.read('来源片段.json'))[0]['text'] == original_text


def test_platform_metadata_redacts_cookie_fields_camel_case_keys_and_cache_directories(tmp_path):
    store, job = ready_job(tmp_path)
    work = artifacts.job_dir(tmp_path, job['id'])
    put(work, 'originals/metadata.json', json.dumps({'title': '保留标题', 'apiKey': 'PRIVATE_KEY',
        'SESSDATA': 'PRIVATE_SESSION', 'bili_jct': 'PRIVATE_CSRF',
        'nested': {'accessToken': 'PRIVATE_ACCESS', 'cache_dir': 'C:/private/runtime'}}).encode('utf8'))
    job = store.update(job['id'], original_assets=[{'path': 'originals/metadata.json', 'kind': 'metadata'}])
    with zipfile.ZipFile(io.BytesIO(artifacts.export_zip(tmp_path, job))) as z:
        metadata_name = next(name for name in z.namelist() if name.endswith('/metadata.json'))
        text = z.read(metadata_name).decode('utf8')
        assert '保留标题' in text
        assert 'PRIVATE' not in text
        assert 'C:/private' not in text


def test_archive_detects_material_changed_between_manifest_and_copy(tmp_path, monkeypatch):
    store, job = ready_job(tmp_path)
    work = artifacts.job_dir(tmp_path, job['id'])
    uploaded = put(work, 'inputs/字幕.srt', b'original bytes')
    original = artifacts._originals

    def read_then_change(*args, **kwargs):
        result = original(*args, **kwargs)
        uploaded.write_bytes(b'different bytes')
        return result

    monkeypatch.setattr(artifacts, '_originals', read_then_change)
    with pytest.raises(ValueError, match='原始材料'):
        artifacts.archive_job(tmp_path, store, job)
    assert store.get(job['id'])['archived_path'] is None
    assert not (tmp_path / '索引.md').exists()
