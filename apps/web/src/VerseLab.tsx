import {useEffect, useState} from 'react';
import {ArrowLeft, ArrowRight, Pause, Play, RotateCcw, Clock3} from 'lucide-react';
import {calculateVerse, values, verse} from './poemAttention';
import './VerseLab.css';
import {Predict} from './Predict';

const stages = ['逐字打分','整行计算','先读四字','换入后四字','统一尺度','核对结果'];
const titles = ['“蒹”要从哪几个字取信息？','八个字各贡献了多少？','只见到“蒹葭苍苍”，先留下什么？','“白露为霜”进来了，旧结果还能用吗？','把两块放到同一把尺上','只存一块，能得到相同的答案吗？'];
const sources = [['s0094','05:28'],['s0127','07:31'],['s0504','26:34'],['s0512','26:55'],['s0386','20:12'],['s0541','28:45']];
const f=(x:number)=>x.toFixed(4);
const pct=(x:number)=> (x*100).toFixed(x<.01?3:1)+'%';
type Calculation=ReturnType<typeof calculateVerse>;

function PoemRow({calc,step,pick,select}:{calc:Calculation;step:number;pick:number;select:(n:number)=>void}) {
  const {left,right,full,scores}=calc;
  const local=step===2?left:step===3?right:full;
  const start=step===3?4:0;
  const show=(i:number)=>i>=start && (step!==2 || i<4);
  const fraction=(i:number)=>local.weights[i-start]/local.sum;
  const labels=['蒹','葭','第一个苍','第二个苍','白','露','为','霜'];
  return <div className="vl-field">
    <div className="vl-query"><span>蒹</span>查询 Q<small>固定第 1 个字</small></div>
    <svg key={step} className="vl-streams" viewBox="0 0 800 56" preserveAspectRatio="none" aria-hidden="true">
      {verse.map((_,i)=>{
        if(!show(i))return null;
        const x=i*100+50;
        const path='M400 0 C400 25 '+x+' 19 '+x+' 56';
        const color=i<4?'#3674c9':'#00897e';
        const width=step===0?2:1+fraction(i)*9;
        return <g key={i}>
          <path d={path} fill="none" stroke={color} opacity={pick===i?1:.38} strokeWidth={width}/>
          <path d={path} className="vl-pulse" fill="none" stroke={color} strokeWidth={pick===i?5:2} style={{animationDelay:i*.11+'s',animationDirection:step===0?'normal':'reverse'}}/>
        </g>
      })}
    </svg>
    <div className="vl-row">{verse.map((char,i)=>
      <button key={i} type="button" className={i<4?'vl-a':'vl-b'} disabled={!show(i)} aria-pressed={pick===i} aria-label={'查看'+labels[i]+'的计算'} onClick={()=>select(i)}>
        <b>{char}</b>
        <span className="vl-score">{show(i)?scores[i]:'—'}</span>
        {step>0 && <><span className="vl-track"><i style={{width:(show(i)?fraction(i)*100:0)+'%'}}/></span>
        <strong>{show(i)?pct(fraction(i)):'—'}</strong></>}
        <small>{show(i)?'V '+values[i]:'·'}</small>
      </button>
    )}</div>
    <div className="vl-groups"><span>前块 A{step===3?' · 已释放分数':''}</span><span>后块 B{step===2?' · 尚未读取':''}</span></div>
    <div className="vl-formula" key={pick+'-'+step}>
      <b>{labels[pick]}</b>
      {step===0 ? <span>Q<sub>蒹</sub> · K<sub>{verse[pick]}</sub> / √d = <strong>{scores[pick]}</strong>　带来的值 V = {values[pick]}</span> :
      <span>e<sup>{scores[pick]} − {local.max}</sup> ÷ {f(local.sum)} ≈ <strong>{pct(fraction(pick))}</strong>　乘以 {values[pick]}，贡献 <strong>{f(fraction(pick)*values[pick])}</strong></span>}
    </div>
    {step===0 && <details className="vl-derive" onToggle={event=>{if(event.currentTarget.open)select(pick)}}><summary>分数 {scores[pick]} 是怎么算出来的？</summary>
      用一组便于手算的二维向量演示点积。设 Q = (√2, √2)，K = ({Math.floor(scores[pick]/2)}, {Math.ceil(scores[pick]/2)})。对应两项相乘后相加，再除以 √2，得到 {Math.floor(scores[pick]/2)} + {Math.ceil(scores[pick]/2)} = {scores[pick]}。这组向量是按分数构造的教学例子，原片没有给出这组 Q、K。
    </details>}
    {step>=2 && <details className="vl-derive" onToggle={event=>{if(event.currentTarget.open)select(pick)}}><summary>展开四项，看看 ℓ 和 u 怎么来</summary>
      <div>每项先取指数 w = exp(分数 − {local.max})。</div>
      <div>ℓ ≈ {local.weights.map(f).join(' + ')} ≈ {f(local.sum)}</div>
      <div>u ≈ {local.weights.map((w,i)=>f(w)+' × '+values[start+i]).join(' + ')} ≈ {f(local.numerator)}</div>
      <div>图上百分比只为观察块内占比，合并时保留的是未归一化的 ℓ 和 u。</div>
    </details>}
  </div>;
}

