import { QLab, hasBridge } from './QLab';
import { BpeLab, hasBpeLab, labId, labs } from './BpeLab';
import { VerseLab } from './VerseLab';
import { hasPoem } from './poemAttention';
import { experiments } from './experiments';
import { Experiment } from './Experiment';
import { FigureStage } from './FigureStage';
import { MatmulLab, hasMatmul } from './MatmulLab';
import { ZoomImage } from './Overlay';
import { displayFormula } from './Formula';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Children, cloneElement, isValidElement, useMemo, type ReactNode } from 'react';
import { ChevronDown, Clock3 } from 'lucide-react';
import { assetUrl, originalAssetUrl } from './api';
import type { Diagram, OriginalAsset, Job } from './types';

const noAssets:OriginalAsset[]=[];
type HeadingTarget = {
  text: string; id: string; line: number; level: number;
  firstSegmentId?: string; segmentIds?: string[]; startTime?: string; endTime?: string;
};

// Only an explicit full-width divider separates a topic from its subtitle.
// Keep the original heading intact for citations, experiments and the document.
function topicParts(text: string) {
  const numbered = text.match(/^(\d{2})(?:　|\s+·\s+)(.+)$/);
  const name = numbered?.[2] ?? text;
  const parts = name.split('｜').map(part => part.trim());
  const label = parts.length === 2 && parts.every(Boolean) ? parts[0] : name;
  return { number: numbered?.[1], name, label };
}

function ReadingOutline({ targets }: { targets: HeadingTarget[] }) {
  type Entry = ReturnType<typeof topicParts> & { target: HeadingTarget; children: Entry[] };
  const roots: Entry[] = [];
  let parent: Entry | undefined;
  for (const target of targets) {
    const entry = { ...topicParts(target.text), target, children: [] };
    if (target.level === 3 && parent) parent.children.push(entry);
    else {
      roots.push(entry);
      parent = target.level === 2 ? entry : undefined;
    }
  }
  function list(entries: Entry[]): ReactNode {
    const counts = new Map<string, number>();
    for (const { label } of entries) counts.set(label, (counts.get(label) ?? 0) + 1);
    return <ol>{entries.map(({target, number, label, name, children}) =>
      <li key={target.id}>
        <a href={'#' + target.id} title={target.text}>
          {number && <span className="toc-index">{number}</span>}
          <span>{counts.get(label) === 1 ? label : name}</span>
        </a>
        {children.length > 0 && list(children)}
      </li>
    )}</ol>;
  }
  return list(roots);
}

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

// Keep the native table and its header associations. Narrow layouts repeat column titles per row.
function labeledRows(children:ReactNode){
  const labels:string[]=[];
  function visit(nodes:ReactNode):ReactNode{
    let index=0;
    return Children.map(nodes,child=>{
      if(!isValidElement<{children?:ReactNode;'data-col'?:string}>(child))return child;
      if(child.type==='th'){labels.push(reactText(child.props.children));return child;}
      if(child.type==='td')return cloneElement(child,{'data-col':labels[index++]});
      if(child.type==='thead'||child.type==='tbody'||child.type==='tr')
        return cloneElement(child,{},visit(child.props.children));
      return child;
    });
  }
  return visit(children);
}

