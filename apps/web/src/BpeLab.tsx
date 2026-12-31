import { useEffect, useState } from 'react';
import type { Job } from './types';
import samples from './bpeSamples.json';
import {mergeRows, original, split, type Piece} from './experiments';
import './BpeLab.css';

export function hasBpeLab(job: Job) {
  return job.read_only && !(job.body_edited??job.manual_edited) && job.status === 'ready' && job.source.bvid === 'BV1cpCAzTE6T'
    && job.source.page === 1 && job.markdown.includes('aaabdaaabac')
    && job.segments.some(s => s.segment_id === 's0051' && s.start_ms === 1692183);
}

const visible = (s: string) => s.replaceAll(' ', '␣').replaceAll('\n', '↵');
const hex = (a: number[]) => a.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const bytes = (s: string) => Array.from(new TextEncoder().encode(s));

export const trainingRows = (earliest:boolean) => mergeRows(original,3,!earliest);

function OverlapCheck(){
  const [length,setLength]=useState(3),[guess,answer]=useState(0);
  const row=mergeRows('a'.repeat(length),1)[0];
  const correct=row.used.size/2;
  return <div className="bp-check">
    <div className="bp-flex"><strong>试一试 · {length} 个 a 最多能合并几对？</strong>
      <button onClick={()=>{answer(0);setLength(length===3?4:3)}}>换成 {length===3?'aaaa':'aaa'}</button></div>
    <div className="bp-controls">
      <div className="bp-overlap">{Array.from({length},(_,i)=><b className={guess>correct&&i===1?'conflict':''} key={i}>a</b>)}
        {guess>0&&row.windows.map(i=><i className={i%2?'taken':''} key={i} style={{left:34*i+2,top:32+i%2*7}}/>)}</div>
      {[1,2,3].map(i=><button key={i} aria-pressed={i===guess} onClick={()=>answer(i)}>{i} 对</button>)}
    </div>
    <div aria-live="polite">{guess?(guess===correct?'答对了。':guess>correct?'相邻窗口共用中间的 a。':'还可以继续向右找。')+
      '有 '+row.windows.length+' 个窗口，按绿线替换 '+correct+' 对，得到 '+row.next.map(t=>t.id).join('')+'。':'每个字符只能用一次。先选答案，再看窗口怎样重叠。'}</div>
  </div>;
}

function ComparePaths({early,select,at}:{early:boolean;select:(value:boolean)=>void;at:number}){
  return <div className="bp-fork">
    <div className="bp-flex"><b>第二轮 · 两条等频路径</b><small>Za × 2　/　ab × 2</small></div>
    <div className="bp-fork-road">
      {[false,true].map(choice=>{
        const path=trainingRows(choice);
        const cut=path[1].key==='ab'?['Y']:['a','b'];
        return <button key={String(choice)} aria-pressed={early===choice} onClick={()=>select(choice)}>
          <b>{choice?'对照 · 选 Za':'原例 · 选 ab'}</b>
          <span className="bp-lane">{path[2].seq.map((piece,i)=>
            <i key={i} className={piece.id===path[1].id?'fresh':''} style={{gridColumn:'span '+piece.value.length}}>{piece.id}</i>)}</span>
          <span>{path[2].key} → X　·　X = aaab</span>
          {at>=3&&<span className="bp-new">ab → {cut.map(c=><i key={c}>{c}</i>)} {cut.length} 格</span>}
        </button>
      })}
    </div>
    <small>{at>=3?'同一训练串都压缩到 5 格。再编码 ab 时，只有左边的词表学过这条合并规则。':'两个分支共用第一轮的 Z。选一条路径，观察绿色部分怎样进入新词表。'}</small>
  </div>;
}

