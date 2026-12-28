import { ChevronDown, Layers3 } from 'lucide-react';
import type { Diagram, Job } from './types';

export function DiagramEvidence({ diagram, job, onSegment }: { diagram: Diagram; job: Job; onSegment: (id: string) => void }) {
  const spec = job.note?.diagram_specs?.find(item => item.id === diagram.id) || job.note?.diagram_specs?.find(item => item.kind === diagram.kind);
  const nodes = spec?.nodes || [];
  const claims = new Map(job.note?.sections?.flatMap(section => section.claims || []).map(claim => [claim.claim_id, claim]) || []);
  const segments = new Set(job.segments?.map(segment => segment.segment_id));
  return <details className="diagram-evidence"><summary><span><Layers3 size={14} />节点与来源 <span className="count-label">{nodes.length}</span></span><ChevronDown size={14} /></summary>
    <div className="diagram-evidence-body">{nodes.length ? <><p className="field-help">每个节点都连接到对应的笔记内容及其来源片段。</p>{nodes.map(node => <div className="evidence-node" key={node.id}>
      <div className="evidence-node-heading"><strong>{node.label}</strong></div>
      {node.claim_refs?.length ? node.claim_refs.map(ref => { const claim = claims.get(ref); return claim ? <div className="evidence-claim" key={ref}><div className="evidence-claim-meta"><span>{ref}</span></div><p>{claim.text}</p><div className="evidence-segment-links">{claim.segment_ids?.length ? claim.segment_ids.map(id => <button type="button" key={id} disabled={!segments.has(id)} onClick={() => onSegment(id)} title={segments.has(id) ? '查看对应来源片段' : '找不到此来源片段'}>{id}{!segments.has(id) && ' · 找不到'}</button>) : <span className="evidence-unresolved">没有关联的来源片段</span>}</div></div> : <p className="evidence-unresolved" key={ref}>没有找到对应的笔记内容。</p>; }) : <p className="evidence-unresolved">此节点未关联笔记内容。</p>}
    </div>)}</> : <p className="field-help">本图未记录结构化的节点来源。可在「来源片段」中核对原始材料。</p>}</div>
  </details>;
}