export function MarkdownView({ jobId, markdown, diagrams, revision, onSegment, originalAssets = noAssets, images, reading, intro, motion, article, onScene, onIllustrate }: { jobId: string; markdown: string; diagrams: Diagram[]; revision?: number; onSegment?: (id: string) => void; originalAssets?: OriginalAsset[]; images?:Record<string,string>; reading?:boolean; intro?:ReactNode; motion?:ReactNode; article?:Job; onScene?:(id:string)=>void; onIllustrate?:(heading:string)=>void }) {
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
    const targets: HeadingTarget[] = [];
    let fence = '';
    lines.forEach((line, index) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = ''; return; }
      const heading = !fence && line.match(/^ {0,3}(#{2,3})\s+(.+)$/);
      if (heading) targets.push({text: heading[2].replace(/\s+#+\s*$/, '').trim(), level: heading[1].length, id: 'note-section-' + (targets.length + 1), line: index + 1});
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
        target.segmentIds = references.map(match => match[1]);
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
  const imageLine=process ? previewMarkdown.split('\n').findIndex(line=>line.startsWith('![')&&
    [process.svg_filename,process.png_filename].some(file=>file&&line.includes('('+file+')')))+1 : 0;
  const anchor = headingTargets.find(t=>t.text===process?.title) ??
    headingTargets.filter(t=>t.line<imageLine).at(-1) ??
    headingTargets.find(t=>/两个 K\/V 块的完整复算|GPU 分支示例/.test(t.text)) ?? headingTargets[0];
  const matrixAnchor = reading && article && hasMatmul(article)
    ? headingTargets.find(t => /2×2.*(?:实验|演示)/i.test(t.text)) ??
      headingTargets.find(t => t.firstSegmentId === 's0218') ?? anchor
    : undefined;
  const toc = reading ? headingTargets.filter(t=>/^\d{2}\s/.test(t.text)||!diagrams.some(d=>d.title===t.text)) : headingTargets;
  const course=reading&&article&&hasBpeLab(article);
  // In the archived BPE course, use the cited subsection within each chapter.
  // The emoji table is the first subsection and has no inline timestamps.
  const labTargets=course?labs.map(lab=>{
    const start=headingTargets.find(t=>t.level===2&&t.text.startsWith(lab.chapter));
    if(!start || !lab.subsection)return start;
    const end=headingTargets.find(t=>t.level===2&&t.line>start.line);
    return headingTargets.find(t=>t.level===3&&t.line>start.line&&(!end||t.line<end.line)
      && (lab.subsection==='first'||t.segmentIds?.includes(lab.source)))??start;
  }):[];
  const additional=reading&&article?experiments(article).filter(l=>!course||l.op!=='pair_merge.v1'):[];
  const refTarget=(heading:string)=>headingTargets.find(t=>t.text===heading||t.text===heading.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'));
  const verseTarget=reading&&article&&hasPoem(article)?headingTargets.find(t=>t.segmentIds?.includes('s0094'))??
    headingTargets.find(t=>t.text.includes('白露为霜'))??headingTargets[0]:undefined;
  function inline(id?:string){
    if(!id)return null;
    return <>
      {id===anchor?.id&&motion}
      {id===verseTarget?.id&&<div id="verse-lab"><VerseLab onSegment={onSegment}/></div>}
      {labTargets.map((t,i)=>t?.id===id&&<div id={labId(i)} key={i}><BpeLab part={i} onSegment={onSegment}/></div>)}
      {additional.map(lab=>id===(refTarget(lab.heading)??anchor)?.id&&<div id={'lab-'+lab.op} key={lab.op}><Experiment lab={lab} onSegment={onSegment}/></div>)}
    </>;
  }
  function destination(refs:string[]){
    const section=refs.map(ref=>article?.note?.sections?.find(s=>s.claims.some(c=>c.claim_id===ref))).find(Boolean);
    const target=section&&refTarget(section.heading);
    const part=course&&target?labs.findIndex(l=>target.text.startsWith(l.chapter)):-1;
    const extra=additional.find(l=>l.heading===section?.heading);
    return {heading:target?.text, id:target?.id, lab:part>=0?labId(part):extra?'lab-'+extra.op:undefined};
  }
  // Keep component identities stable when opening a citation, adjusting type or using the atlas.
  const body=useMemo(()=>
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={defaultUrlTransform} components={{
    h2: ({ node, children }) => {
      const id = headingId(node?.position?.start.line);
      const heading = reactText(children);
      return <><h2 id={id}>{children}{onIllustrate && (article?.body_edited ?? article?.manual_edited ? headingTargets.some(t=>t.text===heading && t.firstSegmentId) : article?.note?.sections?.some(s=>s.heading===heading)) && <button type="button" className="section-art" onClick={()=>onIllustrate(heading)}>配图</button>}</h2>
        {inline(id)}
        {id && id===matrixAnchor?.id && <div id="matrix-lab"><MatmulLab onSegment={onSegment}/></div>}
        {reading && article && id===anchor?.id && hasBridge(article) && <div id="bridge-lab"><QLab/></div>}</>;
    },
    h3: ({ node, children }) => <><h3 id={headingId(node?.position?.start.line)}>{children}</h3>{inline(headingId(node?.position?.start.line))}</>,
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
        if(course&&diagram?.kind==='process')return <details className="reference-flow" id={'figure-'+diagram.id}>
          <summary>查看原例的三轮合并全图 · ab → Y</summary>{img}</details>;
        const original=originalAssets.findIndex(a=>a.markdown_path===src);
        return <figure id={diagram?'figure-'+diagram.id:original>=0?'media-'+original:undefined} className="note-figure">
          {diagram && article ? <FigureStage job={article} diagram={diagram} onSegment={onSegment} destination={destination} overview={img}/> : img}
          <figcaption>{title}{diagram && onScene && <button className="open-scene" onClick={()=>onScene(diagram.id)}>进入图解 ↗</button>}</figcaption></figure>;
      }
      return <figure className="note-figure"><a href={url} target="_blank" rel="noopener noreferrer" aria-label={'放大查看：' + title}><img src={url} alt={title} loading="lazy" /></a><figcaption>{title}</figcaption><span>点击图片查看大图</span></figure>;
    },
    table: ({ children }) => <div className="markdown-table"><table>{reading?labeledRows(children):children}</table></div>,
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
  }}>{previewMarkdown}</ReactMarkdown>,
  [previewMarkdown,article,diagrams,reading,images,jobId,revision,onSegment,onScene,onIllustrate,motion,originalAssets]);
  return <div className={reading ? "reading-layout" : undefined}>
    {intro}
    {toc.length >= 2 && <nav className="note-toc" aria-label="正文目录"><details open={reading && typeof window!=='undefined' && window.innerWidth>=1050}>
      <summary>阅读导航 <span>{toc.length} 节</span></summary>
      {reading ? <ReadingOutline targets={toc}/> : <ol>{toc.map(target =>
        <li key={target.id}>
          <a href={'#' + target.id}>{target.text}</a>
          {target.startTime && target.endTime && <button type="button" className="toc-time-range"
            onClick={() => target.firstSegmentId && onSegment?.(target.firstSegmentId)}
            disabled={!onSegment || !target.firstSegmentId}
            aria-label={`定位到“${target.text}”的来源片段 ${target.firstSegmentId || ''}`}>
            <Clock3 size={12} />{target.startTime}–{target.endTime}
          </button>}
        </li>
      )}</ol>}
    </details>
    </nav>}
    <div className="markdown-body">{!anchor && motion}{body}</div></div>;
}
