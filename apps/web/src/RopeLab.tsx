import {useState} from 'react';
import {attentionRow,baseKey,baseQuery,headScore,radians,rotationFrame,type Pair} from './rope';
import './RopeLab.css';

type Frame=ReturnType<typeof rotationFrame>;
const num=(x:number,digits=4)=>String(+x.toFixed(digits)).replace('-', '−');
const vec=(v:Pair)=>'('+v.map(x=>num(x)).join(', ')+')';
const term=(x:number)=>x<-.00005?'('+num(x)+')':num(x);
export const ropeViews=['双词平移','坐标旋转','多频配对','注意力权重'];
const questions=[
  '两个词一起后移，打分会变吗？',
  '位置编号怎样变成新的坐标？',
  '把一个 8 维注意力头拆开，会看到什么？',
  '同一对词的点积没变，权重为什么变了？',
];

function Dial({ka,qa,label}:{ka:number;qa:number;label:string}){
  const lines=[{angle:ka,color:'#00776e',key:'K'},{angle:qa,color:'#bb4f20',key:'Q'}];
  const end=(qa-ka)%360;
  const gap=end>180?end-360:end;
  const rad=gap*Math.PI/180;
  const close=Math.abs(gap)<13;
  return <svg viewBox="-125 -125 250 250" role="img" aria-label={label}>
    <circle r="95" fill="#fff" stroke="#c5d6df"/>
    <circle r="61" fill="none" stroke="#d8e5ec" strokeDasharray="2 4"/>
    {Array.from({length:24},(_,i)=><path key={i} d={'M0 -95V'+(i%2===0?'-86':'-91')} stroke="#a4bac9" transform={'rotate('+i*15+')'}/>)}
    <path stroke="#d2dfe9" d="M-95 0H95 M0 -95V95"/>
    <path transform={'rotate('+(-ka)+')'} fill="#c9dff7" stroke="#6088af" strokeWidth="1.5"
      d={'M0 0 H42 A42 42 0 0 '+(gap>0?0:1)+' '+42*Math.cos(rad)+' '+(-42*Math.sin(rad))+' Z'}/>
    {lines.map(({angle,color,key},i)=>{
      const a=(angle+(close?(i?8:-8)*(gap>=0?1:-1):0))*Math.PI/180;
      return <g key={key}>
        <g transform={'rotate('+(-angle)+')'}><path d="M0 0H84" stroke={color} strokeWidth="4" strokeLinecap="round"/>
          <path fill={color} d="M91 0L77 -6V6Z"/></g>
        <text x={108*Math.cos(a)} y={-108*Math.sin(a)+6} textAnchor="middle" fontSize="19" fontWeight="700" fill={color}>{key}</text>
      </g>
    })}
    <circle r="5" fill="#183957"/>
  </svg>;
}

function PairScene({a,b,words,t}:{a:Frame;b:Frame;words:boolean;t:number}){
  const offset= b.key/2;
  const gap=Math.max(0,b.query-b.key-1);
  return <>
    <div className="rp-lead">{t===0?'先看左边的起点。选择「共同平移」，看右边两根箭头一起转。':t<=1?'对照两边蓝色扇形：两根箭头都转了，夹角保持原值。':'现在只把 Q 往后挪一格，K 保持原位。比较两边的夹角和点积。'}</div>
    {words&&<div className="rp-tape" aria-label="词元位置">
      {['of','course','we','空位','know'].map((text,i)=>{
        const pos=[0,1,b.key,3,b.query][i];
        return <span key={text} className={i===2?'key':i===4?'query':''}
          style={{left:pos*20+'%',opacity:i<2?Math.max(0,offset*4-3):i===3?Math.max(0,gap*3-2):1}}>{text}</span>
      })}
      <span style={{left:'40%',opacity:Math.max(0,1-offset*4)}}>that</span>
      {[0,1,2,3,4].map(i=><i key={i}>{i}</i>)}
    </div>}
    <div className="ml-pair">
      {[a,b].map((f,i)=><div key={i}>
        <strong>{i?'当前':'基准'}　K {num(f.key,2)} · Q {num(f.query,2)}</strong>
        <Dial {...f} label={i?'旋转后的键和查询':'原位置的键和查询'}/>
        <div>夹角 {num(Math.acos(Math.min(1,Math.max(-1,f.dot)))*180/Math.PI,2)}°</div>
        <div>点积　<b>{f.dot.toFixed(4)}</b></div>
      </div>)}
    </div>
  </>;
}

