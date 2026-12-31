import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Pause, Play, RotateCcw } from 'lucide-react';
import './Walkthrough.css';
import type { Job } from './types';
import { hasMatmul } from './MatmulLab';

type Spec = NonNullable<NonNullable<Job['note']>['diagram_specs']>[number] & {
  example?: string;
  steps?: {node_id:string;action:string;data:string}[];
  nodes?: {id:string;label:string;shape?:string;claim_refs?:string[]}[];
  edges?: {from:string;to:string;label:string}[];
};
type Step = {title:string;explanation:string;sourceId?:string;stage:number;nodeId?:string;input?:string;operation?:string;output?:string};
type Model = {kind:'flash'|'gpu'|'process';title:string;eyebrow:string;context:string;steps:Step[];
  nodes?:{id:string;label:string;claim_refs?:string[]}[];edges?:{from:string;to:string;label:string}[]};

const flashSteps:Step[]=[
  {title:'先处理块 A',explanation:'以块内最大分数 ln 2 为基准，累积归一化权重 ℓₐ = 1.5 和加权和 uₐ = 3.5。',stage:0},
  {title:'读入块 B',explanation:'块 B 的分数为 ln 4、ln 8，V 为 5、7。在自己的最大值 ln 8 下得到 ℓᵦ = 1.5、uᵦ = 9.5。',stage:1},
  {title:'更新最大值并换算',explanation:'全局最大值更新为 ln 8。旧块的权重乘 α = exp(ln 2 − ln 8) = 1/4，换算到同一基准。',stage:2,sourceId:'s0384'},
  {title:'合并两块统计量',explanation:'合并缩放后的旧状态与块 B，得到 ℓ = 1.875，u = 10.375。',stage:3},
  {title:'输出注意力结果',explanation:'输出为累计加权和除以累计权重，10.375 / 1.875 = 83/15 ≈ 5.5333。',stage:4},
];
const inputs=[3,12,5,20];
const outputs=inputs.map(value=>value>10?value+5:value+3);
export function gpuBranchResults(values:number[]=inputs){return values.map(value=>value>10?value+5:value+3);}
const gpuSteps:Step[]=[
  {title:'四个输入各有位置',explanation:'四个示例线程各自处理一个输入，位置与最终输出顺序一一对应。',stage:0},
  {title:'逐线程判断条件',explanation:'3 和 5 不满足 a > 10。12 和 20 满足条件，两组分别进入互斥分支。',stage:1},
  {title:'两条路径分别计算',explanation:'不满足条件时计算 a + 3。满足条件时计算 a + 5。两组结果仍保留原位置。',stage:2},
  {title:'按原位置合并',explanation:'把分支结果放回各自线程的位置，得到 [6, 17, 8, 25]。实际调度依赖硬件与编译器。',stage:3},
];