export function Train({seed=original,active=true,lecture=false}:{seed?:string;active?:boolean;lecture?:boolean}) {
  const [step,go]=useState(0),[early,choose]=useState(!lecture),[auto,play]=useState(false);
  const [draft,write]=useState(seed),[limit,budget]=useState(3),[scan,seek]=useState(-1);
  const valid=/^[a-z]{2,16}$/.test(draft);
  const sample=valid?draft:seed;
  const rows=mergeRows(sample,limit,!early);
  const end=rows.length-1,at=Math.min(step,end),row=rows[at];
  const {seq,counts,key,id,used,windows}=row;
  const jump=(n:number)=>{play(false);go(n);seek(-1)};
  const reset=()=>{jump(0);write(seed);budget(3);choose(!lecture)};
  useEffect(()=>{
    if(!active||!auto||at===end){play(false);return;}
    const timer=setTimeout(()=>{
      if(scan+1<windows.length)seek(scan+1);
      else {seek(-1);go(at+1)}
    },scan<0?850:660);
    return ()=>clearTimeout(timer);
  },[active,auto,at,end,scan,windows.length]);
  const starts=seq.map((_,i)=>seq.slice(0,i).reduce((n,x)=>n+x.value.length,0));
  const cols={gridTemplateColumns:'repeat('+sample.length+',minmax(0,1fr))'};
  const chars=Array.from(sample);
  const focus=windows[scan];
  const vocab=new Set(chars).size+at;
  const lesson=lecture&&sample===original;
  const merged=rows.slice(0,at);
  const rule=merged.map(r=>r.key+' → '+r.id);
  const ties=row.ties.map(([pair])=>pair).join('、');
  const explanation=key
    ? (row.ties.length>1?ties+' 同频，按'+(early?'最左':'最右')+'出现位置选择 '+key+'。':'')+
      (focus!==undefined?'第 '+(scan+1)+' 个窗口：'+(row.starts.has(focus)?'这两个位置可以合并。':'左边的位置已被前一对占用，只计数，跳过替换。'):
       key+' 出现 '+windows.length+' 次，橙线标出的 '+used.size/2+' 对可以同时替换。')+
      ' 合并后少 '+used.size/2+' 格，词表只增加 1 项。'
    : '按合并记录逆序展开，得到 '+seq.map(t=>t.value).join('')+'。';
  return <>
    <div className="bp-controls bp-edit">
      <label>训练串<input aria-label="训练串" type="text" value={draft} maxLength={16} onChange={e=>{write(e.target.value);jump(0)}}/></label>
      <label>最多 {limit} 轮<input aria-label="合并轮数" type="range" min="1" max={8} value={limit} onChange={e=>{budget(+e.target.value);jump(0)}}/></label>
      <button onClick={reset}>恢复原例</button>
    </div>
    {!valid&&<div role="status">请输入 2–16 个小写英文字母。画布暂时显示原例。</div>}
    <div className="bp-board">
      <div className="bp-flex"><strong>第 {at} / {end} 轮</strong><span>序列 {seq.length} 格　词表 {vocab} 项</span></div>
      <div className="bp-ruler" style={cols}>{chars.map((c,i)=><span key={i}>{c}</span>)}</div>
      <div className="bp-series" style={cols}>
        {seq.map((tile,i)=><div key={starts[i]+'-'+tile.value} className={(used.has(i)?'bp-used ':'')+(tile.id==='Y'?'bp-y ':'')+
          (focus!==undefined&&(focus===i||focus+1===i)?'bp-window':'')} data-length={tile.value.length} style={{gridColumn:'span '+tile.value.length}}>
          <b>{tile.id}</b>{tile.value.length>1&&<small>{tile.value}</small>}</div>)}
      </div>
      {key&&<div className="bp-chips">相邻对{counts.map(([pair,n])=><span className={pair===key?'bp-hit':''} key={pair}>{pair} × {n}</span>)}</div>}
      <div className="bp-readout">{at?rule.join('　 /　 '):'起始词表　'+[...new Set(chars)].sort().join('　')}</div>
      {at===end&&<div className="bp-decode">{merged.slice().reverse().map((r,i)=><div key={r.id}>
        <b>{r.id} → {r.key}</b><span>{rows[at-i-1].seq.map(piece=>piece.id).join(' ')}</span>
      </div>)}</div>}
    </div>
    <div className="bp-controls">
      <button onClick={()=>jump(0)}>重置</button><button onClick={()=>{if(at===end)jump(0);play(!auto)}}>{auto?'暂停':'播放'}</button>
      <button disabled={!at} onClick={()=>jump(at-1)}>上一步</button>
      <button disabled={!key} onClick={()=>{play(false);seek((scan+1)%windows.length)}}>查看窗口</button>
      <button className="bp-go" disabled={!key} onClick={()=>jump(at+1)}>{!key?'已完成':'合并 '+key+' → '+id}</button>
    </div>
    <div className="bp-why" aria-live="polite">{explanation}</div>
    {lesson&&limit===3&&at>=1&&<ComparePaths early={early} at={at} select={v=>{choose(v);jump(Math.max(2,at))}}/>}
    {(!lesson||limit!==3)&&rows.some(r=>r.key&&r.ties.length>1)&&<div className="bp-controls">同频时
      {[false,true].map(v=><button key={String(v)} aria-pressed={early===v} onClick={()=>{choose(v);jump(at)}}>{v?'最左优先':'最右优先'}</button>)}
    </div>}
    <div className="bp-track"><label>回放进度<input aria-label="回放进度" type="range" min={0} max={end} value={at} onChange={e=>jump(+e.target.value)}/></label>
      <span>{rows.map(r=>r.seq.length).join(' → ')} 格</span></div>
    {at===end&&<div className="bp-transfer">
      <div className="bp-flex"><strong>同一段文字，换了计量单位</strong><span>完整注意力方阵</span></div>
      <div className="bp-cost" style={{'--unit':100/sample.length+'%'} as React.CSSProperties}><i/><b>{sample.length}² = {sample.length**2}</b>→<i style={{transform:'scale('+seq.length/sample.length+')','--unit':100/seq.length+'%'} as React.CSSProperties}/><b>{seq.length}² = {seq.length**2}</b></div>
      <small>比较完整分数矩阵的元素数量。实际用时还取决于计算方法和硬件。</small>
    </div>}
    <OverlapCheck/>
  </>;
}

