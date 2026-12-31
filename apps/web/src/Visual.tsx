import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import type { Claim, Diagram, DiagramSpec, Job } from './types';
import { parseMindmap, type Branch } from '../scripts/mindmap-layout.mjs';
import './Visual.css';

type GraphNode = { id: string; label: string; claimRefs: string[]; group?: string; shape?: string };
type GraphEdge = { from: string; to: string; label: string };
type GraphGroup = { id: string; label: string; nodeIds: string[] };
type GraphData = { nodes: GraphNode[]; edges: GraphEdge[]; groups: GraphGroup[] };
type Position = GraphNode & { x: number; y: number; rank: number };

const safeId = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const shaped = /^([A-Za-z][A-Za-z0-9_]{0,63})(?:\["([^"]{1,500})"\]|\{"([^"]{1,500})"\}|\(\["([^"]{1,500})"\]\))$/;
const plainEdge = /^([A-Za-z][A-Za-z0-9_]{0,63})\s*-->\s*([A-Za-z][A-Za-z0-9_]{0,63})$/;
const labeledEdge = /^([A-Za-z][A-Za-z0-9_]{0,63})\s*-->\s*\|"([^"]{1,200})"\|\s*([A-Za-z][A-Za-z0-9_]{0,63})$/;

function decode(value: string) {
  return value.replace(/#(\d{1,7});/g, (_entity, digits: string) => {
    const point = Number(digits);
    return point >= 32 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : _entity;
  });
}

/** Read the project's restricted, data-only Mermaid flowchart subset. */
export function parseFlowchart(source: string): GraphData | null {
  if (!source || source.length > 70_000 || /[<\x00-\x08\x0b\x0c\x0e-\x1f]/.test(source)) return null;
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const groups: GraphGroup[] = [];
  const activeGroups: GraphGroup[] = [];
  for (const original of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = original.trim();
    if (!line || line.startsWith('%%') || /^flowchart\s+(?:TD|TB|LR|RL|BT)$/i.test(line)) continue;
    const groupStart = line.match(/^subgraph\s+([A-Za-z][A-Za-z0-9_]{0,63})\s*\["([^"]{1,200})"\]$/);
    if (groupStart) {
      const group = { id: groupStart[1], label: decode(groupStart[2]), nodeIds: [] as string[] };
      groups.push(group);
      activeGroups.push(group);
      continue;
    }
    if (line === 'end') {
      activeGroups.pop();
      continue;
    }
    const edge = labeledEdge.exec(line);
    const shortEdge = plainEdge.exec(line);
    if (edge || shortEdge) {
      const from = edge ? edge[1] : shortEdge![1];
      const to = edge ? edge[3] : shortEdge![2];
      edges.push({ from, to, label: edge ? decode(edge[2]) : '传递到' });
      continue;
    }
    const nodeMatch = shaped.exec(line);
    if (!nodeMatch) continue;
    const id = nodeMatch[1];
    if (nodes.has(id) || nodes.size >= 80) return null;
    const label = decode(nodeMatch[2] || nodeMatch[3] || nodeMatch[4]);
    const shape = nodeMatch[3] ? 'decision' : nodeMatch[4] ? 'start_end' : 'process';
    const group = activeGroups.at(-1);
    nodes.set(id, { id, label, claimRefs: [], shape, group: group?.id });
    if (group && !group.nodeIds.includes(id)) group.nodeIds.push(id);
  }
  if (nodes.size < 2 || edges.length > 180 || edges.some(edge => !nodes.has(edge.from) || !nodes.has(edge.to))) return null;
  return { nodes: [...nodes.values()], edges, groups };
}

