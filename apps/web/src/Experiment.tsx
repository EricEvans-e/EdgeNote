import {useState} from 'react';
import {trial,qUpdate,type Experiment as Exercise} from './experiments';
import {Train} from './BpeLab';
import {MotionLab,isMotion} from './MotionLab';

const fmt=(n:number)=>String(+n.toFixed(5));
const pct=(n:number)=>fmt(n*100)+'%';

function Trials({inputs}:{inputs:number[]}){
  const [p,setP]=useState(inputs[0]),[a,setA]=useState(inputs[1]),[b,setB]=useState(inputs[2]);
  const [guess,answer]=useState('');
  const base=trial(p,a),other=trial(p,b);
  return <>
    <p>固定每次成功的概率，每次独立重试。先看第 1 次，再看第 2 次从剩余失败里挽回了多少。</p>
    <div className="trial-inputs">
      <label>单次成功率 {pct(p)}<input aria-label="单次成功率" type="range" min="0" max="1" step="0.01" value={p} onChange={e=>setP(+e.target.value)}/></label>
      <label>基准 {a} 次<input aria-label="基准次数" type="range" min="1" max={b-1} value={a} onChange={e=>setA(+e.target.value)}/></label>
      <label>对照 {b} 次<input aria-label="对照次数" type="range" min={a+1} max={12} value={b} onChange={e=>setB(+e.target.value)}/></label>
    </div>
    <div className="bp-board">
      <div className="trial-key">蓝色 · 前 {a} 次成功　　绿色 · 新增成功　　灰色 · 仍失败</div>
      {[base,other].map((result,i)=><div className="trial-row" key={i}>
        <b>{i?b:a} 次</b><span>{result.firstWins.map((v,n)=><i key={n} title={'第 '+(n+1)+' 次首次成功：'+pct(v)}
          style={{width:pct(v),background:n<a?'#375aa7':'#0b8979'}}/>)}</span>
        <strong>{pct(result.success)}</strong>
      </div>)}
      <div className="bp-readout">至少一次成功 = 1 − (1 − {fmt(p)})<sup>{b}</sup> = {pct(other.success)}</div>
      <small>第 {b} 次挽回 {pct((1-p)**(b-1))} × {pct(p)} = {pct(other.firstWins[b-1])} 的全部任务。</small>
    </div>
    <div className="bp-why" aria-live="polite">多给 {b-a} 次机会，成功率上升 <b>{fmt(100*(other.success-base.success))} 个百分点</b>。成功即停，平均尝试次数从 {fmt(base.attempts)} 变为 {fmt(other.attempts)}。若多次尝试总犯同一个错误，独立性假设就需要重新检查。</div>
    <div className="bp-controls">能据此认定单次能力提升吗？{['能','不能'].map(v=><button key={v} aria-pressed={guess===v} onClick={()=>answer(v)}>{v}</button>)}
      <button onClick={()=>{setP(inputs[0]);setA(inputs[1]);setB(inputs[2]);answer('')}}>重置</button></div>
    {guess&&<div role="status">{guess==='能'?'再看两条横条的蓝色部分。':'判断正确。'}两组的单次成功率都是 {pct(p)}，改变的是尝试预算。</div>}
  </>;
}

