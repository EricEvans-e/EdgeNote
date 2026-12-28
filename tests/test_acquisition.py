"""Acquisition contract tests; no credentials, network, model or large media download."""
from __future__ import annotations

import http.cookiejar
import json
import sys
import tempfile
import types
import unittest
import wave
import shutil
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "server"))
try:
    from edgenote import acquisition as acq
except ImportError:
    acq = None


BV = "BV1wbcdeWENh"
SOURCE = {"bvid": BV, "aid": 123, "cid": 456, "page": 1,
          "duration_seconds": 458, "url": f"https://www.bilibili.com/video/{BV}"}
VIEW = {"bvid": BV, "aid": 123, "title": "测试标题", "owner": {"name": "作者"},
        "pubdate": 1700000000, "pic": "https://i0.hdslb.com/cover.jpg",
        "pages": [{"page": 1, "cid": 456, "part": "第一集", "duration": 458},
                  {"page": 2, "cid": 457, "part": "第二集", "duration": 90}]}


def write_test_wav(path, duration_seconds=1):
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        stream.writeframes(b"\0\0" * (16000 * duration_seconds))


class AcquisitionTests(unittest.TestCase):
    def setUp(self):
        self.assertIsNotNone(acq, "获取模块尚未实现")

    def assert_code(self, code, callable_, *args, **kwargs):
        with self.assertRaises(acq.AcquisitionError) as caught:
            callable_(*args, **kwargs)
        self.assertEqual(code, caught.exception.code)
        return caught.exception

    def test_srt_multiline_and_entities_have_stable_millisecond_times(self):
        result = acq.parse_subtitles("1\n00:00:00,080 --> 00:00:01,230\n<b>你好</b>\n世界 &amp; AI\n\n2\n00:00:02,000 --> 00:00:03,000\n下一句", "字幕.srt")
        self.assertEqual(result, [
            {"segment_id": "s0001", "start_ms": 80, "end_ms": 1230, "text": "你好\n世界 & AI"},
            {"segment_id": "s0002", "start_ms": 2000, "end_ms": 3000, "text": "下一句"}])

    def test_vtt_supports_identifiers_settings_notes_and_hourless_time(self):
        text = "WEBVTT\n\nNOTE annotation\nignore\n\ncue-a\n00:01.000 --> 00:02.500 align:start\n<c.blue>测试</c>\n\n00:03.000 --> 00:04.000\n下一句\n"
        result = acq.parse_subtitles(text.encode("utf-8-sig"), "字幕.vtt")
        self.assertEqual([r["start_ms"] for r in result], [1000, 3000])
        self.assertEqual(result[0]["text"], "测试")

    def test_platform_json_does_not_round_down_binary_decimal(self):
        result = acq.parse_subtitles(json.dumps({"body": [
            {"from": 0.08, "to": 1.005, "content": "测试"}]}), "subtitle.json")
        self.assertEqual(result[0]["start_ms"], 80)
        self.assertEqual(result[0]["end_ms"], 1005)

    def test_timestamped_text_import_supports_local_time_and_rejects_malformed_cues(self):
        content = "来源：用户提供\n[00:00–00:03] 第一段\n[00:03-00:05] 第二段\n"
        result = acq.parse_subtitles(content, "字幕.txt")
        self.assertEqual(result[0]["start_ms"], 0)
        self.assertEqual(result[0]["end_ms"], 3000)
        self.assertEqual(result[1]["text"], "第二段")
        self.assert_code("invalid_subtitle", acq.parse_subtitles,
                         "[00:00–00:03] 正常\n[00:02–] 缺少结束", "字幕.txt")

    def test_corrupt_subtitles_are_rejected_rather_than_silently_truncated(self):
        cases = [("1\n00:00:02,000 --> 00:00:01,000\n逆序", "x.srt"),
                 ("1\n00:61:00,000 --> 00:62:00,000\n无效", "x.srt"),
                 ("1\n00:00:00,000 --> 00:00:01,000\n第一段\n\n损坏段", "x.srt"),
                 ("1\n00:00:00,000 --> 00:00:01,000\n第一段\n2\n00:00:02,000 --> 00:00:03,000\n缺少分隔", "x.srt"),
                 ('{"body":[{"from":0,"to":1,"content":"正常"},{"from":2,"content":"缺少结束"}]}', "x.json"),
                 ('{"body":[{"from":true,"to":1,"content":"不是数字"}]}', "x.json"),
                 ('{"body":[{"from":2,"to":3,"content":"后"},{"from":0,"to":1,"content":"前"}]}', "x.json"),
                 ('{"body":[{"from":0,"to":NaN,"content":"非有限数"}]}', "x.json"),
                 ('{"data":[{"progress":10,"content":"弹幕"}]}', "x.json"),
                 ("WEBVTT\n\n00:00.000 --> 00:00.000\n零长度", "x.vtt"),
                 ("WEBVTT\n00:00.000 --> 00:01.000\n丢失的首段\n\n00:02.000 --> 00:03.000\n次段", "x.vtt"),
                 ("WEBVTT\n\n00:00.000 --> 00:01.000 --> broken\n重复箭头", "x.vtt"),
                 (b"\xff\xff", "x.srt"), ("", "x.srt")]
        for content, name in cases:
            with self.subTest(content=content):
                self.assert_code("invalid_subtitle", acq.parse_subtitles, content, name)

    def test_resolve_uses_metadata_without_media_probe_and_selects_url_page(self):
        with patch.object(acq, "_api_json", return_value=VIEW) as api:
            source = acq.resolve_video(f"分享视频 https://www.bilibili.com/video/{BV}/?p=2&share_source=copy_link")
        self.assertEqual(source["page"], 2)
        self.assertEqual(source["cid"], 457)
        self.assertEqual(source["duration_seconds"], 90)
        self.assertEqual(source["author"], "作者")
        self.assertEqual(len(source["pages"]), 2)
        self.assertIn("/x/web-interface/view", api.call_args.args[0])
        self.assertEqual(source["url"], f"https://www.bilibili.com/video/{BV}?p=2")

    def test_explicit_page_overrides_url_and_missing_metadata_remains_unknown(self):
        view = {"bvid": BV, "aid": 123, "pages": [{"page": 1, "cid": 456}, {"page": 2, "cid": 457}]}
        with patch.object(acq, "_api_json", return_value=view):
            source = acq.resolve_video(f"https://www.bilibili.com/video/{BV}?p=2", page=1)
        self.assertEqual(source["page"], 1)
        self.assertIsNone(source["author"])
        self.assertIsNone(source["duration_seconds"])
        self.assertIsNone(source["source_published_at"])

    def test_short_redirect_is_checked_at_every_hop(self):
        replies = [(302, {"location": "https://b23.tv/next"}, b""),
                   (302, {"location": f"https://www.bilibili.com/video/{BV}?p=2"}, b"")]
        with patch.object(acq, "_http_bytes", side_effect=replies) as http, patch.object(acq, "_api_json", return_value=VIEW):
            source = acq.resolve_video("https://b23.tv/abc")
        self.assertEqual(source["cid"], 457)
        self.assertEqual(http.call_count, 2)
        with patch.object(acq, "_http_bytes", return_value=(302, {"location": "http://127.0.0.1/admin"}, b"")) as http:
            self.assert_code("invalid_input", acq.resolve_video, "https://b23.tv/abc")
        self.assertEqual(http.call_count, 1)

    def test_ambiguous_or_external_inputs_and_invalid_pages_are_rejected(self):
        inputs = [f"https://bilibili.com.evil.test/video/{BV}",
                  f"https://name:password@www.bilibili.com/video/{BV}",
                  f"https://www.bilibili.com:8080/video/{BV}",
                  f"https://www.bilibili.com/video/{BV}?p=0",
                  f"https://www.bilibili.com/video/{BV}?p=1&p=2",
                  f"https://b23.tv/a https://b23.tv/b", f"{BV} BV1abcd12345"]
        for value in inputs:
            with self.subTest(value=value):
                self.assert_code("invalid_input", acq.resolve_video, value)
        with patch.object(acq, "_api_json", return_value=VIEW):
            self.assert_code("invalid_input", acq.resolve_video, BV, page=3)

    def test_subtitle_probe_distinguishes_login_and_authoritative_no_subtitle(self):
        source = dict(SOURCE, subtitles=[])
        with patch.object(acq, "_api_json", return_value={"need_login_subtitle": True, "subtitle": {"subtitles": []}}) as api:
            self.assert_code("needs_login", acq.fetch_subtitles, source)
        self.assertIn("/x/player/wbi/v2", api.call_args.args[0])
        with patch.object(acq, "_api_json", return_value={"need_login_subtitle": False, "subtitle": {"subtitles": []}}):
            self.assert_code("no_subtitle", acq.fetch_subtitles, source)
        with patch.object(acq, "_api_json", return_value={}):
            self.assert_code("unavailable", acq.fetch_subtitles, source)

    def test_subtitles_are_independent_and_report_track_coverage_without_signed_url(self):
        payload = {"need_login_subtitle": False, "subtitle": {"subtitles": [
            {"id": 9, "lan": "ai-zh", "lan_doc": "中文（自动生成）", "ai_type": 1,
             "subtitle_url": "https://aisubtitle.hdslb.com/bfs/subtitle/a.json?auth_key=private"}]}}
        with patch.object(acq, "_api_json", return_value=payload), patch.object(acq, "_subtitle_bytes", return_value=b'{"body":[{"from":0,"to":2,"content":"test"}]}'):
            segments, coverage = acq.fetch_subtitles(SOURCE)
        self.assertEqual(segments[0]["end_ms"], 2000)
        self.assertEqual(coverage["language"], "ai-zh")
        self.assertTrue(coverage["auto_generated"])
        self.assertEqual(coverage["segment_count"], 1)
        self.assertNotIn("private", json.dumps(coverage))

    def test_list_subtitle_tracks_probes_player_without_downloading_or_exposing_urls(self):
        payload = {"subtitle": {"subtitles": [
            {"id": 10, "lan": "en", "lan_doc": "English",
             "subtitle_url": "https://aisubtitle.hdslb.com/en.json?auth_key=private-english"},
            {"id": 9, "id_str": "track-ai", "lan": "ai-zh", "lan_doc": "中文（自动生成）", "ai_type": 1,
             "subtitle_url": "https://aisubtitle.hdslb.com/ai.json?auth_key=private-ai"},
            {"id": 8, "lan": "zh-CN", "lan_doc": "中文",
             "subtitle_url": "https://aisubtitle.hdslb.com/zh.json?auth_key=private-chinese"}]}}
        with patch.object(acq, "_api_json", return_value=payload) as api, patch.object(acq, "_subtitle_bytes") as download, patch.object(acq, "_load_yt_dlp") as extractor:
            tracks = acq.list_subtitle_tracks(dict(SOURCE, subtitles=[]), cookie="provided-cookie")
        self.assertEqual(tracks, [
            {"id": "8", "language": "zh-CN", "label": "中文", "auto_generated": False},
            {"id": "track-ai", "language": "ai-zh", "label": "中文（自动生成）", "auto_generated": True},
            {"id": "10", "language": "en", "label": "English", "auto_generated": False}])
        self.assertNotIn("private", json.dumps(tracks))
        self.assertNotIn("subtitle_url", json.dumps(tracks))
        api.assert_called_once_with("https://api.bilibili.com/x/player/wbi/v2", cookie="provided-cookie", params={"bvid": BV, "cid": 456})
        download.assert_not_called()
        extractor.assert_not_called()

    def test_list_subtitle_tracks_preserves_probe_errors_and_ignores_danmaku(self):
        cases = [({"need_login_subtitle": True, "subtitle": {"subtitles": []}}, "needs_login"),
                 ({"subtitle": {"need_login_subtitle": True, "subtitles": []}}, "needs_login"),
                 ({"subtitle": {"subtitles": []}}, "no_subtitle"),
                 ({"subtitle": {"subtitles": [{"lan": "danmaku", "subtitle_url": "https://comment.bilibili.com/456.xml"}]}}, "no_subtitle"),
                 ({}, "unavailable")]
        for payload, code in cases:
            with self.subTest(code=code), patch.object(acq, "_api_json", return_value=payload):
                self.assert_code(code, acq.list_subtitle_tracks, SOURCE)
        with patch.object(acq, "_api_json") as api:
            self.assert_code("invalid_input", acq.list_subtitle_tracks, dict(SOURCE, cid=0))
        api.assert_not_called()

    def test_default_subtitle_selection_keeps_chinese_priority_and_bad_track_fallback(self):
        english = "https://aisubtitle.hdslb.com/en.json?auth_key=private-en"
        chinese = "https://aisubtitle.hdslb.com/zh.json?auth_key=private-zh"
        automatic = "https://aisubtitle.hdslb.com/ai.json?auth_key=private-ai"
        payload = {"subtitle": {"subtitles": [
            {"id": 10, "lan": "en", "subtitle_url": english},
            {"id": 9, "lan": "ai-zh", "subtitle_url": automatic},
            {"id": 8, "lan": "zh-CN", "subtitle_url": chinese}]}}
        valid = b'{"body":[{"from":0,"to":2,"content":"test"}]}'
        with patch.object(acq, "_api_json", return_value=payload), patch.object(acq, "_subtitle_bytes", return_value=valid) as download:
            _, coverage = acq.fetch_subtitles(SOURCE)
        download.assert_called_once_with(chinese)
        self.assertEqual(coverage["id"], "8")
        with patch.object(acq, "_api_json", return_value=payload), patch.object(acq, "_subtitle_bytes", side_effect=[acq._error("invalid_subtitle"), valid]) as download:
            _, coverage = acq.fetch_subtitles(SOURCE)
        self.assertEqual([call.args[0] for call in download.call_args_list], [chinese, automatic])
        self.assertEqual(coverage["id"], "9")

    def test_explicit_subtitle_track_selects_english_and_keeps_original_asset(self):
        english = "https://aisubtitle.hdslb.com/en.json?auth_key=private-en"
        payload = {"subtitle": {"subtitles": [
            {"id": 8, "lan": "zh-CN", "subtitle_url": "https://aisubtitle.hdslb.com/zh.json?auth_key=private-zh"},
            {"id": 10, "id_str": "track-english", "lan": "en", "subtitle_url": english}]}}
        original = b'{"body":[{"from":0,"to":2,"content":"English content"}]}'
        with tempfile.TemporaryDirectory() as temporary, patch.object(acq, "_api_json", return_value=payload), patch.object(acq, "_subtitle_bytes", return_value=original) as download:
            segments, coverage = acq.fetch_subtitles(SOURCE, asset_dir=Path(temporary), track_id="track-english")
            self.assertEqual((Path(temporary) / coverage["original_filename"]).read_bytes(), original)
        download.assert_called_once_with(english)
        self.assertEqual(segments[0]["text"], "English content")
        self.assertEqual(coverage["id"], "track-english")
        self.assertEqual([track["language"] for track in coverage["tracks"]], ["zh-CN", "en"])
        self.assertNotIn("private", json.dumps(coverage))

    def test_unknown_subtitle_track_is_invalid_input_without_downloading(self):
        payload = {"subtitle": {"subtitles": [
            {"id": 8, "lan": "zh-CN", "subtitle_url": "https://aisubtitle.hdslb.com/zh.json?auth_key=private"}]}}
        with patch.object(acq, "_api_json", return_value=payload), patch.object(acq, "_subtitle_bytes") as download:
            error = self.assert_code("invalid_input", acq.fetch_subtitles, SOURCE, track_id="expired-track?auth_key=private")
        self.assertNotIn("private", str(error))
        download.assert_not_called()

    def test_selected_subtitle_track_disappearing_does_not_trigger_no_subtitle_fallback(self):
        with patch.object(acq, "_api_json", return_value={"subtitle": {"subtitles": []}}), patch.object(acq, "_subtitle_bytes") as download, patch.object(acq, "transcribe_audio") as transcribe:
            self.assert_code("invalid_input", acq.fetch_subtitles, SOURCE, track_id="8")
        download.assert_not_called()
        transcribe.assert_not_called()

    def test_explicit_subtitle_track_failure_never_falls_back_to_another_language(self):
        english = "https://aisubtitle.hdslb.com/en.json?auth_key=private"
        payload = {"subtitle": {"subtitles": [
            {"id": 8, "lan": "zh-CN", "subtitle_url": "https://aisubtitle.hdslb.com/zh.json"},
            {"id": 10, "lan": "en", "subtitle_url": english}]}}
        with patch.object(acq, "_api_json", return_value=payload), patch.object(acq, "_subtitle_bytes", side_effect=acq._error("unavailable")) as download:
            error = self.assert_code("unavailable", acq.fetch_subtitles, SOURCE, track_id="10")
        download.assert_called_once_with(english)
        self.assertNotIn("private", str(error))

    def test_http_and_platform_errors_are_categorized_and_redacted(self):
        cases = [(429, {}, b"", "restricted"), (403, {}, b"secret", "restricted"),
                 (200, {}, b'{"code":-101,"message":"SESSDATA=secret"}', "needs_login"),
                 (200, {}, b'{"code":-404,"message":"secret"}', "unavailable")]
        for status, headers, body, code in cases:
            with patch.object(acq, "_http_bytes", return_value=(status, headers, body)):
                error = self.assert_code(code, acq._api_json, "https://api.bilibili.com/x/player/wbi/v2")
                self.assertNotIn("secret", str(error))

    def test_danmaku_or_unsafe_subtitle_urls_are_not_accepted_as_subtitles(self):
        payload = {"subtitle": {"subtitles": [{"lan": "danmaku", "subtitle_url": "https://comment.bilibili.com/456.xml"}]}}
        with patch.object(acq, "_api_json", return_value=payload):
            self.assert_code("no_subtitle", acq.fetch_subtitles, SOURCE)
        with patch.object(acq, "_http_bytes") as http:
            self.assert_code("restricted", acq._subtitle_bytes, "https://example.com/subtitle.json")
        http.assert_not_called()

    def test_download_uses_in_memory_domain_cookie_jar_and_fixed_output_directory(self):
        saved = {}
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            class FakeDL:
                def __init__(self, options):
                    saved["options"] = options
                    self.cookiejar = http.cookiejar.CookieJar()
                    saved["jar"] = self.cookiejar
                def __enter__(self): return self
                def __exit__(self, *args): pass
                def extract_info(self, url, download):
                    saved["url"] = url
                    path = folder / "audio-test.m4a"
                    path.write_bytes(b"audio")
                    return {"requested_downloads": [{"filepath": str(path)}]}
            with patch.object(acq, "_load_yt_dlp", return_value=types.SimpleNamespace(YoutubeDL=FakeDL)):
                result = acq.acquire_audio(SOURCE, folder, cookie="SESSDATA=private; bili_jct=private2")
            self.assertEqual(result.read_bytes(), b"audio")
            self.assertNotIn("cookiefile", saved["options"])
            self.assertNotIn("cookiesfrombrowser", saved["options"])
            self.assertNotIn("Cookie", saved["options"].get("http_headers", {}))
            self.assertTrue(all(c.domain == ".bilibili.com" and c.secure for c in saved["jar"]))
            self.assertNotIn("private", json.dumps({k: v for k, v in saved["options"].items() if k not in {"logger", "progress_hooks"}}))

    def test_download_errors_and_cancellation_do_not_expose_cookie(self):
        class FakeDL:
            def __init__(self, options): self.cookiejar = http.cookiejar.CookieJar()
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def extract_info(self, *args, **kwargs): raise RuntimeError("HTTP Error 403 SESSDATA=private")
        with tempfile.TemporaryDirectory() as temporary, patch.object(acq, "_load_yt_dlp", return_value=types.SimpleNamespace(YoutubeDL=FakeDL)):
            error = self.assert_code("restricted", acq.acquire_audio, SOURCE, Path(temporary), cookie="SESSDATA=private")
            self.assertNotIn("private", str(error))
            self.assert_code("cancelled", acq.acquire_audio, SOURCE, Path(temporary), cancelled=lambda: True)

    def test_asr_cpu_int8_vad_and_chunk_offsets_are_persisted_and_reused(self):
        calls = []
        constructed = []
        class FakeWhisper:
            def __init__(self, name, **kwargs): constructed.append((name, kwargs))
            def transcribe(self, path, **kwargs):
                shift = 2.5 if calls else 0
                calls.append((path, kwargs))
                return iter([types.SimpleNamespace(start=0.08+shift, end=1.25+shift, text=" 测试 ")]), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "source.wav"
            audio.write_bytes(b"small dummy local audio")
            events = []
            def extract(_path, output, _start, _duration, _cancelled): write_test_wav(output)
            with patch.object(acq, "_media_duration_ms", return_value=301000), patch.object(acq, "_extract_chunk", side_effect=extract), patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                segments = acq.transcribe_audio(audio, folder / "cache", progress=events.append)
                again = acq.transcribe_audio(audio, folder / "cache")
            self.assertEqual([s["start_ms"] for s in segments], [80, 300080])
            self.assertEqual([s["segment_id"] for s in segments], ["s0001", "s0002"])
            self.assertEqual(segments, again)
            self.assertEqual(len(calls), 2)
            self.assertEqual(constructed[0][1]["device"], "cpu")
            self.assertEqual(constructed[0][1]["compute_type"], "int8")
            self.assertTrue(all(call[1]["vad_filter"] for call in calls))
            self.assertTrue(events and all(0 <= e["progress"] <= 1 for e in events))
            checkpoints = list((folder / "cache").rglob("checkpoint.json"))
            self.assertEqual(len(checkpoints), 1)
            self.assertTrue(json.loads(checkpoints[0].read_text(encoding="utf-8"))["complete"])

    def test_asr_cancellation_preserves_partial_and_resume_skips_complete_chunks(self):
        cancel = [False]
        call_count = [0]
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, path, **kwargs):
                call_count[0] += 1
                shift = 2.5 if call_count[0] > 1 else 0
                def generate():
                    yield types.SimpleNamespace(start=shift, end=shift+1, text="第一段")
                    if call_count[0] == 2: cancel[0] = True
                    yield types.SimpleNamespace(start=shift+2, end=shift+3, text="第二段")
                return generate(), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "source.wav"
            audio.write_bytes(b"audio")
            def extract(_path, output, _start, _duration, _cancelled): write_test_wav(output)
            with patch.object(acq, "_media_duration_ms", return_value=600000), patch.object(acq, "_extract_chunk", side_effect=extract), patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                self.assert_code("cancelled", acq.transcribe_audio, audio, folder / "cache", cancelled=lambda: cancel[0])
                checkpoint = json.loads(next((folder / "cache").rglob("checkpoint.json")).read_text(encoding="utf-8"))
                self.assertTrue(checkpoint["chunks"]["0"]["complete"])
                self.assertTrue(checkpoint["chunks"]["1"]["segments"])
                cancel[0] = False
                result = acq.transcribe_audio(audio, folder / "cache", cancelled=lambda: cancel[0])
            self.assertEqual(call_count[0], 3)
            self.assertEqual(len(result), 4)

    def test_asr_file_fingerprint_separates_changed_input(self):
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, *args, **kwargs):
                return iter([types.SimpleNamespace(start=0, end=1, text="测试")]), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "source.wav"
            audio.write_bytes(b"first")
            def extract(_path, output, _start, _duration, _cancelled): write_test_wav(output)
            with patch.object(acq, "_media_duration_ms", return_value=2000), patch.object(acq, "_extract_chunk", side_effect=extract), patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                acq.transcribe_audio(audio, folder / "cache")
                audio.write_bytes(b"other")
                acq.transcribe_audio(audio, folder / "cache")
            self.assertEqual(len(list((folder / "cache").rglob("checkpoint.json"))), 2)

    def test_asr_rejects_incomplete_cache_mislabeled_complete(self):
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, *args, **kwargs):
                return iter([types.SimpleNamespace(start=0, end=1, text="测试")]), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "source.wav"
            audio.write_bytes(b"audio")
            def extract(_path, output, _start, _duration, _cancelled): write_test_wav(output)
            with patch.object(acq, "_media_duration_ms", return_value=2000), patch.object(acq, "_extract_chunk", side_effect=extract), patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                acq.transcribe_audio(audio, folder / "cache")
                checkpoint_path = next((folder / "cache").rglob("checkpoint.json"))
                checkpoint = json.loads(checkpoint_path.read_text(encoding="utf-8"))
                checkpoint["chunks"] = {}
                checkpoint_path.write_text(json.dumps(checkpoint), encoding="utf-8")
                result = acq.transcribe_audio(audio, folder / "cache")
            self.assertEqual(len(result), 1)

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg is not present")
    def test_real_short_local_wav_duration_and_chunk_boundaries(self):
        with tempfile.TemporaryDirectory() as temporary:
            source, output = Path(temporary) / "source.wav", Path(temporary) / "chunk.wav"
            with wave.open(str(source), "wb") as stream:
                stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                stream.writeframes(b"\0\0" * 32000)
            self.assertEqual(acq._media_duration_ms(source), 2000)
            acq._extract_chunk(source, output, 500, 750, lambda: False)
            with wave.open(str(output), "rb") as stream:
                self.assertEqual(stream.getnframes(), 12000)
                self.assertEqual(stream.getframerate(), 16000)

    def test_normalized_wav_is_decoded_without_the_faster_whisper_pyav_path(self):
        import struct
        with tempfile.TemporaryDirectory() as temporary:
            source=Path(temporary)/"source.wav"
            with wave.open(str(source), "wb") as stream:
                stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                stream.writeframes(struct.pack("<hhh", -32768, 0, 32767))
            samples=acq._read_pcm_chunk(source)
            self.assertEqual(str(samples.dtype), "float32")
            self.assertEqual(len(samples), 3)
            self.assertAlmostEqual(float(samples[0]), -1.0)
            self.assertAlmostEqual(float(samples[1]), 0.0)
            self.assertAlmostEqual(float(samples[2]), 32767/32768)

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg is not present")
    def test_word_alignment_avoids_real_wav_tail_overrun_and_preserves_uncertain_text(self):
        """Reproduce the small model's 15 s clip ending at 16.6 s without alignment."""
        calls = []
        tail = "虽然都是计算中间点坐标时"
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, samples, **kwargs):
                calls.append(kwargs)
                aligned = kwargs.get("word_timestamps") is True
                words = [types.SimpleNamespace(start=14.06, end=14.98, word="虽然都是"),
                         types.SimpleNamespace(start=14.98, end=14.98, word="计算中间点坐标时")] if aligned else None
                return iter([types.SimpleNamespace(start=14.06 if aligned else 14.2,
                    end=14.98 if aligned else 16.6, text=tail, words=words)]), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "fifteen-seconds.wav"
            with wave.open(str(audio), "wb") as stream:
                stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                stream.writeframes(b"\0\0" * (16000 * 15))
            with patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                result = acq.transcribe_audio(audio, folder / "cache")
                replay = acq.transcribe_audio(audio, folder / "cache")
            self.assertTrue(calls[0]["word_timestamps"])
            self.assertEqual(len(result), 1)
            self.assertEqual(result[0]["text"], tail)
            self.assertEqual(result[0]["end_ms"], 14980)
            self.assertEqual(result[0]["alignment_method"], "word")
            self.assertIn("零时长", result[0]["alignment_warning"])
            self.assertEqual(result, replay)

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg is not present")
    def test_small_boundary_clamp_keeps_text_original_timing_and_warning(self):
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, samples, **kwargs):
                return iter([types.SimpleNamespace(start=0.5, end=1.2, text="仍需保留的完整文本",
                    words=[types.SimpleNamespace(start=0.5, end=1.2, word="仍需保留的完整文本")])]), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "one-second.wav"
            write_test_wav(audio)
            with patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                result = acq.transcribe_audio(audio, folder / "cache")
            self.assertEqual(result[0]["text"], "仍需保留的完整文本")
            self.assertEqual(result[0]["end_ms"], 1000)
            self.assertEqual(result[0]["model_end_ms"], 1200)
            self.assertIn("边界", result[0]["alignment_warning"])

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg is not present")
    def test_overlapping_real_wav_context_keeps_the_complete_boundary_year_once(self):
        calls = []
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, samples, **kwargs):
                shift = 0 if not calls else 297.5
                calls.append(len(samples))
                words = [types.SimpleNamespace(start=a-shift, end=b-shift, word=text)
                         for a,b,text in [(299.1,299.3,"所以在"),(299.3,300.7,"2017年"),(300.7,301.1,"的时候")]]
                return iter([types.SimpleNamespace(start=299.1-shift, end=301.1-shift,
                    text="所以在2017年的时候", words=words)]), types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            audio = folder / "boundary.wav"
            write_test_wav(audio, 302)
            with patch.object(acq, "_load_whisper", return_value=FakeWhisper):
                result = acq.transcribe_audio(audio, folder / "cache")
                replay = acq.transcribe_audio(audio, folder / "cache")
            self.assertEqual(calls, [302*16000, 4500*16])
            text = "".join(row["text"] for row in result)
            self.assertEqual(text, "所以在2017年的时候")
            self.assertEqual(text.count("2017年"), 1)
            year = next(row for row in result if "2017年" in row["text"])
            self.assertEqual(year["start_ms"], 299300)
            self.assertGreater(year["end_ms"], 300000)
            self.assertTrue(all(0 <= row["start_ms"] < row["end_ms"] <= 302000 for row in result))
            self.assertTrue(all(row["recognizer_runs"] for row in result))
            self.assertEqual(result, replay)

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg is not present")
    def test_boundary_alignment_jitter_merges_only_matching_overlapping_text_with_audit(self):
        count = [0]
        class FakeWhisper:
            def __init__(self, *args, **kwargs): pass
            def transcribe(self, samples, **kwargs):
                index=count[0]; count[0]+=1
                triples = [(299.0,299.6,"所以在"),(299.6,300.1,"2017年")] if index==0 else [(2.4,2.8,"2017年"),(2.8,3.5,"的时候")]
                words=[types.SimpleNamespace(start=a,end=b,word=t) for a,b,t in triples]
                return iter([types.SimpleNamespace(start=triples[0][0],end=triples[-1][1],text="".join(t for _,_,t in triples),words=words)]),types.SimpleNamespace(language="zh")
        with tempfile.TemporaryDirectory() as temporary:
            folder=Path(temporary);audio=folder/"jitter.wav";write_test_wav(audio,302)
            with patch.object(acq,"_load_whisper",return_value=FakeWhisper):
                result=acq.transcribe_audio(audio,folder/"cache")
            self.assertEqual(len(result),1)
            self.assertEqual(result[0]["text"],"所以在2017年的时候")
            self.assertEqual(result[0]["boundary_method"],"overlap_word_midpoint_exact_text_dedup")
            self.assertEqual(result[0]["boundary_deduplicated_characters"],5)
            self.assertEqual(len(result[0]["recognizer_runs"]),2)
            self.assertIn("2017年",result[0]["recognizer_runs"][0]["text"])
            self.assertIn("2017年",result[0]["recognizer_runs"][1]["text"])


if __name__ == "__main__":
    unittest.main()
