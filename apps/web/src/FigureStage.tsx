import {useId, useEffect, useMemo, useState, type ComponentProps} from 'react';
import {ArrowRight, Pause, Play, RotateCcw} from 'lucide-react';
import { parseMindmap, MINDMAP_BRANCH_COLORS, type Branch, } from '../scripts/mindmap-layout.mjs';
import {VisualFigure} from './Visual';

type Props = ComponentProps<typeof VisualFigure>;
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

function MapStage(props:Props) {
  const tree=useMemo(()=>{try{return parseMindmap(props.diagram.source)}catch{return null}},[props.diagram.source]);
  const [focus,setFocus]=useState<Branch|null>(null);
  const [detail,setDetail]=useState(false);
  const [browse,setBrowse]=useState(false);
  if (!tree?.children.length)return <VisualFigure {...props}/>;
  const mid=Math.ceil(tree.children.length/2);
  const showOverview=!focus&&!browse;
  const branches=focus?[focus]:tree.children;
  return <section className="mind-canvas">
    <div className="map-actions">
      <button aria-pressed={!detail&&showOverview} onClick={()=>{setDetail(false);setFocus(null);setBrowse(false)}}>知识全景</button>
      <button aria-pressed={!detail&&browse} onClick={()=>{setDetail(false);setFocus(null);setBrowse(true)}}>分支聚焦</button>
      <button aria-pressed={detail} onClick={()=>{setDetail(true);setFocus(null)}}>逐层探索</button>
      {focus && <button aria-pressed onClick={()=>setFocus(null)}>{focus.label}　×</button>}
    </div>
    {detail?<VisualFigure {...props}/>:<>
      {showOverview && <div className="map-deluxe">{props.overview}</div>}
      <div className={'map-layout'+(focus || mid===branches.length?' isolated':'')}>
        <MapSide all={tree.children} branches={branches.slice(0,mid)} focus={node=>{setBrowse(true);setFocus(focus?null:node)}}/>
        <div className="map-hub"><strong>{tree.label}</strong></div>
        {mid<branches.length && <MapSide all={tree.children} branches={branches.slice(mid)} focus={node=>{setBrowse(true);setFocus(node)}}/>}
      </div>
      {!showOverview && <details className="vf-original"><summary>查看原始导图</summary>{props.overview}</details>}
    </>}
  </section>
}

export function FigureStage(props:Props) {
  if(props.diagram.kind==='mindmap') return <MapStage {...props}/>;
  if(props.job.id==='library-flash' && props.diagram.filename==='GPU分块数据流.mmd')return <MemoryFlow {...props}/>;
  return <VisualFigure {...props}/>;
}
