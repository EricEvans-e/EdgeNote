"""Server-side client for the dedicated, user-configured ImageGen service."""
import base64
import binascii
import json
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import httpx


MAX_REFERENCE_BYTES = 15 * 1024 * 1024
MAX_IMAGE_BYTES = 30 * 1024 * 1024
MAX_RESPONSE_BYTES = (MAX_IMAGE_BYTES * 4 // 3) + (1024 * 1024)
MAX_PROMPT_CHARS = 6000
REQUEST_TIMEOUT_SECONDS = 180.0
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'


class ImageGenConfigError(ValueError):
    """ImageGen settings are missing or incomplete; contains no secret values."""


class ImageGenError(RuntimeError):
    """An image request failed with a safe, user-facing message."""


@dataclass(frozen=True)
class ImageGenConfig:
    base_url: str
    api_key: str = field(repr=False)
    model: str = ''
    preview_directory: Path = Path()
    final_directory: Path = Path()


def load_imagegen_config(settings_path: Path | str | None = None) -> ImageGenConfig:
    """Read only the dedicated imagegen settings file and never expose its key."""
    path = Path(settings_path) if settings_path is not None else Path.home() / '.codex' / 'imagegen' / 'settings.json'
    try:
        values = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        raise ImageGenConfigError('ImageGen 配置文件不存在。') from None
    except (OSError, UnicodeError, json.JSONDecodeError):
        raise ImageGenConfigError('ImageGen 配置文件无法读取。') from None
    if not isinstance(values, dict):
        raise ImageGenConfigError('ImageGen 配置格式无效。')

    base_url = values.get('base_url')
    api_key = values.get('apikey')
    model = values.get('model')
    preview_directory = values.get('preview_directory')
    final_directory = values.get('final_directory')
    if not all(isinstance(value, str) and value.strip() for value in
               (base_url, api_key, model, preview_directory, final_directory)):
        raise ImageGenConfigError('ImageGen 配置缺少服务地址、密钥、模型或输出目录。')
    try:
        image_endpoint(base_url, 'generations')
    except ValueError:
        raise ImageGenConfigError('ImageGen 服务地址无效。') from None
    return ImageGenConfig(
        base_url=base_url.strip().rstrip('/'),
        api_key=api_key.strip(),
        model=model.strip(),
        preview_directory=Path(preview_directory).expanduser(),
        final_directory=Path(final_directory).expanduser(),
    )


def image_endpoint(base_url: str, operation: str) -> str:
    if operation not in ('generations', 'edits'):
        raise ValueError('Unsupported Image API operation.')
    if not isinstance(base_url, str):
        raise ValueError('Invalid Image API base URL.')
    try:
        parsed = urlsplit(base_url.strip())
        valid = (parsed.scheme in ('http', 'https') and parsed.hostname and
                 not parsed.username and not parsed.password and not parsed.query and not parsed.fragment)
    except ValueError:
        valid = False
        parsed = None
    if not valid or parsed is None:
        raise ValueError('Invalid Image API base URL.')
    path = parsed.path.rstrip('/')
    if not path.lower().endswith('/v1'):
        path += '/v1'
    path += '/images/' + operation
    return urlunsplit((parsed.scheme, parsed.netloc, path, '', ''))


def validate_reference_image(data: bytes, filename: str = '') -> str | None:
    if not isinstance(data, bytes) or not data or len(data) > MAX_REFERENCE_BYTES:
        return None
    if data.startswith(PNG_SIGNATURE):
        return 'image/png'
    if data.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    return None


def _png_from_response(response: httpx.Response) -> bytes:
    if response.status_code < 200 or response.status_code >= 300:
        raise ImageGenError(f'图片服务请求失败（HTTP {response.status_code}）。')
    try:
        values = response.json()
        encoded = values['data'][0]['b64_json']
        image = base64.b64decode(encoded, validate=True)
    except (ValueError, KeyError, IndexError, TypeError, binascii.Error):
        raise ImageGenError('图片服务未返回有效的 PNG 图片。') from None
    if not image.startswith(PNG_SIGNATURE):
        raise ImageGenError('图片服务响应格式不是 PNG。')
    if len(image) > MAX_IMAGE_BYTES:
        raise ImageGenError('图片服务返回的文件超过 30 MiB 上限。')
    return image


async def generate_image(config: ImageGenConfig, prompt: str, *, reference_image: bytes | None = None,
                         reference_filename: str = 'reference.png', transport=None) -> bytes:
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > MAX_PROMPT_CHARS:
        raise ImageGenError('配图说明不能为空，且不能超过 6,000 个字符。')
    if not config.api_key or not config.model:
        raise ImageGenConfigError('ImageGen 配置缺少密钥或模型。')
    mime_type = None
    if reference_image is not None:
        mime_type = validate_reference_image(reference_image, reference_filename)
        if mime_type is None:
            raise ImageGenError('参考图必须是小于等于 15 MiB 的 PNG、JPEG 或 WebP 文件。')

    payload = {
        'model': config.model,
        'prompt': prompt.strip(),
        'size': '1536x1024',
        'quality': 'high',
        'output_format': 'png',
        'n': 1,
    }
    headers = {'Authorization': 'Bearer ' + config.api_key, 'Accept-Encoding': 'identity'}
    url = image_endpoint(config.base_url, 'edits' if reference_image is not None else 'generations')
    try:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS, transport=transport) as client:
            if reference_image is None:
                request = client.stream('POST', url, headers=headers, json=payload)
            else:
                image_name = Path(reference_filename).name or 'reference.png'
                files = {'image': (image_name, reference_image, mime_type)}
                request = client.stream('POST', url, headers=headers, data=payload, files=files)
            async with request as response:
                if response.status_code < 200 or response.status_code >= 300:
                    raise ImageGenError(f'图片服务请求失败（HTTP {response.status_code}）。')
                body = bytearray()
                async for chunk in response.aiter_raw():
                    body.extend(chunk)
                    if len(body) > MAX_RESPONSE_BYTES:
                        raise ImageGenError('图片服务响应过大，已中止读取。')
                response = httpx.Response(response.status_code, headers=response.headers, content=bytes(body))
    except httpx.ConnectTimeout:
        raise ImageGenError('连接图片服务超时。') from None
    except httpx.ReadTimeout:
        raise ImageGenError('图片服务响应超时。') from None
    except httpx.ConnectError:
        raise ImageGenError('图片服务无法建立连接（网络或 TLS）。') from None
    except httpx.TimeoutException:
        raise ImageGenError('图片服务请求超时。') from None
    except httpx.RemoteProtocolError:
        raise ImageGenError('图片服务连接提前中断。') from None
    except httpx.RequestError as exc:
        raise ImageGenError(f'图片服务网络请求失败（{type(exc).__name__}）。') from None
    return _png_from_response(response)
