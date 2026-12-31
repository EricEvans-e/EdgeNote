import { BpeLab, hasBpeLab, labId } from './BpeLab';
import { experiments, type Experiment as Exercise } from './experiments';
import { Experiment } from './Experiment';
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
import { assetUrl,originalAssetUrl } from './api';
import {SceneDesk} from './SceneDesk';

type Illustration = {path:string;index:number;caption:string};
export type Scene = {key:string; name:string; title:string; diagram?:Diagram;lab?:Exercise;assets?:Illustration[]};
export function illustrationIndex(job:Job){
  const items:Illustration[]=[];
  for(const match of job.markdown.matchAll(/^!\[([^\]\r\n]*)\]\((?:<([^>\n]+)>|([^\s)]+))\)/gm)){
    const path=match[2]??match[3];
    if(!/\.(?:png|webp|jpe?g|svg)$/i.test(path)||/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path))continue;
    const index=job.original_assets?.findIndex(a=>a.markdown_path===path)??-1;
    if(index>=0&&!items.some(item=>item.index===index))items.push({path,index,caption:match[1]||'插图 '+(items.length+1)});
  }
  return items;
}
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
  if(hasWalkthrough(job)&&!hasBpeLab(job)) {
    const target = job.diagrams.find(d=>d.kind==='process' && !/选择/.test(d.title));
    gallery.push({key:'@animation',name:'分步演示',title:target?.title || job.note?.title || job.title});
  }
  if(hasBpeLab(job)) gallery.unshift({key:'@bpe',name:'分词实验',title:'BPE 怎样决定每一格的边界？'});
  for(const lab of experiments(job)) {
    if(lab.op==='pair_merge.v1'&&hasBpeLab(job))continue;
    gallery.push({key:'@'+lab.op,name:lab.name,title:lab.heading,lab});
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
  const assets=illustrationIndex(job);
  if(assets.length)gallery.push({key:'@assets',name:'配图索引',title:'本篇引用的图片',assets});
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
  const [part,setPart]=useState(0);
  useEffect(()=>{if(selected!=='@bpe')setPart(0)},[selected]);
  const [enlarged,enlarge]=useState(false);
  const pane=useRef<HTMLDivElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const [seek,setSeek]=useState<{cue:number;revision:number;parameter?:number;view?:number}>({cue:0,revision:0});
  function open(key:string,cue=0,parameter?:number,view?:number){
    setSeek(previous=>({cue,revision:previous.revision+1,parameter,view}));
    select(key);
  }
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
  const asset=scene.assets?.[seek.cue];
  const media=asset&&(images?Object.hasOwn(images,asset.path)&&images[asset.path]:originalAssetUrl(job.id,asset.index));
  const visual = <div className="atlas-stage" ref={stage}>
    {scene.key==='@bpe' ? <BpeLab onSegment={onSegment} onTab={setPart}/> :
      scene.assets ? <section className="sd-gallery" data-asset={seek.cue}>
        <select value={seek.cue} aria-label="选择笔记配图" onChange={e=>open(scene.key,+e.target.value)}>
          {scene.assets.map((item,j)=><option key={item.index} value={j}>{j+1} · {item.caption}</option>)}
        </select>
        {media&&asset?<ZoomImage src={media} title={asset.caption}/>:<p>当前导出中没有这张图片。</p>}
      </section> :
      scene.lab ? <Experiment lab={scene.lab} onSegment={onSegment} initialCue={seek.cue} initialParameter={seek.parameter} initialView={seek.view}/> :
      scene.key==='@matmul' ? <MatmulLab onSegment={onSegment}/> :
      scene.key==='@bridge' ? <QLab/> :
      scene.key==='@verse' ? <VerseLab onSegment={onSegment}/> :
      renderTool && diagram ? renderTool(diagram) :
      diagram && src ? <FigureStage job={job} diagram={diagram} onSegment={onSegment}
          overview={<ZoomImage src={src} title={diagram.title}/>}/> :
      !diagram ? <Walkthrough job={job} onSegment={onSegment} initialStep={seek.cue}/> : <p>这张图缺少预览文件，可回到笔记查看源码。</p>}
  </div>;
  const controls = <div className="atlas-pager">
    <button aria-label="上一张图解" disabled={!i} onClick={()=>open(items[i-1].key)}><ArrowLeft size={17}/></button>
    <span>{i+1} / {items.length}</span>
    <button aria-label="下一张图解" disabled={i===items.length-1} onClick={()=>open(items[i+1].key)}><ArrowRight size={17}/></button>
  </div>;
  return <section className={enlarged?"atlas expanded":"atlas"} aria-label="图解浏览">
    <div className="atlas-rail">
      <button className="atlas-return" onClick={()=>close()}><ArrowLeft size={16}/> 返回阅读</button>
      <div className="atlas-list">{items.map(s=>
        <button key={s.key} aria-current={s===scene} onClick={()=>{if(s!==scene)open(s.key)}}>
          <SceneIcon scene={s}/><span><b>{s.name}</b><small>{s.title}</small></span>
        </button>)}</div>
    </div>
    <div className="atlas-work" ref={pane}>
      <div className="atlas-header"><h2>{scene.title}</h2>{controls}
        <button type="button" aria-label={enlarged?"退出大图":"放大图解"} title={enlarged?"退出大图":"放大图解"} onClick={()=>enlarge(!enlarged)}>{enlarged?<ZoomOut size={17}/>:<ZoomIn size={17}/>}</button>
      </div>
      <SceneDesk key={job.id+':'+job.revision} items={items} job={job} current={scene} stage={stage} jump={open} onSegment={onSegment}/>
      <div key={scene.key+':'+seek.revision}>{visual}</div>
      <button className="return-chapter" onClick={()=>close(asset?'media-'+asset.index:scene.lab?'lab-'+scene.lab.op:scene.key==='@bpe'?labId(part):scene.key==='@matmul'?'matrix-lab':scene.key==='@bridge'?'bridge-lab':scene.key==='@verse'?'verse-lab':diagram?'figure-'+diagram.id:'walkthrough')}><BookOpen size={16}/> 回到对应章节 <ArrowRight size={15}/></button>
    </div>
  </section>
}