function Ledger({calc,step}:{calc:Calculation;step:number}) {
  return <div className="vl-ledger">
    <div><span>片上保留</span><span>最高分 m</span><span>指数和 ℓ</span><span>加权和 u</span></div>
    {[calc.left,calc.right].slice(0,step===2?1:2).map((part,i)=>
      <div key={i}><b>{i?'白露为霜':'蒹葭苍苍'}</b><span>{part.max}</span><span>{f(part.sum)}</span><span>{f(part.numerator)}</span></div>
    )}
  </div>
}

function Merge({calc,shift,change}:{calc:Calculation;shift:number;change:(n:number)=>void}) {
  const {left,right,alpha,beta,max,sum,numerator}=calc;
  const ratio=alpha*left.sum/sum;
  return <div className="vl-merge">
    <div className="vl-adjust">
      <label>后四字的分数一起移动 <output>{shift}</output>
        <input aria-label="调整后四字的分数" type="range" min="-10" max="2" value={shift} onChange={e=>change(Number(e.target.value))}/>
      </label>
      <button onClick={()=>change(-6)}>两块同高</button><button onClick={()=>change(0)}>原例</button>
    </div>
    <div className="vl-pair">
      {[left,right].map((block,i)=>{
        const scale=i?beta:alpha;
        return <div key={i} className={i?'vl-b':'vl-a'}>
          <b>{i?'白露为霜':'蒹葭苍苍'}</b>
          <span>最高分 {block.max}　→　统一减 {max}</span>
          <strong>× e<sup>{block.max} − {max}</sup> ≈ {scale.toFixed(6)}</strong>
          <span>指数和　{f(block.sum)} → {f(block.sum*scale)}</span>
          <span>加权和　{f(block.numerator)} → {f(block.numerator*scale)}</span>
        </div>;
      })}
    </div>
    <div className="vl-change">第一个“苍”在前块占 <b>{pct(left.weights[2]/left.sum)}</b>，前块在整行占 <b>{pct(ratio)}</b>。两者相乘，它在整行占 <b>{pct(calc.full.weights[2]/calc.full.sum)}</b>。</div>
    <div className="vl-share"><b>前四字 {pct(ratio)}</b><b>后四字 {pct(1-ratio)}</b></div>
    <div className="vl-split"><i style={{width:ratio*100+'%'}}/></div>
    <div className="vl-formula">两块相加　加权和 {f(numerator)}　÷　指数和 {f(sum)}　≈　<strong>{f(calc.output)}</strong></div>
  </div>;
}

function Comparison({calc}: {calc:Calculation}) {
  return <div className="vl-compare">
    {[['整行一次算完',calc.full.output],['每次只读四个字',calc.output],['省掉尺度换算',calc.unscaled]].map(([name,result],i)=>
      <div key={name} className={i===2?'vl-bad':''}><span>{name}</span><div><i style={{width:Number(result)/12*100+'%'}}/></div><b>{f(Number(result))}</b></div>)}
    <div className="vl-disk">
      <div><b>整行</b><div className="vl-buffer">{verse.map((c,i)=><span key={i}>{c}</span>)}</div><small>示意实现保留整行分数</small></div>
      <div><b>分块</b><div className="vl-buffer">{verse.slice(0,4).map((c,i)=>
        <span key={i}><em>{c}</em><em>{verse[i+4]}</em></span>)}</div><small>复用四格，另存 m、ℓ、u</small></div>
    </div>
    <div className="vl-formula"><b>蒹</b><span>新的第一个分量约为 <strong>{f(calc.output)}</strong>。其余分量用同一组权重，换一列 V 再算。</span></div>
  </div>;
}

