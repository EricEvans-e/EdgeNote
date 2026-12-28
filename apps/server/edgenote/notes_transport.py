"""Small cancellable JSON/SSE transport, with no credential or response logging.

Responses streaming follows response.output_text.delta and a required terminal
response.completed / response.incomplete / response.failed event. Chat streaming
is explicitly configurable for compatible services. Cancellation returns promptly
even while a provider is still waiting to send headers; the abandoned connection
is closed when available and its result is never installed or retried.
"""
import json
from queue import Empty, Queue
import socket
import threading
import time
import urllib.request


MAX_RESPONSE_BYTES = 2_000_000
# A token-sized delta can carry hundreds of bytes of repeated envelope fields.
# Bound the wire separately from a single event and the retained UTF-8 answer.
MAX_STREAM_BYTES = 64 * 1024 * 1024
MAX_EVENT_BYTES = MAX_RESPONSE_BYTES


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Never replay model payloads or credentials through an HTTP redirect."""
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def _open_request(request, timeout):
    # A request-local opener does not change acquisition or other urllib users.
    # Refuse redirects even on the same origin: a POST must not be replayed or
    # silently changed to GET. HTTPError carries only its numeric status outward.
    return urllib.request.build_opener(_NoRedirectHandler()).open(request, timeout=timeout)


class TransportCancelled(RuntimeError):
    pass


def _stream_response(response, mode, stopped, updates):
    content = bytearray()
    event_lines = []
    total = event_bytes = 0
    terminal = None
    finish_reason = None
    saw_chat_finish = False

    def append_text(delta):
        if not delta:
            return
        encoded = delta.encode('utf-8')
        if len(content) + len(encoded) > MAX_RESPONSE_BYTES:
            raise ValueError('模型响应正文过大，请减小单批输出')
        content.extend(encoded)
        updates.put(len(delta))

    def consume(lines):
        nonlocal terminal, finish_reason, saw_chat_finish
        if not lines:
            return
        data = '\n'.join(lines)
        if data == '[DONE]':
            return
        try:
            event = json.loads(data)
        except (json.JSONDecodeError, UnicodeError):
            raise ValueError('模型 SSE 事件不是有效 JSON') from None
        if not isinstance(event, dict):
            raise ValueError('模型 SSE 事件必须是对象')
        if mode == 'responses':
            kind = event.get('type')
            if kind == 'response.output_text.delta':
                delta = event.get('delta')
                if not isinstance(delta, str):
                    raise ValueError('模型 SSE 文本增量格式无效')
                append_text(delta)
            elif kind in ('response.completed', 'response.incomplete', 'response.failed'):
                terminal = event.get('response')
                if not isinstance(terminal, dict):
                    raise ValueError('模型 SSE 完成事件缺少 response 对象')
                expected = {'response.completed': 'completed', 'response.incomplete': 'incomplete', 'response.failed': 'failed'}[kind]
                if terminal.get('status', expected) != expected:
                    raise ValueError('模型 SSE 完成事件状态不一致')
                terminal = dict(terminal, status=expected)
            elif kind == 'error':
                # Raw upstream error text can contain request data or credentials.
                raise ValueError('模型 SSE 服务返回错误事件')
        else:
            choices = event.get('choices', [])
            if not isinstance(choices, list):
                raise ValueError('Chat SSE choices 格式无效')
            if choices:
                choice = choices[0]
                if not isinstance(choice, dict):
                    raise ValueError('Chat SSE choice 格式无效')
                delta_object = choice.get('delta', {})
                if not isinstance(delta_object, dict):
                    raise ValueError('Chat SSE delta 格式无效')
                delta = delta_object.get('content')
                if delta is not None:
                    if not isinstance(delta, str):
                        raise ValueError('Chat SSE content 格式无效')
                    append_text(delta)
                if choice.get('finish_reason') is not None:
                    finish_reason = choice['finish_reason']
                    saw_chat_finish = True

    while not stopped.is_set():
        line = response.readline(MAX_EVENT_BYTES + 1)
        if not line:
            consume(event_lines)
            break
        total += len(line)
        if total > MAX_STREAM_BYTES:
            raise ValueError('模型流总传输量过大，请关闭流式输出后重试')
        if len(line) > MAX_EVENT_BYTES:
            raise ValueError('模型 SSE 单行过大')
        line_bytes = len(line)
        try:
            line = line.decode('utf-8').rstrip('\r\n')
        except UnicodeError:
            raise ValueError('模型 SSE 编码不是 UTF-8') from None
        if not line:
            consume(event_lines)
            event_lines = []
            event_bytes = 0
            if terminal is not None or saw_chat_finish:
                break
        elif line.startswith('data:'):
            event_bytes += line_bytes
            if event_bytes > MAX_EVENT_BYTES:
                raise ValueError('模型 SSE 单个事件过大')
            event_lines.append(line[5:].lstrip(' '))
        # SSE comments, id, retry and event fields carry no model text.
    if stopped.is_set():
        raise TransportCancelled()
    text = content.decode('utf-8')
    if mode == 'responses':
        if terminal is None:
            raise ValueError('模型流在 terminal 完成事件之前中断，不能视为完整笔记')
        if terminal.get('status') == 'completed' and text:
            # Some compatible services omit output in the completion envelope.
            # Prefer the envelope when it includes actual output_text.
            has_text = any(isinstance(item, dict) and any(isinstance(c, dict) and c.get('type') == 'output_text' and isinstance(c.get('text'), str) for c in item.get('content', [])) for item in terminal.get('output', []) if isinstance(item, dict))
            if not has_text:
                terminal = dict(terminal, output=[{'type': 'message', 'status': 'completed', 'content': [{'type': 'output_text', 'text': text}]}])
        return terminal
    if not saw_chat_finish:
        raise ValueError('Chat 模型流在 terminal 完成事件之前中断')
    return {'choices': [{'finish_reason': finish_reason, 'message': {'content': text}}]}


def request_json(config, payload, cancelled, progress=lambda value: None):
    """Return the provider envelope, never a partial successful response.

    A daemon reader isolates blocking DNS/connect/read from the task worker. The
    task checks cancellation every 50 ms and enforces an overall request deadline
    in addition to urllib's socket timeout. At most one reader exists per call.
    """
    if cancelled():
        raise TransportCancelled()
    stopped, completed = threading.Event(), Queue(maxsize=1)
    updates = Queue()
    stream = bool(config.get('stream', False))
    active = {}

    def stop():
        stopped.set()
        response = active.get('response')
        if response is None:
            return
        def close():
            # urllib's buffered read may hold a lock. Shutdown the underlying
            # socket first when available; never make task cancellation wait
            # for a remote server or a buffered close lock.
            try:
                connection = getattr(getattr(getattr(response, 'fp', None), 'raw', None), '_sock', None)
                if connection is not None:
                    connection.shutdown(socket.SHUT_RDWR)
            except (OSError, AttributeError):
                pass
            try:
                response.close()
            except (OSError, AttributeError):
                pass
        threading.Thread(target=close, name='edgenote-model-close', daemon=True).start()
    data = json.dumps(payload, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')
    request = urllib.request.Request(config['endpoint'], data=data, headers={'Content-Type': 'application/json', 'Accept': 'text/event-stream' if stream else 'application/json', 'Authorization': 'Bearer ' + config['api_key']}, method='POST')

    def read():
        try:
            with _open_request(request, timeout=config['timeout']) as response:
                active['response'] = response
                if stopped.is_set():
                    raise TransportCancelled()
                if stream:
                    result = _stream_response(response, config['mode'], stopped, updates)
                else:
                    raw = response.read(MAX_RESPONSE_BYTES + 1)
                    if len(raw) > MAX_RESPONSE_BYTES:
                        raise ValueError('模型响应过大')
                    try:
                        result = json.loads(raw.decode('utf-8'))
                    except (json.JSONDecodeError, UnicodeError):
                        raise ValueError('Model service returned invalid JSON response') from None
            if not stopped.is_set():
                completed.put((True, result))
        except Exception as exc:
            if not stopped.is_set():
                completed.put((False, exc))

    threading.Thread(target=read, name='edgenote-model-reader', daemon=True).start()
    deadline, chars, last_update = time.monotonic() + config['timeout'], 0, 0.0
    while True:
        if cancelled():
            stop()
            raise TransportCancelled()
        if time.monotonic() > deadline:
            stop()
            raise TimeoutError('模型请求超过总时限')
        try:
            while True:
                chars += updates.get_nowait()
        except Empty:
            pass
        if chars and time.monotonic() - last_update >= 0.5:
            progress({'received_chars': chars, 'message': '模型正在持续输出正文或图示结构。'})
            last_update = time.monotonic()
        try:
            ok, value = completed.get(timeout=0.05)
        except Empty:
            continue
        if cancelled():
            stop()
            raise TransportCancelled()
        if ok:
            return value
        raise value
