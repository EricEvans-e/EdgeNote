import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMindmap, layoutMindmap, mindmapToSvg, MINDMAP_BRANCH_COLORS } from './mindmap-layout.mjs';

// Variable-width measurements make the regression independent of installed fonts.
const measure = (text, size) => Array.from(text).reduce((width, char) => width + (/[^\x00-\xff]/u.test(char) ? size : size * .55), 0);
const longSource = ['mindmap', '  root(("按逻辑依赖、重复规模与矩阵计算需求匹配处理器"))', ...Array.from({ length: 7 }, (_, branch) => [
  `    branch_${branch}["分支${branch}：长中文结论需要完整展示，不能删字或用缩略内容替代来源中的条件与边界"]`,
  ...Array.from({ length: 4 }, (_, child) => `      leaf_${branch}_${child}["例子${branch}、${child}：CPU判断后执行选中路径；GPU重复乘加仍须检查数据是否独立，不能直接推导真实性能比例"]`),
  `        detail_${branch}["更深一层：Tensor核心、FP16、INT8与矩阵形状仍需结合实际负载；100×100不代表所有硬件都采用同一方案"]`,
]).flat()].join('\n');

function assertNoOverlap(layout) {
  for (let i = 0; i < layout.nodes.length; i++) {
    const a = layout.nodes[i];
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= layout.width && a.y + a.height <= layout.height, `clipped ${a.id}`);
    assert.equal(a.lines.join(''), a.label, `changed label ${a.id}`);
    for (const line of a.lines) assert.ok(measure(line, a.fontSize) <= a.width - 36 + .01, `text exceeds box ${a.id}`);
    for (const b of layout.nodes.slice(i + 1)) {
      const overlaps = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      assert.equal(overlaps, false, `overlap: ${a.id}, ${b.id}`);
    }
  }
}

test('long Chinese branches retain every label inside distinct node boxes', () => {
  const tree = parseMindmap(longSource);
  const result = layoutMindmap(tree, measure);
  assert.equal(result.nodes.length, 43);
  assert.equal(result.edges.length, 42);
  assertNoOverlap(result);
  assert.deepEqual(layoutMindmap(parseMindmap(longSource), measure), result);
  assert.ok(result.nodes.some(node => node.side === 'left'));
  assert.ok(result.nodes.some(node => node.side === 'right'));
});

test('plain Mermaid labels and decimal escapes keep their text and hierarchy', () => {
  const tree = parseMindmap('mindmap\n  root((CPU · GPU))\n    CPU与GPU\n      边界与条件\n    n_b["A #38; B #34;quoted#34; #60;value#62;"]\n');
  assert.equal(tree.label, 'CPU · GPU');
  assert.equal(tree.children[0].children[0].label, '边界与条件');
  assert.equal(tree.children[1].label, 'A & B "quoted" <value>');
  assertNoOverlap(layoutMindmap(tree, measure));
});

test('mindmap SVG presents the center and numbered branches using distinct accents', () => {
  const tree = parseMindmap(['mindmap', '  root((GPU 数据流))', '    显存与输入', '      Q、K、V',
    '    片上计算', '      SM 与在线更新', '    输出', '      写回结果'].join('\n'));
  const svg = mindmapToSvg(layoutMindmap(tree, measure));
  assert.match(svg, /fill="url\(#mindmap-core\)"/u);
  assert.match(svg, /fill="url\(#mindmap-dots\)"/u);
  for (const [index, color] of MINDMAP_BRANCH_COLORS.slice(0, 3).entries()) {
    assert.ok(svg.includes('stroke="' + color + '"'));
    assert.ok(svg.includes('>' + String(index + 1).padStart(2, '0') + '</text>'));
  }
  assert.match(svg, /font-weight="700" fill="#ffffff">[\s\S]*?<tspan[^>]*>GPU 数据流<\/tspan>/u);
});

test('branch cards follow the original sequence in two columns for 3, 5, 6 and 7 branches', () => {
  for (const count of [3, 5, 6, 7]) {
    const source = ['mindmap', '  root(("原始主题"))', ...Array.from({length: count}, (_, i) => [
      `    b${i}["第${i + 1}个主题"]`,
      `      c${i}["${i % 2 ? '简短' : 'Mixed-language 中文标签和标题需要在固定宽度里完整展示'}"]`,
    ]).flat()].join('\n');
    const layout = layoutMindmap(parseMindmap(source), measure);
    assertNoOverlap(layout);
    assert.equal(layout.cards.length, count);
    assert.deepEqual(layout.cards.map(card => card.side),
      Array.from({length: count}, (_, i) => i < Math.ceil(count / 2) ? 'left' : 'right'));
    for (const [index, card] of layout.cards.entries()) {
      assert.equal(card.branchIndex, index);
      assert.equal(card.id, 'b' + index);
      for (const node of layout.nodes.filter(node => node.depth > 0 && node.branchIndex === index)) {
        assert.ok(node.x >= card.x && node.y >= card.y && node.x + node.width <= card.x + card.width
          && node.y + node.height <= card.y + card.height, 'card must contain ' + node.id);
      }
    }
  }
});

test('one tall branch and short siblings keep their entire subtree allocation', () => {
  const source = ['mindmap', '  root(("不平衡层级"))', '    tall["很长的分支标题和逐项需要检查的适用条件"]',
    ...Array.from({length: 30}, (_, index) => `      a_${index}["第${index}项完整证据条件与适用边界，需要每一项都保留文字，不能相互遮挡"]`),
    '    short["短分支"]', '      child["子节点"]', '    last["最后一个分支"]'].join('\n');
  assertNoOverlap(layoutMindmap(parseMindmap(source), measure));
});

test('safe SVG contains editable text without HTML or executable source', () => {
  const layout = layoutMindmap(parseMindmap('mindmap\n  root(("#60;script#62; #38; 文字"))\n    child["保留 #34;引号#34; 和数值100×100"]'), measure);
  const svg = mindmapToSvg(layout);
  assert.match(svg, /<text\b/);
  assert.match(svg, /<tspan\b/);
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<foreignObject|<script\b|<a\b|href=|<html\b|onload=/i);
});

test('unsafe directives, broken indentation, duplicate ids and multiple roots fail closed', () => {
  for (const source of [
    'mindmap\n  root(("安全"))\n    <script>alert(1)</script>',
    'mindmap\n  root(("安全"))\n    click unsafe',
    'mindmap\n  root(("安全"))\n      skipped["层级"]',
    'mindmap\n  root(("安全"))\n    root["重复"]',
    'mindmap\n  root(("安全"))\n  second["第二根"]',
  ]) assert.throws(() => parseMindmap(source));
});
