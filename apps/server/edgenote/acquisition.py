"""Bilibili acquisition, strict subtitle parsing and recoverable local CPU ASR.

Metadata and subtitle requests deliberately do not invoke the media extractor.
All public errors use fixed messages: third-party exception bodies can contain
cookies and temporary signed URLs and must never escape this module.
"""
from __future__ import annotations

import hashlib
import html
import http.cookiejar
import importlib
import json
import math
import re
import shutil
import wave
import subprocess
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Callable
from urllib.parse import parse_qs, urljoin, urlsplit


class AcquisitionError(Exception):
    def __init__(self, code: str, message: str):
        self.code = code
        self.message = message
        super().__init__(message)


_MESSAGES = {
    "invalid_input": "请输入单个有效 BV 号或 B 站视频链接，并选择存在的分 P。",
    "invalid_subtitle": "字幕格式或时间戳损坏；请提供完整的 UTF-8 SRT、VTT 或平台字幕 JSON。",
    "needs_login": "平台要求登录后获取该内容；请提供 Cookie 或导入字幕。",
    "no_subtitle": "播放器字幕探针未发现可用语音字幕；可选择本地转写或导入材料。",
    "restricted": "平台限制了当前请求或内容访问；请稍后重试或导入本地材料。",
    "unavailable": "视频、分 P 或字幕当前不可用，也可能是平台接口发生变化。",
    "network_error": "获取内容时网络请求失败；请检查连接后重试。",
    "cancelled": "任务已取消，已完成的本地转写块仍保留。",
    "dependency_missing": "本地获取或转写依赖尚未就绪，请检查 yt-dlp、faster-whisper 和 FFmpeg。",
    "asr_error": "本地语音识别失败；已完成的块仍保留，可检查模型与音频后重试。",
    "invalid_media": "无法读取该本地媒体的音频或有效时长。",
}
_BV = re.compile(r"BV[0-9A-Za-z]{10}")
_URL = re.compile(r"https?://[^\s<>\"'，。；！）】]+", re.I)
_VIDEO_HOSTS = {"bilibili.com", "www.bilibili.com", "m.bilibili.com"}
_SHORT_HOSTS = {"b23.tv"}
_REDIRECTS = {301, 302, 303, 307, 308}
_MAX_SUBTITLE_BYTES = 32 * 1024 * 1024
_CHUNK_MS = 300_000
_ASR_CONTEXT_MS = 2_500
_ASR_MODELS = {"tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en",
               "large", "large-v1", "large-v2", "large-v3", "large-v3-turbo", "turbo",
               "distil-large-v2", "distil-large-v3", "distil-small.en", "distil-medium.en"}


def _error(code: str) -> AcquisitionError:
    return AcquisitionError(code, _MESSAGES[code])


def _cancel(cancelled: Callable) -> None:
    if cancelled():
        raise _error("cancelled")


def _positive_int(value) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str) and re.fullmatch(r"[1-9][0-9]*", value):
        return int(value)
    return None


def _validated_url(url: str, *, subtitle: bool = False):
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower()
        valid_host = (host in _VIDEO_HOSTS or host in _SHORT_HOSTS)
        if subtitle:
            valid_host = host == "hdslb.com" or host.endswith(".hdslb.com") or host in _VIDEO_HOSTS
        if (parsed.scheme not in {"http", "https"} or not valid_host or parsed.username
                or parsed.password or parsed.port not in {None, 80, 443}
                or (parsed.port == 80 and parsed.scheme != "http")
                or (parsed.port == 443 and parsed.scheme != "https")
                or "\\" in url or any(ord(c) < 32 for c in url)):
            raise ValueError
        return parsed
    except (ValueError, TypeError):
        raise _error("restricted" if subtitle else "invalid_input") from None


def _cookie_header(cookie: str) -> str:
    if not isinstance(cookie, str) or len(cookie) > 32768 or any(c in cookie for c in "\r\n\0"):
        raise _error("invalid_input")
    return cookie.strip()


def _http_bytes(url: str, cookie: str = "", params: dict | None = None,
                max_bytes: int = _MAX_SUBTITLE_BYTES) -> tuple[int, dict, bytes]:
    """No redirects or environment proxy; callers validate each redirect separately."""
    try:
        import httpx
        headers = {"User-Agent": "Mozilla/5.0 EdgeNote/1.0", "Referer": "https://www.bilibili.com/"}
        if cookie:
            # Never send platform credentials to a subtitle CDN or short-link host.
            host = (urlsplit(url).hostname or "").lower()
            if host == "api.bilibili.com" or host in _VIDEO_HOSTS:
                headers["Cookie"] = _cookie_header(cookie)
        with httpx.Client(timeout=25, follow_redirects=False, trust_env=False) as client:
            with client.stream("GET", url, params=params, headers=headers) as response:
                result = bytearray()
                if max_bytes:
                    for chunk in response.iter_bytes():
                        result.extend(chunk)
                        if len(result) > max_bytes:
                            raise _error("unavailable")
                return response.status_code, dict(response.headers), bytes(result)
    except AcquisitionError:
        raise
    except ImportError:
        raise _error("dependency_missing") from None
    except Exception:
        raise _error("network_error") from None


