import { useEffect, useState, type FormEvent } from 'react';
import { Brush, Check, Clock3, ImagePlus, LoaderCircle, Upload } from 'lucide-react';
import { api, illustrationPreviewUrl, originalAssetUrl } from './api';
import type { IllustrationAnnotation, Job } from './types';
import { Alert, Button, EmptyState } from './shared';

function currentSectionHeadings(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const headings: { title: string; line: number }[] = [];
  let frontmatter = markdown.startsWith('---\n') || markdown.startsWith('---\r\n');
  let fence = '';
  lines.forEach((line, lineIndex) => {
    if (frontmatter) {
      if (/^---\s*$/.test(line)) frontmatter = false;
      return;
    }
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = '';
      return;
    }
    if (fence) return;
    const heading = line.match(/^ {0,3}##(?!#)[ \t]+(.+?)\s*#*\s*$/);
    if (heading?.[1]?.trim()) headings.push({ title: heading[1].trim(), line: lineIndex });
  });
  const cited: string[] = [];
  for (const [index, heading] of headings.entries()) {
    const end = headings[index + 1]?.line ?? lines.length;
    const body = lines.slice(heading.line + 1, end).join('\n');
    if (/\[(s\d{4,})\s*[·•][^\]]*\]\(#(?:segment-)?s\d{4,}\)/.test(body)) cited.push(heading.title);
  }
  return [...new Set(cited)];
}

export function IllustrationPanel({ job, requestedSection, disabled, disabledReason, onUpdated, onSegment }: {
  job: Job;
  requestedSection?:string;
  disabled: boolean;
  disabledReason?: string;
  onUpdated: (job: Job) => void;
  onSegment: (segmentId: string) => void;
}) {
  const bodyEdited = job.body_edited ?? job.manual_edited;
  const sections = bodyEdited
    ? currentSectionHeadings(job.markdown).map(heading => ({ heading }))
    : job.note?.sections || [];
  const [sectionHeading, setSectionHeading] = useState(sections[0]?.heading || '');
  useEffect(() => { if(requestedSection && sections.some(s=>s.heading===requestedSection)) setSectionHeading(requestedSection); },[requestedSection]);
  const [direction, setDirection] = useState('');
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referenceAssetIndex, setReferenceAssetIndex] = useState('');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [accepting, setAccepting] = useState('');
  const [rejecting, setRejecting] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const previews = (job.illustration_previews || []).filter(preview => preview.status === 'pending');
  const videoFrames = (job.original_assets || []).map((asset, index) => ({ asset, index })).filter(({ asset }) =>
    /\.(png|jpe?g|webp)$/i.test(asset.original_filename || asset.filename || asset.path));

  useEffect(() => {
    let active = true;
    void api.imagegenStatus().then(status => {
      if (active) setConfigured(status.configured);
    }).catch(() => {
      if (active) setConfigured(false);
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!sections.some(section => section.heading === sectionHeading)) {
      setSectionHeading(sections[0]?.heading || '');
    }
  }, [sections, sectionHeading]);

  async function generate(event: FormEvent) {
    event.preventDefault();
    setError(''); setSuccess(''); setGenerating(true);
    const form = new FormData();
    form.set('section_heading', sectionHeading);
    form.set('direction', direction);
    try {
      if (referenceAssetIndex) {
        const index = Number(referenceAssetIndex);
        if (!Number.isInteger(index) || index < 0 || index >= (job.original_assets || []).length) {
          throw new Error('所选视频参考帧已失效，请重新选择。');
        }
        const selected = job.original_assets![index];
        const response = await fetch(originalAssetUrl(job.id, index), { cache: 'no-store' });
        if (!response.ok) throw new Error('无法读取所选视频参考帧。');
        const blob = await response.blob();
        const name = (selected.original_filename || selected.filename || 'video-frame.png').split(/[\\/]/).pop() || 'video-frame.png';
        form.set('reference_image', new File([blob], name, { type: blob.type || 'image/png' }));
      } else if (referenceFile) {
        form.set('reference_image', referenceFile);
      }
      const result = await api.previewIllustration(job.id, form);
      onUpdated(result.job);
      setSuccess('配图预览已生成。核对图下的主张和来源后，再加入笔记。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法生成配图预览。');
    } finally {
      setGenerating(false);
    }
  }

  async function accept(previewId: string) {
    setError(''); setSuccess(''); setAccepting(previewId);
    try {
      onUpdated(await api.acceptIllustration(job.id, previewId));
      setSuccess('配图已加入对应章节，并保存为本机资源。');
      setDirection(''); setReferenceFile(null); setReferenceAssetIndex('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法将配图加入笔记。');
    } finally {
      setAccepting('');
    }
  }

  async function reject(previewId: string) {
    setError(''); setSuccess(''); setRejecting(previewId);
    try {
      onUpdated(await api.rejectIllustration(job.id, previewId));
      setSuccess('此预览不采用；原图保留在 ImageGen 临时目录。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法更新预览状态。');
    } finally {
      setRejecting('');
    }
  }

  return <section className="illustration-panel" aria-labelledby={`illustration-heading-${job.id}`}>
    <div className="illustration-panel-heading">
      <div className="illustration-panel-icon"><Brush size={18} strokeWidth={1.7} /></div>
      <div><h3 id={`illustration-heading-${job.id}`}>手绘配图</h3><p>按章节生成预览；来源注释来自已整理笔记。</p></div>
      <span className={`configuration-state ${configured ? 'yes' : ''}`}>{checking ? '检查图片服务…' : configured ? 'ImageGen 已配置' : 'ImageGen 未配置'}</span>
    </div>
    {disabledReason && <Alert>{disabledReason}</Alert>}
    {bodyEdited && <Alert>此笔记有人工修订。配图将只依据所选当前章节中明确链接的字幕主张；不会读取旧结构化主张。没有字幕来源链接的章节不能生成配图。</Alert>}
    {sections.length ? <form className="illustration-form" onSubmit={generate}>
      <div className="illustration-fields">
        <div className="field-block"><label className="field-label" htmlFor={`illustration-section-${job.id}`}>配图章节</label>
          <div className="select-wrap"><select id={`illustration-section-${job.id}`} aria-label="配图章节" value={sectionHeading} onChange={event => setSectionHeading(event.target.value)} disabled={disabled || generating}>
            {sections.map(section => <option key={section.heading} value={section.heading}>{section.heading}</option>)}
          </select></div>
        </div>
        <div className="field-block"><label className="field-label" htmlFor={`illustration-direction-${job.id}`}>补充构图要求 <span className="muted regular">可选</span></label>
          <textarea id={`illustration-direction-${job.id}`} aria-label="补充构图要求" value={direction} maxLength={1000} rows={2} placeholder="例如：横向两步流程，突出数据块如何合并。只描述构图，不补充新事实。" onChange={event => setDirection(event.target.value)} disabled={disabled || generating} />
          <p className="field-help">{direction.length}/1,000 字；插画不绘制公式、数字或文字，避免图中文字错漏。</p>
        </div>
      </div>
      <div className="illustration-reference-row">
        {videoFrames.length > 0 && <div className="field-block illustration-reference-select"><label className="field-label" htmlFor={`illustration-reference-asset-${job.id}`}>优先使用笔记已存关键帧 <span className="muted regular">可选</span></label>
          <div className="select-wrap"><select id={`illustration-reference-asset-${job.id}`} aria-label="选择笔记原有视频关键帧" value={referenceAssetIndex} onChange={event => { setReferenceAssetIndex(event.target.value); if (event.target.value) setReferenceFile(null); }} disabled={disabled || generating}>
            <option value="">不附加已有关键帧</option>
            {videoFrames.map(({ asset, index }) => <option key={`${index}-${asset.original_filename}`} value={index}>{asset.original_filename || asset.filename || `参考帧 ${index + 1}`}</option>)}
          </select></div>
        </div>}
        <label className={`illustration-reference ${disabled || generating ? 'disabled' : ''}`}>
          <input aria-label="可选参考帧" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { setReferenceFile(event.target.files?.[0] || null); if (event.target.files?.[0]) setReferenceAssetIndex(''); }} disabled={disabled || generating} />
          <Upload size={15} />{referenceFile ? referenceFile.name : '添加视频关键帧或截图（可选）'}
        </label>
        <span className="field-help">参考帧会在点击生成后发送到图片服务。</span>
      </div>
      {!configured && !checking && <Alert>图片服务尚未配置。请检查本机 ImageGen 技能的专用配置文件；文本模型配置不能替代图片配置。</Alert>}
      <div className="illustration-generate-row"><p>只发送所选章节的已整理主张和你主动附加的参考帧，不会发送整段视频或音频。</p>
        <Button className="button-subtle" type="submit" busy={generating} disabled={disabled || checking || !configured || !sectionHeading}><ImagePlus size={15} />生成预览</Button>
      </div>
    </form> : <EmptyState title="暂无可配图的知识章节">笔记生成完成后，可以选择具体章节制作手绘教学示意。</EmptyState>}
    {error && <Alert kind="error">{error}</Alert>}{success && <Alert kind="success">{success}</Alert>}
    {previews.length > 0 && <div className="illustration-previews"><h4>待确认预览 <span className="count-label">{previews.length}</span></h4>
      {previews.map(preview => <article className="illustration-preview-card" key={preview.id}>
        <div className="illustration-preview-image"><img src={illustrationPreviewUrl(job.id, preview.id)} alt={`手绘配图预览：${preview.section_heading}`} /></div>
        <div className="illustration-preview-content"><div className="illustration-preview-title"><span><Brush size={14} />{preview.section_heading}</span><span className="tiny-label">手绘教学示意</span></div>
          <p>以下注释逐条对应已整理主张，点击时间可回看字幕所在视频位置。</p>
          <ol className="illustration-annotations">{(preview.annotations || []).map((annotation: IllustrationAnnotation) => <li key={`${annotation.segment_id}-${annotation.time_label}`}>
            <span>{annotation.text}</span><div className="illustration-annotation-evidence">{(annotation.evidence?.length ? annotation.evidence : [{ segment_id: annotation.segment_id, time_label: annotation.time_label }]).map(source => <button type="button" key={`${source.segment_id}-${source.time_label}`} onClick={() => onSegment(source.segment_id)} aria-label={`回看来源 ${source.segment_id} ${source.time_label}`}><Clock3 size={12} />{source.segment_id} · {source.time_label}</button>)}</div>
          </li>)}</ol>
          <div className="illustration-preview-actions"><Button className="button-primary" busy={accepting === preview.id} disabled={disabled || Boolean(accepting) || Boolean(rejecting)} onClick={() => void accept(preview.id)}><Check size={14} />加入笔记</Button><Button className="button-small" busy={rejecting === preview.id} disabled={disabled || Boolean(accepting) || Boolean(rejecting)} onClick={() => void reject(preview.id)}>不采用，重新生成</Button><span>只有加入后图片才会写入笔记、ZIP 和归档。</span></div>
        </div>
      </article>)}
    </div>}
    {generating && <p className="illustration-status"><LoaderCircle size={14} className="spin-slow" />图片模型正在生成预览；此步骤不会更改笔记。</p>}
  </section>;
}