const sentence='Hello, 🌍! 你好!';
function Utf8() {
  const [value,change]=useState(sentence), [at,select]=useState(7), [count,send]=useState(3);
  const chars=Array.from(value), ch=chars[at] || '';
  const values=at===-1 ? [97,128,97] : bytes(ch);
  const buffer=Uint8Array.from(values.slice(0,count));
  let decoded='', invalid=false;
  try { decoded=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer,{stream:true}); }
  catch { invalid=true; decoded=new TextDecoder().decode(buffer); }
  return <>
    <p>依次送入四个字节，看看地球在哪一步出现。也可以输入自己的样本，点击字符查看编码。</p>
    <input aria-label="待拆解文字" type="text" value={value} maxLength={64} onChange={e=>{change(e.target.value);select(0);send(0)}}/>
    <div className="bp-controls">{chars.map((c,i)=><button key={i} aria-pressed={at===i} onClick={()=>{select(i);send(bytes(c).length)}}>{visible(c)}</button>)}</div>
    <div className="bp-board">
      <div className="bp-flex"><b>{at===-1?'孤立续字节':ch ? visible(ch)+' · U+'+ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4,'0'):'等待输入'}</b>
      <span>{at===-1?'错误样例':chars.length+' 个码点 / '+bytes(value).length+' 字节'}</span></div>
      <div className="bp-chips">{values.map((x,i)=><span className={i<count?'bp-hit':''} key={i}>{hex([x])}<small>{x.toString(2).padStart(8,'0')}</small></span>)}</div>
      已送入 {count} / {values.length} 字节　·　输出：{visible(decoded)||'等待中'}
    </div>
    <div className="bp-controls">
      <button disabled={!count} onClick={()=>send(count-1)}>撤回</button>
      <button className="bp-go" disabled={count===values.length} onClick={()=>send(count+1)}>送入下一字节</button>
      <button onClick={()=>{select(-1);send(3)}}>试试 61 80 61</button>
      <button onClick={()=>{change(sentence);select(7);send(3)}}>还原原例</button>
    </div>
    <div className="bp-why">{invalid?'80 属于续字节，严格解码会报错。替换模式用 � 代替坏字节，保留合法的 a。':count===0?'等待首字节。':decoded?'已经可以输出 '+visible(decoded)+'。':'流式解码器保留已收到的前缀，再等 '+(values.length-count)+' 字节。'}</div>
  </>;
}