def _check_http(status: int) -> None:
    if status in {401}:
        raise _error("needs_login")
    if status in {403, 412, 418, 429}:
        raise _error("restricted")
    if status in {404, 410}:
        raise _error("unavailable")
    if status < 200 or status >= 300:
        raise _error("network_error")


def _api_json(url: str, cookie: str = "", params: dict | None = None) -> dict:
    status, _, body = _http_bytes(url, cookie=cookie, params=params, max_bytes=4 * 1024 * 1024)
    _check_http(status)
    try:
        result = json.loads(body)
        if not isinstance(result, dict):
            raise ValueError
        code = result.get("code")
        if code != 0:
            if code in {-101, -111}:
                raise _error("needs_login")
            if code in {-403, -412, -352, -509, 72010002}:
                raise _error("restricted")
            raise _error("unavailable")
        data = result.get("data")
        if not isinstance(data, dict):
            raise ValueError
        return data
    except AcquisitionError:
        raise
    except (ValueError, TypeError, UnicodeError):
        raise _error("unavailable") from None


def _input_identity(text: str) -> tuple[str, int | None, str]:
    if not isinstance(text, str) or not text.strip() or len(text) > 8192:
        raise _error("invalid_input")
    urls = _URL.findall(text)
    if len(urls) > 1:
        raise _error("invalid_input")
    if not urls:
        matches = re.findall(r"(?<![0-9A-Za-z])BV[0-9A-Za-z]{10}(?![0-9A-Za-z])", text)
        if len(matches) != 1:
            raise _error("invalid_input")
        return matches[0], None, "bvid"
    url = urls[0].rstrip(".,;!)]}")
    parsed = _validated_url(url)
    visited = set()
    for _ in range(6):
        if parsed.hostname.lower() not in _SHORT_HOSTS:
            break
        if url in visited:
            raise _error("invalid_input")
        visited.add(url)
        status, headers, _ = _http_bytes(url, max_bytes=0)
        if status not in _REDIRECTS or not headers.get("location"):
            _check_http(status)
            raise _error("unavailable")
        url = urljoin(url, headers["location"])
        parsed = _validated_url(url)
    else:
        raise _error("invalid_input")
    if parsed.hostname.lower() not in _VIDEO_HOSTS:
        raise _error("invalid_input")
    match = re.fullmatch(r"/video/(BV[0-9A-Za-z]{10}|av[1-9][0-9]*)/?", parsed.path)
    if not match:
        raise _error("invalid_input")
    query = parse_qs(parsed.query, keep_blank_values=True)
    page = None
    if "p" in query:
        if len(query["p"]) != 1 or not _positive_int(query["p"][0]):
            raise _error("invalid_input")
        page = int(query["p"][0])
    identity = match.group(1)
    return (identity, page, "bvid") if identity.startswith("BV") else (identity[2:], page, "aid")


def resolve_video(text: str, page: int | None = None, cookie: str = "") -> dict:
    identity, url_page, field = _input_identity(text)
    selected_page = page if page is not None else (url_page or 1)
    if _positive_int(selected_page) is None:
        raise _error("invalid_input")
    data = _api_json("https://api.bilibili.com/x/web-interface/view", cookie=cookie, params={field: identity})
    bvid = data.get("bvid")
    if not isinstance(bvid, str) or not _BV.fullmatch(bvid):
        raise _error("unavailable")
    pages = []
    raw_pages = data.get("pages")
    if not isinstance(raw_pages, list):
        raise _error("unavailable")
    for item in raw_pages:
        if not isinstance(item, dict) or not _positive_int(item.get("page")) or not _positive_int(item.get("cid")):
            raise _error("unavailable")
        duration = item.get("duration")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration < 0:
            duration = None
        pages.append({"page": item["page"], "cid": item["cid"], "title": item.get("part") or None,
                      "duration_seconds": duration})
    chosen = next((item for item in pages if item["page"] == selected_page), None)
    if chosen is None:
        raise _error("invalid_input")
    published = None
    timestamp = data.get("pubdate")
    if isinstance(timestamp, (int, float)) and not isinstance(timestamp, bool) and math.isfinite(timestamp):
        try:
            published = datetime.fromtimestamp(timestamp, timezone.utc).isoformat()
        except (ValueError, OverflowError, OSError):
            pass
    owner = data.get("owner") if isinstance(data.get("owner"), dict) else {}
    return {"bvid": bvid, "aid": _positive_int(data.get("aid")), "cid": chosen["cid"],
            "page": selected_page, "pages": pages, "title": data.get("title") or None,
            "author": owner.get("name") or None, "duration_seconds": chosen["duration_seconds"],
            "source_published_at": published, "url": f"https://www.bilibili.com/video/{bvid}?p={selected_page}",
            "cover": data.get("pic") or None}


