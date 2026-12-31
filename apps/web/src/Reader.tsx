import { MergeCover, hasBpeLab } from './BpeLab';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, BookOpen, ExternalLink, X } from 'lucide-react';
import { formatTime, originalVideoLink } from './input';
import type { Job } from './types';
import { MarkdownView } from './MarkdownView';
import { Walkthrough, hasWalkthrough } from './Walkthrough';

import { Artwork } from './Artwork';
import { Atlas, SceneStrip, scenes } from './Atlas';
import { Overlay } from './Overlay';

export function Evidence({job,id,close}:{job:Job;id:string;close:()=>void}) {
  const [at,setAt] = useState(()=>job.segments.findIndex(s=>s.segment_id===id));
  const [query,setQuery] = useState('');
  const current = job.segments[at];
  const matches = query.trim() ? job.segments.filter(s=>(s.segment_id+' '+s.text).toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())) : [];
  const link = current && originalVideoLink(job.source,current);
  return <Overlay kind="evidence-dialog" label="核对来源" close={close}>
    <div className="dialog-heading"><BookOpen size={18}/><strong>核对来源</strong><button aria-label="关闭来源" onClick={close}><X size={20}/></button></div>
    {current ? <><div className="evidence-context">
      <div className="reader-meta">{job.source?.author || '作者未知'} · {current.timeline_id === 'local' ? '材料时间' : '字幕与转写'}</div>
      <input className="context-search" type="search" placeholder="查找字幕或片段编号" aria-label="查找字幕或片段编号" value={query} onChange={e=>setQuery(e.target.value)}/>
      {query.trim() && <small>匹配 {matches.length} 段{matches.length>50?' · 显示前 50 段':''}</small>}
      {(query.trim()?matches.slice(0,50):job.segments.slice(Math.max(0,at-2),at+3)).map(s=>
        <button key={s.segment_id} aria-current={s===current} onClick={()=>{setQuery('');setAt(job.segments.indexOf(s));}}>
          <span>{formatTime(s.start_ms)} – {formatTime(s.end_ms)}　·　{s.segment_id}</span>{s.text}
        </button>)}
      {current.alignment_warning && <p>此段转写或时间定位待核对。</p>}
    </div><div className="evidence-controls">
      <button disabled={at<1} onClick={()=>setAt(at-1)}><ArrowLeft size={15}/> 上一段</button>
      <button disabled={at>=job.segments.length-1} onClick={()=>setAt(at+1)}>下一段 <ArrowRight size={15}/></button>
      {link && <a href={link} target="_blank" rel="noopener noreferrer">回看原片 <ExternalLink size={14}/></a>}
    </div></> : <p>未找到对应的字幕片段 {id}，请核对来源。</p>}
  </Overlay>;
}

