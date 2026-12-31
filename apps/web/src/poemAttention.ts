import type { Job } from './types';

// The eight positions come from the archived 24:20 frame. Pair them with the
// two blocks in the online-softmax demonstration, using its first V column.
export const verse = Array.from('蒹葭苍苍白露为霜');
export const values = [1,2,3,4,9,10,11,12];
const logits = [10,7,12,10,15,18,16,14];

export function hasPoem(job:Job) {
  return job.status==='ready' && (job.id==='library-flash' || job.source?.bvid==='BV1irPTzGEhG')
    && /(?:固定|设)两块分数为/.test(job.markdown) && job.markdown.includes('在线 softmax')
    && job.segments.some(s=>s.segment_id==='s0094' && s.start_ms===328040);
}

function summarize(scores:number[], offset:number) {
  const max = Math.max(...scores);
  const weights = scores.map(s=>Math.exp(s-max));
  const sum = weights.reduce((a,b)=>a+b,0);
  const numerator = weights.reduce((a,w,i)=>a+w*values[offset+i],0);
  return {max,weights,sum,numerator,output:numerator/sum};
}

export function calculateVerse(shift=0) {
  const scores=logits.map((s,i)=>i<4?s:s+shift);
  const full=summarize(scores,0);
  const left=summarize(scores.slice(0,4),0);
  const right=summarize(scores.slice(4),4);
  const max=Math.max(left.max,right.max);
  const alpha=Math.exp(left.max-max), beta=Math.exp(right.max-max);
  const sum=alpha*left.sum+beta*right.sum;
  const numerator=alpha*left.numerator+beta*right.numerator;
  return {scores,full,left,right,max,alpha,beta,sum,numerator,output:numerator/sum,
    unscaled:(left.numerator+right.numerator)/(left.sum+right.sum)};
}
