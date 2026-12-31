import {describe,it,expect} from 'vitest';
import {experiments,mergeRows,trial,qUpdate} from './experiments';
import type {Job} from './types';
import {rotationFrame} from './MotionLab';
import {attentionRow,headScore,rotatePair} from './rope';
import {storyIndex} from './SceneDesk';

const sample = (op:string,inputs:string[],expected:string,text:string)=>({
  status:'ready', diagrams:[], segments:[{segment_id:'s1'}], note:{
    sections:[{heading:'动手做',claims:[{text,kind:'explanation',claim_id:'c1',segment_ids:['s1']}]}],
    diagram_specs:[{kind:'process',nodes:[],experiments:[{op,inputs,expected,claim_id:'c1'}]}]
  }
}) as unknown as Job;

describe('按主张挂载实验，不依赖视频编号',()=>{
  it('RoPE 在平移中保持点积；只改间隔后可复算，并能按动作找到对应分镜',()=>{
    const job=sample('rope_shift.v1',['0','1','2','3'],'1','RoPE 的位置对照为 (0,1) 和 (2,3)。');
    const lab=experiments(job)[0];
    expect(lab.op).toBe('rope_shift.v1');
    expect(lab.name).toContain('RoPE');
    const frame=(t:number)=>rotationFrame(lab.inputs.map(Number),t,30);
    for(const t of [0,.5,1])expect(frame(t).dot).toBeCloseTo(Math.SQRT1_2,10);
    expect(frame(2).dot).toBeCloseTo(.2588190451,8);
    const index=storyIndex(job,[{key:'@rope_shift.v1',title:'RoPE',name:lab.name,lab}]);
    expect(index.find(r=>r.terms.includes('只改间隔'))?.cut).toMatchObject({cue:2,source:'s1'});
    expect(experiments(sample('rope_shift.v1',['0','1','2','4'],'1','RoPE (0,1) 到 (2,4)'))).toEqual([]);
  });
  it('二维旋转保持长度，每一对不同转速的坐标都满足相对位置不变性',()=>{
    const [x,y]=rotatePair([3,4],Math.PI/2);
    expect(x).toBeCloseTo(-4,12);
    expect(y).toBeCloseTo(3,12);
    expect(Math.hypot(x,y)).toBeCloseTo(5,12);
    const initial=headScore(0,1);
    expect(initial.logit).toBeCloseTo(1.120170481,8);
    for(const gap of [1,3,65,1025]){
      const a=headScore(0,gap),b=headScore(2,2+gap);
      b.pairs.forEach((pair,i)=>expect(pair.dot).toBeCloseTo(a.pairs[i].dot,10));
      expect(a.logit).toBeCloseTo(b.logit,10);
    }
  });
  it('同一打分增加两个零分键会增加分母，并改变对 V 的加权和',()=>{
    const base=attentionRow(Math.SQRT1_2,false),prefix=attentionRow(Math.SQRT1_2,true);
    expect(prefix.exp[0]).toBeCloseTo(base.exp[0],12);
    expect(prefix.total-base.total).toBeCloseTo(2,12);
    expect(prefix.weights.reduce((a,b)=>a+b,0)).toBeCloseTo(1,12);
    expect(base.weights[0]).toBeCloseTo(.44840759,7);
    expect(prefix.weights[0]).toBeCloseTo(.29042960,7);
    expect(base.output).toBeCloseTo(4.69045,4);
    expect(prefix.output).toBeCloseTo(3.74258,4);
  });
  it('拒绝不整除的分组、错误的比例和没有语境的数字',()=>{
    const kv=(g:string,expected:string)=>experiments(sample('kv_groups.v1',['8',g],expected,'GQA 8 个头，共 '+g+' 组。'));
    expect(kv('2','0.25')).toHaveLength(1);
    expect(kv('3','0.375')).toHaveLength(0);
    expect(kv('2','4')).toHaveLength(0);
    expect(experiments(sample('gated_width.v1',['2','3','4'],'2.66666667','SwiGLU 由 2 改为 3，原宽度 4 倍。'))).toHaveLength(1);
    expect(experiments(sample('gated_width.v1',['2','3','4'],'2.66666667','章节 2、3、4'))).toEqual([]);
  });
  it('不同输入词表仍可逆，重叠窗口不复用位置',()=>{
    for(const input of ['aaaa','aaa','ababba','banana','aabbccddeeffgghh']){
      for(const order of [true,false]){
        const rows=mergeRows(input,8,order);
        for(const [index,row] of rows.entries()){
          expect(row.seq.map(t=>t.value).join('')).toBe(input);
          if(index)expect(row.seq.length).toBe(rows[index-1].seq.length-rows[index-1].starts.size);
        }
      }
    }
    expect(mergeRows('aaaa',3)[0].windows).toEqual([0,1,2]);
    expect([...mergeRows('aaaa',3)[0].starts]).toEqual([0,2]);
    expect(experiments(sample('pair_merge.v1',['aaaa'],'2','取 aaaa 训练'))).toHaveLength(1);
  });
  it('独立重试与 Q 更新核对输入、结果和边界',()=>{
    const job=sample('independent_trials.v1',['0.4','3','5'],'0.92224','独立尝试，概率为 0.4，比较 3 次与 5 次。');
    expect(experiments(job)[0]?.heading).toBe('动手做');
    expect(trial(.4,5).attempts).toBeCloseTo(2.3056);
    expect(trial(0,5).attempts).toBe(5);
    expect(trial(1,5).attempts).toBe(1);
    expect(qUpdate(1,1,4,.5,0).next).toBe(1);
    expect(experiments(sample('q_update.v1',['1','1','4','0.5','0.8'],'2.6','原值 1 奖励 1 最大 4 学习率 0.5 折扣 0.8。'))).toHaveLength(1);
    expect(experiments({...job,body_edited:true})).toHaveLength(0);
    expect(experiments({...job,segments:[]})).toHaveLength(0);
  });
  it('等号、伪造读数、无依据的概率与未知协议',()=>{
    for(const [op,inputs,result,text,accepted] of [
      ['threshold_ge.v1',['70','70'],'1','70 ≥ 70',1],
      ['threshold_ge.v1',['70','70'],'0','70 ≥ 70',0],
      ['threshold_ge.v1',['7','1'],'1','70 ≥ 1',0],
      ['independent_trials.v1',['0.4','3','5'],'0.92224','0.4，3 次与 5 次',0],
      ['run.v2',['1'],'1','1',0],
    ] as const) expect(experiments(sample(op,[...inputs],result,text))).toHaveLength(accepted);
  });
});