function normalizeSpec(spec: DiagramSpec | undefined): GraphData | null {
  if (!spec || !Array.isArray(spec.nodes) || !Array.isArray(spec.edges)) return null;
  const nodes: GraphNode[] = spec.nodes
    .filter(node => safeId.test(node.id) && typeof node.label === 'string')
    .slice(0, 80)
    .map(node => ({ id: node.id, label: node.label, claimRefs: Array.isArray(node.claim_refs) ? node.claim_refs.filter((id): id is string => typeof id === 'string') : [], shape: (node as { shape?: string }).shape }));
  const available = new Set(nodes.map(node => node.id));
  const edges = (spec.edges as { from?: string; to?: string; label?: string }[])
    .filter(edge => typeof edge.from === 'string' && typeof edge.to === 'string' && available.has(edge.from) && available.has(edge.to))
    .slice(0, 180)
    .map(edge => ({ from: edge.from!, to: edge.to!, label: String(edge.label || '传递到') }));
  const extendedSpec = spec as DiagramSpec & { groups?: { id?: string; label?: string; node_ids?: string[] }[] };
  const groups = Array.isArray(extendedSpec.groups)
    ? (extendedSpec.groups || [])
        .filter(group => typeof group.label === 'string' && Array.isArray(group.node_ids))
        .map(group => ({ id: group.id || group.label!, label: group.label!, nodeIds: group.node_ids!.filter(id => available.has(id)) }))
    : [];
  for (const group of groups) for (const node of nodes) if (group.nodeIds.includes(node.id)) node.group = group.id;
  return nodes.length > 1 ? { nodes, edges, groups } : null;
}

function prepareGraph(diagram: Diagram, job: Job): GraphData | null {
  const spec = job.note?.diagram_specs?.find(item => item.id === diagram.id) || job.note?.diagram_specs?.find(item => item.kind === diagram.kind);
  if (spec && !diagram.manual_edited && !(job.body_edited ?? job.manual_edited)) return normalizeSpec(spec);
  if (!diagram.source.startsWith('flowchart ')) return null;
  return parseFlowchart(diagram.source);
}

function useEvidence(job: Job, node: GraphNode) {
  return useMemo(() => {
    const claims = job.note?.sections?.flatMap(section => section.claims || []) || [];
    const selectedIds = new Set(node.claimRefs);
    return claims.filter(claim => selectedIds.has(claim.claim_id));
  }, [job.note?.sections, node.claimRefs]);
}

function SourceLinks({ claims, job, onSegment }: { claims: Claim[]; job: Job; onSegment?: (id: string) => void }) {
  const available = new Set(job.segments.map(segment => segment.segment_id));
  return <div className="vf-evidence">
    {claims.length ? claims.map(claim => <article className="vf-evidence-item" key={claim.claim_id}>
      <p>{claim.text}</p>
      {claim.segment_ids.map(id => <button key={id} type="button" onClick={() => onSegment?.(id)} disabled={!onSegment || !available.has(id)} className="vf-source-link">查看字幕 <span>{id}</span><ArrowRight size={13} /></button>)}
    </article>) : <p className="vf-empty-evidence">当前图示没有与字幕绑定的节点引用。</p>}
  </div>;
}

