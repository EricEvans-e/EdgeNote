"""Public preferences on disk; credentials in session memory or OS keyring only."""
import json
import os
import threading
from pathlib import Path
from urllib.parse import urlparse

PUBLIC_FIELDS = ('base_url', 'model', 'api_mode', 'asr_model', 'persist_key', 'stream',
                 'timeout_seconds', 'context_window_tokens', 'max_output_tokens_limit',
                 'structured_output', 'structured_output_fallback', 'reasoning_effort')


class Settings:
    def __init__(self, directory: Path, shared):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / 'settings.json'
        self.shared = shared
        self.lock = threading.RLock()
        initial = dict(base_url=os.getenv('EDGENOTE_BASE_URL', ''),
                       model=os.getenv('EDGENOTE_MODEL', ''), api_mode='responses',
                       asr_model='small', persist_key=False, stream=True, timeout_seconds=300,
                       context_window_tokens=128000, max_output_tokens_limit=65536,
                       structured_output=True, structured_output_fallback='json_object',
                       reasoning_effort='default')
        if self.path.exists():
            initial.update(json.loads(self.path.read_text('utf8')))
        shared.update(initial)
        shared['api_key'] = os.getenv('EDGENOTE_API_KEY', '')
        shared['cookie'] = ''
        if initial.get('persist_key') and not shared['api_key']:
            try:
                import keyring
                shared['api_key'] = keyring.get_password('EdgeNote', str(self.directory.resolve())) or ''
            except Exception:
                pass

    def private(self):
        return dict(self.shared)

    def public(self):
        s = self.private()
        return {k: s.get(k) for k in PUBLIC_FIELDS} | dict(
            has_api_key=bool(s.get('api_key')), has_cookie=bool(s.get('cookie')),
            configured=bool(s.get('base_url') and s.get('model') and s.get('api_key')))

    def update(self, values):
        with self.lock:
            was_persisted = bool(self.shared.get('persist_key'))
            base = values.get('base_url', self.shared.get('base_url', '')).strip().rstrip('/')
            if base:
                parsed = urlparse(base)
                if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
                    raise ValueError('模型服务地址必须是 http/https 地址，且不能包含账号密码')
            if values.get('asr_model', 'small') not in ('tiny', 'base', 'small', 'medium', 'large-v3', 'large-v3-turbo'):
                raise ValueError('不支持的本地转写模型')
            if values.get('api_mode', 'responses') not in ('responses', 'chat'):
                raise ValueError('不支持的模型接口协议')
            if values.get('structured_output_fallback', 'json_object') not in ('json_object', 'prompt', 'none'):
                raise ValueError('不支持的结构化输出回退策略')
            if values.get('reasoning_effort', 'default') not in ('default', 'low', 'medium', 'high', 'xhigh'):
                raise ValueError('不支持的推理强度')
            for name in ('api_key', 'cookie'):
                value = values.get(name)
                if value and any(c in value for c in ('\n', '\r', '\0')):
                    raise ValueError('凭据包含非法换行')
            self.shared['base_url'] = base
            for name in PUBLIC_FIELDS:
                if name == 'base_url':
                    continue
                if name in values:
                    self.shared[name] = values[name]
            for name in ('api_key', 'cookie'):
                if values.get(name):
                    self.shared[name] = values[name].strip()
                if values.get('clear_' + ('key' if name == 'api_key' else name)):
                    self.shared[name] = ''
            persist_now = bool(self.shared.get('persist_key'))
            should_store = persist_now and (not was_persisted or bool(values.get('api_key')))
            should_delete = was_persisted and (not persist_now or values.get('clear_key'))
            if should_store or should_delete:
                try:
                    import keyring
                    account = str(self.directory.resolve())
                    if self.shared.get('persist_key') and self.shared.get('api_key'):
                        keyring.set_password('EdgeNote', account, self.shared['api_key'])
                    else:
                        try:
                            keyring.delete_password('EdgeNote', account)
                        except keyring.errors.PasswordDeleteError:
                            pass
                except Exception as exc:
                    self.shared['persist_key'] = False
                    raise ValueError('系统凭据存储不可用，密钥仍仅保留在当前进程，请关闭持久保存选项') from None
            public = {k: self.shared.get(k) for k in PUBLIC_FIELDS}
            temp = self.path.with_suffix('.tmp')
            temp.write_text(json.dumps(public, ensure_ascii=False, indent=2), 'utf8')
            temp.replace(self.path)
            return self.public()