def _subtitle_bytes(url: str) -> bytes:
    if url.startswith("//"):
        url = "https:" + url
    visited = set()
    for _ in range(6):
        parsed = _validated_url(url, subtitle=True)
        # Speech subtitle tracks are JSON/SRT/VTT resources; comment XML is danmaku.
        if parsed.path.lower().endswith(".xml") or parsed.hostname == "comment.bilibili.com":
            raise _error("restricted")
        if url in visited:
            raise _error("restricted")
        visited.add(url)
        status, headers, body = _http_bytes(url)
        if status not in _REDIRECTS:
            _check_http(status)
            return body
        if not headers.get("location"):
            raise _error("unavailable")
        url = urljoin(url, headers["location"])
    raise _error("restricted")


def _track_metadata(track: dict) -> dict:
    language = str(track.get("lan") or "unknown")
    return {"id": str(track.get("id_str") or track.get("id") or "unknown"), "language": language,
            "label": str(track.get("lan_doc") or language),
            "auto_generated": bool(track.get("ai_type") or track.get("is_ai") or language.startswith("ai-"))}


def _probe_subtitle_tracks(source: dict, cookie: str = "") -> list[dict]:
    """Resolve current player tracks; signed URLs remain private to acquisition."""
    bvid, cid = source.get("bvid"), source.get("cid")
    if not isinstance(bvid, str) or not _BV.fullmatch(bvid) or not _positive_int(cid):
        raise _error("invalid_input")
    data = _api_json("https://api.bilibili.com/x/player/wbi/v2", cookie=cookie, params={"bvid": bvid, "cid": cid})
    subtitle = data.get("subtitle")
    if data.get("need_login_subtitle") or (isinstance(subtitle, dict) and subtitle.get("need_login_subtitle")):
        raise _error("needs_login")
    if not isinstance(subtitle, dict) or not isinstance(subtitle.get("subtitles"), list):
        raise _error("unavailable")
    tracks = [track for track in subtitle["subtitles"] if isinstance(track, dict)
              and isinstance(track.get("subtitle_url"), str) and track["subtitle_url"]
              and "danmaku" not in str(track.get("lan", "")).lower()
              and not urlsplit(track["subtitle_url"]).path.lower().endswith(".xml")]
    if not tracks:
        raise _error("no_subtitle")
    def priority(track):
        language = str(track.get("lan") or "")
        return (0 if language in {"zh-CN", "zh-Hans", "zh"} else 1 if language == "ai-zh" else 2,
                language, str(track.get("id", "")))
    tracks.sort(key=priority)
    return tracks


def list_subtitle_tracks(source: dict, cookie: str = "") -> list[dict]:
    """List selectable speech tracks without downloading subtitles or media."""
    return [_track_metadata(track) for track in _probe_subtitle_tracks(source, cookie)]


def fetch_subtitles(source: dict, cookie: str = "", asset_dir: Path | None = None,
                    track_id: str | None = None) -> tuple[list[dict], dict]:
    if track_id is not None and (not isinstance(track_id, str) or not track_id):
        raise _error("invalid_input")
    try:
        tracks = _probe_subtitle_tracks(source, cookie)
    except AcquisitionError as error:
        if track_id is not None and error.code == "no_subtitle":
            raise _error("invalid_input") from None
        raise
    candidates = tracks if track_id is None else [track for track in tracks if _track_metadata(track)["id"] == track_id]
    if not candidates:
        raise _error("invalid_input")
    errors = []
    for track in candidates:
        try:
            payload = _subtitle_bytes(track["subtitle_url"])
            path = urlsplit(track["subtitle_url"]).path
            suffix = Path(path).suffix.lower()
            segments = parse_subtitles(payload, "subtitle" + (suffix if suffix in {".srt", ".vtt", ".json"} else ".json"))
            metadata = _track_metadata(track)
            metadata.update({"method": "platform_subtitle", "tracks": [_track_metadata(t) for t in tracks],
                             "fetched_at": datetime.now(timezone.utc).isoformat(),
                             "coverage_start_ms": min(s["start_ms"] for s in segments),
                             "coverage_end_ms": max(s["end_ms"] for s in segments), "segment_count": len(segments)})
            if asset_dir is not None:
                destination = Path(asset_dir)
                destination.mkdir(parents=True, exist_ok=True)
                filename = 'platform-subtitle' + (suffix if suffix in {'.srt', '.vtt', '.json'} else '.json')
                target = destination / filename
                temporary = target.with_suffix(target.suffix + '.tmp')
                temporary.write_bytes(payload)
                temporary.replace(target)
                metadata['original_filename'] = filename
            return segments, metadata
        except AcquisitionError as error:
            errors.append(error)
    # A failed track is never reclassified as a confirmed absence of subtitles.
    if errors:
        raise errors[0]
    raise _error("unavailable")