function Coordinates({b,angle}:{b:Frame;angle:number}){
  return <>
    <div className="rp-lead">先看灰色虚线的初始方向，再看实线的落点。水平、竖直两条虚线把落点投回 x、y 轴。</div>
    <div className="rp-plane-grid">{[baseKey,baseQuery].map((start,i)=>{
      const position=i?b.query:b.key;
      const end=i?b.q:b.k;
      const fill=i?'#b34a1f':'#007469';
      const [x,y]=end.map((value,j)=>value*(j?-74:74));
      const phase=position*angle;
      const c=Math.cos(radians(phase)),s=Math.sin(radians(phase));
      return <div className="rp-plane" key={i} style={{'--role-color':fill} as React.CSSProperties}>
        <strong>{i?'Q':'K'}　{num(position,2)} × {angle}° = {num(phase,2)}°</strong>
        <svg viewBox="-104 -100 208 200" role="img" aria-label={(i?'查询':'键')+'向量从 '+vec(start)+' 旋转到 '+vec(end)}>
          <circle r="74" stroke="#ccdbe7" fill="white"/>
          <path d="M-90 0H90M0 -88V88" stroke="#a9bdd0" fill="none"/>
          <text x="90" y="-6" fontSize="13" fill="#64768b">x</text><text x="5" y="-84" fontSize="13" fill="#64768b">y</text>
          <path d={'M0 0L'+start[0]*74+' '+(-start[1]*74)} stroke="#8293ae" strokeWidth="3" strokeDasharray="4 4"/>
          <path d={'M'+x+' 0V'+y+'H0'} fill="none" stroke={fill} strokeDasharray="3 3" strokeWidth="1.5"/>
          <path d={'M0 0L'+x+' '+y} stroke={fill} strokeWidth="3"/>
          <circle cx={x} cy={y} fill={fill} r="5"/><circle cx="0" cy="0" fill="#163853" r="3"/>
        </svg>
        <div className="rp-equation"><span className="rp-matrix">{[c,-s,s,c].map((value,j)=><i key={j}>{num(value,3)}</i>)}</span>
          <b>×</b><span className="rp-vector">{start.map((value,j)=><i key={j}>{num(value,3)}</i>)}</span>
          <b>=</b><span className="rp-vector rp-output">{end.map((value,j)=><i key={j}>{num(value,3)}</i>)}</span>
        </div>
      </div>
    })}</div>
    <div className="rp-equation-caption">旋转矩阵 × 原始坐标 = 新坐标　·　第一行算 x′，第二行算 y′</div>
    <div className="rp-sum"><b>Q′ · K′</b> = {term(b.q[0])} × {term(b.k[0])} + {term(b.q[1])} × {term(b.k[1])} ≈ <b>{num(b.dot)}</b></div>
  </>;
}

function Frequencies({b,span,setSpan}:{b:Frame;span:number;setSpan:(n:number)=>void}){
  const frame=headScore(b.key,b.query+span);
  return <>
    <div className="rp-lead">把 Q、K 各自的 8 个数按相邻两维分成 4 对。每对初始方向相同，只让转速不同。试着把两词拉远。</div>
    <div className="rp-planes">
      {frame.pairs.map((f,i)=><div key={i}>
        <div className="rp-dims"><span>维 {2*i+1}</span><span>维 {2*i+2}</span></div>
        <div className="rp-speed">{f.omega} rad / 格</div>
        <Dial {...f} label={'第 '+(i+1)+' 对坐标的旋转'}/>
        <span>点积 <b>{num(f.dot)}</b></span>
      </div>)}
    </div>
    <label className="ml-control">额外拉开 {span} 格<input aria-label="额外拉开距离" type="range" min={0} max={1024} value={span} onChange={e=>setSpan(+e.target.value)}/></label>
    <div className="rp-distances">{[0,8,64,512].map(n=><button key={n} aria-pressed={span===n} onClick={()=>setSpan(n)}>+{n} 格</button>)}</div>
    <div className="rp-sum">四对相加：{frame.pairs.map(p=>term(p.dot)).join(' + ')} ≈ <b>{num(frame.dot)}</b></div>
    <div className="ml-result">相距 {num(b.query+span-b.key,2)} 格。整头打分 = {num(frame.dot)} / √8 ≈ <b>{num(frame.logit)}</b>。相同距离下，快指针已绕过整圈时，慢指针可能只移动了一小段。</div>
    <small>此处单独设头维 d = 8、频率基数 Θ = 10000。第 r 对每格转 Θ<sup>−2r/d</sup> 弧度，r 从 0 开始。四个平面分别转动，坐标对之间互不混合。</small>
  </>;
}

