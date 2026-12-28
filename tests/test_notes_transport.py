import io
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from edgenote import notes
from edgenote import notes_transport as transport


def sse(*events):
    return io.BytesIO(''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())


CONFIG = {'endpoint': 'https://model.invalid/v1/responses', 'model': 'chosen-model', 'api_key': 'never-echo', 'mode': 'responses', 'stream': True, 'timeout': 5}


def test_responses_sse_collects_deltas_and_requires_completed_terminal(monkeypatch):
    captured = []
    def request(req, timeout):
        captured.append(json.loads(req.data))
        return sse({'type': 'response.created', 'response': {'status': 'in_progress'}}, {'type': 'response.output_text.delta', 'delta': '{"hello":'}, {'type': 'response.output_text.delta', 'delta': '"世界"}'}, {'type': 'response.completed', 'response': {'status': 'completed', 'output': []}})
    monkeypatch.setattr(transport, '_open_request', request)
    result = transport.request_json(CONFIG, {'stream': True}, lambda: False)
    assert notes._response_text(result, 'responses') == '{"hello":"世界"}'
    assert captured[0]['stream'] is True


def test_stream_without_terminal_cannot_become_complete(monkeypatch):
    monkeypatch.setattr(transport, '_open_request', lambda *args, **kwargs: sse({'type': 'response.output_text.delta', 'delta': '{}'}))
    with pytest.raises(ValueError, match='terminal|完成'):
        transport.request_json(CONFIG, {'stream': True}, lambda: False)


def test_stream_incomplete_event_preserves_truncation_reason(monkeypatch):
    monkeypatch.setattr(transport, '_open_request', lambda *args, **kwargs: sse({'type': 'response.incomplete', 'response': {'status': 'incomplete', 'incomplete_details': {'reason': 'max_output_tokens'}, 'output': []}}))
    result = transport.request_json(CONFIG, {'stream': True}, lambda: False)
    with pytest.raises(notes._ModelOutputIncomplete):
        notes._response_text(result, 'responses')


def test_cancel_returns_while_connection_is_waiting_and_closes_late_response(monkeypatch):
    release = threading.Event()
    entered = threading.Event()
    response = io.BytesIO(b'{}')
    def request(*args, **kwargs):
        entered.set()
        release.wait(2)
        return response
    monkeypatch.setattr(transport, '_open_request', request)
    started = time.monotonic()
    try:
        with pytest.raises(transport.TransportCancelled):
            transport.request_json(CONFIG, {'stream': True}, lambda: entered.is_set())
        assert time.monotonic() - started < 0.5
    finally:
        release.set()
    for _ in range(20):
        if response.closed:
            break
        time.sleep(0.01)
    assert response.closed


def test_chat_sse_is_configurable_and_collects_content(monkeypatch):
    monkeypatch.setattr(transport, '_open_request', lambda *args, **kwargs: sse({'choices': [{'delta': {'content': '{"ok":true}'}, 'finish_reason': None}]}, {'choices': [{'delta': {}, 'finish_reason': 'stop'}]}))
    result = transport.request_json({**CONFIG, 'mode': 'chat'}, {'stream': True}, lambda: False)
    assert notes._response_text(result, 'chat') == '{"ok":true}'


@pytest.mark.parametrize('mode', ['chat', 'responses'])
def test_large_stream_envelopes_do_not_count_as_generated_text(monkeypatch, mode):
    if mode == 'chat':
        delta = {'choices': [{'delta': {'content': '中'}, 'finish_reason': None}]}
        end = {'choices': [{'delta': {}, 'finish_reason': 'stop'}]}
    else:
        delta = {'type': 'response.output_text.delta', 'delta': '中'}
        end = {'type': 'response.completed', 'response': {'output': []}}
    chunk = sse(dict(delta, id='x' * 140)).getvalue()
    raw = chunk * 11000 + sse(end).getvalue()
    assert len(raw) > 2_000_000
    monkeypatch.setattr(transport, '_open_request', lambda *a, **kw: io.BytesIO(raw))
    result = transport.request_json({**CONFIG, 'mode': mode}, {}, lambda: False)
    assert notes._response_text(result, mode) == '中' * 11000


@pytest.mark.parametrize('mode', ['chat', 'responses'])
def test_stream_limits_utf8_output_across_deltas(monkeypatch, mode):
    delta = ({'choices': [{'delta': {'content': '中'}}]} if mode == 'chat'
             else {'type': 'response.output_text.delta', 'delta': '中'})
    monkeypatch.setattr(transport, 'MAX_RESPONSE_BYTES', 5)
    monkeypatch.setattr(transport, '_open_request', lambda *a, **kw: sse(delta, delta))
    with pytest.raises(ValueError, match='正文过大'):
        transport.request_json({**CONFIG, 'mode': mode}, {}, lambda: False)


