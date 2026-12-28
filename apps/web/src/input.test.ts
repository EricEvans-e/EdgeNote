import { describe, expect, it } from 'vitest';
import { canStartJob, formatTime, originalVideoLink, validateInput } from './input';

describe('创建任务的输入边界', () => {
  it('空输入需要链接或文件', () => {
    expect(validateInput({ input: ' ', hasFile: false, timeline: 'local', offset: '0' })).toContain('链接');
  });
  it('允许只上传字幕并明确本地时间', () => {
    expect(validateInput({ input: '', hasFile: true, timeline: 'local', offset: '0' })).toBeNull();
  });
  it('片段偏移必须是非负数字', () => {
    expect(validateInput({ input: '', hasFile: true, timeline: 'offset', offset: '-1' })).toContain('起点');
    expect(validateInput({ input: '', hasFile: true, timeline: 'offset', offset: 'NaN' })).toContain('起点');
  });
  it('未配置模型不能启动生成', () => {
    expect(canStartJob(false, false, null)).toBe(false);
    expect(canStartJob(true, false, null)).toBe(true);
  });
});

describe('来源时间定位', () => {
  it('只有映射到原视频的时间才生成跳转', () => {
    expect(originalVideoLink({ url: 'https://www.bilibili.com/video/BV123?p=2', page: 2 }, { start_ms: 12345, end_ms: 15000, timeline_id: 'local' })).toBeNull();
    expect(originalVideoLink({ url: 'https://www.bilibili.com/video/BV123?p=2', page: 2 }, { start_ms: 12345, end_ms: 15000, timeline_id: 'original' })).toBe('https://www.bilibili.com/video/BV123?p=2&t=12');
  });
  it('映射时间已是原视频绝对时间，不重复累加审计偏移', () => {
    expect(originalVideoLink({ url: 'https://www.bilibili.com/video/BV123', page: 3 }, { start_ms: 62000, end_ms: 65000, timeline_id: 'original', source_offset_ms: 60000 })).toBe('https://www.bilibili.com/video/BV123?p=3&t=62');
  });
  it('拒绝非视频域名与无明确映射的段落', () => {
    expect(originalVideoLink({ url: 'javascript:alert(1)', page: 1 }, { start_ms: 0, end_ms: 1000, timeline_id: 'original' })).toBeNull();
    expect(originalVideoLink({ url: 'https://www.bilibili.com/video/BV123' }, { start_ms: 0, end_ms: 1000 })).toBeNull();
  });
  it('时间按真实秒数格式化', () => {
    expect(formatTime(3_661_000)).toBe('1:01:01');
    expect(formatTime(9_000)).toBe('00:09');
  });
});
