import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Check, ChevronDown, FileText, Link2, Network, Play, Sparkles, Upload, Workflow, X } from 'lucide-react';
import { Artwork } from './Artwork';
import { Covers } from './Library';
import { api } from './api';
import type { Job, Settings, Source } from './types';
import { Alert, Button, errorMessage, modelConfigured } from './shared';
import { canStartJob, formatTime, validateInput } from './input';

const depths = [
  { id: 'quick', label: '速记', detail: '抓住主线与关键结论', index: '01' },
  { id: 'standard', label: '标准', detail: '原理、例子与自测', index: '02' },
  { id: 'deep', label: '深入', detail: '展开机制与适用边界', index: '03' },
];
const diagrams = [
  { id: 'mindmap', label: '思维导图', detail: '看清知识的层次与关联', icon: Network },
  { id: 'structure', label: '结构图', detail: '理解组成与内部连接', icon: Workflow },
  { id: 'process', label: '分步演示', detail: '流程图与可播放的示例', icon: Play },
];
const acceptFiles = '.srt,.vtt,.json,.txt,.mp3,.m4a,.wav,.mp4,.webm,.ogg,.flac,.aac,.mov,.mkv';

export function TimelineFields({ timeline, setTimeline, offset, setOffset }: { timeline: string; setTimeline: (v: string) => void; offset: string; setOffset: (v: string) => void }) {
  return <div className="timeline-fields"><label className="field-label" htmlFor="timeline">这份材料的时间轴</label><div className="field-row"><div className="select-wrap grow"><select id="timeline" value={timeline} onChange={e => setTimeline(e.target.value)}><option value="local">仅本地时间 · 尚未与原视频对齐</option><option value="original">完整原片 · 时间与原视频一致</option><option value="offset">视频片段 · 我知道它在原片中的起点</option></select><ChevronDown size={15} /></div>{timeline === 'offset' && <label className="offset-field"><input aria-label="片段在原视频中的起点秒数" type="number" min="0" step="0.001" value={offset} onChange={e => setOffset(e.target.value)} /><span>秒起</span></label>}</div><p className="field-help">{timeline === 'local' ? '保留材料自身时间，不提供精准原视频跳转。' : '对应关系由你提供；保留映射记录，定位结果仍需核对。'}</p></div>;
}