function sourceFor(job:Job,kind:'flash'|'gpu'):string|undefined{
  const markdown=job.markdown||'';
  if(kind==='flash'&&job.id==='library-flash'&&/(?:固定|设)两块分数为/.test(markdown)&&markdown.includes('10.375/1.875 = 83/15'))return's0384';
  if(kind==='gpu'&&job.id==='library-cpu'&&/(?:输入|分别读到) 3、12、5、20/.test(markdown)&&markdown.includes('17、25')&&markdown.includes('6、8')){
    return job.segments.find(s=>s.segment_id==='s0066' && s.start_ms>=140000 && s.start_ms<=223000)?.segment_id;
  }
  const segmentIds=job.segments.map(s=>s.segment_id);
  if(kind==='flash'&&/(?:固定|设)两块分数为/.test(markdown)&&markdown.includes('83/15')){
    const id=markdown.match(/\[(s\d+)\s*[·•]\s*20:06\.670—22:43\.880\]/)?.[1];
    return id&&segmentIds.includes(id)?id:undefined;
  }
  if(kind==='gpu'&&/(?:输入|分别读到) 3、12、5、20/.test(markdown)&&markdown.includes('a 大于 10')){
    const start=markdown.indexOf('## 04'),end=markdown.indexOf('## 05');
    const section=markdown.slice(start,end>0?end:undefined);
    return [...section.matchAll(/\[(s\d+)\s*[·•]/g)].map(item=>item[1]).find(id=>segmentIds.includes(id));
  }
  return undefined;
}

export function parseProcessTransition(value:string){
  const normalized=value.trim();
  const markers=[...normalized.matchAll(/(输入|运算|操作|输出)\s*[:：]\s*/g)];
  if(markers.length!==3||markers[0].index!==0)return undefined;
  const names=markers.map(marker=>marker[1]==='操作'?'运算':marker[1]);
  if(names[0]!=='输入'||names[1]!=='运算'||names[2]!=='输出')return undefined;
  const values=markers.map((marker,index)=>normalized.slice(marker.index!+marker[0].length,markers[index+1]?.index??normalized.length).replace(/^[\s;；]+|[\s;；]+$/g,'').trim());
  if(values.some(item=>!item))return undefined;
  return {input:values[0],operation:values[1],output:values[2]};
}

function processModel(job:Job,spec:Spec):Model|undefined{
  if(!Array.isArray(spec.steps)||spec.steps.length<2)return undefined;
  const nodes=(spec.nodes||[]).map(n=>({id:n.id,label:n.label,claim_refs:n.claim_refs}));
  const edges=(spec.edges||[]).filter(e=>nodes.some(n=>n.id===e.from)&&nodes.some(n=>n.id===e.to));
  const byClaim=new Map(job.note?.sections?.flatMap(s=>s.claims.map(c=>[c.claim_id,c] as const)));
  const ids=new Set(job.segments.map(s=>s.segment_id));
  const steps=spec.steps.map((item,index)=>{
    const node=nodes.find(n=>n.id===item.node_id);
    const sourceId=node?.claim_refs?.flatMap(ref=>byClaim.get(ref)?.segment_ids??[]).find(id=>ids.has(id));
    const transition=typeof item.data==='string'?parseProcessTransition(item.data):undefined;
    return {title:item.action||node?.label||('过程 '+(index+1)),explanation:item.data||'当前步骤没有可显示的过程说明。',stage:index,nodeId:item.node_id,sourceId,...transition};
  });
  return {kind:'process',title:spec.title||'过程运行演示',eyebrow:'沿数据关系逐步查看',context:spec.example||'',steps,nodes,edges};
}
function resolve(job:Job):Model|undefined{
  if(job.status!=='ready')return undefined;
  // This lesson has a dedicated tile-by-tile GEMM simulation.
  if(hasMatmul(job))return undefined;
  if((job.body_edited??job.manual_edited) && !job.read_only)return undefined;
  const flash=sourceFor(job,'flash');
  if(flash)return {kind:'flash',title:'在线 Softmax · 双块累积演算',eyebrow:'逐块更新',context:'Q 行保持不变，K/V 逐块进入。每步同步更新 m、ℓ 和 u。',steps:flashSteps.map(s=>({...s,sourceId:s.sourceId||flash}))};
  const gpu=sourceFor(job,'gpu');
  if(gpu&&(job.markdown||'').includes('a 大于 10'))return {kind:'gpu',title:'GPU 条件分支 · 线程数据演示',eyebrow:'四个输入 · 两条条件路径',context:'输入 [3, 12, 5, 20]，条件 a > 10。',steps:gpuSteps.map(s=>({...s,sourceId:gpu}))};
  if((job.body_edited??job.manual_edited)||job.diagrams.some(d=>d.kind==='process'&&d.manual_edited))return undefined;
  const spec=job.note?.diagram_specs?.find(item=>item.kind==='process'&&item.status!=='failed'&&Array.isArray((item as Spec).steps));
  return spec?processModel(job,spec as Spec):undefined;
}
export function hasWalkthrough(job:Job){return Boolean(resolve(job));}
export function storyboard(job:Job){return resolve(job)?.steps??[]}
export function flashStateAt(index:number){
  const states=[
    {m:'ln 2',l:'1.500',u:'3.500'},
    {m:'ln 2',l:'1.500',u:'3.500',blockL:'1.500',blockU:'9.500'},
    {m:'ln 8',l:'1.500',u:'3.500',oldL:'1.500',oldU:'3.500',scaledL:'0.375',scaledU:'0.875',blockL:'1.500',blockU:'9.500'},
    {m:'ln 8',l:'1.875',u:'10.375'},
    {m:'ln 8',l:'1.875',u:'10.375',output:'5.5333'},
  ];
  if(!states[index])throw new RangeError('演示步骤超出范围');
  return states[index];
}

function FlashScene({stage}:{stage:number}){
  const state=flashStateAt(stage);
  const blocks=[{id:'A',scores:'0 · ln 2',values:'1 · 3',className:stage===0?'is-current':stage>=3?'is-done':''},
    {id:'B',scores:'ln 4 · ln 8',values:'5 · 7',className:stage===1?'is-current':stage>=2?'is-done':''}];
  return <div className="walkthrough-flash">
    <div className="flash-lane">
      <div className="flash-query"><span className="visual-kicker">固定查询</span><strong>Qᵢ</strong><small>逐块读取键值</small></div>
      <div className="flash-block-sequence">{blocks.map((block,i)=><div className="flash-block-wrap" key={block.id}>
        {i>0&&<div className="flash-connector"><span>K / V</span><i>→</i></div>}
        <div className={'flash-block '+block.className}><span className="visual-kicker">K / V　块 {block.id}</span><strong>分数　{block.scores}</strong><span>V　{block.values}</span></div>
      </div>)}</div>
    </div>
    <div className="flash-compute-arrow"><span>在线更新统计量</span><i>↓</i></div>
    <div className="flash-state" aria-live="polite">
      <div className="flash-state-heading"><div><span className="visual-kicker">{stage===2?'更新最大值':'已处理的块'}</span><strong>{stage===0?'A':stage===1?'A':'A + B'}</strong></div><span className="flash-state-badge">行最大值 m = {state.m}</span></div>
      {stage===2?<div className="flash-update-grid">
        <div className="flash-equation-card old"><small>块 A　旧基准 ln 2</small><strong>ℓ = 1.500　u = 3.500</strong></div>
        <div className="flash-alpha"><span>α = 1/4</span><i>↓</i></div>
        <div className="flash-equation-card scaled"><small>换算至 ln 8</small><strong>ℓ = 0.375　u = 0.875</strong></div>
        <div className="flash-plus">＋</div>
        <div className="flash-equation-card new"><small>块 B　局部状态</small><strong>ℓ = 1.500　u = 9.500</strong></div>
      </div>:stage===3||stage===4?<div className="flash-merge-state">
        <div className="flash-term"><span>旧块 × α</span><strong>0.375　+　0.875</strong></div>
        <b>＋</b>
        <div className="flash-term"><span>块 B</span><strong>1.500　+　9.500</strong></div>
        <i>→</i>
        <div className="flash-result"><span>归一化权重 ℓ　·　加权和 u</span><strong>1.875　·　10.375</strong></div>
      </div>:<div className="flash-accumulator">
        <div><span>归一化权重</span><strong>ℓ　{state.l}</strong><div className="flash-meter"><i style={{width:stage===0?'48%':'68%'}}/></div></div>
        <div><span>加权和</span><strong>u　{state.u}</strong><div className="flash-meter coral"><i style={{width:stage===0?'36%':'66%'}}/></div></div>
        {stage===1&&<small className="flash-local-result">块 B 的局部值　ℓᵦ {state.blockL}　·　uᵦ {state.blockU}</small>}
      </div>}
      <div className="flash-footnote">{stage<2?'每块在自己的最大分数下稳定计算。':stage===2?'基准变大时，旧块权重也按同一系数重缩放。':stage===3?'合并后用统一的最大值基准表示全部已处理分块。':'输出为加权和除以归一化权重。'}</div>
    </div>
    {stage===4&&<div className="flash-output"><span>注意力输出</span><strong>o = 83 / 15</strong><b>≈ 5.5333</b></div>}
  </div>;
}

function GpuScene({stage}:{stage:number}){
  const decided=stage>=1,computed=stage>=2,merged=stage>=3;
  return <div className="walkthrough-gpu">
    <div className="gpu-inputs"><span className="visual-kicker">输入向量</span><div>{inputs.map((value,lane)=><div className={'gpu-input '+(decided?(value>10?'branch-hot':'branch-cool'):'')} key={lane}>
      <small>线程 {lane+1}</small><strong>{value}</strong><span>{decided?(value>10?'满足':'否则'):'等待判断'}</span>
    </div>)}</div></div>
    <div className="gpu-fork-label"><span>输入 a　条件</span><strong>a &gt; 10</strong><i>↓ 分成两条互斥路径</i></div>
    <div className="gpu-branches">
      {[{key:'else',title:'否则 · a ≤ 10',op:'+ 3',lanes:[0,2],tone:'cool'},
        {key:'then',title:'满足 · a > 10',op:'+ 5',lanes:[1,3],tone:'hot'}].map(branch=><div className={'gpu-branch gpu-branch-'+branch.tone+' '+(stage===2?'is-active':'')} key={branch.key}>
        <div className="gpu-branch-title"><strong>{branch.title}</strong><span>同时处理</span></div>
        <div className="gpu-branch-lanes">{branch.lanes.map(lane=><div className="gpu-calc" key={lane}>
          <span>线程 {lane+1}　输入 {inputs[lane]}</span><i>→</i>
          <strong>{computed?inputs[lane]+' '+branch.op+' = '+outputs[lane]:'a '+branch.op}</strong>
        </div>)}</div>
      </div>)}
    </div>
    <div className={'gpu-output '+(merged?'is-visible':'')}>
      <div><span>按原线程顺序写回</span><small>线程编号没有变化</small></div>
      <div className="gpu-output-values">{outputs.map((value,lane)=><strong className={merged?(value>10?'branch-hot':'branch-cool'):''} key={lane}>{merged?value:'·'}</strong>)}</div>
    </div>
    <p className="gpu-note">教学示例表达条件路径。实际调度依赖架构与编译方式。</p>
  </div>;
}

function normalizeState(value:string){return value.trim().replace(/\s+/g,' ').toLocaleLowerCase();}

function ProcessScene({model,index,revealed,revealedSteps,onReveal,onSegment,prediction,predict}:{model:Model;index:number;revealed:boolean;revealedSteps:Set<number>;onReveal:()=>void;onSegment?:(id:string)=>void;prediction:string;predict:(value:string)=>void}){
  const step=model.steps[index],previous=model.steps[index-1];
  const transition=model.edges?.find(edge=>edge.from===previous?.nodeId&&edge.to===step.nodeId);
  const carriesState=Boolean(previous?.output&&step.input&&normalizeState(previous.output)===normalizeState(step.input));
  const continuity=Boolean(transition&&carriesState&&revealedSteps.has(index-1));
  const linkedEdges=model.edges?.filter(edge=>edge.from===step.nodeId||edge.to===step.nodeId)||[];
  const structured=Boolean(step.input&&step.operation&&step.output);
  const parts=step.output?.split(/([，,；;。])/);
  const retained=new Set(step.input?.split(/[，,；;。]/).map(normalizeState));
  const transfer=parts?.some((s,i)=>i%2===0&&s.trim()&&retained.has(normalizeState(s)))&&
    parts.some((s,i)=>i%2===0&&s.trim()&&!retained.has(normalizeState(s)));
  return <div className="walkthrough-process">
    {structured?<>
      {continuity&&<div className="process-continuity" aria-label="与已查看的前一步相连">
        <span>上一步已揭晓的输出</span><strong>{previous!.output}</strong><i>{transition!.label} →</i><span>本步输入</span><strong>{step.input}</strong>
      </div>}
      <div className="process-transition" aria-label={`第 ${index+1} 步的数据变化`}>
        <ProcessCard label="输入" value={step.input!} tone="blue"/>
        <div className="process-connector"><span>代入本步规则</span><i>→</i></div>
        <ProcessCard label={step.title||'本步操作'} value={step.operation!} tone="purple" active/>
        <div className="process-connector"><span>预测输出</span><i>→</i></div>
        <div className="process-result" aria-live="polite">
          <span>输出</span>
          {revealed?<><strong>{transfer?parts?.map((s,i)=>i%2||retained.has(normalizeState(s))?s:<mark key={i}>{s}</mark>):step.output}</strong>
            {transfer&&<small>高亮本步新写入的内容</small>}
            {prediction.trim()&&<small>你的预测：{prediction}</small>}</>:<>
            <input aria-label="预测本步输出" maxLength={120} placeholder="先写下预测（可选）" value={prediction} onChange={e=>predict(e.target.value)}
              onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)onReveal()}}/>
            <button type="button" aria-expanded={false} onClick={onReveal}>揭晓本步输出</button></>}
        </div>
      </div>
    </>:<div className="process-legacy">
      <span>步骤说明</span><strong>{step.explanation||step.title}</strong>
    </div>}
    {(!structured || revealed) && linkedEdges.length>0&&<div className="process-relations"><span>本步在图中的位置</span>
      {linkedEdges.map((edge,i)=><p key={i}><b>{model.nodes?.find(node=>node.id===edge.from)?.label}</b><i>{edge.label} →</i><b>{model.nodes?.find(node=>node.id===edge.to)?.label}</b></p>)}
    </div>}
    {step.sourceId&&onSegment&&<button type="button" className="process-source" onClick={()=>onSegment(step.sourceId!)}>查看本步来源 · {step.sourceId} ↗</button>}
  </div>;
}
function ProcessCard({label,value,tone,active=false}:{label:string;value:string;tone:string;active?:boolean}){
  return <div className={'process-card process-card-'+tone+(active?' is-active':'')}><small>{label}</small><strong>{value}</strong></div>;
}

