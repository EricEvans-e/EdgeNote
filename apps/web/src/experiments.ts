import type { Job } from './types';

export const original = 'aaabdaaabac';
export type Piece = {id:string; value:string};
export const split = (s:string):Piece[] => Array.from(s, c => ({id:c, value:c}));

// One lowercase glyph per input byte; uppercase IDs stay disjoint throughout the trace.
export function mergeRows(text:string, limit:number, lastTie=false) {
  let seq=split(text);
  const rows=[];
  for(let i=0;i<=limit;i++){
    const tally=new Map<string,number>();
    for(let j=1;j<seq.length;j++){
      const pair=seq[j-1].id+seq[j].id;
      tally.set(pair,(tally.get(pair)??0)+1);
    }
    const counts=[...tally].sort((a,b)=>b[1]-a[1]);
    const ties=counts.filter(([,n])=>n===counts[0][1]);
    const ids=seq.map(t=>t.id).join('');
    const winner=lastTie?ties.slice().sort(([a],[b])=>ids.lastIndexOf(b)-ids.lastIndexOf(a))[0]:ties[0];
    const key=i===limit?'':winner?.[0]??'';
    // The lecture names the two alternatives Y and W, both yielding X in round three.
    const aliases=text===original&&!lastTie?'ZWXYVUTSRQPONML':'ZYXWVUTSRQPONML';
    const id=key?aliases[i]:'';
    const next:Piece[]=[],used=new Set<number>(),windows:number[]=[],starts=new Set<number>();
    for(let j=0;j<seq.length-1;j++) if(seq[j].id+seq[j+1].id===key) windows.push(j);
    for(let j=0;j<seq.length;){
      if(windows.includes(j)){
        next.push({id,value:seq[j].value+seq[j+1].value});
        starts.add(j);used.add(j);used.add(j+1);j+=2;
      }else next.push(seq[j++]);
    }
    rows.push({seq,counts,ties,key,id,used,starts,windows,next});
    if(!key)break;
    seq=next;
  }
  return rows;
}

export function trial(p:number,n:number){
  const firstWins=Array.from({length:n},(_,i)=>p*(1-p)**i);
  return {firstWins,success:1-(1-p)**n,attempts:firstWins.reduce((sum,_,i)=>sum+(1-p)**i,0)};
}
export function qUpdate(old:number,reward:number,future:number,alpha:number,gamma:number){
  const target=reward+gamma*future;
  return {target,next:old+alpha*(target-old)};
}

const names={'pair_merge.v1':'合并实验','independent_trials.v1':'重试实验','q_update.v1':'估值实验','threshold_ge.v1':'阈值实验',
  'rope_shift.v1':'RoPE 旋转位置编码','kv_groups.v1':'键值共享','gated_width.v1':'门控预算'};
export type Experiment={op:keyof typeof names; inputs:string[]; source:string; heading:string; name:string;words?:boolean};
const decimal=/^-?(?:0|[1-9]\d{0,3})(?:\.\d{1,8})?$/;
function matches(op:string,inputs:string[],expected:string){
  if(!decimal.test(expected))return false;
  if(op==='pair_merge.v1')return inputs.length===1 && /^[a-z]{2,16}$/.test(inputs[0])
    && mergeRows(inputs[0],1)[1].seq.length===Number(expected);
  if(!inputs.every(v=>decimal.test(v)))return false;
  const [a,b,c,d,e]=inputs.map(Number);
  if(op==='threshold_ge.v1')return inputs.length===2&&inputs.every(v=>/^\d+$/.test(v))&&expected===String(Number(a>=b));
  const unit=(n:number)=>n>=0 && n<=1;
  const correct=(n:number)=>Math.abs(n-Number(expected))<=1e-7;
  const integers=inputs.every(v=>/^\d+$/.test(v));
  if(op==='rope_shift.v1')return inputs.length===4&&integers&&a<b&&b<=32&&a!==c&&c<d&&d<=32&&b-a===d-c&&Number(expected)===b-a;
  if(op==='kv_groups.v1')return inputs.length===2&&integers&&b>=1&&b<=a&&a<=32&&a%b===0&&correct(b/a);
  if(op==='gated_width.v1')return inputs.length===3&&inputs[0]==='2'&&inputs[1]==='3'&&c>=1&&c<=8&&correct(2*c/3);
  if(op==='independent_trials.v1')return inputs.length===3 && unit(a) && Number.isInteger(b) && Number.isInteger(c)
    && b>=1 && b<c && c<=12 && correct(trial(a,c).success);
  return op==='q_update.v1' && inputs.length===5 && unit(d) && unit(e) && correct(qUpdate(a,b,c,d,e).next);
}

// Revalidate portable/legacy manifests too. Never interpret data as executable expressions.
export function experiments(job:Job):Experiment[]{
  if(job.status!=='ready'||(job.body_edited??job.manual_edited)||job.diagrams?.some(d=>d.kind==='process'&&d.manual_edited)) return [];
  const items=job.note?.diagram_specs?.find(d=>d.kind==='process'&&d.status!=='failed')?.experiments;
  if(!Array.isArray(items))return [];
  const out:Experiment[]=[];
  for(const item of items.slice(0,3)){
    if(!item||typeof item.op!=='string'||!Object.hasOwn(names,item.op)||Object.keys(item).length!==4)continue;
    const op=item.op as Experiment['op'];
    const {inputs,expected,claim_id}=item;
    if(out.some(x=>x.op===op)||!Array.isArray(inputs)||inputs.length>5||![...inputs,expected].every(v=>typeof v==='string'&&v.length<=16)
        ||!matches(op,inputs,expected))continue;
    const section=job.note?.sections?.find(s=>s.claims.some(c=>c.claim_id===claim_id));
    const claim=section?.claims.find(c=>c.claim_id===claim_id);
    const source=claim?.segment_ids?.find(id=>job.segments.some(s=>s.segment_id===id));
    if(!section||!claim||!source||!['source_claim','explanation','inference'].includes(claim.kind))continue;
    const text=claim.text.replaceAll('−','-');
    if(op==='independent_trials.v1'&&!/独立|independent/i.test(text))continue;
    if(op==='threshold_ge.v1'&&!/≥|>=|大于等于|至少|at least/i.test(text))continue;
    if(op==='rope_shift.v1'&&!/\bRoPE\b|旋转位置/i.test(text))continue;
    if(op==='kv_groups.v1'&&!/GQA|分组查询|键值头/i.test(text))continue;
    if(op==='gated_width.v1'&&!/GLU|门控前馈/i.test(text))continue;
    if(!inputs.every(v=>new RegExp('(?<![a-zA-Z0-9.\\-])'+v.replace('.','\\.')+'(?![a-zA-Z0-9%％]|\\.\\d)').test(text)))continue;
    out.push({op,inputs,source,heading:section.heading,name:names[op],
      words:op==='rope_shift.v1'&&inputs.join(',')==='0,1,2,3'&&/we know that/i.test(text)&&/of course we know/i.test(text)});
  }
  return out;
}
