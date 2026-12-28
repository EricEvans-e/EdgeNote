// A deliberately small Mermaid mindmap reader. Source remains data throughout;
// no Mermaid directives, HTML, styles, links or JavaScript are evaluated here.
const shapedNode = /^([A-Za-z][A-Za-z0-9_]{0,63})(?:\["([^"<>\r\n`]{1,500})"\]|\(\("([^"<>\r\n`]{1,500})"\)\)|\(\(([^\[\](){}"<>`]{1,500})\)\))$/u;
const plainNode = /^[^\[\](){}<>"`:%;=|]{1,500}$/u;
const directive = /^(?:click|style|class|classDef|linkStyle|script|init|subgraph|end)\b/i;
export const MINDMAP_FONT = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
export const MINDMAP_BRANCH_COLORS = Object.freeze([
  '#354eac', '#1462ae', '#087967', '#b64e18', '#6240a2', '#40577e', '#a03663',
]);

function decodeLabel(value) {
  return value.replace(/#(\d{1,7});/g, (entity, number) => {
    const point = Number(number);
    return point >= 32 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
  });
}

export function parseMindmap(source) {
  if (typeof source !== 'string' || source.length > 70000 || /[<>`\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(source)) throw new Error('Mindmap source is outside the safe text grammar');
  const lines = source.replace(/^\uFEFF/u, '').split(/\r?\n/u).filter(line => line.trim());
  if (lines.shift()?.trim() !== 'mindmap' || !lines.length || lines.length >= 500) throw new Error('Expected a safe mindmap with one root');
  let root;
  const stack = [], ids = new Set();
  lines.forEach((line, index) => {
    const indent = line.match(/^ */u)[0].length;
    const content = line.slice(indent).trimEnd();
    const match = shapedNode.exec(content);
    const depth = indent / 2 - 1;
    if (indent < 2 || indent % 2 || depth > stack.length || (index === 0 && depth !== 0) || directive.test(content) || (!match && !plainNode.test(content)) || /\t/u.test(line)) throw new Error(`Unsafe mindmap syntax at node ${index + 1}`);
    const id = match ? match[1] : `plain-node-${index}`;
    if (ids.has(id) || (depth === 0 && root)) throw new Error('Mindmap requires unique nodes and one root');
    ids.add(id);
    const node = { id, label: decodeLabel(match ? match[2] ?? match[3] ?? match[4] : content), depth, children: [] };
    if (depth === 0) root = node;
    else stack[depth - 1].children.push(node);
    stack[depth] = node;
    stack.length = depth + 1;
  });
  return root;
}

// Keep English terms together where possible while retaining every original
// character, including spaces. Oversized words still wrap without truncation.
function wrapLabel(label, maxWidth, fontSize, measureText) {
  const tokens = label.match(/[A-Za-z0-9_]+|[^A-Za-z0-9_]/gu) || [];
  const lines = [];
  let line = '';
  for (const token of tokens) {
    if (measureText(line + token, fontSize) <= maxWidth) { line += token; continue; }
    if (line) { lines.push(line); line = ''; }
    if (measureText(token, fontSize) <= maxWidth) { line = token; continue; }
    for (const character of token) {
      if (line && measureText(line + character, fontSize) > maxWidth) { lines.push(line); line = ''; }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const number = value => Number(value.toFixed(2));
const xml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function layoutMindmap(tree, measureText) {
  const nodes = [], edges = [], cards = [];
  const paddingX = 18, paddingY = 6, margin = 36;
  const cardWidth = 436, columnGap = 46, cardGap = 26, paperTop = 80;
  const rootSize = 312;
  const columns = tree.children.length > 1 ? 2 : tree.children.length;
  const width = margin * 2 + rootSize + columns * (cardWidth + columnGap);
  const rootX = margin + (columns ? cardWidth + columnGap : 0);
  const split = Math.ceil(tree.children.length / 2);
  const sideCursors = { left: paperTop, right: paperTop };

  function nodeBox(node, width, x, y, side, branchIndex) {
    const fontSize = node.depth === 0 ? 29 : node.depth === 1 ? 23 : 20;
    const fontWeight = node.depth <= 1 ? 700 : 500;
    const lineHeight = Math.ceil(fontSize * 1.45);
    const maxTextWidth = node.depth === 0 ? Math.min(238, width - paddingX * 2) : width - paddingX * 2;
    const lines = wrapLabel(node.label, maxTextWidth, fontSize, (text, size) => measureText(text, size, fontWeight));
    return {
      id: node.id, label: node.label, depth: node.depth, lines, fontSize, fontWeight, lineHeight,
      x, y, width, height: lines.length * lineHeight + paddingY * 2,
      side, branchIndex,
    };
  }
  const root = nodeBox(tree, rootSize, rootX, 0, 'center', 0);
  // Grow tall root subjects into a capsule. Its title stays editable even
  // when a chapter's topic contains unusually long mixed-language text.
  root.height = Math.max(rootSize, root.height + 90);
  nodes.push(root);

  for (const [branchIndex, branch] of tree.children.entries()) {
    const side = branchIndex < split ? 'left' : 'right';
    const x = side === 'left' ? margin : rootX + rootSize + columnGap;
    const y = sideCursors[side];
    const card = { id: branch.id, side, x, y, width: cardWidth, height: 0, branchIndex };
    const title = nodeBox(branch, cardWidth - 120, x + 58, y + 20, side, branchIndex);
    nodes.push(title);
    edges.push({ from: root.id, to: branch.id, side });
    let nextY = title.y + title.height + 17;

    function addDescendants(parent) {
      for (const child of parent.children) {
        // Descend into the card rather than adding another landscape column.
        // Diminishing indentation reserves usable text width at any depth.
        const inset = Math.round(136 * (1 - 0.88 ** (child.depth - 2)));
        const offset = 41 + inset;
        const node = nodeBox(child, cardWidth - offset - 12, x + offset, nextY, side, branchIndex);
        nodes.push(node);
        edges.push({ from: parent.id, to: child.id, side });
        nextY += node.height + 2;
        addDescendants(child);
      }
    }
    addDescendants(branch);
    card.height = Math.max(99, nextY - y + 12);
    cards.push(card);
    sideCursors[side] += card.height + cardGap;
  }

  const contentHeight = Math.max(root.height, ...Object.values(sideCursors).map(y => y - paperTop - cardGap));
  for (const side of ['left', 'right']) {
    if (sideCursors[side] === paperTop) continue;
    const offset = (contentHeight - (sideCursors[side] - paperTop - cardGap)) / 2;
    for (const box of [...cards, ...nodes]) if (box.side === side) box.y += offset;
  }
  root.y = paperTop + (contentHeight - root.height) / 2;
  const height = Math.ceil(paperTop + contentHeight + margin);
  return { nodes, edges, cards, width, height, paddingX, paddingY };
}

const BRANCH_ICONS = [
  'M2 3H24V23H2Z M2 10H24 M2 16H24 M10 3V23 M17 3V23',
  'M3 3V8Q3 13 8 13H19Q24 13 24 18V23 M3 23V18Q3 13 8 13 M24 3V8Q24 13 19 13',
  'M13 1L25 8V20L13 26L1 20V8Z M1 8L13 15L25 8 M13 15V26',
  'M3 22H23 M5 17L15 7L20 12L10 22H5Z M16 6L19 3L24 8L21 11',
  'M13 1A12 12 0 1 0 13.01 1 M18 7L15 15L7 19L11 10Z',
  'M13 1A12 12 0 1 0 13.01 1 M7 13L11 17L20 8',
  'M2 5H9V12H2Z M17 14H24V21H17Z M9 8H19V14 M17 18H7V12',
];

function rect(x, y, width, height, radius, fill, extra = '') {
  return `<rect x="${number(x)}" y="${number(y)}" width="${number(width)}" height="${number(height)}" rx="${radius}" fill="${fill}" ${extra}/>`;
}

function branchColor(index) {
  return MINDMAP_BRANCH_COLORS[index % MINDMAP_BRANCH_COLORS.length];
}

export function mindmapToSvg(layout) {
  const { nodes, edges, cards, width, height, paddingX, paddingY } = layout;
  const root = nodes[0];
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rootX = root.x + root.width / 2, rootY = root.y + root.height / 2;
  const cardFrame = cards.map(card => {
    const color = branchColor(card.branchIndex);
    const { x, y, width, height } = card;
    const label = String(card.branchIndex + 1).padStart(2, '0');
    return `<g data-branch="${xml(card.id)}">
      ${rect(x, y + 5, width, height, 24, '#dfe5f3', 'opacity=".64"')}
      ${rect(x, y, width, height, 24, '#ffffff', 'stroke="#dce4f4"')}
      ${rect(x + 18, y + 17, 42, 42, 13, color, 'opacity=".09"')}
      <path d="${BRANCH_ICONS[card.branchIndex % BRANCH_ICONS.length]}" transform="translate(${x + 26} ${number(y + 25)})" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="${x + width - 23}" y="${number(y + 42)}" text-anchor="end" fill="${color}" font-size="17" font-weight="700" font-family="Consolas, monospace">${label}</text>
    </g>`;
  }).join('');
  const rootLinks = cards.map(card => {
    const color = branchColor(card.branchIndex);
    const direction = card.side === 'left' ? -1 : 1;
    const endX = direction < 0 ? card.x + card.width : card.x;
    const endY = card.y + card.height / 2;
    const sideCards = cards.filter(candidate => candidate.side === card.side);
    const spread = Math.min(195, 54 * (sideCards.length - 1));
    const startY = rootY + spread * (sideCards.length < 2 ? 0 : sideCards.indexOf(card) / (sideCards.length - 1) - 0.5);
    const curveX = rootX + direction * (root.width / 2 + 24);
    return `<path d="M${rootX} ${number(startY)} C${number(curveX)} ${number(startY)} ${number(curveX)} ${number(endY)} ${endX} ${number(endY)}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-opacity=".76"/>`;
  }).join('');
  const branches = edges.filter(edge => edge.from !== root.id).map(edge => {
    const parent = byId.get(edge.from), child = byId.get(edge.to);
    const color = branchColor(child.branchIndex);
    const x = child.x + 1;
    const y = child.y + paddingY + child.lineHeight / 2;
    const startX = parent.depth === 1 ? x : parent.x + 1;
    const startY = parent.y + parent.height - 2;
    return `<path d="M${startX} ${number(startY)} V${number(y)} H${x}" fill="none" stroke="${color}" stroke-opacity=".38" stroke-width="1.6"/><circle cx="${x}" cy="${number(y)}" r="${child.depth === 2 ? 4.4 : 3}" fill="${color}"/>`;
  }).join('');

  const labels = nodes.map(node => {
    const isRoot = node.depth === 0;
    const x = isRoot ? rootX : node.x + paddingX;
    const firstY = isRoot ? rootY + 22 - (node.lines.length - 1) * node.lineHeight / 2 : node.y + paddingY + node.lineHeight / 2;
    const spans = node.lines.map((line, i) => `<tspan x="${number(x)}" y="${number(firstY + i * node.lineHeight)}">${xml(line)}</tspan>`).join('');
    const color = isRoot ? '#ffffff' : node.depth === 1 ? branchColor(node.branchIndex) : '#233759';
    const anchor = isRoot ? 'middle' : 'start';
    const box = rect(node.x, node.y, node.width, node.height, isRoot ? node.width / 2 : 8,
      isRoot ? 'url(#mindmap-core)' : 'none');
    const labelTop = firstY - node.lineHeight / 2 - 17;
    const motif = isRoot ? `<g fill="none" stroke="#afc4ff" stroke-width="2" stroke-linecap="round" transform="translate(${rootX} ${number(labelTop)})" aria-hidden="true">
      <path d="M-5 0L-24-8M-5 0L-24 8M5 0L24-8M5 0L24 8"/>
      <circle r="5"/><circle cx="-27" cy="-9" r="3"/><circle cx="-27" cy="9" r="3"/><circle cx="27" cy="-9" r="3"/><circle cx="27" cy="9" r="3"/>
    </g>` : '';
    return `<g data-node="${xml(node.id)}"><title>${xml(node.label)}</title>${box}${motif}
      <text xml:space="preserve" text-anchor="${anchor}" dominant-baseline="central" font-size="${node.fontSize}" font-weight="${node.fontWeight}" fill="${color}">${spans}</text>
    </g>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="mindmap-title">
    <title id="mindmap-title">${xml(root.label)}</title>
    <desc>连线表达概念层级，编号沿左栏、右栏依次阅读。</desc>
    <defs>
      <linearGradient id="mindmap-paper" x2="83%" y2="100%"><stop stop-color="#f1f8fb"/><stop offset="1" stop-color="#f5f2ff"/></linearGradient>
      <linearGradient id="mindmap-core" x2="90%" y2="100%"><stop stop-color="#263764"/><stop offset="1" stop-color="#111f45"/></linearGradient>
      <pattern id="mindmap-dots" width="21" height="21" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1" fill="#cbd7ec"/></pattern>
    </defs>
    <g font-family="${xml(MINDMAP_FONT)}">
      ${rect(0, 0, width, height, 28, 'url(#mindmap-paper)')}
      ${rect(0, 0, width, height, 28, 'url(#mindmap-dots)', 'opacity=".74"')}
      <text x="36" y="48" font-size="23" font-weight="700" fill="#344663">思维导图</text>
      <text x="${width - 36}" y="48" text-anchor="end" font-size="16" font-weight="600" fill="#576b93">${cards.length} 个主题分支</text>
      ${rootLinks}
      ${rect(root.x - 15, root.y - 15, root.width + 30, root.height + 30, root.width / 2 + 15, '#eaf1fd', 'stroke="#bfcee5" stroke-width="2" stroke-dasharray="3 8"')}
      ${cardFrame}
      ${branches}
      ${labels}
    </g>
  </svg>`;
}
