import {useMemo,useState,type RefObject} from 'react';
import {ClipboardList,Download,Search,Trash2} from 'lucide-react';
import type {Job} from './types';
import type {Scene} from './Atlas';
import {formatTime} from './input';
import {storyboard} from './Walkthrough';
import {signature,isMotion} from './MotionLab';
import {ropeViews} from './RopeLab';
import './SceneDesk.css';

type Cut={scene:string;title:string;cue:number;source?:string;node?:string;position?:string;parameter?:number;view?:number};
type Mark=Cut&{category:string;comment:string};
const categories=['原理与证据','状态衔接','数值与单位','布局与可读性','节奏与停顿'];

export function storyIndex(job:Job,items:Scene[]){
  const specs=(job.body_edited??job.manual_edited)?[]:job.note?.diagram_specs??[];
  const byClaim=new Map(job.note?.sections?.flatMap(s=>s.claims.map(c=>[c.claim_id,c] as const)));
  const sources=new Map(job.segments.map(s=>[s.segment_id,s]));
  const index:{cut:Cut;terms:string}[]=[];
  function add(cut:Cut,terms:string){
    const segment=sources.get(cut.source??'');
    index.push({cut,terms:[cut.title,cut.node,cut.source,terms,segment?.text].join(' ').toLowerCase()});
  }
  for(const s of items){
    const spec=specs.find(d=>d.id===s.diagram?.id&&d.id)||specs.find(d=>d.kind===s.diagram?.kind);
    const refs=(s.diagram?.manual_edited?[]:spec?.nodes??[]).flatMap(n=>n.claim_refs??[]);
    const labels=refs.flatMap(id=>{
      const claim=byClaim.get(id);
      return claim?[claim.text,...claim.segment_ids.flatMap(sid=>[sid,sources.get(sid)?.text??''])]:[];
    });
    add({scene:s.key,title:s.name+' · '+s.title,cue:0,source:s.lab?.source},[s.diagram?.source,s.lab?.op,...labels].join(' '));
    s.assets?.forEach((a,i)=>add({scene:s.key,title:'配图 '+(i+1)+' · '+a.caption,cue:i},a.path.split('/').pop()??''));
    if(s.lab&&isMotion(s.lab.op)){
      const [question,...beats]=signature[s.lab.op];
      beats.forEach((beat,i)=>add({scene:s.key,title:s.name+' · '+beat,cue:i,source:s.lab?.source},question));
      if(s.lab.op==='rope_shift.v1')ropeViews.forEach((label,view)=>add({scene:s.key,title:'RoPE · '+label,cue:1,view},question));
    }
    if(s.key!=='@animation')continue;
    storyboard(job).forEach((step,i)=>{
      add({scene:s.key,title:'第 '+(i+1)+' 步 · '+step.title,cue:i,source:step.sourceId,node:step.nodeId},step.explanation);
    });
  }
  return index;
}

function readMarks(key:string):Mark[]{
  try{
    const items=JSON.parse(localStorage.getItem(key)||'[]');
    return Array.isArray(items)?items.filter(m=>m&&typeof m.title==='string'&&typeof m.comment==='string'&&
      typeof m.scene==='string'&&typeof m.category==='string'&&typeof m.position==='string'&&
      Number.isFinite(m.cue)&&m.cue>=0&&Number.isSafeInteger(Math.floor(m.cue))&&
      (m.view===undefined||Number.isInteger(m.view)&&ropeViews[m.view])&&
      (m.parameter===undefined||Number.isFinite(m.parameter))).slice(0,100):[];
  }catch{return []}
}

