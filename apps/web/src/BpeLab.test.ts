import { describe, expect, it } from 'vitest';
import { hasBpeLab, trainingRows, replay } from './BpeLab';
import samples from './bpeSamples.json';
import type { Job } from './types';

describe('BPE 分词实验', () => {
  it('重叠计数、并列规则和非重叠替换保留同一串字节', () => {
    for (const alternative of [false,true]) {
      const rows=trainingRows(alternative);
      expect(rows[0].counts[0]).toEqual(['aa',4]);
      expect(rows.map(x=>x.seq.length)).toEqual([11,9,7,5]);
      expect(rows[2].seq.map(t=>t.id).join('')).toBe(alternative?'WbdWbac':'ZYdZYac');
      expect(rows[3].seq.map(t=>t.id).join('')).toBe('XdXac');
      for(const row of rows)expect(row.seq.map(t=>t.value).join('')).toBe('aaabdaaabac');
    }
  });
  it('规则重放和重新计数都能解码，但只在按秩时形成 the 加空格', () => {
    for (const count of [1,10,12]) {
      for (const frequency of [true,false]) {
        const result=replay(count,frequency).at(-1)!;
        expect(result.map(x=>x.value).join('')).toBe('the '+'e '.repeat(count));
        expect(result[0].value).toBe(frequency?'th':'the ');
        expect(result.length).toBe(count+(frequency?2:1));
      }
    }
  });
  it('所有示例的 ID 片段都能逐字节拼回原文', () => {
    for(const table of Object.values(samples))for(const [s,parts] of Object.entries(table)){
      expect(parts.flatMap(pair=>pair[1])).toEqual(Array.from(new TextEncoder().encode(s)));
    }
  });
  it('只给第一讲的只读笔记加载这组分词示例', () => {
    const job={status:'ready',read_only:true,markdown:'aaabdaaabac',source:{bvid:'BV1cpCAzTE6T',page:1},segments:[{segment_id:'s0051',start_ms:1692183}]} as Job;
    expect(hasBpeLab(job)).toBe(true);
    expect(hasBpeLab({...job,source:{...job.source,page:2}})).toBe(false);
    expect(hasBpeLab({...job,read_only:false})).toBe(false);
  });
});
