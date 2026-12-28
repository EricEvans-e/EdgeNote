import { QLab, hasBridge } from './QLab';
import { FigureStage } from './FigureStage';
import { MatmulLab, hasMatmul } from './MatmulLab';
import { ZoomImage } from './Overlay';
import { displayFormula } from './Formula';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isValidElement, useMemo, type ReactNode } from 'react';
import { ChevronDown, Clock3 } from 'lucide-react';
import { assetUrl, originalAssetUrl } from './api';
import type { Diagram, OriginalAsset, Job } from './types';

function reactText(value: ReactNode): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(reactText).join('');
  if (isValidElement<{ children?: ReactNode }>(value)) return reactText(value.props.children);
  return '';
}

function timeValue(time: string): number {
  const parts = time.split(':').reverse().map(Number);
  return ((parts[2] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[0] || 0)) * 1000;
}

export function MarkdownView({ jobId, markdown, diagrams, revision, onSegment, originalAssets = [], images, reading, intro, motion, article, onScene, onIllustrate }: { jobId: string; markdown: string; diagrams: Diagram[]; revision?: number; onSegment?: (id: string) => void; originalAssets?: OriginalAsset[]; images?:Record<string,string>; reading?:boolean; intro?:ReactNode; motion?:ReactNode; article?:Job; onScene?:(id:string)=>void; onIllustrate?:(heading:string)=>void }) {
  const previewMarkdown = useMemo(() => markdown
    .replace(/(^|\n)\s*\*\*(?:来源主张|我的加工·(?:解释|推导|类比)|待核查|整理者(?:推导|演算|解释|整理|类比))(?: · 转写待复核)?(?:。)?\*\*\s*[：:]?\s*/g, '$1')
    .replace(/(^|\n)\s*(?:来源主张|我的加工·(?:解释|推导|类比)|待核查)\s*[：:]\s*/g, '$1')
    .replace(/(?:因此[，,]?\s*)?我(?:把|将)它(?:整理|归纳|理解)为\s*/g, '')
    .replace(/(^|\n)\s*(?:整理者)?(?:推导|演算|解释|整理)[，,:：]\s*/g, '$1')
    .replace(/(^|\n)\s*(?:我的)?(?:推导|解释|类比)[，,:：]\s*/g, '$1')
    .replace(/(^|\n)\s*待核查\s*(?=\n|$)/g, '$1')
    .replace(/分部导读[：:]\s*/g, '')
    .replace(/^(> 既有案例预览[^\r\n]*\r?\n\s*\r?\n)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '$1'), [markdown]);
  const assets = new Set(diagrams.flatMap(d => [d.filename, d.svg_filename, d.png_filename].filter((name): name is string => Boolean(name))));
  const headingTargets = useMemo(() => {
    const lines = previewMarkdown.split(/\r?\n/);
    const targets: {text: string; id: string; line: number; firstSegmentId?: string; startTime?: string; endTime?: string}[] = [];
    let fence = '';
    lines.forEach((line, index) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = ''; return; }
      if (!fence && /^ {0,3}#{2,3}\s+/.test(line)) targets.push({text: line.replace(/^ {0,3}#{2,3}\s+/, '').replace(/\s+#+\s*$/, '').trim(), id: 'note-section-' + (targets.length + 1), line: index + 1});
    });
    const timePattern = /\[(s\d+)\s*[·•]\s*(\d{2}:\d{2}(?::\d{2})?\.\d{3})—(\d{2}:\d{2}(?::\d{2})?\.\d{3})\]\(#(?:segment-)?s\d+\)/g;
    for (const [index, target] of targets.entries()) {
      const endLine = targets[index + 1]?.line ?? lines.length + 1;
      const sectionText = lines.slice(target.line, endLine - 1).join('\n');
      const references = [...sectionText.matchAll(timePattern)];
      if (references.length) {
        const earliest = references.reduce((left, right) => timeValue(right[2]) < timeValue(left[2]) ? right : left);
        const latestEnd = references.reduce((latest, reference) => timeValue(reference[3]) > timeValue(latest[3]) ? reference : latest);
        target.firstSegmentId = earliest[1];
        target.startTime = earliest[2];
        target.endTime = latestEnd[3];
      }
    }
    return targets;
  }, [previewMarkdown]);
  function localPath(value: string) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return null;
    try { return decodeURIComponent(value.split(/[?#]/)[0]).replace(/\\/g, '/').replace(/^\.\//, ''); } catch { return null; }
  }
  function asset(source: string) {
    const path = localPath(source);
    if (!path) return null;
    if (images) return Object.hasOwn(images,path) ? images[path] : null;
    const originalIndex = originalAssets.findIndex(item => item.markdown_path && localPath(item.markdown_path) === path);
    if (originalIndex >= 0) return originalAssetUrl(jobId, originalIndex);
    const filename = path.split('/').pop() || '';
    return assets.has(filename) ? assetUrl(jobId, filename, revision) : null;
  }
  const headingId = (line?: number) => headingTargets.find(target => target.line === line)?.id;
  const process = diagrams.find(d => d.kind==='process' && d.id!=='selection' && d.title!=='处理器选择逻辑');
  const anchor = headingTargets.find(t=>/两个 K\/V 块的完整复算|GPU 分支示例/.test(t.text)) ??
    headingTargets.find(t=>t.text===process?.title) ?? headingTargets[0];
  const matrixAnchor = reading && article && hasMatmul(article)
    ? headingTargets.find(t => /2×2.*(?:实验|演示)/i.test(t.text)) ??
      headingTargets.find(t => t.firstSegmentId === 's0218') ?? anchor
    : undefined;
  const toc = reading ? headingTargets.filter(t=>!diagrams.some(d=>d.title===t.text)) : headingTargets;
  return <div className={reading ? "reading-layout" : undefined}>
    {intro}
    {toc.length >= 2 && <nav className="note-toc" aria-label="正文目录"><details open={reading && typeof window!=='undefined' && window.innerWidth>=1050}>
      <summary>阅读导航 <span>{toc.length} 节</span></summary>
      <ol>{toc.map(target => <li key={target.id}><a href={'#' + target.id}>{target.text}</a>{!reading && target.startTime && target.endTime && <button type="button" className="toc-time-range" onClick={() => target.firstSegmentId && onSegment?.(target.firstSegmentId)} disabled={!onSegment || !target.firstSegmentId} aria-label={`定位到“${target.text}”的来源片段 ${target.firstSegmentId || ''}`}><Clock3 size={12} />{target.startTime}–{target.endTime}</button>}</li>)}</ol></details>
    </nav>}
    <div className="markdown-body">
    {!anchor && motion}
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={defaultUrlTransform} components={{
    h2: ({ node, children }) => {
      const id = headingId(node?.position?.start.line);
      const heading = reactText(children);
      return <><h2 id={id}>{children}{onIllustrate && (article?.body_edited ?? article?.manual_edited ? headingTargets.some(t=>t.text===heading && t.firstSegmentId) : article?.note?.sections?.some(s=>s.heading===heading)) && <button type="button" className="section-art" onClick={()=>onIllustrate(heading)}>配图</button>}</h2>
        {id && id===anchor?.id && motion}
        {id && id===matrixAnchor?.id && <div id="matrix-lab"><MatmulLab onSegment={onSegment}/></div>}
        {reading && article && heading.startsWith('04　只走了一次') && hasBridge(article) && <div id="bridge-lab"><QLab/></div>}</>;
    },
    h3: ({ node, children }) => <><h3 id={headingId(node?.position?.start.line)}>{children}</h3>{anchor && anchor.line===node?.position?.start.line && motion}</>,
    p: ({ node, children }) => {
      if (reading && /^(?:参考)?答案[：:]/.test(reactText(children).trim())) return <details className="reveal-answer"><summary>查看参考答案</summary><div>{children}</div></details>;
      return node?.children?.some(child => child.type === 'element' && child.tagName === 'img') ? <div className="note-image-paragraph">{children}</div> : <p>{children}</p>;
    },
    blockquote: ({ children }) => {
      const quoted = reactText(children).trim();
      // Reading mode keeps compact source links beside each claim and shows
      // one aggregated ASR notice in the cover. Markdown exports retain the
      // full per-claim transcript audit trail.
      if (reading && (/^转写待复核[：:]/.test(quoted) || /^字幕原文（s\d+）[：:]/.test(quoted))) return null;
      const segmentId = quoted.match(/^字幕原文（(s\d+)）/)?.[1];
      return segmentId
        ? <details className="source-evidence"><summary><span>查看字幕原文</span><code>{segmentId}</code><ChevronDown size={13} /></summary><blockquote className="source-evidence-quote">{children}</blockquote></details>
        : <blockquote>{children}</blockquote>;
    },
    a: ({ href, children }) => {
      const id = href?.match(/^#(?:segment-)?(s\d+)$/)?.[1];
      if (id && onSegment && reading) {
        const label = reactText(children);
        return <button type="button" className="inline-source-link" aria-label={label} title={label} onClick={()=>onSegment(id)}>
          <Clock3 size={12}/>{label.match(/\d+:\d{2}(?::\d{2})?/)?.[0] || id}</button>;
      }
      if (id && onSegment) return <button className="inline-source-link" onClick={() => onSegment(id)}>{children}</button>;
      if (!href) return <span>{children}</span>;
      const localAsset = asset(href);
      if (localAsset) return <a href={localAsset} download={localPath(href)?.split('/').pop() || true}>{children}</a>;
      if (!/^https?:\/\//i.test(href) && !href.startsWith('#')) return <span>{children}</span>;
      return <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noopener noreferrer">{children}</a>;
    },
    img: ({ src, alt, node }) => {
      const url = typeof src === 'string' ? asset(src) : null;
      if (!url) return <span className="unavailable-image">{alt || '图片'} · 图片未在本次资产清单中</span>;
      const title = typeof alt === 'string' ? alt : '图示';
      if (reading) {
        const diagram=diagrams.find(d=>[d.svg_filename,d.png_filename].includes(localPath(String(src))));
        const img=<ZoomImage src={url} title={title}/>;
        return <figure id={diagram?'figure-'+diagram.id:undefined} className="note-figure">
          {diagram && article ? <FigureStage job={article} diagram={diagram} onSegment={onSegment} overview={img}/> : img}
          <figcaption>{title}{diagram && onScene && <button className="open-scene" onClick={()=>onScene(diagram.id)}>进入图解 ↗</button>}</figcaption></figure>;
      }
      return <figure className="note-figure"><a href={url} target="_blank" rel="noopener noreferrer" aria-label={'放大查看：' + title}><img src={url} alt={title} loading="lazy" /></a><figcaption>{title}</figcaption><span>点击图片查看大图</span></figure>;
    },
    table: ({ children }) => <div className="markdown-table"><table>{children}</table></div>,
    pre: ({ children }) => {
      if (isValidElement<{className?: string; children?: ReactNode}>(children)) {
        const cls = children.props.className;
        if(cls?.includes('language-mermaid')) return <details className="note-diagram-source"><summary>查看可编辑 Mermaid 源码</summary><pre>{children}</pre></details>;
        if(cls==='language-math' || cls==='language-latex' || (cls==='language-text' && article?.source?.bvid==='BV1irPTzGEhG')) {
          const formula = displayFormula(reactText(children).trim(), cls==='language-text');
          if(formula) return formula;
        }
      }
      return <pre>{children}</pre>;
    },
  }}>{previewMarkdown}</ReactMarkdown></div></div>;
}