// A rule matches two token IDs, not just the bytes of their concatenation.
// In particular, [th, e␣] cannot use the rule [the, ␣].
const ranked = [['t','h'],['th','e'],['the',' '],['e',' ']] as const;
export function replay(repetitions:number, byFrequency:boolean) {
  let seq=split('the '+'e '.repeat(repetitions));
  const states=[seq];
  while (true) {
    const counts=ranked.map(([a,b])=>
      seq.filter((x,i)=>x.id===a && seq[i+1]?.id===b).length
    );
    const best = byFrequency ? Math.max(...counts) : 1;
    const choice = counts.findIndex(n => n>0 && n>=best);
    if (choice<0) return states;
    const [a,b]=ranked[choice];
    const next: Piece[]=[];
    for(let i=0;i<seq.length;){
      if(seq[i].id===a && seq[i+1]?.id===b){
        next.push({id:a+b,value:a+b});
        i+=2;
      } else next.push(seq[i++]);
    }
    seq=next;
    states.push(seq);
  }
}

function Rank() {
  const [n,count]=useState(10),[step,go]=useState(1);
  const paths=[replay(n,false),replay(n,true)];
  const last=paths[0].length-1;
  return <>
    <p>两套切法都从 the␣ 开始，后面跟着 {n} 份 e␣。␣ 代表一个普通空格。</p>
    <label>重复次数：{n}<input type="range" min="1" max="12" value={n} onChange={e=>count(+e.target.value)}/></label>
    <div className="bp-board">{paths.map((path,i)=>{
      const seq=path[Math.min(step,path.length-1)];
      return <div key={i}><div className="bp-flex"><b>{i?'按新句频次':'按训练优先级'}</b><span>{seq.length} 格</span></div>
        <div className="bp-chips">{seq.map((x,j)=><span key={j} className={x.id==='e '?'bp-blocked':x.id.length>1?'bp-hit':''}>{visible(x.id)}</span>)}</div></div>
    })}</div>
    <div className="bp-controls"><button onClick={()=>go(0)}>重置</button><button className="bp-go" disabled={step===last} onClick={()=>go(step+1)}>下一次合并</button><button onClick={()=>go(last)}>看最终差别</button></div>
    <div className="bp-why">{['th 出现 1 次，e␣ 出现 '+(n+1)+' 次。第一条规则的优先级高于 e␣。','第一路先合 th。第二路选了最高频的 e␣，抢走了开头 the 中的 e。','第一路合成 the。第二路只剩 th 能合并，随后便停住。','第一路把 the 和空格一起收为 258。','两串都能还原原文，第一路共 '+(n+1)+' 格，第二路共 '+(n+2)+' 格。只有第一路按已学的优先级编码。'][step]}</div>
  </>
}

function Budget() {
  const [ratio,compress]=useState(4),[size,resize]=useState(100000);
  const n=Math.ceil(4096/ratio);
  return <>
    <p>设原文 4,096 字节，隐藏宽度 4,096，每项参数 2 字节。分别改变压缩率和词表规模。</p>
    <label>平均每词元 {ratio} 字节<input type="range" min="1" max="8" step=".5" value={ratio} onChange={e=>compress(+e.target.value)}/></label>
    <label>词表 {size.toLocaleString()} 行<input type="range" min="10000" max="200000" step="10000" value={size} onChange={e=>resize(+e.target.value)}/></label>
    <div className="bp-board bp-axes"><div>
      <div><i style={{height:n/4096*100+'%',width:n/4096*100+'%'}}/></div>
      <strong>{n} × {n}</strong><small>注意力分数方阵</small></div>
      <div><div><i style={{height:size/2000+'%'}}/></div><strong>{size/128} MiB</strong><small>一张输入嵌入表</small></div>
    </div>
    <div className="bp-why">稠密分数矩阵元素数约为纯字节方案的 {+(n*n/4096**2*100).toFixed(3)}%。每多一万行，输入表增加 78.125 MiB。实际压缩率要用目标语料测量。</div>
  </>
}

