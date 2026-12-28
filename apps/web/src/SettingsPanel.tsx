import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUpRight, Check, ChevronDown, CircleHelp, KeyRound, LockKeyhole, PlugZap, Save, Settings2, ShieldCheck } from 'lucide-react';
import { api } from './api';
import type { Settings } from './types';
import { Alert, Badge, Button, errorMessage, modelConfigured } from './shared';

export default function SettingsPanel({ settings, onSaved }: { settings: Settings | null; onSaved: (settings: Settings) => void }) {
  const [baseUrl, setBaseUrl] = useState(settings?.base_url || '');
  const [model, setModel] = useState(settings?.model || '');
  const [apiMode, setApiMode] = useState(settings?.api_mode || 'responses');
  const [apiKey, setApiKey] = useState('');
  const [cookie, setCookie] = useState('');
  const [asrModel, setAsrModel] = useState(settings?.asr_model || 'small');
  const [persistKey, setPersistKey] = useState(Boolean(settings?.persist_key));
  const [clearKey, setClearKey] = useState(false);
  const [clearCookie, setClearCookie] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [connection, setConnection] = useState<{ ok: boolean; message: string } | null>(null);
  const [stream, setStream] = useState(settings?.stream ?? true);
  const [timeout, setTimeoutSeconds] = useState(settings?.timeout_seconds ?? 300);
  const [contextWindow, setContextWindow] = useState(settings?.context_window_tokens ?? 128000);
  const [outputLimit, setOutputLimit] = useState(settings?.max_output_tokens_limit ?? 65536);
  const [structuredOutput, setStructuredOutput] = useState(settings?.structured_output ?? true);
  const [structuredFallback, setStructuredFallback] = useState<NonNullable<Settings['structured_output_fallback']>>(settings?.structured_output_fallback ?? 'json_object');
  const [reasoningEffort, setReasoningEffort] = useState<NonNullable<Settings['reasoning_effort']>>(settings?.reasoning_effort ?? 'default');
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    if (settings && !hasChanges) { setBaseUrl(settings.base_url || ''); setModel(settings.model || ''); setApiMode(settings.api_mode || 'responses'); setAsrModel(settings.asr_model || 'small'); setPersistKey(Boolean(settings.persist_key)); setStream(settings.stream ?? true); setTimeoutSeconds(settings.timeout_seconds ?? 300); setContextWindow(settings.context_window_tokens ?? 128000); setOutputLimit(settings.max_output_tokens_limit ?? 65536); setStructuredOutput(settings.structured_output ?? true); setStructuredFallback(settings.structured_output_fallback ?? 'json_object'); setReasoningEffort(settings.reasoning_effort ?? 'default'); }
  }, [settings]);

  async function save(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(''); setSuccess(''); setConnection(null);
    try {
      const value = await api.saveSettings({ base_url: baseUrl.trim(), model: model.trim(), api_mode: apiMode, asr_model: asrModel, stream, timeout_seconds: timeout, context_window_tokens: contextWindow, max_output_tokens_limit: outputLimit, structured_output: structuredOutput, structured_output_fallback: structuredFallback, reasoning_effort: reasoningEffort, ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}), ...(cookie.trim() ? { cookie: cookie.trim() } : {}), clear_key: clearKey, clear_cookie: clearCookie, persist_key: persistKey });
      setHasChanges(false); onSaved(value); setApiKey(''); setCookie(''); setClearKey(false); setClearCookie(false); setSuccess(modelConfigured(value) ? '设置已保存。尚未检查模型连接；可点击「测试连接」。' : '设置已保存。模型配置仍不完整，请补充服务地址、模型和 API Key。');
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  }
  async function test() {
    setTesting(true); setError(''); setConnection(null);
    try { setConnection(await api.testSettings()); } catch (err) { setError(errorMessage(err)); } finally { setTesting(false); }
  }
  return <div className="settings-page page-enter"><div className="page-title"><div><p className="eyebrow">你的本地工作台</p><h1>连接与设置</h1><p className="subtitle">配置用于知识整理的文本模型与本地转写。</p></div><Badge status={modelConfigured(settings) ? 'ready' : 'waiting_input'}>{modelConfigured(settings) ? '配置已保存' : '待配置模型'}</Badge></div>
    <form onSubmit={save} onChangeCapture={() => { setHasChanges(true); setConnection(null); setSuccess(''); }} className="settings-form"><section className="panel settings-section"><div className="settings-section-head"><div className="settings-icon"><PlugZap size={22} strokeWidth={1.6} /></div><div><h2>文本模型</h2><p>使用你自己的 OpenAI 兼容服务。</p></div></div>
      <div className="settings-fields"><div className="field-block"><label className="field-label" htmlFor="base-url">服务地址 <span className="required">*</span></label><input id="base-url" type="url" placeholder="https://your-service.example/v1" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} required autoComplete="off" spellCheck={false} /><p className="field-help">填写服务的 Base URL；地址是否包含 /v1 以服务提供方说明为准。</p></div>
        <div className="field-row"><div className="field-block grow"><label className="field-label" htmlFor="model-name">模型名称 <span className="required">*</span></label><input id="model-name" placeholder="服务提供的模型 ID" value={model} onChange={e => setModel(e.target.value)} required spellCheck={false} autoComplete="off" /></div><div className="field-block protocol-field"><label className="field-label" htmlFor="api-mode">接口协议</label><div className="select-wrap"><select id="api-mode" value={apiMode} onChange={e => setApiMode(e.target.value as 'responses' | 'chat')}><option value="responses">Responses API</option><option value="chat">Chat Completions</option></select><ChevronDown size={15} /></div></div></div>
        <div className="field-block"><div className="label-with-status"><label className="field-label" htmlFor="api-key">API Key</label><span className={`configuration-state ${settings?.has_api_key ? 'yes' : ''}`}><KeyRound size={12} />{settings?.has_api_key ? '已配置 · 不回显' : '尚未配置'}</span></div><input id="api-key" name="edgenote-api-key" type="password" placeholder={settings?.has_api_key ? '留空保留现有密钥；输入新密钥可替换' : '输入 API Key'} value={apiKey} onChange={e => setApiKey(e.target.value)} autoComplete="new-password" spellCheck={false} disabled={clearKey} /><div className="key-options"><label className="native-check"><input type="checkbox" checked={persistKey} onChange={e => setPersistKey(e.target.checked)} />保存密钥到本机服务配置</label>{settings?.has_api_key && <label className="native-check danger-text"><input type="checkbox" checked={clearKey} onChange={e => setClearKey(e.target.checked)} />清除现有密钥</label>}</div><p className="field-help">不勾选保存时，新密钥仅在本次服务进程中使用。浏览器不保存密钥。</p></div>
        <details className="advanced-settings"><summary>高级模型选项 <ChevronDown size={14} /></summary><div className="advanced-settings-body"><label className="native-check"><input type="checkbox" checked={stream} onChange={e => setStream(e.target.checked)} />使用流式响应</label><div className="structured-output-settings"><label className="native-check"><input type="checkbox" checked={structuredOutput} onChange={e => setStructuredOutput(e.target.checked)} />严格结构化输出</label><div className="field-block"><label className="field-label" htmlFor="structured-fallback">结构化输出兼容方式</label><div className="select-wrap"><select id="structured-fallback" value={structuredFallback} onChange={e => setStructuredFallback(e.target.value as NonNullable<Settings['structured_output_fallback']>)} disabled={!structuredOutput}><option value="json_object">不支持时，使用 JSON 对象</option><option value="prompt">不支持时，使用提示约束</option><option value="none">不支持时，停止并报错</option></select><ChevronDown size={15} /></div></div></div><div className="advanced-number-grid"><div className="field-block"><label className="field-label" htmlFor="request-timeout">请求超时（秒）</label><input id="request-timeout" type="number" min="5" max="300" step="1" required value={timeout} onChange={e => setTimeoutSeconds(Number(e.target.value))} /></div><div className="field-block"><label className="field-label" htmlFor="context-window">上下文窗口（tokens）</label><input id="context-window" type="number" min="4096" max="1000000" step="1" required value={contextWindow} onChange={e => setContextWindow(Number(e.target.value))} /></div><div className="field-block"><label className="field-label" htmlFor="output-limit">输出上限（tokens）</label><input id="output-limit" type="number" min="1000" max="65536" step="1" required value={outputLimit} onChange={e => setOutputLimit(Number(e.target.value))} /></div><div className="field-block"><label className="field-label" htmlFor="reasoning-effort">推理强度</label><div className="select-wrap"><select id="reasoning-effort" value={reasoningEffort} onChange={e => setReasoningEffort(e.target.value as NonNullable<Settings['reasoning_effort']>)}><option value="default">服务默认</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option><option value="xhigh">极高（xhigh）</option></select><ChevronDown size={15} /></div></div></div><p className="field-help">仅在所选模型和兼容接口支持时生效；Responses 与 Chat Completions 分别传递对应强度字段。</p><p className="field-help">按服务实际支持能力填写。填写更大窗口不会增加模型本身的容量；输出还受可用上下文与服务限制约束。</p></div></details>
        <div className="connection-test"><div><strong>连接检查 <span className={`connection-state ${connection?.ok ? 'yes' : ''}`}>{hasChanges ? '有未保存修改' : connection ? connection.ok ? '已连接' : '检查失败' : '尚未测试'}</span></strong><p className="field-help">{hasChanges ? '先保存修改，再检查这份配置。' : '使用已经保存的配置，向模型发送一次测试请求。'}</p></div><Button type="button" busy={testing} disabled={!modelConfigured(settings) || saving || hasChanges} onClick={test}><PlugZap size={15} />测试连接</Button></div>
        {connection && <Alert kind={connection.ok ? 'success' : 'error'}>{connection.message || (connection.ok ? '连接成功' : '连接失败')}</Alert>}
      </div>
    </section>
    <section className="panel settings-section"><div className="settings-section-head"><div className="settings-icon"><LockKeyhole size={22} strokeWidth={1.6} /></div><div><h2>视频来源与转写</h2><p>按需要提供平台登录信息与本地 ASR 模型。</p></div></div>
      <div className="settings-fields"><div className="field-block"><div className="label-with-status"><label className="field-label" htmlFor="session-cookie">B 站 Cookie <span className="muted regular">可选</span></label><span className={`configuration-state ${settings?.has_cookie ? 'yes' : ''}`}><ShieldCheck size={12} />{settings?.has_cookie ? '当前会话已提供' : '未提供'}</span></div><input id="session-cookie" name="edgenote-session-cookie" type="password" value={cookie} onChange={e => setCookie(e.target.value)} placeholder={settings?.has_cookie ? '留空保留当前 Cookie；输入新值可替换' : '粘贴你自己账号的 Cookie'} autoComplete="new-password" spellCheck={false} disabled={clearCookie} />{settings?.has_cookie && <div className="key-options"><label className="native-check danger-text"><input type="checkbox" checked={clearCookie} onChange={e => setClearCookie(e.target.checked)} />清除当前会话 Cookie</label></div>}<p className="field-help">仅供当前服务进程获取字幕与可访问的媒体；服务重启后需重新提供。不会自动读取浏览器登录态。</p></div>
        <div className="field-block"><label className="field-label" htmlFor="asr-model">本地 ASR 模型</label><div className="select-wrap asr-model-select"><select id="asr-model" value={asrModel} onChange={e => setAsrModel(e.target.value)}>{['tiny', 'base', 'small', 'medium', 'large-v3', 'large-v3-turbo'].map(item => <option value={item} key={item}>{item}{item === 'small' ? ' · 默认' : ''}</option>)}</select><ChevronDown size={15} /></div><p className="field-help">模型越大，通常需要更多内存与处理时间。首次转写可能下载所选模型。</p></div>
      </div>
    </section>
    {error && <Alert kind="error">{error}</Alert>}{success && <Alert kind="success">{success}</Alert>}
    <div className="settings-footer"><span><ShieldCheck size={15} />凭据留在本机服务端，不写入笔记或导出包</span><Button className="button-primary" type="submit" busy={saving}><Save size={16} />保存设置</Button></div>
    </form><p className="workspace-footnote">更改配置后，受阻任务可从任务页面点击「重试 / 恢复」。已完成笔记不会自动重新生成。</p>
  </div>;
}
