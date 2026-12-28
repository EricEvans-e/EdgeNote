import asyncio
import base64
import json
from pathlib import Path

import httpx
import pytest

from edgenote.imagegen import (
    ImageGenConfig,
    ImageGenConfigError,
    ImageGenError,
    generate_image,
    image_endpoint,
    load_imagegen_config,
    validate_reference_image,
)


PNG = b'\x89PNG\r\n\x1a\n' + b'valid-png-payload'


def test_loads_only_the_dedicated_imagegen_settings(tmp_path):
    settings_path = tmp_path / 'settings.json'
    settings_path.write_text(json.dumps({
        'base_url': 'https://images.example/v1',
        'apikey': 'IMAGE_SECRET_FOR_TESTS',
        'model': 'drawing-model',
        'preview_directory': str(tmp_path / 'preview'),
        'final_directory': str(tmp_path / 'final'),
        'unrelated': 'ignored',
    }), encoding='utf-8')

    config = load_imagegen_config(settings_path)

    assert config.base_url == 'https://images.example/v1'
    assert config.api_key == 'IMAGE_SECRET_FOR_TESTS'
    assert config.model == 'drawing-model'
    assert config.preview_directory == tmp_path / 'preview'
    assert config.final_directory == tmp_path / 'final'
    assert 'IMAGE_SECRET_FOR_TESTS' not in repr(config)


def test_missing_or_incomplete_imagegen_settings_fail_without_echoing_values(tmp_path):
    missing = tmp_path / 'missing.json'
    with pytest.raises(ImageGenConfigError, match='ImageGen'):
        load_imagegen_config(missing)

    invalid = tmp_path / 'invalid.json'
    invalid.write_text(json.dumps({
        'base_url': 'https://images.example/v1',
        'apikey': 'PRIVATE_IMAGE_KEY',
        'model': 'drawing-model',
    }), encoding='utf-8')
    with pytest.raises(ImageGenConfigError) as error:
        load_imagegen_config(invalid)
    assert 'PRIVATE_IMAGE_KEY' not in str(error.value)


@pytest.mark.parametrize(('base_url', 'expected'), [
    ('https://images.example', 'https://images.example/v1/images/generations'),
    ('https://images.example/v1/', 'https://images.example/v1/images/generations'),
    ('https://images.example/custom/v1', 'https://images.example/custom/v1/images/edits'),
])
def test_image_endpoint_handles_root_and_versioned_service_urls(base_url, expected):
    operation = 'edits' if expected.endswith('/images/edits') else 'generations'
    assert image_endpoint(base_url, operation) == expected


@pytest.mark.parametrize(('data', 'expected'), [
    (PNG, 'image/png'),
    (b'\xff\xd8\xffjpeg-data', 'image/jpeg'),
    (b'RIFF\x04\x00\x00\x00WEBPwebp-data', 'image/webp'),
])
def test_reference_image_accepts_only_supported_raster_signatures(data, expected):
    assert validate_reference_image(data, 'reference') == expected


def test_reference_image_rejects_svg_empty_and_oversized_payloads():
    assert validate_reference_image(b'<svg/>', 'reference.svg') is None
    assert validate_reference_image(b'', 'reference.png') is None
    assert validate_reference_image(b'\x89PNG\r\n\x1a\n' + b'x' * (15 * 1024 * 1024), 'large.png') is None


def test_generation_uses_private_bearer_key_and_requires_png_response():
    seen = []
    config = ImageGenConfig(
        base_url='https://images.example/v1', api_key='PRIVATE_IMAGE_KEY', model='drawing-model',
        preview_directory=Path('preview'), final_directory=Path('final'),
    )

    def respond(request):
        seen.append(request)
        assert request.headers['authorization'] == 'Bearer PRIVATE_IMAGE_KEY'
        assert request.headers['accept-encoding'] == 'identity'
        payload = json.loads(request.content)
        assert payload['model'] == 'drawing-model'
        assert payload['size'] == '1536x1024'
        return httpx.Response(200, headers={'content-type': 'application/json'},
                              stream=httpx.ByteStream(json.dumps({'data': [{'b64_json': base64.b64encode(PNG).decode()}]}).encode()))

    result = asyncio.run(generate_image(
        config, 'hand-drawn educational illustration', transport=httpx.MockTransport(respond)))

    assert result == PNG
    assert len(seen) == 1
    assert seen[0].url.path == '/v1/images/generations'


def test_reference_generation_uses_edits_endpoint_and_rejects_non_png_service_response():
    config = ImageGenConfig(
        base_url='https://images.example/v1', api_key='PRIVATE_IMAGE_KEY', model='drawing-model',
        preview_directory=Path('preview'), final_directory=Path('final'),
    )
    seen = []

    def respond(request):
        seen.append(request)
        assert request.url.path == '/v1/images/edits'
        assert request.headers['accept-encoding'] == 'identity'
        assert request.headers['content-type'].startswith('multipart/form-data; boundary=')
        body = request.read().decode('latin1')
        assert 'name="image"' in body and 'reference.png' in body
        return httpx.Response(200, headers={'content-type': 'application/json'},
                              stream=httpx.ByteStream(json.dumps({'data': [{'b64_json': base64.b64encode(b'not-a-png').decode()}]}).encode()))

    with pytest.raises(ImageGenError, match='PNG'):
        asyncio.run(generate_image(
            config, 'hand-drawn educational illustration', reference_image=PNG,
            reference_filename='reference.png', transport=httpx.MockTransport(respond)))
    assert len(seen) == 1


def test_service_error_message_never_echoes_api_key_or_remote_body():
    config = ImageGenConfig(
        base_url='https://images.example/v1', api_key='PRIVATE_IMAGE_KEY', model='drawing-model',
        preview_directory=Path('preview'), final_directory=Path('final'),
    )

    def respond(_request):
        return httpx.Response(401, headers={'content-type': 'application/json'},
                              stream=httpx.ByteStream(b'{"error":"PRIVATE_IMAGE_KEY rejected"}'))

    with pytest.raises(ImageGenError) as error:
        asyncio.run(generate_image(
            config, 'hand-drawn educational illustration', transport=httpx.MockTransport(respond)))
    assert 'PRIVATE_IMAGE_KEY' not in str(error.value)
    assert 'rejected' not in str(error.value)


def test_generation_limits_encoded_http_response_body(monkeypatch):
    import edgenote.imagegen as imagegen_module

    config = ImageGenConfig(
        base_url='https://images.example/v1', api_key='PRIVATE_IMAGE_KEY', model='drawing-model',
        preview_directory=Path('preview'), final_directory=Path('final'),
    )
    monkeypatch.setattr(imagegen_module, 'MAX_IMAGE_BYTES', 8)
    monkeypatch.setattr(imagegen_module, 'MAX_RESPONSE_BYTES', 64)

    def respond(_request):
        image = PNG + b'x' * 256
        encoded = base64.b64encode(image).decode()
        return httpx.Response(200, headers={'content-type': 'application/json'},
                              stream=httpx.ByteStream(json.dumps({'data': [{'b64_json': encoded}]}).encode()))

    with pytest.raises(ImageGenError, match='响应过大'):
        asyncio.run(generate_image(config, 'draw', transport=httpx.MockTransport(respond)))