export function Reader({job,images,onIllustrate}:{job:Job;images?:Record<string,string>;onIllustrate?:(heading:string)=>void}) {
  const [evidence,setEvidence] = useState('');
  const [size,setSize] = useState(17);
  const bpe = hasBpeLab(job);
  const motion = useMemo(()=>!bpe && hasWalkthrough(job)
    ? <div id="walkthrough"><Walkthrough job={job} onSegment={setEvidence}/></div> : undefined,[job,bpe]);
  const items=scenes(job);
  const [scene,select] = useState('');
  const steps = job.segments;
  const autoTranscriptCount = steps.filter(segment=>segment.source_kind==='local_asr').length;
  const jumpBack = (target?:string)=>{
    select('');
    if (target) requestAnimationFrame(()=>document.getElementById(target)?.scrollIntoView({block:'start'}));
  };
  const article = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    // The archive is loaded after initial navigation, past the browser's native fragment jump.
    if(!/^#(?:lab-|note-section-)/.test(location.hash))return;
    const target=document.getElementById(location.hash.slice(1));
    if(!target||!article.current?.contains(target))return;
    const frame=requestAnimationFrame(()=>target.scrollIntoView({block:'start',behavior:'instant'}));
    return ()=>cancelAnimationFrame(frame);
  },[job.id,job.revision]);
  const title = job.markdown.match(/^#\s+(.+)$/m)?.[1] || job.title;
  const content = job.markdown.replace(/\[V (\d\d):(\d\d)–(\d\d):(\d\d)([^\]]*)\](?!\()/g,
      (whole,m,s,endM,endS,extra)=>{
        if(job.id!=='library-cpu') return whole;
        const start = (Number(m)*60+Number(s))*1000;
        const segment=job.segments.find(item=>item.start_ms<=start && start<item.end_ms) ?? job.segments.find(item=>item.start_ms>=start);
        return segment?'[V '+m+':'+s+'–'+endM+':'+endS+'](#'+segment.segment_id+')'+extra:whole;
      })
    .replace(/\r+\n/g,'\n')
    .replace(/^(\d+\. \*\*.+?\*\*) +\n   \*\*答案：\*\*/gm,'$1\n\n   **答案：**')
    .replace(/^(?:\$\$)\s*\n([^$]+?)\n\$\$\s*$/gm, '\x60\x60\x60math\n$1\n\x60\x60\x60\n')
    .replace(/^> 既有案例预览[^\n]*\n+/,'')
    .replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*\n/,'')
    .replace(/^#\s+.+$/m,'')
    .replace(/^> 人工修订：修改后的内容及原引用待重新核查。\s*/m,job.manual_edited?'':'$&')
    .replace(/^> 来源：([^\n]+)\n+/m, line=>job.id==='library-flash'?'\n':line)
    .replace(/\n## 引文与复核记录\s*\n<!-- edgenote:claim-audit -->[\s\S]*?<!-- \/edgenote:claim-audit -->/,job.segments.length ? '\n' : '$&')
    .replace(/\n## 字幕定位(?:与核查记录)?\s*\n(?:以下索引对应正文中的引用。[^\n]*\n)?\s*<a id="s\d+"><\/a>[\s\S]*?(?=\n## |$)/,job.segments.length ? '\n' : '$&')
    .replace(/\*\*(来源主张|我的加工·(?:解释|类比|推导)|待核查) · 转写待复核\*\*：/g,autoTranscriptCount ? '**$1**：' : '$&');
  const organization = job.note?.organization as {status?:string}|undefined;
  const measure = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node=article.current!;

    const list=node.querySelector<HTMLOListElement>('.note-toc details > ol');
    const links=list ? [...list.querySelectorAll<HTMLAnchorElement>('a')] : [];
    const headings = links.map(link=>document.getElementById(link.hash.slice(1))).filter((h): h is HTMLElement=>Boolean(h));
    const positions = () => {
      const rect=node.getBoundingClientRect();
      if (measure.current) measure.current.style.width = Math.max(0,Math.min(100,100*(130-rect.top)/Math.max(1, rect.height-window.innerHeight+130)))+'%';
      // Headings land 35px from the top. A chapter can be immediately followed
      // by its first subheading, so keep the activation band close to that edge.
      let current = headings[0];
      for (const h of headings) { if(h.getBoundingClientRect().top > 52) break; current = h; }
      if (window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-1) {
        const target=headings.find(h=>'#'+h.id===location.hash);
        if (target && target.getBoundingClientRect().top>=0) current=target;
      }
      for(const a of links) {
        const active = a.hash==='#'+current?.id;
        if (active && !a.classList.contains('current')) {
          if(list && list.clientHeight && (a.offsetTop<list.scrollTop || a.offsetTop+a.offsetHeight>list.scrollTop+list.clientHeight)) list.scrollTop = Math.max(0,a.offsetTop-60);
          a.setAttribute('aria-current','location');
        }
        if(!active && a.classList.contains('current')) a.removeAttribute('aria-current');
        a.classList.toggle('current',active);
      }
    };
    positions();
    window.addEventListener('scroll',positions,{passive:true});
    window.addEventListener('hashchange',positions);
    return ()=>{
      window.removeEventListener('scroll',positions);
      window.removeEventListener('hashchange',positions);
    };
  },[content]);
  return <div className="reader" ref={article} style={{'--reading-size':size+'px'} as React.CSSProperties}>
    <div ref={measure} className="reading-progress"/>
    {scene && <Overlay kind="browse-dialog" label="浏览图解" close={()=>jumpBack()}>
      <Atlas job={job} items={items} initial={scene} images={images} close={jumpBack} onSegment={setEvidence}/>
    </Overlay>}
    <MarkdownView intro={<div className="reader-opening">
    <header className="reader-intro">
      <div className={'chapter-cover'+(bpe?' with-merge':'')}>
        <div>
          <div className="reader-meta">
            <span>{job.source?.author || '作者未知'}</span>
            {Boolean(job.source?.duration_seconds) && <span>{formatTime(job.source.duration_seconds!*1000)}</span>}
            {steps.length>0 && <button onClick={()=>setEvidence(steps[0].segment_id)}>{steps.length} 个来源片段 ↗</button>}
          </div>
          <h1>{title.replace(/？(?=从)/,'？\n').replace('｜','\n')}</h1>
          {job.manual_edited && images && <small>人工修订 · 引用待核对</small>}
        </div>
        {bpe?<MergeCover/>:<Artwork kind={job.source?.bvid==='BV1kRUFzLEqH'?'matrix':job.source?.bvid==='BV1buxDzzE9P'?'bridge':job.id==='library-cpu'?'cpu':job.id==='library-flash'?'flash':'notes'}/>}
      </div>
      <div className="reading-commands">
        <SceneStrip items={items} open={select}/>
        <div className="type-size">
          <button disabled={size<=15} aria-label="减小字号" onClick={()=>setSize(size-1)}>A−</button>
          <button aria-label="增大字号" disabled={size>=22} onClick={()=>setSize(size+1)}>A+</button>
        </div>
      </div>
      {organization?.status==='fallback' && <p className="reader-meta">全文编排未完成，当前保留各批次的原始章节与引用。</p>}
      {job.id==='library-flash' && <details className="coverage-summary"><summary>来源与抽查范围</summary>{job.markdown.match(/^> 来源：(.+)$/m)?.[1]}</details>}
      {autoTranscriptCount>0 && <details className="transcription-review"><summary>自动语音转写 · {autoTranscriptCount} 段，术语待核对</summary><p>数字和专业词可能有识别误差。点击正文中的时间可核对上下文，也可以从标题旁打开全部来源片段。</p></details>}
    </header>
    </div>} onScene={select} article={job} jobId={job.id} markdown={content} diagrams={job.diagrams} revision={job.revision}
      onSegment={setEvidence} originalAssets={job.original_assets} images={images} reading onIllustrate={onIllustrate}
      motion={motion}/>
    <button type="button" className="back-top" onClick={()=>article.current?.scrollIntoView({block:'start'})}><ArrowUp size={16}/> 回到开头</button>
    {evidence && <Evidence id={evidence} job={job} close={()=>setEvidence('')}/>}
  </div>;
}
