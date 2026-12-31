import {useId, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps} from 'react';
import {ArrowRight, Pause, Play, RotateCcw} from 'lucide-react';
import { parseMindmap, MINDMAP_BRANCH_COLORS, type Branch, } from '../scripts/mindmap-layout.mjs';
import {VisualFigure} from './Visual';

type Props = ComponentProps<typeof VisualFigure> & {
  destination?:(refs:string[])=>{heading?:string;id?:string;lab?:string};
};
const scan = [
  ['固定 Q 行','从显存中取一组查询行，在片上复用。同一组查询行要依次读完所有键值块。'],
  ['读入 K、V','只装入当前需要的键和值。其余块留在显存，等待后续迭代。'],
  ['计算分数','Q 块与当前 K 块相乘，得到临时分数 S。它只占整个分数矩阵的一小部分。'],
  ['更新状态','结合当前分数与 V 更新最大值 m、分母 ℓ 和加权和 u。临时分数用完即可释放。'],
  ['继续扫描','固定 Q，换入下一对 K、V 块。保留的行统计量和新块在相同基准下合并。'],
  ['写回 O','处理完所有键值块，将每行的 u 除以 ℓ，写回这一组查询行的结果。']
];

function MemoryFlow({overview}:Props){
  const [step,setStep]=useState(0);
  const [playing,play]=useState(false);
  const uid=useId().replace(/:/g,'');
  useEffect(()=>{
    if(!playing)return;
    const id=setTimeout(()=>{if(step===scan.length-1)play(false);else setStep(step+1);},3000);
    return ()=>clearTimeout(id);
  },[step,playing]);
  const arrows = [
    ['M109 143 V221',0],['M294 143 V221',1],['M479 143 V221',1],
    ['M183 264 H217',2],['M368 264 H402',3],['M553 264 H587',5],['M664 222 V144',5]
  ] as const;
  const stage=[0,1,1,2,2,3][step];
  return <section className="mem" aria-label="GPU 分块计算示意">
    <div className="mem-top"><strong>显存与片上计算</strong><small>教学概念示意</small>
      <button aria-label="重置数据流" onClick={()=>{setStep(0);play(false)}}><RotateCcw size={15}/></button>
      <button aria-label={playing?'暂停数据流':'播放数据流'} onClick={()=>{if(!playing&&step===5)setStep(0);play(!playing)}}>{playing?<Pause size={15}/>:<Play size={15}/>}</button></div>
    <div className="mem-stage">
      <svg viewBox="0 0 774 384" role="img" aria-label="高带宽显存存放 Q K V，片上分块计算并更新行状态，结果写回 O">
        <defs>{['#9aa9cb','#5243d8'].map((c,i)=><marker key={c} id={uid+'tip'+i} markerWidth="6" markerHeight="6" refX="5.5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill={c}/></marker>)}</defs>
        <rect x="6" y="8" width="762" height="144" rx="16" fill="#eff2fc"/>
        <rect x="6" y="186" width="762" height="190" rx="16" fill="#f2f1ff"/>
        <g fontWeight="600" fontSize="16" fill="#394673">
          <text x="27" y="34">HBM · 高带宽显存</text>
          <text x="27" y="211">SM</text><text x="140" y="211">片上工作区</text>
        </g>
        {['查询 Q','键 K','值 V','输出 O'].map((name,i)=>{
          const active=i===0?step===0:i===3?step===5:step===1||step===4;
          const row=i===0||i===3?2:step>=4?4:0;
          return <g transform={'translate('+(38+185*i)+' 44)'} key={name}>
            <rect width="142" height="94" rx="9" fill="white" stroke={active?'#6257e9':'#dbe1f6'} strokeWidth={active?2:1}/>
            <text x="71" y="22" textAnchor="middle" fontWeight="600" fontSize="15" fill="#26355c">{name}</text>
            {Array.from({length:48},(_,n)=>{
              const selected = Math.floor(n/8)>=row && Math.floor(n/8)<row+2;
              const visible = i===3?step===5:i===0?true:step>=1 && step<5;
              return <rect key={n} x={12+n%8*15} y={31+Math.floor(n/8)*9} width="13" height="7" rx="1.5" fill={visible&&selected?['#5447db','#3487de','#f18c47','#1e978d'][i]:'#e1e6f6'}/>;
            })}
          </g>;
        })}
        {arrows.map(([d,k],i)=>{
          const live=k===step || (step===4&&[1,2,3].includes(k));
          return <path key={d} d={d} fill="none" stroke={live?'#5243d8':'#9aa9cb'} strokeWidth={live?3:2} className={live?'mem-active':''} markerEnd={'url(#'+uid+'tip'+Number(live)+')'}/>;
        })}
        {['当前 Q 块','分数 S','行统计量','归一化'].map((title,i)=><g transform={'translate('+(36+185*i)+' 225)'} key={title}>
          <rect width="146" height="81" rx="10" fill={stage===i?'#4239bf':'white'} stroke={stage===i?'#4239bf':'#d5d5f2'}/>
          <g textAnchor="middle" fill={stage===i?'white':'#283560'}><text x="73" y="30" fontSize="16" fontWeight="600">{title}</text><text x="73" y="57" fontSize="16">{['固定查询行','QKᵀ / √d','m　ℓ　u','O = u / ℓ'][i]}</text></g>
        </g>)}
        <path d="M479 311 V340 Q479 350 469 350 H304 Q294 350 294 340 V311" stroke={step===4?'#5243d8':'#9aa9cb'} className={step===4?'mem-active':''} fill="none" strokeWidth="2" markerEnd={'url(#'+uid+'tip'+Number(step===4)+')'}/>
        <rect x="316" y="336" width="140" height="25" fill="#f2f1ff"/>
        <text x="386" y="355" fontSize="15" fill="#4438be" textAnchor="middle">下一组 K、V</text>
      </svg>
    </div>
    <div className="mem-seek">{scan.map(([label],i)=><button key={i} aria-pressed={step===i} onClick={()=>{play(false);setStep(i)}}>{i+1}　{label}</button>)}</div>
    <div className="mem-caption" aria-live="polite"><b>{scan[step][0]}</b>　{scan[step][1]}</div>
    <details className="vf-original"><summary>查看完整结构图</summary>{overview}</details>
  </section>
}

function MapSide({branches,all,focus}:{branches:Branch[];all:Branch[];focus:(branch:Branch)=>void}) {
  return <div className="map-side">{branches.map(node=>
    <button key={node.id} className="limb" style={{"--tone":MINDMAP_BRANCH_COLORS[all.indexOf(node)%MINDMAP_BRANCH_COLORS.length]} as React.CSSProperties} onClick={()=>focus(node)} aria-label={'展开 '+node.label}>
      <b>{String(all.indexOf(node)+1).padStart(2,'0')}　{node.label}<ArrowRight size={13}/></b>
      {node.children.map(c=><span key={c.id}>{c.label}{c.children.length>0 && <small> +{c.children.length}</small>}</span>)}
    </button>
  )}</div>
}

function BranchCanvas({tree,focus}:{tree:Branch;focus:(node:Branch)=>void}){
  const host=useRef<HTMLDivElement>(null);
  const [context,...topic]=tree.label.split(/\s+·\s+/);
  const [links,draw]=useState<{d:string;color:string;x:number;y:number}[]>([]);
  const mid=Math.ceil(tree.children.length/2);
  useLayoutEffect(()=>{
    const board=host.current!;
    const hub=board.querySelector('.map-hub strong')!;
    const limbs=Array.from(board.querySelectorAll<HTMLElement>('.limb'));
    function measure(){
      const box=board.getBoundingClientRect(),center=hub.getBoundingClientRect();
      if(box.width<651){draw([]);return}
      draw(limbs.map((limb,i)=>{
        const p=limb.getBoundingClientRect();
        const x=(i<mid?p.right:p.left)-box.left,y=p.top+p.height/2-box.top;
        const cx=center.left+center.width/2-box.left,cy=center.top+center.height/2-box.top;
        const bend=x+(cx-x)*.46;
        return {d:'M'+cx+' '+cy+' C'+bend+' '+cy+' '+bend+' '+y+' '+x+' '+y,x,y,color:limb.style.getPropertyValue('--tone')};
      }));
    }
    const watcher=new ResizeObserver(measure);
    [board,hub,...limbs].forEach(el=>watcher.observe(el));
    measure();
    return ()=>watcher.disconnect();
  },[tree]);
  return <div ref={host} className={'map-layout'+(mid===tree.children.length?' isolated':'')}>
    <svg className="map-wires" aria-hidden="true">{links.map(({d,color,x,y},i)=>
      <g key={i}><path d={d} fill="none" stroke={color} strokeWidth="2" opacity=".7"/><circle cx={x} cy={y} r="4" fill={color}/></g>)}</svg>
    <MapSide all={tree.children} branches={tree.children.slice(0,mid)} focus={focus}/>
    <div className="map-hub"><strong>{topic.length?<><span>{context}</span>{topic.join(' · ')}</>:tree.label}</strong></div>
    {mid<tree.children.length&&<MapSide all={tree.children} branches={tree.children.slice(mid)} focus={focus}/>}
  </div>;
}

function MapStage(props:Props) {
  const tree=useMemo(()=>{try{return parseMindmap(props.diagram.source)}catch{return null}},[props.diagram.source]);
  const [focus,setFocus]=useState<Branch|null>(null);
  const [detail,setDetail]=useState(false);
  const [poster,setPoster]=useState(false);
  if (!tree?.children.length)return <VisualFigure {...props}/>;
  const spec=props.diagram.manual_edited||(props.job.body_edited??props.job.manual_edited)?undefined:
    props.job.note?.diagram_specs?.find(s=>s.kind==='mindmap');
  const branchDetail=(node:Branch)=>{
    const refs=spec?.nodes.find(n=>n.id===node.id||n.label===node.label)?.claim_refs??[];
    const destination=props.destination?.(refs);
    const parent=props.destination?.(spec?.nodes.find(n=>n.id===focus?.id)?.claim_refs??[]);
    const duplicate=node.id!==focus?.id&&parent?.id===destination?.id;
    const claim=props.job.note?.sections?.flatMap(s=>s.claims).find(c=>refs.includes(c.claim_id));
    const source=claim?.segment_ids.find(id=>props.job.segments.some(s=>s.segment_id===id));
    return <div className="map-stop" key={node.id}>
      <strong>{node.label}</strong>
      {claim&&claim.text!==node.label&&<span>{claim.text}</span>}
      {node.children.map(c=><span key={c.id}>{c.label}</span>)}
      <div>
        {!duplicate&&destination?.id&&<a href={'#'+destination.id}>读正文 · {destination.heading} ↘</a>}
        {!duplicate&&destination?.lab&&<a href={'#'+destination.lab}>进入实验 ↘</a>}
        {source&&props.onSegment&&<button onClick={()=>props.onSegment?.(source)}>查看出处 ↗</button>}
      </div>
    </div>
  };
  return <section className="mind-canvas">
    <div className="map-actions">
      <button aria-pressed={!detail&&!poster&&!focus} onClick={()=>{setDetail(false);setFocus(null);setPoster(false)}}>知识全景</button>
      <button aria-pressed={detail} onClick={()=>{setDetail(true);setFocus(null);setPoster(false)}}>逐层探索</button>
      <button aria-pressed={poster} onClick={()=>{setDetail(false);setFocus(null);setPoster(true)}}>原始导图</button>
      {focus&&<button aria-pressed onClick={()=>setFocus(null)}>{focus.label}　×</button>}
    </div>
    {detail?<VisualFigure {...props}/>:poster?<div className="map-deluxe">{props.overview}</div>:focus?
      <div className="map-zoom">
        <div className="map-actions">{tree.children.map((branch,i)=><button key={branch.id} aria-pressed={branch===focus} onClick={()=>setFocus(branch)}>{i+1} · {branch.label}</button>)}</div>
        {branchDetail({...focus,children:[]})}
        {focus.children.map(branchDetail)}
      </div>:
      <BranchCanvas tree={tree} focus={setFocus}/>}
  </section>
}

export function FigureStage(props:Props) {
  if(props.diagram.kind==='mindmap') return <MapStage {...props}/>;
  if(props.job.id==='library-flash' && props.diagram.filename==='GPU分块数据流.mmd')return <MemoryFlow {...props}/>;
  return <VisualFigure {...props}/>;
}