export function VerseLab({onSegment}:{onSegment?:(id:string)=>void}) {
  const [step,setStep]=useState(0);
  const [playing,play]=useState(false);
  const [pick,select]=useState(5);
  const [shift,change]=useState(0);
  const calc=calculateVerse(shift);
  const {full,left,right}=calc;
  function jump(n:number) {
    setStep(n);
    select(n===2?2:5);
    if(n===stages.length-1)play(false);
  }
  useEffect(()=>{
    if(!playing || step>=stages.length-1)return;
    const timer=setTimeout(()=>jump(step+1),step===4?10500:7500);
    return ()=>clearTimeout(timer);
  },[playing,step]);
  useEffect(()=>{
    if(!playing || step>=4)return;
    const start=step===3?4:0;
    const count=step>=2?4:8;
    select(start);
    const timer=setInterval(()=>select(i=>Math.min(start+count-1,i+1)),step>=2?1450:850);
    return ()=>clearInterval(timer);
  },[playing,step]);
  const captions=[
    '每个字有一把键 K，供“蒹”的查询 Q 打分。字下方是匹配分数，V 是待取的信息，这里只看它的第一维。点任意字看它的分数。',
    '每个分数减去整行最高分，再取指数、除以指数和，得到蓝绿条上的权重。每个权重乘对应的 V，八项相加约为 '+f(full.output)+'。这是整行计算的对照值。',
    '换成分块算法。第一块里，第一个“苍”分数最高。它占这四字的 '+pct(left.weights[2]/left.sum)+'，只在块内有效。先不做最后的除法，记下三个量，就能丢掉四个分数。',
    '同一行 Q 继续读“白露为霜”。这里的“露”得了 '+right.max+' 分。两块都把各自的最高分换成了 1。'+(left.max===right.max?'现在基准相等，可以直接加。':'如果直接相加，就丢掉了最高分的差距。'),
    '前一块原来每项是 e 的 (分数 − 12) 次方。改用 '+calc.max+' 作基准，每一项都乘同一个系数，所以只需把指数和与加权和一起换算。拖动滑杆，观察两块在整行里的占比。',
    '两种算法都算了八次匹配。分块时，四个分数用完就腾出位置，整张分数表无需写入显存。'+(left.max===right.max?'此时两块最高分相同，换算系数都是 1。':'橙色结果把两块最高分当成一样高，因而算偏了。')
  ];
  return <section className="vl" aria-label="蒹葭苍苍，白露为霜 · 注意力演算" onKeyDown={e=>{
    if(e.target instanceof HTMLInputElement)return;
    if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
    e.preventDefault();play(false);jump(Math.max(0,Math.min(5,step+(e.key==='ArrowLeft'?-1:1))));
  }}>
    <div className="vl-heading"><div><small>蒹葭苍苍，白露为霜　·　{step+1} / 6</small><strong>{titles[step]}</strong></div>
      <button type="button" className="vl-play" onClick={()=>{if(step===5)jump(0);play(!playing)}}>
        {playing?<Pause size={15}/>:<Play size={15}/>}{playing?'暂停':step===5?'重播':'播放'}</button>
    </div>
    <nav aria-label="诗句演算步骤">{stages.map((title,i)=><button key={title} aria-current={step===i?'step':undefined} onClick={()=>{play(false);jump(i)}}>{i+1} {title}</button>)}</nav>
    <div className="vl-body">
      <div className="vl-guide" aria-live="polite">{captions[step]}</div>
      {shift!==0 && step!==4 && <button className="vl-modified" onClick={()=>change(0)}>实验数据 · 后四字偏移 {shift}，点此恢复原例</button>}
      {step<4?<><PoemRow calc={calc} step={step} pick={pick} select={i=>{play(false);select(i)}}/>
        {step>=2 && <Ledger calc={calc} step={step}/>}</>:step===4?
        <Merge calc={calc} shift={shift} change={v=>{play(false);change(v)}}/>:<Comparison calc={calc}/>}
    </div>
    {step===3&&<Predict key={shift} question="两个块的指数和与加权和，能直接相加吗？"
      choices={['直接相加','先统一尺度']} answer={left.max===right.max?0:1}
      why={left.max===right.max?'两边都减去了同一个最大值，两个缩放因子都等于 1。':
        '两个块的基准分别是 '+left.max+' 和 '+right.max+'。先把较小基准下的两项累计量都乘以 exp('+(Math.min(left.max,right.max)-calc.max)+')，再合并。'}/>}
    <div className="vl-controls">
      {onSegment && <button onClick={()=>{play(false);onSegment(sources[step][0])}}><Clock3 size={14}/>原讲解 {sources[step][1]}</button>}
      <button aria-label="重置诗句演算" onClick={()=>{play(false);jump(0);change(0)}}><RotateCcw size={15}/></button>
      <button aria-label="诗句上一步" disabled={!step} onClick={()=>{play(false);jump(step-1)}}><ArrowLeft size={16}/></button>
      <button className="vl-next" onClick={()=>{play(false);jump((step+1)%6)}}>{step===5?'从头看':'下一步'}<ArrowRight size={15}/></button>
    </div>
    <small className="vl-note">教学复算 · 取原片在线 softmax 示例的分数及 V 第一列，按诗句八个位置对齐。单头、无因果遮罩，数值仅用于讲解。显示值经过四舍五入。</small>
  </section>;
}