export function SceneDesk({items,job,current,stage,jump,onSegment}:{
  items:Scene[];job:Job;current:Scene;stage:RefObject<HTMLDivElement|null>;jump:(scene:string,cue:number,parameter?:number,view?:number)=>void;onSegment:(id:string)=>void;
}){
  const key='edgenote:review:1:'+job.id+':'+job.revision;
  const [marks,update]=useState<Mark[]>(()=>readMarks(key));
  const [open,toggle]=useState(false),[query,search]=useState('');
  const [category,choose]=useState(categories[0]),[comment,type]=useState('');
  const [draft,lock]=useState<Cut|null>(null),[persisted,status]=useState(true);
  function save(list:Mark[]){
    update(list);
    try{localStorage.setItem(key,JSON.stringify(list));status(true)}catch{status(false)}
  }
  function go(cut:Cut){
    const scene=items.find(s=>s.key===cut.scene);
    if(scene&&cut.cue>=0&&(!scene.lab||cut.cue<=2)&&(!scene.assets||scene.assets[cut.cue])){
      jump(cut.scene,cut.cue,cut.parameter,cut.view);
      toggle(false);
    }
  }
  function capture(){
    const root=stage.current;
    const step=root?.querySelector<HTMLElement>('[data-step]');
    const motion=root?.querySelector<HTMLElement>('[data-cue]');
    const asset=root?.querySelector<HTMLElement>('[data-asset]');
    const parameter=motion?.querySelector<HTMLInputElement>('.ml-control input')?.valueAsNumber;
    const mode=motion?.querySelector<HTMLElement>('[data-rope-view]')?.dataset.ropeView;
    const view=mode===undefined?undefined:Number(mode);
    const cue=Number(step?.dataset.step??motion?.dataset.cue??asset?.dataset.asset??0);
    const position=step?'第 '+(cue+1)+' 步':motion?'进度 '+Number((cue*50).toFixed(2))+'%':asset?'配图 '+(cue+1):'整图';
    const source=step?.dataset.origin??current.lab?.source;
    root?.querySelector<HTMLButtonElement>('.ml-play[data-playing="true"],.walkthrough-control-primary[aria-label="暂停演示"]')?.click();
    lock({scene:current.key,title:current.assets?.[cue]?.caption??current.title,cue,position:view===undefined?position:ropeViews[view]+' · '+position,source,node:step?.dataset.node,parameter,view});
  }
  function exportMarks(){
    const report=marks.map(m=>{
      const s=job.segments.find(row=>row.segment_id===m.source);
      return {...m,start_ms:s?.start_ms,end_ms:s?.end_ms};
    });
    const url=URL.createObjectURL(new Blob([JSON.stringify({title:job.title,revision:job.revision,marks:report},null,2)],{type:'application/json'}));
    const anchor=document.createElement('a');
    anchor.href=url;anchor.download='EdgeNote-图解复核-r'+job.revision+'.json';anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const library=useMemo(()=>open?storyIndex(job,items):[],[open,job,items]);
  const matches=library.filter(x=>x.terms.includes(query.trim().toLowerCase()));
  return <div className="scene-desk">
    <div className="sd-bar"><button aria-expanded={open} onClick={()=>toggle(!open)}><ClipboardList size={15}/>分镜与复核{marks.length?' · '+marks.length:''}</button>
      {open&&<button onClick={capture}>标记当前画面</button>}
      {open&&marks.length>0&&<button onClick={exportMarks}><Download size={14}/>导出清单</button>}</div>
    {open&&<div className="sd-tools">
      <label><Search size={15}/><input aria-label="搜索本篇图解" placeholder="搜索本篇图解、步骤、来源片段…" type="search" value={query} onChange={e=>search(e.target.value)}/></label>
      <div className="sd-list">{matches.length?matches.map(({cut},i)=>{
        const origin=job.segments.find(s=>s.segment_id===cut.source);
        return <div key={i}><button onClick={()=>go(cut)}>{cut.title}</button>
          {origin&&<button onClick={()=>onSegment(origin.segment_id)}>{formatTime(origin.start_ms)} ↗</button>}</div>
      }):<small>没有匹配项，试试节点名或动作。</small>}</div>
      {draft&&<div className="sd-editor">
        <b>{draft.title}　·　{draft.position}</b>
        <select aria-label="复核类型" value={category} onChange={e=>choose(e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select>
        <textarea aria-label="修改意见" maxLength={500} placeholder="哪个对象的变化难以理解？期望怎样修改？" value={comment} onChange={e=>type(e.target.value)}/>
        <button disabled={!comment.trim()||marks.length>=100} onClick={()=>{save([...marks,{...draft,category,comment:comment.trim()}]);lock(null);type('')}}>保存意见</button>
        <button onClick={()=>{lock(null);type('')}}>取消</button>
      </div>}
      {marks.length>0&&<div className="sd-list">{marks.map((m,i)=><div key={i}>
        <button onClick={()=>go(m)}>{m.title} · {m.position} · {m.category}：{m.comment}</button>
        <button aria-label={'移除意见 '+(i+1)} onClick={()=>save(marks.filter((_,j)=>i!==j))}><Trash2 size={14}/></button></div>)}</div>}
      <small>{!persisted?'仅本次打开有效，请导出清单。':'复核意见按笔记修订保存在当前浏览器。'} 可回到分步位置、动效进度及配图。整图标记请在意见里注明对象。</small>
    </div>}
  </div>;
}