function NodeInspector({ node, graph, job, onSegment, select }: { node: GraphNode; graph: GraphData; job: Job; onSegment?: (id: string) => void; select: (id: string) => void }) {
  const incoming = graph.edges.filter(edge => edge.to === node.id);
  const outgoing = graph.edges.filter(edge => edge.from === node.id);
  const claims = useEvidence(job, node);
  const group = graph.groups.find(item => item.nodeIds.includes(node.id));
  const byId = new Map(graph.nodes.map(item => [item.id, item]));
  function route(edge: GraphEdge, direction: 'input' | 'output', index: number) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return null;
    return <div className="vf-route" key={edge.from + edge.to + index}>
      <button type="button" className={'vf-route-node ' + (direction === 'output' ? 'selected' : '')} onClick={() => select(from.id)}>{from.label}</button>
      <button type="button" onClick={()=>select(direction==='input'?from.id:to.id)} className={'vf-route-relation ' + (direction === 'input' ? 'incoming' : 'outgoing')}>
        <span>{edge.label}</span><i aria-hidden="true">→</i>
      </button>
      <button type="button" className={'vf-route-node ' + (direction === 'input' ? 'selected' : '')} onClick={() => select(to.id)}>{to.label}</button>
    </div>;
  }
  return <div className="vf-node-detail">
    <header className="vf-node-heading">
      <div><span className="vf-kicker">{group?.label || '当前图示节点'}</span><h3>{node.label}</h3></div>
      <span className={'vf-shape-tag ' + (node.shape === 'decision' ? 'decision' : '')}>{node.shape === 'decision' ? '条件判断' : node.shape === 'start_end' ? '入口或结果' : '处理单元'}</span>
    </header>
    <div className="vf-neighbors">
      <section className="vf-relation-lane">
        <h4><span className="vf-lane-icon inbound">↓</span>进入此节点 <small>{incoming.length}</small></h4>
        {incoming.length ? incoming.map((edge, i) => route(edge, 'input', i)) : <p className="vf-no-route">流程入口</p>}
      </section>
      <div className="vf-selected-node"><span>所选单元</span><strong>{node.label}</strong></div>
      <section className="vf-relation-lane">
        <h4><span className="vf-lane-icon outbound">↑</span>从此节点流出 <small>{outgoing.length}</small></h4>
        {outgoing.length ? outgoing.map((edge, i) => route(edge, 'output', i)) : <p className="vf-no-route">没有后续关系</p>}
      </section>
    </div>
    <details className="vf-source-panel"><summary className="vf-kicker">查看依据 · {claims.length} 条</summary><SourceLinks claims={claims} job={job} onSegment={onSegment}/></details>
  </div>;
}

function GraphExplorer({ graph, job, overview, onSegment }: { graph: GraphData; job: Job; overview: ReactNode; onSegment?: (id: string) => void }) {
  const [selected, setSelected] = useState(graph.nodes[0]?.id || '');
  const [focus,setFocus]=useState(()=>typeof window!=='undefined'&&window.innerWidth<720);
  const follow=(id:string)=>{setSelected(id);setFocus(true)};
  const selectId = useId();
  useEffect(() => {
    if (!graph.nodes.some(node => node.id === selected)) setSelected(graph.nodes[0]?.id || '');
  }, [graph, selected]);
  const node = graph.nodes.find(item => item.id === selected) || graph.nodes[0];
  const index = Math.max(0, graph.nodes.findIndex(item => item.id === node.id));
  return <div className="vf-graph-explorer">
    <div className="map-actions">
      <button aria-pressed={!focus} onClick={()=>setFocus(false)}>全图概览</button>
      <button aria-pressed={focus} onClick={()=>setFocus(true)}>沿节点探索</button>
      <span className="vf-mode-hint">{focus?'选中关系或节点，沿着数据前进':'静态原图 · 点击放大'}</span>
    </div>
    <div hidden={focus} className="vf-overview">
      <div className="vf-overview-media">{overview}</div>
    </div>
    <div hidden={!focus}>
    <div className="vf-explore-bar">
      <label htmlFor={selectId}>查看图中单元</label>
      <select id={selectId} value={node.id} onChange={event => follow(event.target.value)}>
        {graph.nodes.map((item, i) => <option key={item.id} value={item.id}>{String(i + 1).padStart(2,'0')}　{item.label}</option>)}
      </select>
      <span className="vf-explore-count">{index + 1} / {graph.nodes.length}</span>
    </div>
    <NodeInspector key={node.id} node={node} graph={graph} job={job} onSegment={onSegment} select={follow}/>
    </div>
    <div className="vf-pick" aria-label="选择起点">{graph.nodes.map((n,i)=>
      <button key={n.id} aria-pressed={focus&&n===node} onClick={()=>follow(n.id)}>{i+1}　{n.label}</button>)}</div>
  </div>;
}