function Compare() {
  const [sample,choose]=useState('strawberry'), [pick,select]=useState<[string,number]>(['gpt2',0]);
  const tables=samples as unknown as Record<string, Record<string, [number,number[]][]>>;
  const [id,raw]=tables[pick[0]][sample][pick[1]];
  function show(v:number[]) {
    try { return visible(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(v))); }
    catch { return '['+hex(v)+']'; }
  }
  return <>
    <p>上排是片段，下排是 ID。方括号保留跨字符边界的原始字节。␣ 表示空格。</p>
    <select aria-label="实测文本" value={sample} onChange={e=>{choose(e.target.value);select(['gpt2',0])}}>
      {Object.keys(samples.gpt2).map(s=><option key={s} value={s}>{visible(s)}</option>)}
    </select>
    {Object.entries(tables).map(([name,table])=><div className="bp-board" key={name}>
      <div className="bp-flex"><b>{name}</b><span>{table[sample].length} 格 · {+(bytes(sample).length/table[sample].length).toFixed(3)} B / 词元</span></div>
      <div className="bp-controls">{table[sample].map(([token,v],i)=>
        <button key={i} aria-pressed={name===pick[0]&&pick[1]===i} onClick={()=>select([name,i])}>{show(v)}<small>{token}</small></button>)}</div>
    </div>)}
    <div className="bp-why">{pick[0]}　/　ID {id}　/　{hex(raw)}<small>本机实测 · tiktoken 0.14.0 · 28 组普通文本</small></div>
  </>
}

export const labs = [
  {title:'训练 BPE', question:'为什么数到四次，却只合并两对？', chapter:'04', component:Train, source:'s0051'},
  {title:'拆开地球', question:'地球在哪一个字节出现？', chapter:'03', subsection:'first', component:Utf8, source:'s0044'},
  {title:'争抢空格', question:'哪条规则先拿到空格？', chapter:'05', subsection:'citation', component:Rank, source:'s0056'},
  {title:'词表成本', question:'序列缩短，哪笔开销变小？', chapter:'06', subsection:'citation', component:Budget, source:'s0070'},
  {title:'真实切口', question:'三张词表怎样切同一句话？', chapter:'07', component:Compare, source:'s0074'},
];
export const labId=(i:number)=>i?'bpe-lab-'+i:'bpe-lab';
export function BpeLab({onSegment,part,onTab}:{onSegment?:(id:string)=>void;part?:number;onTab?:(index:number)=>void}) {
  const [tab,select] = useState(0);
  const active=part??tab;
  const {source,question} = labs[active];
  return <section className="bpe-lab" aria-label={part===undefined?'BPE 分词实验':labs[active].title}>
    <div className="bp-flex"><strong>{question}</strong>
      {onSegment&&<button onClick={()=>onSegment(source)}>本节原例 ↗</button>}
    </div>
    {part===undefined&&<div className="bp-controls">{labs.map((lab,i)=><button key={i} aria-pressed={active===i} onClick={()=>{select(i);onTab?.(i)}}>{lab.title}</button>)}</div>}
    {labs.map(({component:Panel},i)=>(part===undefined||part===i)&&<div key={i} hidden={active!==i}><Panel active={active===i} lecture/></div>)}
  </section>
}

export function MergeCover(){
  const [at,set]=useState(0);
  const row=trainingRows(false)[at];
  return <button className="merge-cover" onClick={()=>set((at+1)%4)} aria-label="逐轮合并字符">
    <span><b>第 {at} 轮 · {row.seq.length} 格</b>{row.key?'合并 '+row.key+' → '+row.id+'  ›':'还原原串  ↺'}</span>
    <span className="mc-track">{Array.from(original,(c,i)=><i key={i}>{c}</i>)}</span>
    <span className="mc-track">{row.seq.map((t,i)=><i key={i+t.id} className={row.used.has(i)?'chosen':''} style={{gridColumn:'span '+t.value.length}}>{t.id}</i>)}</span>
    <small>{at===0?'4 个 aa 窗口，2 对可同时替换':at===1?'同频时，这条路径先选 ab':at===2?'Z 存 aa，Y 存 ab':'X 存 aaab，展开仍是 11 个字符'}</small>
  </button>
}
