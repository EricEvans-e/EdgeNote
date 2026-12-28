import {describe,expect,it} from 'vitest';
import {calculateVerse} from './poemAttention';

describe('蒹葭逐块复算',()=>{
  it('原片两块用不同基准时，直接相加会改变结果',()=>{
    const result=calculateVerse();
    expect(result.output).toBeCloseTo(10.08259764,8);
    expect(result.unscaled).toBeCloseTo(6.3876,4);
    expect(result.full.weights[5]/result.full.sum).toBeCloseTo(.828772,6);
  });
  it('前块、后块各自领先及同分时都与完整 softmax 一致',()=>{
    for(let shift=-10;shift<=2;shift++){
      const calc=calculateVerse(shift);
      expect(calc.output).toBeCloseTo(calc.full.output,12);
      expect(calc.sum).toBeCloseTo(calc.full.sum,12);
      if(shift===-6) expect(calc.output).toBeCloseTo(calc.unscaled,12);
    }
  });
});
