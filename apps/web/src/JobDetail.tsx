import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Archive, ArrowLeft, ArrowRight, Check, ChevronDown, Clock3, Download, ExternalLink, FileCode2, FileText, Layers3, Maximize2, Network, Pencil, RefreshCw, Save, Search, Square, Upload, X } from 'lucide-react';
import { api, assetUrl, downloadUrl, originalAssetUrl } from './api';
import type { Diagram, Job, Segment } from './types';
import { Alert, Badge, Button, dateLabel, depthLabels, diagramLabels, EmptyState, errorMessage, isActive, isDemo, stageLabels } from './shared';
import { formatTime, originalVideoLink, validateInput } from './input';
import { TimelineFields } from './NewTask';
import { Evidence, Reader } from './Reader';
import { ZoomImage } from './Overlay';
import { Atlas, scenes } from './Atlas';
import { FigureStage } from './FigureStage';
import { DiagramEvidence } from './DiagramEvidence';
import { IllustrationPanel } from './IllustrationPanel';

function SupplementForm({ job, onUpdated, onClose }: { job: Job; onUpdated: (job: Job) => void; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [timeline, setTimeline] = useState('local');
  const [offset, setOffset] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const issue = validateInput({ input: '', hasFile: Boolean(file), timeline, offset });
    if (issue) { setError(issue); return; }
    setBusy(true); setError('');
    const data = new FormData(); data.set('file', file!); data.set('timeline', timeline); data.set('offset_seconds', offset || '0');
    try { onUpdated(await api.supplement(job.id, data)); onClose(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return <form className="supplement-form" onSubmit={submit}><div className="section-heading"><Upload size={18} /><h3>补充字幕或本地媒体</h3><button type="button" className="icon-button push-right" onClick={onClose} aria-label="关闭补充材料"><X size={17} /></button></div><p className="field-help">补充材料会保留为新的原始输入，并重新排队处理。音视频将使用本地语音转写。</p><input type="file" aria-label="选择补充材料" accept=".srt,.vtt,.json,.txt,.mp3,.m4a,.wav,.mp4,.webm,.ogg,.flac,.aac,.mkv,.mov" onChange={e => setFile(e.target.files?.[0] || null)} /><TimelineFields timeline={timeline} setTimeline={setTimeline} offset={offset} setOffset={setOffset} />{error && <Alert kind="error">{error}</Alert>}<div className="align-end"><Button type="submit" className="button-primary" busy={busy} disabled={!file}>提交材料并继续 <ArrowRight size={15} /></Button></div></form>;
}

function StageProgress({ job }: { job: Job }) {
  const stages = ['resolving', 'extracting', 'organizing', ...(job.options?.diagrams?.length ? ['rendering'] : []), 'ready'];
  if (job.stage === 'transcribing') stages.splice(2, 0, 'transcribing');
  const current = stages.indexOf(job.stage);
  const progress = Math.max(0, Math.min(100, Number(job.progress) || 0));
  return <div className="stage-progress"><div className="progress-caption"><span>{stageLabels[job.stage] || job.stage || '等待处理'}</span><span>{progress}%</span></div><div className="progress-track"><div style={{ width: `${progress}%` }} /></div><div className="stage-steps">{stages.map((stage, index) => <span key={stage} className={index < current || job.status === 'ready' ? 'done' : index === current ? 'current' : ''}><span>{index < current || job.status === 'ready' ? <Check size={10} /> : index + 1}</span>{stageLabels[stage]}</span>)}</div></div>;
}

function visualCoverageLabel(job: Job) {
  const sourceCoverage = job.source?.coverage;
  const coverage = job.coverage ?? (sourceCoverage && typeof sourceCoverage === 'object' ? sourceCoverage : null);
  const review = coverage?.visual_review;
  const selectedTimes = (review?.selected_times || []).filter(time => typeof time === 'string' && time.trim());
  if (selectedTimes.length) {
    return `画面局部抽查：${selectedTimes.join('、')}；${review?.full_video_review ? '已核验全片' : '未逐帧核验全片'}`;
  }
  return coverage?.visuals_read ? '画面已查看（范围未记录）' : '未查看画面';
}

function Sources({ job, focusSegment }: { job: Job; focusSegment: string | null }) {
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(80);
  const filtered = job.segments.filter(s => `${s.text} ${s.segment_id}`.toLowerCase().includes(search.toLowerCase()));
  const mapped = job.segments.filter(s => originalVideoLink(job.source, s)).length;
  const hasAlignmentWarning = job.segments.some(segment => Boolean(segment.alignment_warning?.trim())) || Boolean(typeof job.source.coverage === 'object' && job.source.coverage?.alignment_warnings?.length);
  useEffect(() => {
    if (focusSegment) { setSearch(''); window.setTimeout(() => document.getElementById(`segment-${focusSegment}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100); }
  }, [focusSegment]);
  const sourceKind = (s: Segment) => s.source_kind || s.origin || (s.is_auto ? '自动字幕 / 转写' : '来源片段');
  return <div className="sources-pane"><div className="source-overview"><div><span className="tiny-label">读取覆盖</span><strong>{job.segments.length} <span>个片段</span></strong></div><div><span className="tiny-label">时间范围</span><strong className="monospace">{job.segments.length ? `${formatTime(Math.min(...job.segments.map(s => s.start_ms)))} — ${formatTime(Math.max(...job.segments.map(s => s.end_ms)))}` : '暂无时间'}</strong></div><div><span className="tiny-label">原视频定位</span><strong>{mapped} <span>段已映射</span></strong></div></div>
    <Alert>已读取字幕 / 转写文字。{visualCoverageLabel(job)}。{mapped !== job.segments.length && ' 未映射片段仅显示本地时间，不能精准跳转原视频。'}</Alert>
    {hasAlignmentWarning && <Alert>部分片段时间定位或转写需核对，请结合原始材料确认。</Alert>}
    <div className="source-toolbar"><h3>来源片段 <span className="count-label">{filtered.length}</span></h3><div className="search-field"><Search size={15} /><input aria-label="搜索来源片段" placeholder="搜索原文或片段编号" value={search} onChange={e => { setLimit(80); setSearch(e.target.value); }} /></div></div>
    {!filtered.length ? <EmptyState title={search ? '没有找到相关片段' : '尚未取得来源片段'}>{search ? '换个关键词试试。' : '取得字幕或补充材料后，来源将显示在这里。'}</EmptyState> : <div className="segment-list">{filtered.slice(0,limit).map(segment => { const url = originalVideoLink(job.source, segment); return <article className={`segment ${focusSegment === segment.segment_id ? 'focused' : ''}`} key={segment.segment_id} id={`segment-${segment.segment_id}`}><div className="segment-time">{url ? <a href={url} target="_blank" rel="noopener noreferrer" title="在原视频中查看"><span>{formatTime(segment.start_ms)}</span><ExternalLink size={12} /></a> : <span className="local-time">{formatTime(segment.start_ms)}</span>}<span className="segment-end">至 {formatTime(segment.end_ms)}</span></div><div className="segment-content"><div className="segment-meta"><span className="segment-id">{segment.segment_id}</span><span>{sourceKind(segment)}</span>{!url && <span className="local-time-label">本地时间 · 未对齐</span>}</div><p>{segment.text}</p>{segment.alignment_warning?.trim() && <p className="field-help danger-text" role="note">本段时间定位或转写需核对。</p>}</div></article>; })}</div>}
    {limit < filtered.length && <Button onClick={()=>setLimit(limit+80)}>继续查看 · 还有 {filtered.length-limit} 段</Button>}
    {Boolean(job.original_assets?.length) && <section className="original-assets"><div className="original-assets-heading"><h3>原始材料 <span className="count-label">{job.original_assets!.length}</span></h3><p>下载保留的原始文件，方便独立核对。</p></div>{job.original_assets!.map((original, index) => <a key={index} href={originalAssetUrl(job.id, index)} download><span className="original-file-icon"><FileText size={18} strokeWidth={1.5} /></span><span>{original.original_filename || original.filename || `原始文件 ${index + 1}`}</span><Download size={14} /></a>)}</section>}
  </div>;
}

export function DiagramCard({ diagram, job, onUpdated, readOnly, onSegment }: { diagram: Diagram; job: Job; onUpdated: (job: Job) => void; readOnly: boolean; onSegment: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [source, setSource] = useState(diagram.source || '');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (!editing) setSource(diagram.source || ''); }, [diagram.source, editing]);
  async function save() { setBusy('save'); setError(''); try { onUpdated(await api.saveDiagram(job.id, diagram.id, source)); setEditing(false); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); } }
  async function retry() { setBusy('retry'); setError(''); try { onUpdated(await api.retryDiagram(job.id, diagram.id)); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); } }
  const svg = diagram.svg_filename ? assetUrl(job.id, diagram.svg_filename, job.revision) : null;
  return <article className="diagram-card"><div className="diagram-card-header"><div><span className="tiny-label">{diagramLabels[diagram.kind] || diagram.kind}</span><h3>{diagram.title || diagramLabels[diagram.kind]}</h3></div><Badge status={diagram.status === 'ready' ? 'ready' : 'failed'}>{diagram.status === 'ready' ? '预览已生成' : '预览生成失败'}</Badge></div>
    {diagram.manual_edited && <Alert>此图经过人工修订，图中关系与来源证据待复核。</Alert>}
    {editing ? <div className="diagram-editor"><label className="field-label" htmlFor={`diagram-${diagram.id}`}>Mermaid 源码</label><textarea id={`diagram-${diagram.id}`} spellCheck={false} value={source} onChange={e => setSource(e.target.value)} /><p className="field-help">保存为新修订并重新渲染；整张图将标记为人工修订、证据待复核。</p><div className="button-row align-end"><Button onClick={() => { setEditing(false); setSource(diagram.source || ''); }} disabled={Boolean(busy)}>取消</Button><Button className="button-primary" busy={busy === 'save'} disabled={!source.trim()} onClick={save}><Save size={15} />保存并渲染</Button></div></div> : <><div className="diagram-stage">{diagram.status === 'ready' && svg ? <FigureStage job={job} diagram={diagram} onSegment={onSegment} overview={<div className="diagram-preview"><ZoomImage src={svg} title={diagram.title || diagramLabels[diagram.kind]}/></div>}/> : <EmptyState title="源码已保留，图示尚未就绪" icon={<Network size={29} strokeWidth={1.4} />}>{diagram.error || '可编辑源码后重新渲染，正文仍可继续阅读与导出。'}</EmptyState>}</div><div className="diagram-card-footer"><div className="button-row"><Button className="button-small" onClick={() => setEditing(true)} disabled={readOnly}><FileCode2 size={14} />编辑源码</Button><Button className="button-small" onClick={retry} busy={busy === 'retry'} disabled={readOnly}><RefreshCw size={13} />重试渲染</Button></div><div className="download-links"><a href={assetUrl(job.id, diagram.filename)} download><Download size={13} />.mmd</a>{svg && diagram.status === 'ready' && <a href={svg} download>.svg</a>}{diagram.status === 'ready' && diagram.png_filename && <a href={assetUrl(job.id, diagram.png_filename, job.revision)} download>.png</a>}</div></div></>}
    <DiagramEvidence diagram={diagram} job={job} onSegment={onSegment} />{error && <Alert kind="error">{error}</Alert>}</article>;
}

export default function JobDetail({ job, onUpdated, onBack, onSettings, notify }: { job: Job; onUpdated: (job: Job) => void; onBack: () => void; onSettings: () => void; notify: (message: string) => void }) {
  const [tab, setTab] = useState<'note' | 'sources' | 'diagrams'>('note');
  const [editing, setEditing] = useState(false);
  const [markdown, setMarkdown] = useState(job.markdown || '');
  const [focusSegment, setFocusSegment] = useState<string | null>(null);
  const [supplement, setSupplement] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [expandedSource, setExpandedSource] = useState(false);
  const [regenerateKinds, setRegenerateKinds] = useState<string[]>(job.options?.diagrams?.length ? job.options.diagrams : ['mindmap']);
  const readOnly = isDemo(job);
  const items=scenes(job);
  const returnToNote=(id?:string)=>{
    setTab('note');
    if(id)requestAnimationFrame(()=>document.getElementById(id)?.scrollIntoView());
  };
  const card=(d:Diagram)=><DiagramCard key={d.id} diagram={d} job={job} onUpdated={onUpdated} readOnly={readOnly || isActive(job)} onSegment={setFocusSegment}/>;
  const library = job.id.startsWith('library-');
  const [artHeading, setArtHeading] = useState('');
  const ready = job.status==='ready' && Boolean(job.markdown);
  const pickArt = (heading:string) => {
    setArtHeading(heading);
    document.querySelector('.illustration-panel')?.scrollIntoView({block:'center'});
  };
  const bodyEdited = job.body_edited ?? job.manual_edited;
  useEffect(() => { if (!editing) setMarkdown(job.markdown || ''); }, [job.markdown, editing]);
  async function action(value: 'retry' | 'cancel') { setBusy(value); setError(''); try { onUpdated(await api.action(job.id, value)); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); } }
  async function save() { setBusy('save'); setError(''); try { onUpdated(await api.saveMarkdown(job.id, markdown)); setEditing(false); notify('正文已保存为新修订；证据匹配待复核。'); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); } }
  async function archive() { setBusy('archive'); setError(''); try { const result = await api.archive(job.id); notify(result.duplicate ? `已存在归档：${result.path}` : `已归档到 ${result.path}`); onUpdated(await api.job(job.id)); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); } }
  async function regenerateDiagrams() { setBusy('regenerate'); setError(''); try { onUpdated(await api.regenerateDiagrams(job.id, regenerateKinds)); notify('图示已重新排队。正文保持当前修订，进度会自动更新。'); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); } }

  return <div className={ready?"job-page is-reading":"job-page page-enter"}><button type="button" className="back-link" onClick={onBack}><ArrowLeft size={15} />{library?"知识库":"所有任务"}</button><div className="job-title-block"><div className="job-title-line"><Badge status={job.status} />{readOnly && <span className="existing-case">{library && !['library-cpu','library-flash'].includes(job.id)?'知识库 · 只读归档':'既有案例 · 非新生成'}</span>}<span className="revision-tag">修订 {job.revision || 1}</span></div>{ready ? <h2>{job.title || job.source?.title}</h2> : <h1>{job.title || job.source?.title || '未命名知识笔记'}</h1>}<div className="job-metadata"><span><Clock3 size={13} />{dateLabel(job.created_at)}</span><span>{depthLabels[job.options?.depth || 'standard'] || '标准'}笔记</span><span>{job.segments?.length || 0} 个来源片段</span>{job.manual_edited && <span className="edited-label">人工修订 · 待复核</span>}</div></div>
    {!ready && readOnly && <Alert>正在查看现有 CPU / GPU / NPU 条目的只读副本。此内容来自知识库，未在本次调用模型重新生成。</Alert>}
    {error && <Alert kind="error" onClose={() => setError('')}>{error}</Alert>}
    {(!ready || job.error_code || job.diagrams.some(d=>d.status==="failed")) && <div className={`job-state-panel state-${job.status}`}><div className="job-state-message"><span className={`state-indicator ${isActive(job) ? 'pulse' : ''}`} /><div><strong>{job.message || stageLabels[job.stage] || '等待处理'}</strong>{job.error_code && <span className="error-code">{job.error_code}</span>}</div><div className="button-row push-right">{isActive(job) ? <Button className="button-small" onClick={() => action('cancel')} busy={busy === 'cancel'}><Square size={12} />取消任务</Button> : ['waiting_input', 'failed', 'cancelled', 'interrupted'].includes(job.status) && <><Button className="button-small" onClick={() => setSupplement(v => !v)}><Upload size={14} />补充材料</Button><Button className="button-small" busy={busy === 'retry'} onClick={() => action('retry')}><RefreshCw size={13} />{job.status === 'interrupted' ? '恢复处理' : '重试 / 恢复'}</Button></>}</div></div>{isActive(job) && <StageProgress job={job} />}{job.status === 'waiting_input' && <p className="state-help">可以导入字幕或本地媒体，也可以在<button className="text-button" onClick={onSettings}>连接与设置</button>中提供 Cookie / 模型配置，再重试。</p>}</div>}
    {supplement && <SupplementForm job={job} onUpdated={onUpdated} onClose={() => setSupplement(false)} />}
    <div className="source-manifest"><button className="manifest-toggle" onClick={() => setExpandedSource(!expandedSource)}><span><FileText size={15} />来源信息</span><span>{job.source?.author || '作者未知'}{job.source?.bvid ? ` · ${job.source.bvid}` : ' · 用户导入材料'}<ChevronDown size={15} className={expandedSource ? 'rotated' : ''} /></span></button>{expandedSource && <dl className="manifest-details"><div><dt>标题</dt><dd>{job.source?.title || '未知'}</dd></div><div><dt>作者</dt><dd>{job.source?.author || '未知'}</dd></div><div><dt>发布日期</dt><dd>{job.source?.source_published_at || '未知'}</dd></div><div><dt>分 P / 时长</dt><dd>{job.source?.page ? `P${job.source.page}` : '未知'} · {job.source?.duration_seconds ? formatTime(job.source.duration_seconds * 1000) : '时长未知'}</dd></div>{job.source?.url && <div><dt>来源链接</dt><dd><a href={job.source.url} target="_blank" rel="noopener noreferrer">打开原视频 <ExternalLink size={12} /></a></dd></div>}<div><dt>阅读范围</dt><dd>字幕 / 转写文字；{visualCoverageLabel(job)}</dd></div></dl>}</div>
    <div className="result-workbench"><div className="result-toolbar"><div className="tabs" role="tablist" aria-label="笔记内容"><button role="tab" aria-selected={tab === 'note'} onClick={() => setTab('note')}><FileText size={16} />笔记</button><button role="tab" aria-selected={tab === 'sources'} onClick={() => setTab('sources')}><Layers3 size={16} />来源片段<span>{job.segments.length}</span></button><button role="tab" aria-selected={tab === 'diagrams'} onClick={() => setTab('diagrams')}><Network size={16} />图示<span>{items.length || job.diagrams.length}</span></button></div>{job.markdown && <div className="result-actions"><a className="button button-small html-export" href={downloadUrl(job.id,'html')} download title="单文件保存，含图示与交互演示"><Download size={14}/>离线 HTML</a><a className="button button-small" href={downloadUrl(job.id, 'md')} download><Download size={14} />Markdown</a>{!library && <><a className="button button-small" href={downloadUrl(job.id, 'zip')} download><Download size={14} />完整 ZIP</a><Button className="button-small" busy={busy === 'archive'} onClick={archive} disabled={readOnly || isActive(job)}><Archive size={14} />{job.archived_path ? '查看归档状态' : '归档'}</Button></>}</div>}</div>
    <div className="result-content" role="tabpanel">{tab === 'note' && <>{job.markdown ? <><div className="note-topline"><span><span className="status-dot" />{job.manual_edited ? '人工修订 · 来源支持待复核' : '根据来源材料整理 · 事实仍需核对'}</span>{!readOnly && !editing && <Button className="button-small button-quiet" onClick={() => { setMarkdown(job.markdown); setEditing(true); }} disabled={isActive(job)}><Pencil size={13} />编辑正文</Button>}</div>{editing ? <div className="markdown-editor"><div className="editor-heading"><span>Markdown 正文</span><span>{markdown.length.toLocaleString()} 字符</span></div><textarea aria-label="编辑Markdown正文" spellCheck={false} value={markdown} onChange={e => setMarkdown(e.target.value)} /><Alert>自由编辑后，正文会标记为人工修订。原有来源引用作为候选关联，证据匹配待重新核对。</Alert><div className="button-row align-end"><Button onClick={() => setEditing(false)} disabled={busy === 'save'}>取消</Button><Button className="button-primary" busy={busy === 'save'} onClick={save} disabled={!markdown.trim()}><Save size={15} />保存修订</Button></div></div> : <Reader job={job} onIllustrate={!readOnly && job.note && ready ? pickArt : undefined}/>}<div className="export-footnote"><Download size={14} /><span>单独下载 Markdown 时，请同时保存所需图示。完整 ZIP 已包含本次可用资源。</span></div>{!readOnly && job.note && job.status === 'ready' && <IllustrationPanel requestedSection={artHeading} job={job} disabled={isActive(job) || editing} onUpdated={onUpdated} onSegment={setFocusSegment} />}</> : <EmptyState title={isActive(job) ? '正在把材料整理成知识' : '笔记尚未生成'} icon={isActive(job) ? <RefreshCw size={28} className="spin-slow" strokeWidth={1.4} /> : undefined}>{isActive(job) ? '实际处理阶段显示在上方，完成后笔记会自动出现在这里。' : '查看任务状态，补充材料或调整配置后继续。已有来源片段仍可查看。'}</EmptyState>}</>}
      {tab === 'sources' && <Sources job={job} focusSegment={null} />}
      {tab === 'diagrams' && <div className="diagrams-pane">{items.length>0 && <Atlas job={job} items={items} initial={items[0].key} close={returnToNote} onSegment={setFocusSegment} renderTool={card}/>} {!readOnly && job.note && bodyEdited && <Alert>正文已自由修订，自动补图已停用，避免使用旧内容。现有图示仍可编辑源码、重新渲染和导出。</Alert>}{!readOnly && job.note && !bodyEdited && <div className="diagram-regenerate"><div><h3>重新制作图解</h3><p>基于当前笔记生成所选图示，保留正文。重新生成会替换对应图示，包括人工修改。</p></div><div className="regenerate-options">{Object.entries(diagramLabels).map(([kind, label]) => <label className="native-check" key={kind}><input type="checkbox" checked={regenerateKinds.includes(kind)} onChange={e => setRegenerateKinds(previous => e.target.checked ? [...previous, kind] : previous.filter(item => item !== kind))} disabled={isActive(job) || Boolean(busy)} />{label}</label>)}</div><Button className="button-subtle" busy={busy === 'regenerate'} disabled={isActive(job) || Boolean(busy) || !regenerateKinds.length} onClick={regenerateDiagrams}><RefreshCw size={14} />补全 / 重新生成图示</Button></div>}{readOnly && <p className="diagram-readonly">当前为只读笔记，可查看图示或导出源文件。</p>}{job.diagrams.length ? <><p className="diagram-intro">图示保存为 Mermaid 源码与 SVG。结构、过程类图为教学概念示意，需结合来源与适用条件阅读。</p>{job.diagrams.filter(d=>!items.some(s=>s.key===d.id)).map(card)}</> : <EmptyState title={job.options?.diagrams?.length ? '图示尚未生成' : '本次没有选择图示'} icon={<Network size={30} strokeWidth={1.3} />}>{job.options?.diagrams?.length ? isActive(job) ? '图示生成阶段结束后，预览与源码将显示在这里。' : '可在上方重新生成所需图示；已有笔记仍可阅读与导出。' : '可以在上方补全所需图示，笔记与来源片段仍可正常阅读和导出。'}</EmptyState>}</div>}
      </div>
    </div>{focusSegment && <Evidence job={job} id={focusSegment} close={()=>setFocusSegment(null)}/>}{job.archived_path && <div className="archive-location"><Archive size={14} />已归档到 <code>{job.archived_path}</code></div>}
  </div>;
}