function TreeBranch({ node, selected, select, depth = 0 }: { node: Branch; selected: string; select: (node: Branch) => void; depth?: number }) {
  return <details className={'vf-tree-branch depth-' + Math.min(depth,3)} open={depth === 0}>
    <summary onClick={() => select(node)}><span className={selected===node.id?'current':''}>{node.label}</span>{node.children.length > 0 && <ChevronDown className="vf-tree-chevron" size={15}/>}</summary>
    {node.children.length > 0 && <ul>{node.children.map(child=><li key={child.id}><TreeBranch node={child} selected={selected} select={select} depth={depth+1}/></li>)}</ul>}
  </details>;
}

function Mindmap({ diagram, graph, overview, onSegment, job }: { diagram: Diagram; graph: GraphData | null; overview: ReactNode; onSegment?: (id:string)=>void; job:Job }) {
  const sourceTree = useMemo(() => { try { return parseMindmap(diagram.source); } catch { return null; } }, [diagram.source]);
  const nodes = graph?.nodes || [];
  const tree = sourceTree || (nodes.length ? {
    id:'generated-root',label:diagram.title,depth:0,children:nodes.map(node=>({id:node.id,label:node.label,depth:1,children:[]})),
  } : null);
  const [activeBranch,setActiveBranch] = useState<string|null>(null);
  const [focus,setFocus] = useState<Branch|null>(null);
  const focusedNode = focus && (graph?.nodes.find(node => node.id===focus.id) || graph?.nodes.find(node=>node.label===focus.label));
  const focusForEvidence = focusedNode || graph?.nodes[0] || {id:'none',label:'',claimRefs:[]};
  const claims = useEvidence(job, focusForEvidence);
  if (!tree || tree.children.length === 0) return <div className="vf-fallback">{overview}</div>;
  const topBranches = tree.children;
  return <div className="vf-mindmap">
    <div className="map-index" aria-label="聚焦思维导图分支">
      <button aria-pressed={!activeBranch} onClick={()=>setActiveBranch(null)}>全图</button>
      {topBranches.map(branch=><button key={branch.id} aria-pressed={activeBranch===branch.id} onClick={()=>setActiveBranch(activeBranch===branch.id?null:branch.id)}>{branch.label}</button>)}
    </div>
    <div className="vf-tree-layout">
      <div className="vf-tree-root"><span>主题</span><strong>{tree.label}</strong></div>
      <div className="vf-tree-branches">{topBranches.filter(branch=>!activeBranch || branch.id===activeBranch).map(branch=>
        <article className="vf-tree-card" key={branch.id}>
          <TreeBranch node={branch} selected={focus?.id || ''} select={setFocus}/>
        </article>)}</div>
      {focusedNode && graph && <NodeInspector node={focusedNode} graph={graph} job={job} onSegment={onSegment} select={id=>setFocus({id,label:graph.nodes.find(n=>n.id===id)?.label||id,depth:1,children:[]})}/>}
    </div>
    <details className="vf-original"><summary>查看原始思维导图</summary>{overview}</details>
  </div>;
}

export function VisualFigure({ diagram, job, overview, onSegment }: { diagram: Diagram; job: Job; overview: ReactNode; onSegment?: (id:string)=>void }) {
  const graph = useMemo(()=>prepareGraph(diagram,job),[diagram,job]);
  if (diagram.kind === 'mindmap') return <section className="visual-figure vf-indigo" aria-label={diagram.title}><Mindmap diagram={diagram} graph={graph} overview={overview} onSegment={onSegment} job={job}/></section>;
  if (!graph) return <section className="visual-figure vf-indigo"><div className="vf-fallback">{overview}<p>交互结构暂不可用，可查看上方原始图示。</p></div></section>;
  return <section className="visual-figure vf-indigo" aria-label={diagram.title}>
    <GraphExplorer graph={graph} job={job} overview={overview} onSegment={onSegment}/>
  </section>;
}