export default function NewTask({ settings, onCreated, onSettings, open }: { settings: Settings | null; onCreated: (job: Job) => void; onSettings: () => void; open: (id:string) => void }) {
  const [optionsOpen,setOptionsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [source, setSource] = useState<Source | null>(null);
  const [page, setPage] = useState<number | undefined>();
  const [subtitleTrack, setSubtitleTrack] = useState('');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [depth, setDepth] = useState('standard');
  const [selectedDiagrams, setSelectedDiagrams] = useState(['mindmap','structure','process']);
  const [allowAsr, setAllowAsr] = useState(false);
  const [timeline, setTimeline] = useState('local');
  const [offset, setOffset] = useState('0');
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(false);

  const [error, setError] = useState('');
  const [resolveError, setResolveError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const resolveVersion = useRef(0);
  const inputError = validateInput({ input, hasFile: Boolean(file), timeline, offset });
  const mediaFile = Boolean(file && !/\.(srt|vtt|json|txt)$/i.test(file.name));

  async function resolve(pageOverride?: number) {
    if (!input.trim()) return;
    const version = ++resolveVersion.current;
    setResolving(true); setResolveError('');
    setSubtitleTrack('');
    try { const value = await api.resolve(input, pageOverride); if (version === resolveVersion.current) { setSource(value); setPage(pageOverride); } }
    catch (err) { if (version === resolveVersion.current) setResolveError(errorMessage(err)); }
    finally { if (version === resolveVersion.current) setResolving(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    if (inputError) { setError(inputError); return; }
    if (mediaFile && !allowAsr) { setError('本地音视频需要启用「允许本地语音转写」。'); return; }
    setBusy(true);
    const data = new FormData();
    data.set('input', input.trim()); data.set('title', title.trim());
    if (page !== undefined) data.set('page', String(page));
    if (subtitleTrack) data.set('subtitle_track_id', subtitleTrack);
    data.set('depth', depth); data.set('diagrams', JSON.stringify(selectedDiagrams));
    data.set('allow_asr', String(allowAsr)); data.set('timeline', timeline); data.set('offset_seconds', offset || '0');
    if (file) data.set('file', file);
    try { onCreated(await api.create(data)); } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  return <div className="new-task-page page-enter">

    <div className="compose">
      <div className="compose-head">
        <div><span className="kicker"><span/> VIDEO TO NOTES</span>
          <h1>把视频整理成<span>图解笔记</span></h1>
          <p>提炼关键观点，跟着图解与演示理解每一步。</p>
        </div>
        <Artwork kind="notes"/>
      </div>
      <form onSubmit={submit} className="composer">
        <div className="source-line">
          <label className="sr-only" htmlFor="video-input">视频链接或分享文字</label>
        <div className="url-field"><Link2 size={19} /><textarea id="video-input" rows={1} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void resolve()}}} placeholder="粘贴 BV 号、视频链接，或整段分享文字…" value={input} onChange={e => { ++resolveVersion.current; setInput(e.target.value); setSource(null); setPage(undefined); setSubtitleTrack(''); setResolveError(''); setResolving(false); }} /><Button type="button" className="button-subtle" busy={resolving} disabled={!input.trim() || busy} onClick={() => void resolve()}>识别<ArrowRight size={15} /></Button></div>
          <Button className="button-primary start" type="submit" busy={busy} disabled={resolving || !canStartJob(modelConfigured(settings),busy,inputError)}><Sparkles size={17}/>{busy?'正在创建':'开始整理'}</Button>
        </div>
        {resolveError && <Alert kind="error">{resolveError}；也可以直接导入字幕继续。</Alert>}
        {source && <div className="source-preview"><div className="source-preview-icon"><Play size={22} fill="currentColor" /></div><div className="grow"><p className="source-title">{source.title || '标题未知'}</p><p className="small muted">{source.author || '作者未知'} <span className="meta-separator">/</span> {source.duration_seconds ? formatTime(source.duration_seconds * 1000) : '时长未知'} {source.bvid && <><span className="meta-separator">/</span>{source.bvid}</>}</p>{source.pages && source.pages.length > 1 && <div className="select-wrap page-select"><select aria-label="选择视频分P" value={page ?? source.page ?? 1} onChange={e => { const nextPage = Number(e.target.value); setPage(nextPage); setSource(previous => previous ? { ...previous, subtitle_tracks: undefined, subtitle_status: undefined } : null); void resolve(nextPage); }}>{source.pages.map(p => <option key={p.page} value={p.page}>P{p.page} · {p.title}</option>)}</select><ChevronDown size={14} /></div>}</div><span className="verified-label"><Check size={14} />已识别</span></div>}
        {Boolean(source?.subtitle_tracks?.length) && <div className="field-block"><label className="field-label" htmlFor="subtitle-track">字幕轨道</label><div className="select-wrap"><select id="subtitle-track" value={subtitleTrack} onChange={e => setSubtitleTrack(e.target.value)} disabled={resolving || busy}><option value="">自动选择中文字幕</option>{source!.subtitle_tracks!.map(track => <option key={track.id} value={track.id}>{track.label || track.language}{track.auto_generated ? ' · 自动字幕' : ''}</option>)}</select><ChevronDown size={15} /></div><p className="field-help">可改选其他语言；选定的字幕将作为本次整理来源。</p></div>}
        {source?.subtitle_status === 'needs_login' && <Alert>字幕需要登录后获取；可在设置中提供 Cookie，或导入字幕。仍可启用本地语音转写继续。</Alert>}
        <input className="sr-only" ref={fileInput} type="file" accept={acceptFiles} onChange={e => { setFile(e.target.files?.[0] || null); if (e.target.files?.[0] && !/\.(srt|vtt|json|txt)$/i.test(e.target.files[0].name)) setAllowAsr(true); }} />
        <div className="choices">
          <button type="button" className="upload-compact" onClick={()=>fileInput.current?.click()}><Upload size={16}/>{file?'更换字幕':'导入字幕'}</button>
          <span className="choice-sep"/>
          <label>笔记深度<select aria-label="笔记深度" value={depth} onChange={e=>setDepth(e.target.value)}>
            {depths.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select></label>
          <button type="button" className="show-options" aria-expanded={optionsOpen} onClick={()=>setOptionsOpen(v=>!v)}>
            <Network size={16}/>{selectedDiagrams.length===0?'仅正文':selectedDiagrams.length===3?'全部图解':selectedDiagrams.length+' 种图解'} <ChevronDown size={14}/>
          </button>
          <span className="input-help">支持 BV 号、视频链接和分享文字</span>
        </div>
        {file && <div className="selected-file"><div className="file-icon"><FileText size={21} /></div><div className="grow"><strong>{file.name}</strong><span className="small muted">{(file.size / 1024 / 1024).toFixed(2)} MB · {mediaFile ? '本地媒体，需语音转写' : '用户提供的字幕材料'}</span></div><button className="icon-button" type="button" aria-label="移除文件" onClick={() => { setFile(null); if (fileInput.current) fileInput.current.value = ''; }}><X size={18} /></button></div>}
        {file && <><div className="field-block"><label className="field-label" htmlFor="custom-title">笔记标题 <span className="muted regular">可选</span></label><input id="custom-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="留空使用视频标题或文件名" /></div><TimelineFields timeline={timeline} setTimeline={setTimeline} offset={offset} setOffset={setOffset} /></>}
      {optionsOpen && <section className="choice-panel">
        <div className="section-row"><h2>选择图解</h2><span>{depths.find(d=>d.id===depth)?.detail}</span></div>
        <div className="field-label diagram-label">配套图示 <span className="muted regular">可多选，也可以全部关闭</span></div><div className="diagram-options">{diagrams.map(d => <label className={`diagram-option ${selectedDiagrams.includes(d.id) ? 'checked' : ''}`} key={d.id}><input type="checkbox" checked={selectedDiagrams.includes(d.id)} onChange={e => setSelectedDiagrams(prev => e.target.checked ? [...prev, d.id] : prev.filter(x => x !== d.id))} /><span className="check-box"><Check size={12} /></span><d.icon size={19} strokeWidth={1.6} /><span><strong>{d.label}</strong><small>{d.detail}</small></span></label>)}</div>
      </section>}
      {(optionsOpen || source?.subtitle_status==='needs_login' || mediaFile || allowAsr) && <div className="asr-option"><div><label htmlFor="allow-asr" className="switch-label">允许本地语音转写</label><p className="field-help">没有字幕且可取得音频时使用。首次使用可能需要下载 ASR 模型。</p></div><label className="switch"><input id="allow-asr" type="checkbox" checked={allowAsr} onChange={e => setAllowAsr(e.target.checked)} /><span /></label></div>}
      {error && <Alert kind="error">{error}</Alert>}
      {settings && !modelConfigured(settings) && <Alert>文本模型尚未配置完整；需要服务地址、模型和 API Key。<button className="text-button" type="button" onClick={onSettings}>前往设置 <ArrowRight size={13} /></button></Alert>}
      {!settings && <Alert>正在等待本地服务与模型配置。连接后即可开始整理。</Alert>}

      </form>
    </div>
    <Covers open={open}/>
  </div>;
}