function Weights({dot,words}:{dot:number;words:boolean}){
  const rows=[attentionRow(dot,false),attentionRow(dot,true)];
  const names=words?['we','know','of','course']:['目标键','自身键','新增 A','新增 B'];
  return <>
    <div className="rp-lead">固定当前的 Q′ 和 K′，给同一行再加入两个打分为 0 的可见键。绿色项的分子一样，分母会增加多少？</div>
    <div className="rp-sum">目标打分 = {num(dot)} / √2 ≈ <b>{num(rows[0].logits[0])}</b>　→　指数权重 eˢ ≈ <b>{num(rows[0].exp[0])}</b></div>
    <div className="rp-soft">{rows.map((row,i)=><div key={i}>
      <div className="rp-head"><strong>{i?'加入两个键':'两个可见键'}</strong><b>{names[0]} 占 {num(100*row.weights[0],2)}%</b></div>
      <div className="rp-band">{row.weights.map((w,j)=><span key={j} style={{width:w*100+'%'}}>{names[j]}</span>)}</div>
      <div className="rp-quotient">{num(row.exp[0])} ÷ ({row.exp.map(x=>num(x)).join(' + ')}) ≈ {num(row.weights[0])}</div>
    </div>)}</div>
    <div className="rp-row">
      {names.map((name,i)=><div key={i}><b>{name}</b><span>V = {rows[1].values[i]}</span><span>× {num(rows[1].weights[i],3)}</span><strong>{num(rows[1].contributions[i],3)}</strong></div>)}
    </div>
    <div className="ml-result">把各项对 V 的贡献加起来，输出分量从 <b>{num(rows[0].output)}</b> 变成 <b>{num(rows[1].output)}</b>。新增两项各贡献 e⁰ = 1，分母共增加 2。</div>
    <small>教学设定：自身键和查询相同，点积为 1。新增两项打分为 0，V 取上图数值。比较的是候选集合，省略其他位置。因果遮罩会排除查询之后的词元。</small>
  </>;
}

export function RopeLab({v,t,parameter,words,initialView=0,pause}:{
  v:number[];t:number;parameter?:number;words:boolean;initialView?:number;pause:()=>void
}){
  const [view,select]=useState(ropeViews[initialView]?initialView:0);
  const [angle,turn]=useState(view===2?30:Math.min(60,Math.max(5,parameter??30)));
  const [span,setSpan]=useState(view===2?Math.min(1024,Math.max(0,parameter??0)):0);
  const a=rotationFrame(v,0,angle),b=rotationFrame(v,t,angle);
  const delta=b.query-b.key;
  const change=(i:number)=>{pause();select(i)};
  return <div className="rope-stage" data-rope-view={view}>
    <div className="rp-views" role="group" aria-label="RoPE 原理视图">
      {ropeViews.map((name,i)=><button key={name} aria-pressed={view===i} onClick={()=>change(i)}>{name}</button>)}
    </div>
    <strong className="rp-question">{questions[view]}</strong>
    <div className="ml-legend"><b>K · {words?'we':'键'}</b><b>Q · {words?'know':'查询'}</b><span>{view===2?'四对坐标 · 多种转速':'二维单位向量 · 初始方向差 15°'}</span></div>
    {view===0&&<PairScene a={a} b={b} words={words} t={t}/>}
    {view===1&&<Coordinates b={b} angle={angle}/>}
    {view===2&&<Frequencies b={b} span={span} setSpan={n=>{pause();setSpan(n)}}/>}
    {view===3&&<Weights dot={b.dot} words={words}/>}
    {view!==2&&<label className="ml-control">每格转 {angle}°<input aria-label="每格旋转角度" type="range" min="5" max="60" step="5" value={angle} onChange={e=>{pause();turn(+e.target.value)}}/></label>}
    {view<2&&<div className="ml-result">cos(15° + {num(delta)} × {angle}°) = <b>{b.dot.toFixed(4)}</b>　{t<=1?'两词同移，新增旋转相消。':Math.abs(b.dot-a.dot)<1e-8?'这一组角度得到相同的余弦值。':'只动查询，和基准的点积不同。'}</div>}
    {view<2&&<small>固定旋转前的向量。角度是教学设定；小数位置表示中间帧，运算保留完整精度。</small>}
    <button className="rp-next" onClick={()=>change((view+1)%4)}>{view===3?'回到双词平移':'继续看：'+ropeViews[view+1]} →</button>
  </div>
}
