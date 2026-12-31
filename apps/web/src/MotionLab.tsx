import { useEffect, useState, useId } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { Experiment } from './experiments';
import {RopeLab} from './RopeLab';
export {rotationFrame} from './rope';
import './MotionLab.css';

const form=(n:number)=>String(Number(n.toFixed(4)));
const unit=(x:number)=>Math.min(1,Math.max(0,x));
const ease=(t:number)=>t*t*(3-2*t);
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
export const signature={
  'rope_shift.v1':['RoPE 旋转位置编码','原位置','共同平移','只改间隔'],
  'gated_width.v1':['多一块矩阵，怎样守住预算？','两块投影','加入门控','等参数缩放'],
  'kv_groups.v1':['保留查询头，能少存多少键值？','逐头存储','分组共享','全部共享']
};
export function isMotion(op:Experiment['op']):op is keyof typeof signature{
  return Object.hasOwn(signature,op);
}
type FrameProps={v:number[];t:number;parameter?:number};

function Width({v,t,parameter}:FrameProps){
  const [ratio,set]=useState(Math.min(8,Math.max(1,parameter??v[2])));
  const r=ratio*(1-ease(unit(t-1))/3);
  const total=r*(2+ease(unit(t)));
  return <>
    <div className="ml-legend"><b>普通前馈</b><b>门投影</b><span>面积按权重数绘制 · 忽略偏置</span></div>
    <div className="ml-budget">
      <div>基准 · {form(2*ratio)} d²</div>
      <div className="ml-bars">{[1,2].map(n=><i key={n} style={{width:'33.333333%'}}>W{n}</i>)}</div>
      <div>{Number.isInteger(t)?'当前':'面积插值'} · {form(total)} d²</div>
      <div className="ml-bars">{['升维','降维','门控'].map((s,i)=><i key={s} style={{width:(i===2?ease(unit(t)):1)*r/(3*ratio)*100+'%'}}>{s}</i>)}</div>
      <div className="ml-budget-line">↑ 基准总量</div>
    </div>
    <label className="ml-control">原宽度 {form(ratio)} d<input type="range" min="1" max="8" step="any" value={ratio} onChange={e=>set(Math.round(+e.target.value*4)/4)}/></label>
    <div className="ml-result">{t<1?'为同一输入增添门投影，内容与门值按通道相乘。':t<2?'三块同宽矩阵，预算增加 '+form((total/(ratio*2)-1)*100)+'%。缩窄三块可以抵消增量。':'3 × '+form(r)+' d² ≈ '+form(total)+' d²。中间宽度变成原来的 2/3。'}</div>
    <small>门控输出 = [SiLU(xWɢ) ⊙ xWᵤ] Wᴅ。过渡面积仅作插值；等权重数无法保证等耗时。</small>
  </>;
}
function Groups({v,t,parameter}:FrameProps){
  const [heads,goal]=v;
  const [n,set]=useState(Math.min(16384,Math.max(512,parameter??4096)));
  const [from,to]=t<1?[heads,goal]:[goal,1];
  const phase=ease(t<1?t:t-1);
  const groups=phase===1?to:from;
  const x=(i:number,g:number)=>(Math.floor(i*g/heads)+.5)*600/g+20;
  const width=Math.min(50,470/heads);
  const memory=(g:number)=>2*n*g*128*2/1048576;
  return <>
    <div className="ml-legend"><b>{heads} 个查询头</b><b>{Number.isInteger(t)?groups:from+' → '+to} 组 K / V</b><span>{Number.isInteger(t)?(groups===heads?'MHA':groups===1?'MQA':'GQA')+'　·　每组服务 '+heads/groups+' 个查询头':'共享关系切换中'}</span></div>
    <svg viewBox="0 0 640 220" className="ml-wiring" role="img" aria-label="查询头与共享键值的对应关系">
      {Array.from({length:heads},(_,i)=>{
        const a=x(i,heads),b=lerp(x(i,from),x(i,to),phase);
        return <g key={i}>
          <path d={'M'+a+' 58 C'+a+' 112 '+b+' 108 '+b+' 154'} fill="none" stroke="#80a2bc" strokeWidth="2.3"/>
          <rect x={a-width/2} y="21" width={width} height="37" rx="6" fill="#146c68"/>
          {heads<=12&&<text x={a} y="46" fontSize={heads<=8?20:15} fill="white" textAnchor="middle">Q{i+1}</text>}
          <rect x={b-width/2} y="154" width={width} height="43" rx="6" fill="#fbdebc" stroke="#c77732"/>
        </g>
      })}
      {heads<=12&&Number.isInteger(t)&&Array.from({length:groups},(_,i)=>
        <text key={i} x={x(i*heads/groups,groups)} y="181" fontSize={heads<=8?19:13} fill="#75380c" textAnchor="middle">KV{i+1}</text>)}
    </svg>
    <div className="ml-memory" style={{background:'linear-gradient(90deg,#cd702d '+(lerp(from,to,phase)/heads)*100+'%,#e0e9f3 0)'}}/>
    <label className="ml-control">缓存 {n} 个位置<input type="range" min="512" max="16384" step="512" value={n} onChange={e=>set(+e.target.value)}/></label>
    <div className="ml-result">单层 MHA 为 {form(memory(heads))} MiB。{Number.isInteger(t)?<>当前 <b>{form(memory(groups))} MiB</b>，占基准的 {form(100*groups/heads)}%。</>:'同组的连线向共享位置汇聚，停在刻度上查看容量。'}</div>
    <small>设批量 1、头维 128，每个元素 2 字节。容量 = 2 × 长度 × 键值组数 × 128 × 2 字节。每个查询仍单独计算注意力。</small>
  </>;
}
export function MotionLab({lab,onSegment,initialCue=0,initialParameter,initialView}:{lab:Experiment;onSegment?:(id:string)=>void;initialCue?:number;initialParameter?:number;initialView?:number}){
  const [t,seek]=useState(initialCue),[play,run]=useState(false),[reset,setReset]=useState(0);
  useEffect(()=>{seek(initialCue);run(false)},[initialCue]);
  const uid=useId();
  const [speed,setSpeed]=useState(1);
  const [reduce]=useState(()=>typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(()=>{
    if(!play)return;
    let id=0;
    let start=0;
    const time=t===2?2:Math.floor(t)+(t%1)*.58;
    function draw(now:number){
      if(!start)start=now;
      const next=Math.min(2,time+(now-start)*speed/3600);
      const progress=next%1;
      const position=next===2?2:Math.floor(next)+unit(progress/.58);
      seek(reduce?Math.floor(next):position);
      if(next<2)id=requestAnimationFrame(draw);else run(false);
    }
    id=requestAnimationFrame(draw);
    return ()=>cancelAnimationFrame(id);
  },[play,speed,reduce]);
  if(!isMotion(lab.op))return null;
  const [title,...labels]=signature[lab.op];
  const v=lab.inputs.map(Number);
  const frame={v,t,parameter:reset===0?initialParameter:undefined};
  const move=(x:number)=>{run(false);seek(x)};
  return <section className="motion-lab" aria-labelledby={uid} data-lab={lab.op} data-cue={t.toFixed(6)}>
    <div className="ml-head"><strong id={uid}>{title}</strong>{onSegment&&<button onClick={()=>{run(false);onSegment(lab.source)}}>回看依据 ↗</button>}</div>
    <div className="ml-tabs">{labels.map((label,i)=><button key={label} aria-pressed={Math.floor(t)===i} onClick={()=>move(i)}>0{i+1}　{label}</button>)}</div>
    <div className="ml-board" key={reset}>
      {lab.op==='rope_shift.v1'?<RopeLab {...frame} words={Boolean(lab.words)} initialView={reset?0:initialView} pause={()=>run(false)}/>:lab.op==='gated_width.v1'?<Width {...frame}/>:<Groups {...frame}/>}
    </div>
    <div className="ml-player">
      <button className="ml-play" data-playing={play} onClick={()=>{if(t===2)seek(0);run(!play)}}>{play?<Pause size={15}/>:<Play size={15}/>}{play?'暂停':'演示'}</button>
      <input type="range" aria-label="演算进度" min="0" max="2" step=".01" value={t} onChange={e=>move(+e.target.value)}/>
      <select aria-label="播放速度" value={speed} onChange={e=>{run(false);setSpeed(+e.target.value)}}>{[.5,1,1.5].map(x=><option key={x} value={x}>{x}×</option>)}</select>
      <button aria-label="恢复课堂示例" onClick={()=>{move(0);setReset(reset+1)}}><RotateCcw size={16}/></button>
    </div>
  </section>;
}
