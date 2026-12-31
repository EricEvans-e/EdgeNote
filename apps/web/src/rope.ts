// Positions are absolute; all geometry and labels are derived from the same unrounded vectors.
export type Pair = readonly [number, number];
export const radians = (degrees:number)=>degrees*Math.PI/180;
export const baseKey:Pair=[1,0];
export const baseQuery:Pair=[Math.cos(radians(15)),Math.sin(radians(15))];

export function rotatePair([x,y]:Pair,phase:number):Pair {
  const c=Math.cos(phase),s=Math.sin(phase);
  return [x*c-y*s,x*s+y*c];
}

export function pairScore(i:number,j:number,omega:number){
  const k=rotatePair(baseKey,i*omega);
  const q=rotatePair(baseQuery,j*omega);
  return {k,q,dot:k[0]*q[0]+k[1]*q[1]};
}

export function rotationFrame(v:number[],t:number,angle:number){
  const ease=(x:number)=>x*x*(3-2*x);
  const move=ease(Math.min(1,t));
  const key=v[0]+(v[2]-v[0])*move;
  const query=v[1]+(v[3]-v[1])*move+ease(Math.max(0,t-1));
  return {key,query,ka:key*angle,qa:15+query*angle,...pairScore(key,query,radians(angle))};
}

// One 8-D head. Each pair repeats the same initial vectors to isolate frequency.
export function headScore(i:number,j:number){
  const pairs=Array.from({length:4},(_,r)=>{
    const omega=10000**(-2*r/8);
    return {omega,...pairScore(i,j,omega),ka:i*omega*180/Math.PI,qa:15+j*omega*180/Math.PI};
  });
  const dot=pairs.reduce((s,p)=>s+p.dot,0);
  return {pairs,dot,logit:dot/Math.sqrt(8)};
}

// A controlled candidate-set comparison, not a prediction from trained weights.
export function attentionRow(dot:number,extended:boolean){
  const logits=[dot/Math.SQRT2,1/Math.SQRT2,...(extended?[0,0]:[])];
  const values=[8,2,0,4];
  const exp=logits.map(x=>Math.exp(x));
  const total=exp.reduce((sum,n)=>sum+n,0);
  const weights=exp.map(x=>x/total);
  const contributions=weights.map((w,i)=>w*values[i]);
  return {logits,values,exp,total,weights,contributions,output:contributions.reduce((a,b)=>a+b,0)};
}