@pytest.mark.parametrize('raw,reason', [
    (b'data: ' + b'x' * 64, '单行'),
    (b'data: ' + b'x' * 32 + b'\n' + b'data: ' + b'y' * 32 + b'\n', '单个事件'),
    (b': keepalive\n\n' * 12, '总传输量'),
])
def test_stream_still_bounds_wire_and_event_size(monkeypatch, raw, reason):
    monkeypatch.setattr(transport, 'MAX_EVENT_BYTES', 64)
    monkeypatch.setattr(transport, 'MAX_STREAM_BYTES', 128)
    monkeypatch.setattr(transport, '_open_request', lambda *a, **kw: io.BytesIO(raw))
    with pytest.raises(ValueError, match=reason):
        transport.request_json(CONFIG, {}, lambda: False)


def test_non_streaming_response_is_still_bounded(monkeypatch):
    monkeypatch.setattr(transport, 'MAX_RESPONSE_BYTES', 16)
    monkeypatch.setattr(transport, '_open_request', lambda *a, **kw: io.BytesIO(b' ' * 16 + b'{}'))
    with pytest.raises(ValueError, match='响应过大'):
        transport.request_json({**CONFIG, 'stream': False}, {}, lambda: False)


def test_cancel_closes_an_open_stream_without_waiting_for_next_event(monkeypatch):
    entered, closed = threading.Event(), threading.Event()
    class WaitingResponse:
        def __enter__(self):
            return self
        def __exit__(self, *args):
            self.close()
        def readline(self, *args):
            entered.set()
            closed.wait(2)
            return b''
        def close(self):
            closed.set()
    monkeypatch.setattr(transport, '_open_request', lambda *args, **kwargs: WaitingResponse())
    with pytest.raises(transport.TransportCancelled):
        transport.request_json(CONFIG, {'stream': True}, lambda: entered.is_set())
    assert closed.wait(0.3)


def test_chat_malformed_delta_has_owned_error(monkeypatch):
    monkeypatch.setattr(transport, '_open_request', lambda *args, **kwargs: sse({'choices': [{'delta': None}]}))
    with pytest.raises(ValueError, match='delta'):
        transport.request_json({**CONFIG, 'mode': 'chat'}, {'stream': True}, lambda: False)


def test_sse_failed_event_never_echoes_provider_error_text(monkeypatch):
    monkeypatch.setattr(transport, '_open_request', lambda *args, **kwargs: sse({'type': 'response.failed', 'response': {'status': 'failed', 'error': {'message': 'never-echo'}}}))
    result = transport.request_json(CONFIG, {'stream': True}, lambda: False)
    with pytest.raises(ValueError) as caught:
        notes._response_text(result, 'responses')
    assert 'never-echo' not in str(caught.value)


@pytest.mark.parametrize('status', [301, 302, 303, 307, 308])
def test_model_redirect_is_rejected_without_sending_key_or_body_to_other_host(status):
    from urllib.error import HTTPError
    attacker_requests = []
    original_requests = []
    class Attacker(BaseHTTPRequestHandler):
        def do_GET(self):
            attacker_requests.append((self.command, self.headers.get('Authorization'), self.rfile.read(int(self.headers.get('Content-Length', '0')))))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{}')
        do_POST = do_GET
        def log_message(self, *args):
            pass
    attacker = ThreadingHTTPServer(('127.0.0.1', 0), Attacker)
    class Redirector(BaseHTTPRequestHandler):
        def do_POST(self):
            original_requests.append((self.headers.get('Authorization'), self.rfile.read(int(self.headers.get('Content-Length', '0')))))
            self.send_response(status)
            self.send_header('Location', f'http://127.0.0.1:{attacker.server_port}/steal')
            self.end_headers()
        def log_message(self, *args):
            pass
    original = ThreadingHTTPServer(('127.0.0.1', 0), Redirector)
    threads = [threading.Thread(target=server.serve_forever, daemon=True) for server in (attacker, original)]
    for thread in threads:
        thread.start()
    try:
        config = {**CONFIG, 'stream': False, 'endpoint': f'http://127.0.0.1:{original.server_port}/responses'}
        with pytest.raises(HTTPError) as caught:
            transport.request_json(config, {'private': 'body-must-stay-on-configured-origin'}, lambda: False)
        assert caught.value.code == status
        assert len(original_requests) == 1
        assert original_requests[0][0] == 'Bearer never-echo'
        assert attacker_requests == []
    finally:
        for server in (original, attacker):
            server.shutdown()
            server.server_close()
        for thread in threads:
            thread.join(1)