export function Walkthrough({job,onSegment,initialStep=0}:{job:Job;onSegment?:(id:string)=>void;initialStep?:number}){
  const model=useMemo(()=>resolve(job),[job]);
  const [index,setIndex]=useState(0),[playing,setPlaying]=useState(false);
  const [revealedSteps,setRevealedSteps]=useState<Set<number>>(()=>new Set());
  const [predictions,setPredictions]=useState<Record<number,string>>({});
  const activeStepRef=useRef<HTMLButtonElement>(null);
  const [speed,pace]=useState(1);
  useEffect(()=>{setIndex(0);setPlaying(false);setRevealedSteps(new Set());setPredictions({})},[job.id,job.revision,model?.kind]);
  useEffect(()=>{setPlaying(false);setIndex(Math.min(initialStep,Math.max(0,(model?.steps.length??1)-1)))},[initialStep,model?.steps.length]);
  useEffect(()=>{
    const button=activeStepRef.current;
    const strip=button?.parentElement;
    if(!button || !strip || strip.scrollWidth<=strip.clientWidth)return;
    const box=button.getBoundingClientRect(),frame=strip.getBoundingClientRect();
    if(box.left<frame.left || box.right>frame.right)strip.scrollLeft+=box.left-frame.left-(frame.width-box.width)/2;
  },[index]);
  useEffect(()=>{
    if(!playing||!model)return undefined;
    const step=model.steps[index];
    const shouldReveal=model.kind==='process'&&Boolean(step.output)&&!revealedSteps.has(index);
    const timer=window.setTimeout(()=>{
      if(shouldReveal){setRevealedSteps(current=>new Set(current).add(index));return;}
      if(index>=model.steps.length-1){setPlaying(false);return;}
      setIndex(index+1);
    },Math.min(8500,Math.max(3600,(step.operation||step.explanation).length*120))/speed);
    return()=>window.clearTimeout(timer);
  },[playing,model,index,revealedSteps,speed]);
  useEffect(()=>{
    function key(event:KeyboardEvent){
      if(!(event.target instanceof HTMLElement)||event.target.closest('.walkthrough-card')!==activeStepRef.current?.closest('.walkthrough-card'))return;
      if(event.target.matches('input,textarea,select,[contenteditable="true"]'))return;
      if(event.key==='ArrowRight'){event.preventDefault();setPlaying(false);setRevealedSteps(current=>new Set(current).add(index));setIndex(n=>Math.min((model?.steps.length||1)-1,n+1));}
      if(event.key==='ArrowLeft'){event.preventDefault();setPlaying(false);setIndex(n=>Math.max(0,n-1));}
    }
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[model,index]);
  if(!model)return null;
  const step=model.steps[index]||model.steps[0];
  const canLocate=Boolean(step.sourceId&&job.segments.some(s=>s.segment_id===step.sourceId));
  const currentOutputRevealed=revealedSteps.has(index);
  const revealCurrent=()=>{setPlaying(false);setRevealedSteps(current=>new Set(current).add(index));};
  const progress=((index+1)/model.steps.length)*100;
  return <section className={'walkthrough-card walkthrough-'+model.kind} aria-label={model.title} tabIndex={0}
    data-step={index} data-origin={canLocate?step.sourceId:undefined} data-node={step.nodeId}>
    <header className="walkthrough-heading">
      <div className="walkthrough-title"><span className="walkthrough-eyebrow"><i/>{model.eyebrow}</span><h3>{model.title}</h3><p>{model.context}</p></div>
      <div className="walkthrough-count"><strong>{String(index+1).padStart(2,'0')}</strong><span>/ {String(model.steps.length).padStart(2,'0')}</span></div>
    </header>
    <div className="walkthrough-progress" aria-label={'已完成 '+Math.round(progress)+'%'}><i style={{width:progress+'%'}}/></div>
    <nav className="walkthrough-steps" aria-label="演示步骤">
      {model.steps.map((item,i)=><button type="button" key={i} ref={index===i?activeStepRef:undefined} aria-current={index===i?'step':undefined} className={'walkthrough-step '+(index===i?'is-active ':'')+(i<index?'is-complete':'')} onClick={()=>{setPlaying(false);setIndex(i)}} aria-label={'第 '+(i+1)+' 步：'+item.title}>
        <span className="walkthrough-step-number">{i<index?<Check size={13}/>:String(i+1).padStart(2,'0')}</span><span>{item.title}</span>
      </button>)}
    </nav>
    <div className="walkthrough-scene" aria-live="polite" key={model.kind+'-'+index}>
      {model.kind==='flash'?<FlashScene stage={step.stage}/>:model.kind==='gpu'?<GpuScene stage={step.stage}/>:<ProcessScene model={model} index={index} revealed={currentOutputRevealed} revealedSteps={revealedSteps} onReveal={revealCurrent} onSegment={onSegment}
        prediction={predictions[index]??''} predict={value=>{setPlaying(false);setPredictions({...predictions,[index]:value})}}/>}
    </div>
    {model.kind!=='process'&&<div className="walkthrough-caption"><span className="walkthrough-caption-number">{String(index+1).padStart(2,'0')}</span><div><strong>{step.title}</strong><p>{step.explanation}</p>{canLocate&&<button type="button" className="walkthrough-source" onClick={()=>onSegment?.(step.sourceId!)}>查看对应字幕 <span>{step.sourceId}</span><ArrowRight size={14}/></button>}</div></div>}
    <footer className="walkthrough-controls">
      <div className="walkthrough-seek">
        <input type="range" aria-label="定位演示步骤" min={1} max={model.steps.length} value={index+1}
          onChange={e=>{setPlaying(false);setIndex(+e.target.value-1)}}/>
        <select value={speed} aria-label="演示速度" onChange={e=>pace(+e.target.value)}>
          {[.5,1,1.5,2].map(v=><option key={v} value={v}>{v}×</option>)}
        </select>
      </div>
      <div>
        <button type="button" className="walkthrough-control-secondary" aria-label="重新播放" onClick={()=>{setPlaying(false);setIndex(0);setRevealedSteps(new Set());setPredictions({})}}><RotateCcw size={15}/><span>重新开始</span></button>
        <button type="button" className="walkthrough-control-primary" aria-label={playing?'暂停演示':'自动播放演示'} onClick={()=>{if(!playing&&index===model.steps.length-1){setIndex(0);setRevealedSteps(new Set())}setPlaying(v=>!v)}}>{playing?<Pause size={15}/>:<Play size={15}/>}<span>{playing?'暂停':'自动播放'}</span></button>
        <button type="button" className="walkthrough-nav-button" disabled={index===0} aria-label="上一步" onClick={()=>{setPlaying(false);setIndex(i=>Math.max(0,i-1))}}><ArrowLeft size={16}/></button>
        <button type="button" className="walkthrough-nav-button walkthrough-next" disabled={index===model.steps.length-1} aria-label="下一步" onClick={()=>{setPlaying(false);setRevealedSteps(current=>new Set(current).add(index));setIndex(i=>Math.min(model.steps.length-1,i+1))}}><ArrowRight size={16}/></button>
      </div>
    </footer>
  </section>;
}
