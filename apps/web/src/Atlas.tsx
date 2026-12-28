import { useState, useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Boxes, ChevronRight, GitFork, Network, PlayCircle, ZoomIn, ZoomOut } from 'lucide-react';
import type { Job, Diagram } from './types';
import { Walkthrough, hasWalkthrough } from './Walkthrough';
import { FigureStage } from './FigureStage';
import { ZoomImage } from './Overlay';
import { VerseLab } from './VerseLab';
import { hasPoem } from './poemAttention';
import { QLab, hasBridge } from './QLab';
import { MatmulLab, hasMatmul } from './MatmulLab';
import { assetUrl } from './api';

export type Scene = {key:string; name:string; title:string; diagram?:Diagram};
export function scenes(job:Job):Scene[] {
  // Manually placed images can have a newer caption than the generated diagram.
  const captions = new Map<string,string>();
  if (job.body_edited || job.manual_edited) {
    for (const match of job.markdown.matchAll(/^!\[([^\]\r\n]+)\]\((?:\.\/)?([^\s)]+)\)/gm)) {
      captions.set(match[2],match[1]);
    }
  }
  const gallery:Scene[] = job.diagrams.filter(d=>d.status==='ready' && (d.svg_filename || d.png_filename)).map(d=>{
    const title=captions.get(d.svg_filename || '') || captions.get(d.png_filename || '') || d.title;
    return {
    key: d.id, name:d.kind==='mindmap'?'思维导图':d.kind==='structure'?'内部结构':d.id==='处理器选择逻辑'?'选择逻辑':'流程图',
    title,diagram:title===d.title?d:{...d,title}
  }});
  if(hasWalkthrough(job)) {
    const target = job.diagrams.find(d=>d.kind==='process' && !/选择/.test(d.title));
    gallery.push({key:'@animation',name:'分步演示',title:target?.title || job.note?.title || job.title});
  }
  if(hasPoem(job)) gallery.unshift({key:'@verse',name:'诗句演算',title:'蒹葭苍苍，白露为霜'});
  if(hasBridge(job)){
    const order=['mindmap','structure','process'];
    gallery.sort((a,b)=>order.indexOf(a.key)-order.indexOf(b.key));
    for(const scene of gallery){
      if(scene.key==='structure')scene.name='两种落点';
      if(scene.key==='process')scene.name='一次更新';
    }
    gallery.push({key:'@bridge',name:'过桥实验',title:'一次经历怎样改变决策'});
  }
  if(hasMatmul(job)) gallery.push({key:'@matmul',name:'2×2 分块实验',title:'同一笔乘加，怎样少跑几趟 HBM？'});
  return gallery;
}

function SceneIcon({scene}:{scene:Scene}) {
  const Icon=scene.diagram ? scene.diagram.kind==='mindmap'?Network:scene.diagram.kind==='structure'?Boxes:GitFork : PlayCircle;
  return <Icon size={19}/>;
}

export function SceneStrip({items,open}:{items:Scene[];open:(key:string)=>void}){
  if(!items.length) return null;
  return <nav aria-label="图解导航" className="scene-strip">{items.map(s=>
    <button key={s.key} onClick={()=>open(s.key)} title={s.title}><SceneIcon scene={s}/><span>{s.name}</span><ChevronRight size={14}/></button>
  )}</nav>
}

export function Atlas({job,items,initial,images,close,onSegment,renderTool}:{
  job:Job;items:Scene[];initial:string;images?:Record<string,string>;
  close:(target?:string)=>void;onSegment:(id:string)=>void;renderTool?:(diagram:Diagram)=>ReactNode;
}) {
  const [selected,select]=useState(initial);
  const [enlarged,enlarge]=useState(false);
  const pane=useRef<HTMLDivElement>(null);
  const i=Math.max(0,items.findIndex(item=>item.key===selected));
  const scene=items[i];
  const diagram=scene?.diagram;
  const name=diagram && (images ? [diagram.svg_filename,diagram.png_filename].find(n=>n && images[n]) : (diagram.svg_filename || diagram.png_filename));
  const src=name && (images ? images[name] : assetUrl(job.id,name,job.revision));
  useEffect(()=>{
    const shell=pane.current?.closest('.browse-dialog > .dialog-shell');
    if(shell) shell.scrollTo(0,0);
    else if((pane.current?.getBoundingClientRect().top ?? 0)<0) pane.current?.scrollIntoView({block:'start'});
  },[i]);
  useEffect(()=>{
    if(!enlarged) return;
    const dialog=pane.current?.closest('dialog');
    function restore(event:Event) {
      if (event.target!==dialog) return;
      event.preventDefault();
      event.stopPropagation();
      enlarge(false);
    }
    dialog?.addEventListener('cancel',restore,true);
    return ()=>dialog?.removeEventListener('cancel',restore,true);
  },[enlarged]);
  if(!scene) return null;
  const visual = <div className="atlas-stage">
    {scene.key==='@matmul' ? <MatmulLab onSegment={onSegment}/> :
      scene.key==='@bridge' ? <QLab/> :
      scene.key==='@verse' ? <VerseLab onSegment={onSegment}/> :
      renderTool && diagram ? renderTool(diagram) :
      diagram && src ? <FigureStage job={job} diagram={diagram} onSegment={onSegment}
          overview={<ZoomImage src={src} title={diagram.title}/>}/> :
      !diagram ? <Walkthrough job={job} onSegment={onSegment}/> : <p>这张图缺少预览文件，可回到笔记查看源码。</p>}
  </div>;
  const controls = <div className="atlas-pager">
    <button aria-label="上一张图解" disabled={!i} onClick={()=>select(items[i-1].key)}><ArrowLeft size={17}/></button>
    <span>{i+1} / {items.length}</span>
    <button aria-label="下一张图解" disabled={i===items.length-1} onClick={()=>select(items[i+1].key)}><ArrowRight size={17}/></button>
  </div>;
  return <section className={enlarged?"atlas expanded":"atlas"} aria-label="图解浏览">
    <div className="atlas-rail">
      <button className="atlas-return" onClick={()=>close()}><ArrowLeft size={16}/> 返回阅读</button>
      <div className="atlas-list">{items.map(s=>
        <button key={s.key} aria-current={s===scene} onClick={()=>select(s.key)}>
          <SceneIcon scene={s}/><span><b>{s.name}</b><small>{s.title}</small></span>
        </button>)}</div>
    </div>
    <div className="atlas-work" ref={pane}>
      <div className="atlas-header"><h2>{scene.title}</h2>{controls}
        <button type="button" aria-label={enlarged?"退出大图":"放大图解"} title={enlarged?"退出大图":"放大图解"} onClick={()=>enlarge(!enlarged)}>{enlarged?<ZoomOut size={17}/>:<ZoomIn size={17}/>}</button>
      </div>
      <div key={scene.key}>{visual}</div>
      <button className="return-chapter" onClick={()=>close(scene.key==='@matmul'?'matrix-lab':scene.key==='@bridge'?'bridge-lab':scene.key==='@verse'?'verse-lab':diagram?'figure-'+diagram.id:'walkthrough')}><BookOpen size={16}/> 回到对应章节 <ArrowRight size={15}/></button>
    </div>
  </section>
}
