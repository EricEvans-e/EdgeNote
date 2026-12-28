export interface Branch {
  id: string;
  label: string;
  depth: number;
  children: Branch[];
}

export interface MindmapNode {
  id: string;
  label: string;
  depth: number;
  lines: string[];
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
  side: 'left' | 'right' | 'center';
  branchIndex: number;
}

export interface MindmapCard {
  id: string;
  side: 'left' | 'right';
  x: number;
  y: number;
  width: number;
  height: number;
  branchIndex: number;
}

export interface MindmapLayout {
  nodes: MindmapNode[];
  edges: {from: string; to: string; side: 'left' | 'right'}[];
  cards: MindmapCard[];
  width: number;
  height: number;
  paddingX: number;
  paddingY: number;
}

export const MINDMAP_FONT: string;
export const MINDMAP_BRANCH_COLORS: readonly string[];
export function parseMindmap(source: string): Branch;
export function layoutMindmap(
  tree: Branch,
  measureText: (text: string, fontSize: number, fontWeight?: number) => number,
): MindmapLayout;
export function mindmapToSvg(layout: MindmapLayout): string;
