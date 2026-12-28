import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VisualFigure, parseFlowchart } from './Visual';
import type { Diagram, Job } from './types';

const job = { id: 'library-cpu', title: '处理器', status: 'ready', source: {}, segments: [],
  note: null, diagrams: [], markdown: '', manual_edited: false } as unknown as Job;

describe('交互图示', () => {
  it('读取归档选择图的条件菱形、互斥边和图层组', () => {
    const graph = parseFlowchart('flowchart TD\n  subgraph unit["NPU 候选"]\n  NQ{"NPU 支持目标算子？"}\n  NC(["NPU 候选"])\n  end\n  NQ -->|"是"| NC');
    expect(graph?.nodes).toHaveLength(2);
    expect(graph?.nodes[0].shape).toBe('decision');
    expect(graph?.edges[0].label).toBe('是');
    expect(graph?.groups[0].nodeIds).toContain('NQ');
  });

  it('结构关系和来源入口都在选择节点后显示', () => {
    const diagram: Diagram = { id:'selection', kind:'process', title:'处理器选择', filename:'choice.mmd',
      source:'flowchart TD\n  NQ{"NPU 支持目标算子？"}\n  NC["NPU 候选"]\n  NQ -->|"是"| NC',
      status:'ready' };
    const html = renderToStaticMarkup(<VisualFigure diagram={diagram} job={job}
      overview={<img src="choice.svg" alt="处理器选择原图"/>} onSegment={()=>{}} />);
    expect(html).toContain('NPU 支持目标算子');
    expect(html).toContain('条件判断');
    expect(html).toContain('从此节点流出');
    expect(html).toContain('全图概览');
    expect(html).toContain('choice.svg');
    expect(html).toContain('vf-route-relation');
    expect(html).toContain('vf-source-panel');
  });

  it('不执行 Mermaid 图中的 HTML、脚本或外链', () => {
    expect(parseFlowchart('flowchart TD\n  A["<script>危险</script>"]\n  B["安全"]\n  A -->|"关系"| B')).toBeNull();
  });
});
