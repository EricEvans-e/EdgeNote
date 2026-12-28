import {describe,expect,it} from 'vitest';
import {matrixA,matrixBias,matrixX,matrixY,scalarCounts,scalarOutput,tileCounts,tileOutput,tilePartial} from './MatmulLab';

describe('原片 4×4 矩阵乘法交互演算',()=>{
 it('复算动画画面中的输入矩阵、偏置和输出',()=>{
  expect(matrixY).toEqual([[79,95,70,80],[101,67,136,70],[104,106,70,80],[78,102,105,100]]);
  expect(matrixA[0].reduce((sum,a,k)=>sum+a*matrixX[k][0],matrixBias[0])).toBe(79);
 });
 it('逐个 K 复算左上 2×2 tile 的乘积与部分和',()=>{
  expect(tilePartial(0,1)).toEqual([[12,6],[32,16]]);
  expect(tilePartial(0,2)).toEqual([[54,62],[38,24]]);
  expect(tilePartial(0,3)).toEqual([[72,68],[92,42]]);
  expect(tilePartial(0,4)).toEqual([[77,93],[96,62]]);
 });
 it('每个 K 切片计入 4 个输入读取和 8 FLOPs，写回后总账为 88 words',()=>{
  expect(tileCounts(0)).toEqual({operands:4,bias:0,writes:0,total:4,flops:8});
  expect(tileCounts(1)).toEqual({operands:8,bias:0,writes:0,total:8,flops:16});
  expect(tileCounts(4)).toEqual({operands:16,bias:2,writes:4,total:22,flops:32});
  expect(tileCounts(19)).toEqual({operands:64,bias:8,writes:16,total:88,flops:128});
 });
 it('只显示已完成写回的输出，不提前揭示后续 tile 的数值',()=>{
  expect(scalarOutput(0)).toEqual([[79,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null]]);
  expect(tileOutput(0)).toEqual([[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null]]);
  expect(tileOutput(4)).toEqual([[79,95,null,null],[101,67,null,null],[null,null,null,null],[null,null,null,null]]);
  expect(tileOutput(5)).toEqual([[79,95,null,null],[101,67,null,null],[null,null,null,null],[null,null,null,null]]);
  expect(tileOutput(9)).toEqual([[79,95,70,80],[101,67,136,70],[null,null,null,null],[null,null,null,null]]);
 });
 it('复现原片搬运账，矩阵乘加 FLOPs 不随 tile 改变',()=>{
  expect(scalarCounts(15)).toEqual({operands:128,bias:16,writes:16,total:160,flops:128});
  expect(tileCounts(19)).toEqual({operands:64,bias:8,writes:16,total:88,flops:128});
 });
});
