import {describe,expect,it} from 'vitest';
import {bridgeUpdate,hasBridge} from './QLab';
import type {Job} from './types';

describe('过桥实验',()=>{
  it('概率加权的一步更新与两种落点的平均更新一致',()=>{
    const success=bridgeUpdate(0,.5,.8);
    const slip=bridgeUpdate(1,.5,.8);
    expect(success.next).toBeCloseTo(2.6);
    expect(slip.next).toBeCloseTo(.8);
    expect(success.expected).toBeCloseTo(3.3);
    expect(.75*success.next+.25*slip.next).toBeCloseTo((1+success.expected)/2);
  });
  it('终点不接未来估值；非终止转移受折扣和学习率影响',()=>{
    expect(bridgeUpdate(2,1,.95).target).toBe(1);
    expect(bridgeUpdate(0,1,.8).next).toBeCloseTo(4.2);
    expect(bridgeUpdate(0,.5,0).next).toBe(1);
  });
  it('只对已归档的准确来源显示专属交互例',()=>{
    const job={status:'ready',read_only:true,source:{bvid:'BV1buxDzzE9P'},markdown:'只走了一次，为什么写回 2.6'} as Job;
    expect(hasBridge(job)).toBe(true);
    expect(hasBridge({...job,source:{bvid:'BV-other'}})).toBe(false);
    expect(hasBridge({...job,read_only:false})).toBe(false);
  });
});
