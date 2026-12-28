import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { flashStateAt, gpuBranchResults, hasWalkthrough, parseProcessTransition, Walkthrough } from './Walkthrough';
import type { Job } from './types';

const flashMarkdown = readFileSync(resolve(process.cwd(), '../../笔记/20261125-FlashAttention-显存与速度优化机制/笔记.md'), 'utf8');
const cpuMarkdown = readFileSync(resolve(process.cwd(), '../../笔记/20261117-CPU-GPU-NPU/笔记.md'), 'utf8');

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', title: '知识笔记', status: 'ready', stage: 'ready', progress: 100, message: '',
    created_at: '', updated_at: '', source: {}, options: {}, segments: [], note: null,
    markdown: '', diagrams: [], revision: 1, manual_edited: false,
    ...overrides,
  };
}

describe('知识笔记过程演示', () => {
  it('为 FlashAttention 两块演算展示关键状态和归一化结果', () => {
    const current = job({
      id: 'library-flash',
      read_only: true, manual_edited: true, body_edited: true,
      markdown: flashMarkdown,
      segments: [{ segment_id: 's0384', start_ms: 1_206_670, end_ms: 1_363_880, text: '计算示例。' }],
    });
    const html = renderToStaticMarkup(<Walkthrough job={current} onSegment={() => {}} />);
    expect(hasWalkthrough(current)).toBe(true);
    expect(html).toContain('行最大值 m');
    expect(html).toContain('更新最大值');
    expect(html).toContain('s0384');
    expect(html).toContain('aria-label="自动播放演示"');
    expect(flashStateAt(2)).toEqual({ m: 'ln 8', l: '1.500', u: '3.500', oldL: '1.500', scaledL: '0.375', oldU: '3.500', scaledU: '0.875', blockL: '1.500', blockU: '9.500' });
    expect(flashStateAt(3)).toMatchObject({ m: 'ln 8', l: '1.875', u: '10.375' });
    expect(flashStateAt(4)).toMatchObject({ m: 'ln 8', l: '1.875', u: '10.375' });
  });

  it('为原有 GPU 分支示例保留四个输入、并行路径和原顺序结果', () => {
    const current = job({
      id: 'library-cpu', read_only: true,
      markdown: cpuMarkdown,
      segments: [{ segment_id: 's0066', start_ms: 145_130, end_ms: 147_170, text: '经过这一行的判断之后' }],
    });
    const html = renderToStaticMarkup(<Walkthrough job={current} />);
    expect(hasWalkthrough(current)).toBe(true);
    expect(html).toContain('线程 1');
    expect(html).toContain('输入 a');
    expect(gpuBranchResults()).toEqual([6, 17, 8, 25]);
    expect(html).toContain('实际调度依赖架构与编译方式');
  });

  it('为知识库原始条目的真实 CPU/GPU 示例挂接字幕证据', () => {
    const current = job({
      id: 'library-cpu', read_only: true, manual_edited: true, body_edited: true,
      markdown: cpuMarkdown,
      segments: [{ segment_id: 's0066', start_ms: 145_130, end_ms: 147_170, text: '经过这一行的判断之后' }],
    });
    const html = renderToStaticMarkup(<Walkthrough job={current} onSegment={() => {}} />);
    expect(hasWalkthrough(current)).toBe(true);
    expect(html).toContain('a &gt; 10');
    expect(html).toContain('s0066');
  });

  it('从过程图结构和步骤创建交互式示例', () => {
    const current = job({
      note: {
        diagram_specs: [{
          kind: 'process', title: '缓存读取', example: '地址 0x10',
          nodes: [{ id: 'input', label: '输入地址', kind: 'source_claim', claim_refs: ['c1'] }, { id: 'cache', label: '检查缓存', kind: 'source_claim', claim_refs: ['c2'] }],
          edges: [{ from: 'input', to: 'cache', label: '提交地址' }],
          steps: [{ node_id: 'input', action: '读取地址', data: '从 CPU 发出地址 0x10' }, { node_id: 'cache', action: '检查缓存', data: '命中缓存，返回数据 7' }],
        }],
        sections: [{ heading: '缓存', claims: [
          { claim_id: 'c1', text: '输入地址进入处理单元。', kind: 'source_claim', segment_ids: ['s0001'] },
          { claim_id: 'c2', text: '缓存命中返回数据。', kind: 'source_claim', segment_ids: ['s0002'] },
        ] }],
      } as unknown as Job['note'],
      segments: [
        { segment_id: 's0001', start_ms: 0, end_ms: 1000, text: '输入地址。' },
        { segment_id: 's0002', start_ms: 1000, end_ms: 2000, text: '命中缓存返回数据七。' },
      ],
    });
    const html = renderToStaticMarkup(<Walkthrough job={current} onSegment={() => {}} />);
    expect(hasWalkthrough(current)).toBe(true);
    expect(html).toContain('地址 0x10');
    expect(html).toContain('读取地址');
    expect(html).toContain('s0001');
    expect(html).toContain('aria-label="上一步"');
    expect(html).toContain('查看本步来源');
  });

  it('只解析明确标注的输入、操作和输出，不执行或猜测公式', () => {
    expect(parseProcessTransition('输入：地址 0x10；操作：检查缓存标签；输出：命中，返回数据 7')).toEqual({
      input: '地址 0x10', operation: '检查缓存标签', output: '命中，返回数据 7',
    });
    expect(parseProcessTransition('输入: x=3; 运算: y=x+1; 输出: y=4')).toEqual({
      input: 'x=3', operation: 'y=x+1', output: 'y=4',
    });
    expect(parseProcessTransition('  输入 ： x=3； 操作: 比较 x； 输出 ： x>0  ')).toEqual({
      input: 'x=3', operation: '比较 x', output: 'x>0',
    });
    expect(parseProcessTransition('输入：x=3；输出：y=4')).toBeUndefined();
    expect(parseProcessTransition('y=x+1')).toBeUndefined();
  });

  it('逐步展示真实输入和操作，先隐藏输出并保留来源入口', () => {
    const current=job({
      note:{
        diagram_specs:[{
          kind:'process',title:'缓存命中',example:'输入地址 0x10，缓存标签为 0x10。',
          nodes:[{id:'query',label:'查询缓存',kind:'source_claim',claim_refs:['c1','c2']},
            {id:'result',label:'命中，返回数据 7',kind:'source_claim',claim_refs:['c2']}],
          edges:[{from:'query',to:'result',label:'命中后取数'}],
          steps:[
            {node_id:'query',action:'查询标签',data:'输入：地址 0x10；操作：比较地址与缓存标签；输出：命中，返回数据 7'},
            {node_id:'query',action:'返回缓存值',data:'输入：命中结果；操作：读取缓存数据；输出：数据 7'},
          ],
        }],
        sections:[{heading:'缓存机制',claims:[
          {claim_id:'c1',text:'未提供来源定位。',kind:'source_claim',segment_ids:[]},
          {claim_id:'c2',text:'比较后命中并返回数据。',kind:'source_claim',segment_ids:['s0002']},
        ]}],
      } as unknown as Job['note'],
      segments:[{segment_id:'s0002',start_ms:1000,end_ms:2000,text:'比较后命中并返回数据七。'}],
    });
    const html=renderToStaticMarkup(<Walkthrough job={current} onSegment={()=>{}}/>);
    expect(hasWalkthrough(current)).toBe(true);
    expect(html).toContain('aria-label="第 1 步的数据变化"');
    expect(html).toContain('地址 0x10');
    expect(html).toContain('比较地址与缓存标签');
    expect(html).toContain('揭晓本步输出');
    expect(html).not.toContain('命中，返回数据 7');
    expect(html).toContain('查看本步来源 · s0002');
  });

  it('人工修订正文后隐藏基于旧结构的演示', () => {
    const current = job({
      id: 'library-flash', body_edited: true,
      markdown: '固定两块分数为 x，结果 83/15。',
    });
    expect(hasWalkthrough(current)).toBe(false);
    expect(renderToStaticMarkup(<Walkthrough job={current} />)).toBe('');
  });
});