function Update({inputs}:{inputs:number[]}){
  const [old,reward,future]=inputs;
  const [alpha,setA]=useState(inputs[3]),[gamma,setG]=useState(inputs[4]);
  const {target,next}=qUpdate(old,reward,future,alpha,gamma);
  const left=Math.min(old,target),width=Math.abs(old-target);
  const position=(v:number)=>width?5+90*(v-left)/width:50;
  return <>
    <p>先读下一行的最大值，再用学习率决定原格向目标移动多远。</p>
    <div className="trial-inputs">
      <label>学习率 α　{alpha}<input type="range" min="0" max="1" step=".01" value={alpha} onChange={e=>setA(+e.target.value)}/></label>
      <label>折扣 γ　{gamma}<input type="range" min="0" max="1" step=".01" value={gamma} onChange={e=>setG(+e.target.value)}/></label>
      <button onClick={()=>{setA(inputs[3]);setG(inputs[4])}}>恢复原例</button>
    </div>
    <div className="bp-board">
      <strong>目标 = {reward} + {gamma} × {future} = {fmt(target)}</strong>
      <div className="q-line">{[old,target,next].map((n,i)=><i key={i} style={{left:position(n)+'%'}}/>)}</div>
      <div className="bp-flex">蓝 · 原值 {old}　绿 · 目标 {fmt(target)}　橙 · 写回 {fmt(next)}</div>
    </div>
    <div className="bp-why" aria-live="polite">新值 = {old} + {alpha} × ({fmt(target)} − {old}) = {fmt(next)}。{gamma===0?'折扣为零，目标只看这一步的奖励。':'把学习率调到 1，观察写回值与目标的距离。'}</div>
  </>;
}

function Threshold({inputs:[initial,limit]}:{inputs:number[]}){
  const [value,change]=useState(initial);
  const span=Math.max(5,Math.abs(initial-limit));
  const [lo,hi]=[Math.max(0,limit-span),limit+span];
  const ratio=(v:number)=>(v-lo)/(hi-lo)*100+'%';
  const pass=value>=limit;
  return <>
    <p>固定阈值 {limit}，只改变读数。观察等号落在哪一侧。</p>
    <div className="bp-board">
      <div className="gate-scale" style={{'--marker':ratio(limit)} as React.CSSProperties}>
        <span style={{left:ratio(value)}}>{value}</span>
      </div>
      <input type="range" aria-label="当前读数" min={lo} max={hi} value={value} onChange={e=>change(+e.target.value)}/>
      <div className="gate-branch" aria-live="polite">
        <span className={!pass?'lit':''}>读数 &lt; {limit}　·　低于阈值</span>
        <span className={pass?'lit':''}>读数 ≥ {limit}　·　达到阈值</span>
      </div>
    </div>
    <div className="bp-controls">
      {[limit-1,limit,limit+1].filter(n=>n>=0).map(n=><button key={n} aria-pressed={n===value} onClick={()=>change(n)}>{n}</button>)}
      <button onClick={()=>change(initial)}>恢复原例</button>
    </div>
    <div className="bp-why">读数{value===limit?'正好等于阈值，满足 ≥ 条件。':pass?'比阈值高 '+(value-limit)+'，满足条件。':'还差 '+(limit-value)+' 才满足条件。'}</div>
  </>;
}

const questions={'pair_merge.v1':'哪些相邻对可以同时合并？','independent_trials.v1':'增加重试机会，分数能涨多少？','q_update.v1':'一次经历怎样改变估值？','threshold_ge.v1':'刚好达到阈值，走哪条分支？'};
export function Experiment({lab,onSegment,initialCue,initialParameter,initialView}:{lab:Exercise;onSegment?:(id:string)=>void;initialCue?:number;initialParameter?:number;initialView?:number}){
  if(isMotion(lab.op))return <MotionLab lab={lab} onSegment={onSegment} initialCue={initialCue} initialParameter={initialParameter} initialView={initialView}/>;
  const question=questions[lab.op as keyof typeof questions];
  if(!question)return null;
  const View=lab.op==='threshold_ge.v1'?Threshold:lab.op==='independent_trials.v1'?Trials:Update;
  return <section className="bpe-lab" aria-label={lab.name}>
    <div className="bp-flex"><strong>{question}</strong>
      {onSegment&&<button onClick={()=>onSegment(lab.source)}>相关讲解 ↗</button>}</div>
    {lab.op==='pair_merge.v1'?<Train seed={lab.inputs[0]}/>:<View inputs={lab.inputs.map(Number)}/>}
  </section>;
}
