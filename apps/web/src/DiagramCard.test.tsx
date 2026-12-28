import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiagramCard } from './JobDetail';
import type { Diagram, Job } from './types';

const job = {
  id: 'job-42', revision: 3, status: 'ready',
  note: {
    diagram_specs: [{ kind: 'mindmap', title: '数据缓存', nodes: [{ id: 'cache', label: '近期缓存', kind: 'explanation', claim_refs: ['c1'] }], edges: [] }],
    sections: [{ heading: '缓存机制', claims: [{ claim_id: 'c1', text: '近期数据优先留在高速缓存中。', kind: 'source_claim', segment_ids: ['s0004', 's0005'] }] }],
  },
} as unknown as Job;
const diagram = { id: 'mindmap', kind: 'mindmap', title: '数据缓存', source: 'mindmap\n  root((数据缓存))', filename: 'mindmap.mmd', svg_filename: 'mindmap.svg', png_filename: 'mindmap.png', status: 'ready' } as Diagram;

describe('图示来源与导出', () => {
  it('显示已就绪图示的 PNG 下载入口', () => {
    const html = renderToStaticMarkup(<DiagramCard diagram={diagram} job={job} onUpdated={() => {}} readOnly={false} onSegment={() => {}} />);
    expect(html).toContain('/api/jobs/job-42/assets/mindmap.png');
    expect(html).toContain('.png');
  });

  it('将图节点映射到主张及其来源片段', () => {
    const html = renderToStaticMarkup(<DiagramCard diagram={diagram} job={job} onUpdated={() => {}} readOnly={false} onSegment={() => {}} />);
    expect(html).toContain('节点与来源');
    expect(html).toContain('近期缓存');
    expect(html).not.toContain('我的加工·解释');
    expect(html).not.toContain('来源主张');
    expect(html).not.toContain('待核查');
    expect(html).toContain('近期数据优先留在高速缓存中。');
    expect(html).toContain('s0004');
    expect(html).toContain('s0005');
  });
});
