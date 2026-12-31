import { useState, useEffect } from 'react';
import { ArrowRight, Pause, Play, RotateCcw } from 'lucide-react';
import type { Job } from './types';
import './QLab.css';
import {qUpdate} from './experiments';
import {Predict} from './Predict';

export function hasBridge(job: Job) {
  return job.status==='ready' && job.read_only && job.source?.bvid==='BV1buxDzzE9P' &&
    ((job.markdown.includes('(一次更新.svg)') && job.markdown.includes('1 + 0.5 × 3.2')) ||
     job.markdown.includes('只走了一次，为什么写回 2.6'));
}
const steps=['选原格','走一次','查下一行','算目标','改原格'];
const fmt=(v:number)=>String(+v.toFixed(4)).replace('-', '−');
const paths=['成功过桥','打滑返回','到岸即终止'];

export function bridgeUpdate(path:number,alpha:number,gamma:number) {
  const reward=path===1?-1:1, max=[4,2,0][path];
  const {target,next}=qUpdate(1,reward,max,alpha,gamma),delta=target-1;
  const expected=.75*(1+gamma*4)+.25*(-1+gamma*2);
  return {reward,max,target,delta,next,expected};
}

export function QLab(){
  const [step,go]=useState(0),[playing,play]=useState(false);
  const [path,choose]=useState(0),[alpha,setA]=useState(.5),[gamma,setG]=useState(.8);
  const {reward,max,target,delta,next,expected}=bridgeUpdate(path,alpha,gamma);
  const moved=step>0&&path!==1;
  const dest=['S₂','S₁','终点'][path];
  const explain=[
    '桥头原本更看好绕行（2 > 1）。这次探索选中过桥，记住稍后要改的橙色格子。',
    ['抵达对岸，得到 +1。现在要估计从对岸继续走的价值。','打滑后仍在桥头，得到 −1。下一步仍可以选择绕行。','假设改成抵达就结束。奖励仍然是 +1，之后再没有动作。'][path],
    path===2?'终止后不再查表。即使对岸那一行写着 4，也不能把它加进来。':'查 '+dest+' 这一行，最大值是 '+max+'。这次读绿色格子，更新时仍写橙色格子。',
    '目标是 '+fmt(target)+'，比旧估值 1 '+(delta>0?'高 '+fmt(delta):delta<0?'低 '+fmt(-delta):'不多不少')+'。这段差距叫作 TD 误差。',
    '桥头的过桥估值从 1 变为 '+fmt(next)+'。再到桥头时，'+(Math.abs(next-2)<1e-8?'两个动作现在并列。':next>2?'按表会改选过桥。':'按表仍会选择绕行。')
  ];
  useEffect(()=>{
    if(!playing)return;
    const timer=setTimeout(()=>{if(step>=3)play(false);go(Math.min(step+1,4))},3600);
    return ()=>clearTimeout(timer);
  },[step,playing]);
  const jump=(n:number)=>{play(false);go(n)};
  return <section className="ql" aria-label="过桥实验">
    <div className="ql-head"><div><small>教学实验　/　单次更新</small><strong>读落点那一行，改出发时的格子</strong></div>
      <button onClick={()=>{if(step===4)go(0);play(!playing)}}>{playing?<Pause size={15}/>:<Play size={15}/>}{playing?'暂停':'播放'}</button></div>
    <div className="ql-paths">{paths.map((label,i)=><button key={i} aria-pressed={path===i} onClick={()=>{choose(i);jump(1)}}>{label}</button>)}</div>
    <div className="ql-board">
      <div>
        <svg viewBox="0 0 414 208" aria-label="小桥连接桥头和对岸，圆点表示智能体的位置" role="img">
          <rect width="414" height="208" rx="16" fill="#e5f3e9"/>
          <path d="M143 0C200 91 95 101 142 208H262C214 116 335 84 269 0" fill="#b5def6"/>
          {[23,42,144,165].map((y,i)=><path key={i} d={'M'+(i<2?186:151)+' '+y+'q10 -6 20 0t20 0t20 0'} stroke="#f4fcff" strokeWidth="3" fill="none"/>)}
          <path d="M36 92H381" stroke="#fff" strokeWidth="37" strokeLinecap="round"/>
          <path d="M54 95 Q-4 185 109 185 H295 Q410 185 358 95" fill="none" stroke="#87ada5" strokeWidth="3" strokeDasharray="8 6"/>
          <rect x="131" y="65" width="152" height="54" rx="8" fill="#9a653b"/>
          {Array.from({length:10},(_,i)=><rect key={i} x={135+14.5*i} y="69" width="13" height="46" fill="#ffce91" rx="2"/>)}
          <g fill="#233958" textAnchor="middle" fontSize="16" fontWeight="650"><text x="62" y="46">S₁ 桥头</text><text x="350" y="46">S₂ 对岸</text><text x="207" y="193" stroke="#e5f3e9" strokeWidth="9" paintOrder="stroke">A₂ 绕行</text></g>
          <g style={{transform:'translateX('+(moved?350:62)+'px)'}} className={'ql-dot'+(path===1&&step===1?' slip':'')}>
            <circle cy="92" r="19" fill="#1c3969" stroke="#fff" strokeWidth="4"/><circle cy="92" r="6" fill="white"/>
          </g>
          <rect x="150" y="118" width="114" height="29" rx="14" fill="#203964"/>
          <text x="207" y="138" textAnchor="middle" fontWeight="600" fontSize="15" fill="white">{step===0?'A₁ 过桥':dest+'　'+(reward===1?'+1':'−1')}</text>
        </svg>
        <div className="ql-note">蓝点代表智能体。切换情形时从同一张旧表出发。</div>
      </div>
      <div className="ql-table">
        <span>Q 表</span><span>A₁ 近路</span><span>A₂ 绕行</span>
        <b>S₁ 桥头</b><strong className="ql-write">{step===4?'1 → '+fmt(next):'1'}</strong><strong className={step>=2&&path===1?'ql-read':''}>2</strong>
        <b>S₂ 对岸</b><strong className={step>=2&&path===0?'ql-read':''}>4</strong><strong>3</strong>
        <small>橙色写回　·　绿色取值</small>
      </div>
    </div>
    <div className="ql-steps">{steps.map((s,i)=><button aria-current={i===step?'step':undefined} key={s} onClick={()=>jump(i)}>{i+1} {s}</button>)}</div>
    <div className="ql-sum" aria-live="polite"><b>{[
      'Q(S₁, A₁) = 1',
      '观察到 (S₁, A₁, '+fmt(reward)+', '+dest+')',
      ['max(4, 3) = 4','max(1, 2) = 2','未来项 = 0'][path],
      '目标 = '+fmt(reward)+' + '+fmt(gamma)+' × '+max+' = '+fmt(target),
      '新值 = 1 + '+fmt(alpha)+' × ('+fmt(target)+' − 1) = '+fmt(next)
    ][step]}</b>{explain[step]}</div>
    {step===1&&<Predict key={path} question="这次经历要写回哪一格？" choices={['桥头 · 过桥','对岸 · 近路','桥头 · 绕行']} answer={0}
      why={'更新的是出发时所选的动作。'+(path===2?'终点只影响目标中的未来项。':'落点 '+dest+' 的最大值只用来计算目标。')}/>}
    <div className="ql-settings">
      <label>学习率 α　{fmt(alpha)}<input type="range" min=".05" max="1" step=".05" value={alpha} onChange={e=>{jump(4);setA(+e.target.value)}}/></label>
      <label>折扣 γ　{fmt(gamma)}<input type="range" min="0" max=".95" step=".05" value={gamma} onChange={e=>{jump(4);setG(+e.target.value)}}/></label>
      <button onClick={()=>{jump(0);choose(0);setA(.5);setG(.8)}} aria-label="恢复原例"><RotateCcw size={15}/>重置</button>
      <button onClick={()=>jump((step+1)%5)}>{step===4?'重看':'下一步'}<ArrowRight size={15}/></button>
    </div>
    <div className="ql-note">{path===2?'终止对照改变了任务规则，原来的期望目标不再适用。':'过桥成功率为 75% 时，两种落点的期望目标是 '+fmt(expected)+'。这次采样只用实际落点。'}</div>
  </section>;
}