def _milliseconds(value) -> int:
    if isinstance(value, bool) or not isinstance(value, (str, int, float, Decimal)):
        raise ValueError
    number = Decimal(str(value))
    if not number.is_finite() or number < 0 or number > Decimal("315360000"):
        raise ValueError
    return int((number * 1000).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _timestamp(value: str, vtt: bool) -> int:
    pattern = r"(?:(\d{2,}):)?(\d{2}):(\d{2})[.,](\d{3})" if vtt else r"(\d{2,}):(\d{2}):(\d{2})[.,](\d{3})"
    match = re.fullmatch(pattern, value)
    if not match:
        raise ValueError
    hours, minutes, seconds, millis = match.groups()
    if int(minutes) >= 60 or int(seconds) >= 60:
        raise ValueError
    return (int(hours or 0) * 3600 + int(minutes) * 60 + int(seconds)) * 1000 + int(millis)


def _plain_text(value: str) -> str:
    # Cue styling is not knowledge content; also avoid exposing HTML to consumers.
    return html.unescape(re.sub(r"<[^>]*>", "", value)).strip()


def _validated_segments(rows: list[tuple[int, int, str]]) -> list[dict]:
    if not rows or len(rows) > 500000:
        raise ValueError
    result, previous = [], -1
    for start, end, text in rows:
        if not isinstance(text, str) or not text.strip() or start < 0 or end <= start or start < previous:
            raise ValueError
        previous = start
        result.append({"segment_id": f"s{len(result) + 1:04d}", "start_ms": start, "end_ms": end, "text": text.strip()})
    return result


def parse_subtitles(content: bytes | str, filename: str) -> list[dict]:
    """Parse complete files. A single damaged cue rejects the whole import."""
    try:
        if isinstance(content, bytes):
            if len(content) > _MAX_SUBTITLE_BYTES:
                raise ValueError
            encoding = "utf-16" if content.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
            content = content.decode(encoding)
        if not isinstance(content, str) or not content.strip() or len(content) > _MAX_SUBTITLE_BYTES or "\0" in content:
            raise ValueError
        text = content.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip()
        suffix = Path(filename).suffix.lower()
        rows = []
        if suffix == ".json":
            data = json.loads(text, parse_float=Decimal)
            if not isinstance(data, dict) or not isinstance(data.get("body"), list):
                raise ValueError
            for cue in data["body"]:
                if not isinstance(cue, dict) or not isinstance(cue.get("content"), str):
                    raise ValueError
                rows.append((_milliseconds(cue["from"]), _milliseconds(cue["to"]), _plain_text(cue["content"])))
        elif suffix == ".txt":
            rows = []
            seen_cue = False
            cue_pattern = re.compile(r"^\[(\d+):(\d{2})\s*[–—-]\s*(\d+):(\d{2})\]\s*(.+)$")
            for line in text.splitlines():
                match = cue_pattern.fullmatch(line.strip())
                if not match:
                    # Human-provided preambles are allowed before the first cue;
                    # anything that looks like a cue but is malformed is rejected.
                    if seen_cue or line.lstrip().startswith("["):
                        raise ValueError
                    continue
                seen_cue = True
                start_min, start_sec, end_min, end_sec = map(int, match.groups()[:4])
                if start_sec >= 60 or end_sec >= 60:
                    raise ValueError
                rows.append(((start_min * 60 + start_sec) * 1000,
                             (end_min * 60 + end_sec) * 1000,
                             _plain_text(match.group(5))))
            if not rows:
                raise ValueError
        elif suffix in {".srt", ".vtt"}:
            vtt = suffix == ".vtt"
            blocks = re.split(r"\n[ \t]*\n", text)
            if vtt:
                header_lines = blocks.pop(0).splitlines()
                if not re.fullmatch(r"WEBVTT(?:[ \t].*)?", header_lines[0]) or any("-->" in line for line in header_lines):
                    raise ValueError
            for block in blocks:
                lines = block.splitlines()
                if vtt and re.match(r"^(NOTE(?:[ \t]|$)|STYLE$|REGION$)", lines[0]):
                    continue
                if "-->" not in lines[0]:
                    if (not vtt and not re.fullmatch(r"\d+", lines[0])) or len(lines) < 2:
                        raise ValueError
                    lines = lines[1:]
                match = re.fullmatch(r"([^\s]+)[ \t]+-->[ \t]+([^\s]+)(?:[ \t]+[^\n]*)?", lines[0])
                if (not match or len(lines) < 2 or lines[0].count("-->") != 1
                        or any("-->" in line for line in lines[1:])):
                    raise ValueError
                rows.append((_timestamp(match.group(1), vtt), _timestamp(match.group(2), vtt), _plain_text("\n".join(lines[1:]))))
        else:
            raise ValueError
        return _validated_segments(rows)
    except (ValueError, KeyError, TypeError, UnicodeError, InvalidOperation, OverflowError, RecursionError):
        raise _error("invalid_subtitle") from None


class _SilentLogger:
    def debug(self, _message): pass
    def warning(self, _message): pass
    def error(self, _message): pass


def _load_yt_dlp():
    try:
        return importlib.import_module("yt_dlp")
    except ImportError:
        raise _error("dependency_missing") from None


def _add_cookie_jar(jar, cookie: str) -> None:
    if not cookie:
        return
    parsed = SimpleCookie()
    try:
        parsed.load(_cookie_header(cookie))
    except Exception:
        raise _error("invalid_input") from None
    if not parsed:
        raise _error("invalid_input")
    for name, morsel in parsed.items():
        jar.set_cookie(http.cookiejar.Cookie(0, name, morsel.value, None, False,
                       ".bilibili.com", True, True, "/", True, True, None, True, None, None, {}))


def _download_error(error: Exception) -> AcquisitionError:
    # Inspect solely to classify; never log, persist or return the original value.
    message = str(error).lower()
    if any(word in message for word in ("403", "412", "429", "-352", "-412", "rate limit", "restricted")):
        return _error("restricted")
    if any(word in message for word in ("login", "log in", "sign in", "not logged")):
        return _error("needs_login")
    if any(word in message for word in ("404", "deleted", "not found", "unavailable", "does not exist")):
        return _error("unavailable")
    return _error("network_error")


def acquire_audio(source: dict, target_dir: Path, cookie: str = "",
                  cancelled: Callable = lambda: False) -> Path:
    _cancel(cancelled)
    bvid, page = source.get("bvid"), source.get("page", 1)
    if not isinstance(bvid, str) or not _BV.fullmatch(bvid) or not _positive_int(page):
        raise _error("invalid_input")
    target_dir = Path(target_dir).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    def hook(_event):
        _cancel(cancelled)
    options = {"format": "bestaudio/best", "outtmpl": str(target_dir / "audio-%(id)s.%(ext)s"),
               "noplaylist": True, "quiet": True, "no_warnings": True, "noprogress": True,
               "logger": _SilentLogger(), "progress_hooks": [hook], "socket_timeout": 25,
               "retries": 2, "fragment_retries": 2, "continuedl": True, "restrictfilenames": True}
    try:
        with _load_yt_dlp().YoutubeDL(options) as downloader:
            _add_cookie_jar(downloader.cookiejar, cookie)
            info = downloader.extract_info(f"https://www.bilibili.com/video/{bvid}?p={page}", download=True)
            _cancel(cancelled)
            candidates = []
            if isinstance(info, dict):
                for request in info.get("requested_downloads") or []:
                    if isinstance(request, dict) and request.get("filepath"):
                        candidates.append(request["filepath"])
                candidates.extend(info.get(key) for key in ("filepath", "_filename") if info.get(key))
                if not candidates:
                    candidates.append(downloader.prepare_filename(info))
            for candidate in candidates:
                path = Path(candidate).resolve()
                if path.is_relative_to(target_dir) and path.is_file() and path.stat().st_size > 0:
                    return path
            raise _error("unavailable")
    except AcquisitionError:
        raise
    except Exception as error:
        if cancelled():
            raise _error("cancelled") from None
        raise _download_error(error) from None


def _load_whisper():
    try:
        return importlib.import_module("faster_whisper").WhisperModel
    except ImportError:
        raise _error("dependency_missing") from None


def _media_duration_ms(path: Path) -> int:
    try:
        import av
        with av.open(str(path)) as container:
            audio = next((stream for stream in container.streams if stream.type == "audio"), None)
            if audio is None:
                raise ValueError
            if audio.duration is not None and audio.time_base is not None:
                duration = float(audio.duration * audio.time_base)
            elif container.duration is not None:
                duration = float(container.duration) / av.time_base
            else:
                raise ValueError
            if not math.isfinite(duration) or duration <= 0:
                raise ValueError
            return math.ceil(duration * 1000)
    except ImportError:
        raise _error("dependency_missing") from None
    except Exception:
        raise _error("invalid_media") from None


def _extract_chunk(path: Path, output: Path, start_ms: int, duration_ms: int, cancelled: Callable) -> None:
    executable = shutil.which("ffmpeg")
    if not executable:
        raise _error("dependency_missing")
    # No shell, inherited stdin or stderr: external diagnostics may contain paths.
    args = [executable, "-nostdin", "-hide_banner", "-loglevel", "error", "-ss", f"{start_ms / 1000:.3f}",
            "-i", str(path), "-t", f"{duration_ms / 1000:.3f}", "-vn", "-ac", "1", "-ar", "16000",
            "-c:a", "pcm_s16le", "-y", str(output)]
    process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        while process.poll() is None:
            _cancel(cancelled)
            try:
                process.wait(timeout=0.2)
            except subprocess.TimeoutExpired:
                continue
        _cancel(cancelled)
        if process.returncode != 0 or not output.is_file() or output.stat().st_size < 44:
            raise _error("invalid_media")
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def _read_pcm_chunk(path: Path):
    """Read the normalized FFmpeg WAV passed to faster-whisper as float32 samples.

    Passing an ndarray bypasses faster-whisper's PyAV file decoder, whose
    ``metadata_errors`` keyword is incompatible with some bundled PyAV builds.
    FFmpeg always creates mono 16-bit/16 kHz WAVs for this module.
    """
    try:
        import numpy as np
        with wave.open(str(path), "rb") as stream:
            if stream.getnchannels() != 1 or stream.getsampwidth() != 2 or stream.getframerate() != 16000:
                raise ValueError
            frames = stream.readframes(stream.getnframes())
        if len(frames) % 2:
            raise ValueError
        return np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
    except (ImportError, OSError, ValueError):
        raise _error("invalid_media") from None


def _file_fingerprint(path: Path, cancelled: Callable) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            _cancel(cancelled)
            digest.update(block)
    return digest.hexdigest()


def _atomic_json(path: Path, value: dict) -> None:
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    temporary.replace(path)


def _asr_result(checkpoint: dict) -> list[dict]:
    rows = []
    for index in sorted(checkpoint["chunks"], key=int):
        rows.extend(checkpoint["chunks"][index]["segments"])
    rows.sort(key=lambda row: (row["start_ms"], row["end_ms"]))
    merged = []
    for original in rows:
        row = dict(original, recognizer_runs=list(original.get("recognizer_runs", [])))
        previous = merged[-1] if merged else None
        different_cores = (previous and previous.get("recognizer_runs") and row["recognizer_runs"] and
                           previous["recognizer_runs"][-1]["core_start_ms"] != row["recognizer_runs"][0]["core_start_ms"])
        if different_cores and row["start_ms"] < previous["end_ms"]:
            # A matching text prefix/suffix is removed only when both decodes
            # refer to overlapping source time. Keep both raw word lists.
            overlap = next((size for size in range(min(len(previous["text"]), len(row["text"])), 0, -1)
                            if previous["text"][-size:] == row["text"][:size] and re.search(r"\w", row["text"][:size])), 0)
            if overlap:
                previous["text"] += row["text"][overlap:]
                previous["end_ms"] = max(previous["end_ms"], row["end_ms"])
                previous["recognizer_runs"] += row["recognizer_runs"]
                previous["boundary_method"] = "overlap_word_midpoint_exact_text_dedup"
                previous["boundary_deduplicated_characters"] = previous.get("boundary_deduplicated_characters", 0) + overlap
                if row.get("alignment_warning"):
                    previous["alignment_warning"] = "；".join(dict.fromkeys(filter(None, [previous.get("alignment_warning"), row["alignment_warning"]])))
                continue
            warning = "跨块时间交叠但文本不一致，已保留双方；边界文字须人工复核"
            for item in (previous, row):
                item["alignment_warning"] = "；".join(filter(None, [item.get("alignment_warning"), warning]))
        merged.append(row)
    rows = merged
    result = _validated_segments([(row["start_ms"], row["end_ms"], row["text"]) for row in rows]) if rows else []
    for segment, row in zip(result, rows):
        segment.update({key: row[key] for key in ("alignment_method", "alignment_warning", "model_start_ms", "model_end_ms",
                       "recognizer_runs", "boundary_method", "boundary_deduplicated_characters") if key in row})
    return result


def _owned_asr_segment(segment, context_start, context_end, core_start, core_end, duration):
    """Keep whole words whose midpoint belongs to this core; retain raw evidence."""
    text = str(segment.text).strip()
    local_start, local_end = _milliseconds(segment.start), _milliseconds(segment.end)
    length = context_end - context_start
    if local_end <= local_start or local_start >= length or local_end > length + 1000:
        raise _error("asr_error")
    warnings, metadata = [], {}
    raw_words = []
    words = getattr(segment, "words", None)
    if words is not None:
        for word in words:
            start, end = _milliseconds(word.start), _milliseconds(word.end)
            if end < start or end > length + 1000:
                raise _error("asr_error")
            if end == start:
                warnings.append("词级对齐存在零时长词，可能含截断或识别幻觉；保留全文，文字与时间须人工复核")
            item = dict(start_ms=context_start + start, end_ms=context_start + end, word=str(getattr(word, "word", "")))
            probability = getattr(word, "probability", None)
            if isinstance(probability, (int, float)) and math.isfinite(probability):
                item["probability"] = probability
            raw_words.append(item)
    if local_end > length:
        metadata.update(model_start_ms=context_start + local_start, model_end_ms=context_start + local_end)
        warnings.append("模型结束时间小幅超出音频边界，已按实际音频夹紧；文本未删减，末段时间须复核")
    def belongs(start, end):
        middle = start + end
        return 2 * core_start <= middle < 2 * core_end or (core_end == duration and middle == 2 * core_end)
    indices = [index for index, word in enumerate(raw_words) if belongs(word["start_ms"], word["end_ms"])]
    raw = dict(text=text, start_ms=context_start + local_start, end_ms=context_start + local_end,
               words=raw_words, selected_word_indices=indices, context_start_ms=context_start,
               context_end_ms=context_end, core_start_ms=core_start, core_end_ms=core_end)
    if warnings:
        raw["alignment_warning"] = "；".join(dict.fromkeys(warnings))
    usable_words = bool(raw_words) and all(word["word"] for word in raw_words)
    if usable_words:
        selected = [raw_words[index] for index in indices]
        if not selected:
            return None, raw
        selected_text = "".join(word["word"] for word in selected).strip()
        start = max(context_start, min(word["start_ms"] for word in selected))
        end = min(context_end, max(word["end_ms"] for word in selected))
        if end <= start:
            warnings.append("所选词均无正时长对齐，按原片段范围保留文字；须人工复核")
            start, end = context_start + local_start, min(context_end, context_start + local_end)
        metadata.update(alignment_method="word", boundary_method="overlap_word_midpoint")
    else:
        start, end = context_start + local_start, min(context_end, context_start + local_end)
        if not belongs(start, end):
            return None, raw
        selected_text = text
        warnings.append("模型未返回可用词列表，按段中点归属核心块；边界文字须人工复核")
        metadata.update(alignment_method="segment", boundary_method="overlap_segment_midpoint_fallback")
    if warnings:
        metadata["alignment_warning"] = "；".join(dict.fromkeys(warnings))
        raw["alignment_warning"] = metadata["alignment_warning"]
    if not selected_text:
        return None, raw
    return dict(start_ms=start, end_ms=end, text=selected_text, recognizer_runs=[raw], **metadata), raw


def _validate_checkpoint(checkpoint: dict, config: dict) -> None:
    if checkpoint.get("config") != config or not isinstance(checkpoint.get("chunks"), dict):
        raise ValueError
    duration = checkpoint.get("duration_ms")
    if not isinstance(duration, int) or isinstance(duration, bool) or duration <= 0:
        raise ValueError
    expected = {str(index) for index in range(math.ceil(duration / _CHUNK_MS))}
    if not set(checkpoint["chunks"]) <= expected or type(checkpoint.get("complete")) is not bool:
        raise ValueError
    for key, chunk in checkpoint["chunks"].items():
        if not isinstance(chunk, dict) or type(chunk.get("complete")) is not bool or not isinstance(chunk.get("segments"), list):
            raise ValueError
        start = max(0, int(key) * _CHUNK_MS - _ASR_CONTEXT_MS)
        end = min((int(key) + 1) * _CHUNK_MS + _ASR_CONTEXT_MS, duration)
        for row in chunk["segments"]:
            if (not isinstance(row, dict) or type(row.get("start_ms")) is not int
                    or type(row.get("end_ms")) is not int or not start <= row["start_ms"] < row["end_ms"] <= end):
                raise ValueError
    result = _asr_result(checkpoint)
    if checkpoint["complete"] and (not result or set(checkpoint["chunks"]) != expected
                                   or not all(chunk["complete"] for chunk in checkpoint["chunks"].values())):
        raise ValueError


def transcribe_audio(path: Path, cache_dir: Path, model_size: str = "small",
                     cancelled: Callable = lambda: False, progress: Callable = lambda _event: None,
                     model_dir: Path | None = None) -> list[dict]:
    """Checkpoint each 5-minute core with 2.5 seconds of adjacent context.

    Resume skips completed cores; an interrupted core is recognized afresh. VAD
    and word alignment restore context-local time. Whole words belong to the core
    containing their midpoint; exact repeated boundary text is deduplicated only
    when source times overlap, with both decodes retained for auditing. No video
    offset is applied: timeline alignment belongs to the API layer.
    """
    _cancel(cancelled)
    path, cache_dir = Path(path), Path(cache_dir)
    if model_size not in _ASR_MODELS:
        raise _error("invalid_input")
    if not path.is_file() or path.stat().st_size <= 0:
        raise _error("invalid_media")
    try:
        fingerprint = _file_fingerprint(path, cancelled)
        config = {"schema": 3, "input_sha256": fingerprint, "model": model_size,
                  "device": "cpu", "compute_type": "int8", "vad_filter": True,
                  "word_timestamps": True, "chunk_ms": _CHUNK_MS, "context_ms": _ASR_CONTEXT_MS,
                  "boundary_policy": "word_midpoint_exact_text_dedup"}
        key = hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()[:24]
        work = cache_dir / f"asr-{key}"
        work.mkdir(parents=True, exist_ok=True)
        checkpoint_path = work / "checkpoint.json"
        checkpoint = None
        if checkpoint_path.is_file():
            try:
                existing = json.loads(checkpoint_path.read_text(encoding="utf-8"))
                _validate_checkpoint(existing, config)
                checkpoint = existing
            except (ValueError, TypeError, KeyError, OSError):
                pass
        if checkpoint and checkpoint.get("complete"):
            result = _asr_result(checkpoint)
            progress({"progress": 1.0, "completed_ms": checkpoint["duration_ms"], "total_ms": checkpoint["duration_ms"],
                      "segment_count": len(result), "message": "已恢复完整本地转写缓存。"})
            return result
        duration = _media_duration_ms(path)
        if not checkpoint or checkpoint.get("duration_ms") != duration:
            checkpoint = {"config": config, "duration_ms": duration, "complete": False, "chunks": {}}
            _atomic_json(checkpoint_path, checkpoint)
        total_chunks = math.ceil(duration / _CHUNK_MS)
        model = None
        for index in range(total_chunks):
            _cancel(cancelled)
            start = index * _CHUNK_MS
            length = min(_CHUNK_MS, duration - start)
            context_start = max(0, start - _ASR_CONTEXT_MS)
            context_end = min(duration, start + length + _ASR_CONTEXT_MS)
            saved = checkpoint["chunks"].get(str(index))
            if saved and saved.get("complete"):
                progress({"progress": min(1.0, (start + length) / duration), "completed_ms": start + length,
                          "total_ms": duration, "segment_count": len(_asr_result(checkpoint)), "message": "已恢复完成的本地转写块。"})
                continue
            if model is None:
                _cancel(cancelled)
                model = _load_whisper()(model_size, device="cpu", compute_type="int8", download_root=str(model_dir or cache_dir / "models"))
            chunk_path = work / f"chunk-{index:06d}.wav"
            _extract_chunk(path, chunk_path, context_start, context_end - context_start, cancelled)
            _cancel(cancelled)
            generated, info = model.transcribe(_read_pcm_chunk(chunk_path), vad_filter=True,
                                                vad_parameters={"min_silence_duration_ms": 500},
                                                beam_size=5, condition_on_previous_text=False, word_timestamps=True)
            rows, raw_segments = [], []
            for segment in generated:
                row, raw = _owned_asr_segment(segment, context_start, context_end, start, start + length, duration)
                raw_segments.append(raw)
                if row:
                    rows.append(row)
                checkpoint["chunks"][str(index)] = {"complete": False, "segments": rows,
                    "recognizer_segments": raw_segments, "language": getattr(info, "language", None),
                    "core_start_ms": start, "core_end_ms": start + length,
                    "context_start_ms": context_start, "context_end_ms": context_end}
                _atomic_json(checkpoint_path, checkpoint)
                if row:
                    completed = min(start + length, max(start, row["end_ms"]))
                    progress({"progress": min(1.0, completed / duration), "completed_ms": completed,
                              "total_ms": duration, "segment_count": len(_asr_result(checkpoint)), "message": "正在本地识别语音并保存片段。"})
                _cancel(cancelled)
            checkpoint["chunks"][str(index)] = {"complete": True, "segments": rows,
                "recognizer_segments": raw_segments, "language": getattr(info, "language", None),
                "core_start_ms": start, "core_end_ms": start + length,
                "context_start_ms": context_start, "context_end_ms": context_end}
            _atomic_json(checkpoint_path, checkpoint)
            chunk_path.unlink(missing_ok=True)
        _cancel(cancelled)
        result = _asr_result(checkpoint)
        if not result:
            raise _error("asr_error")
        checkpoint["complete"] = True
        _atomic_json(checkpoint_path, checkpoint)
        progress({"progress": 1.0, "completed_ms": duration, "total_ms": duration,
                  "segment_count": len(result), "message": "本地语音识别完成。"})
        return result
    except AcquisitionError:
        raise
    except Exception:
        raise _error("asr_error") from None
