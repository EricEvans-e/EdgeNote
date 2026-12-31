import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownView } from './MarkdownView';

describe('不可信笔记内容的预览', () => {
  it('导航按知识点和子节组织，正文保留完整问题，隐藏的图示不改变跳转位置', () => {
    const markdown = '## 04　RoPE 旋转位置编码｜同移为何保持点积？\n\n### 二维旋转矩阵｜如何计算坐标？\n\n### 旋转对照图\n\n### 多频配对\n\n## KV 缓存与 GQA';
    const html = renderToStaticMarkup(<MarkdownView reading jobId="job-1" markdown={markdown}
      diagrams={[{id:'process',kind:'process',title:'旋转对照图',filename:'图.mmd',source:'',status:'ready'}]}/>);
    const nav = html.split('</nav>')[0];
    expect(nav).toContain('>RoPE 旋转位置编码</span>');
    expect(nav).toContain('</a><ol><li><a href="#note-section-2"');
    expect(nav).not.toContain('href="#note-section-3"');
    expect(nav).toContain('href="#note-section-4"');
    expect(nav).toContain('</ol></li><li><a href="#note-section-5"');
    expect(html).toContain('id="note-section-2">二维旋转矩阵｜如何计算坐标？</h3>');
  });
  it('同级同名保留区分条件，普通冒号与数字不截断', () => {
    const markdown = '## 阀门｜开启\n\n## 阀门｜关闭\n\n## 32 个头：训练成本';
    const html = renderToStaticMarkup(<MarkdownView reading jobId="job-1" markdown={markdown} diagrams={[]}/>);
    const nav = html.split('</nav>')[0];
    for (const name of ['阀门｜开启','阀门｜关闭','32 个头：训练成本']) expect(nav).toContain('>'+name+'</span>');
  });
  it('阅读页移除转写审计块，独立展示仍保留原始证据', () => {
    const markdown = '## 例子\n\n观点（[s0001 · 00:00.000—00:01.000](#s0001)）\n\n> 转写待复核：依据自动语音转写，术语未人工校对\n\n> 字幕原文（s0001）：原始识别文字';
    const reading = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} reading onSegment={() => {}} />);
    const exportLike = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} onSegment={() => {}} />);
    expect(reading).toContain('inline-source-link');
    expect(reading).not.toContain('字幕原文');
    expect(reading).not.toContain('转写待复核');
    expect(exportLike).toContain('字幕原文');
    expect(exportLike).toContain('转写待复核');
    expect(exportLike).toContain('00:00');
  });
  it('目录指向稳定标题并把图与可编辑源码分层显示', () => {
    const markdown = '# 笔记\n\n## 原理\n\n解释\n\n## 例子\n\n![逻辑图](逻辑.svg)\n\n```mermaid\nflowchart LR\n A[例子]\n```\n';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[{id:'process',kind:'process',title:'逻辑图',filename:'逻辑.mmd',svg_filename:'逻辑.svg',source:'',status:'ready'}]} />);
    expect(html).toContain('aria-label="正文目录"');
    expect(html).toContain('href="#note-section-1"');
    expect(html).toContain('id="note-section-1"');
    expect(html).toContain('<figcaption>逻辑图</figcaption>');
    expect(html).toContain('<summary>查看可编辑 Mermaid 源码</summary>');
  });
  it('移除旧笔记中的 claim 类型前缀和编辑者旁白', () => {
    const markdown = '# 标题\n\n## 解释\n\n**来源主张**：缓存保留近期数据。\n\n**我的加工·推导**：因此我把它整理为可复用数据。\n\n**待核查**：替换策略。\n';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} />);
    expect(html).toContain('缓存保留近期数据。');
    expect(html).not.toContain('来源主张');
    expect(html).not.toContain('我的加工·推导');
    expect(html).not.toContain('待核查');
    expect(html).not.toContain('因此我把它整理为');
  });
  it('仅从页面预览剥离 frontmatter，不改动调用方 Markdown', () => {
    const markdown = '---\nentry_kind: knowledge\nid: case-1\n---\n\n# 正文标题\n\n## 原理\n\n结论';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} />);
    expect(html).toContain('<h1>正文标题</h1>');
    expect(html).not.toContain('entry_kind');
    expect(markdown).toContain('entry_kind: knowledge');
  });
  it('既有案例提示位于 frontmatter 前时也不展示元数据', () => {
    const markdown = '> 既有案例预览：读取已整理副本。\n\n---\nentry_kind: knowledge\ntitle: 标题\n---\n\n# 标题';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} />);
    expect(html).not.toContain('entry_kind');
    expect(html).toContain('既有案例预览');
    expect(html).toContain('<h1>标题</h1>');
  });
  it('不执行原生HTML，也不允许javascript链接', () => {
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={'<script>alert(1)</script>\n\n[危险](javascript:alert(1))\n\n**可读笔记**'} diagrams={[]} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<strong>可读笔记</strong>');
  });
  it('只有清单中的图片使用同源资产URL', () => {
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={'![思维导图](思维导图.svg)\n\n![远程图片](https://tracker.example/pixel.png)'} diagrams={[{ id: 'mindmap', kind: 'mindmap', title: '思维导图', source: '', filename: '思维导图.mmd', svg_filename: '思维导图.svg', status: 'ready' }]} />);
    expect(html).toContain('/api/jobs/job-1/assets/');
    expect(html).not.toContain('src="https://tracker');
  });
  it('正文可以显示清单里的 PNG 图示', () => {
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={'![思维导图](思维导图.png)'} diagrams={[{ id: 'mindmap', kind: 'mindmap', title: '思维导图', source: '', filename: '思维导图.mmd', png_filename: '思维导图.png', status: 'ready' }]} />);
    expect(html).toContain('/api/jobs/job-1/assets/');
    expect(html).toContain('.png');
    expect(html).not.toContain('图片未在本次资产清单中');
  });
  it('保留正文的标题层级、对比表和各张图示', () => {
    const markdown = '# 处理器选择\n\n> 先看结论\n\n## 对比\n\n| 项目 | CPU | GPU |\n| --- | --- | --- |\n| 目标 | 控制 | 吞吐 |\n\n![知识总览](思维导图.svg)\n\n![选择逻辑](处理器选择逻辑.svg)';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[
      { id: 'mindmap', kind: 'mindmap', title: '知识总览', source: '', filename: '思维导图.mmd', svg_filename: '思维导图.svg', status: 'ready' },
      { id: 'selection', kind: 'process', title: '选择逻辑', source: '', filename: '处理器选择逻辑.mmd', svg_filename: '处理器选择逻辑.svg', status: 'ready' },
    ]} />);
    expect(html).toContain('<h1>处理器选择</h1>');
    expect(html).toContain('id="note-section-1">对比</h2>');
    expect(html).toContain('<table>');
    expect(html.match(/<img /g)).toHaveLength(2);
  });
  it('将字幕原文收进可展开证据区，保留全文和片段编号', () => {
    const markdown = '# 笔记\n\n## 原理\n\n**来源主张**：缓存减少重复读取（[s0001 · 00:05.720—00:09.200](#s0001)）\n\n> 字幕原文（s0001）：缓存保存近期使用的数据。\n';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} onSegment={() => {}} />);
    expect(html).toContain('<details class="source-evidence">');
    expect(html).toContain('查看字幕原文');
    expect(html).toContain('<code>s0001</code>');
    expect(html).not.toContain('<details open');
    expect(html).toContain('缓存保存近期使用的数据。');
  });
  it('为含来源引用的章节显示时间范围并提供首条片段定位', () => {
    const markdown = '# 笔记\n\n## 缓存机制\n\n主张（[s0002 · 00:09.200—00:12.000](#s0002)；[s0001 · 00:05.720—00:09.200](#s0001)）\n\n## 边界\n\n其他内容';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={markdown} diagrams={[]} onSegment={() => {}} />);
    expect(html).toContain('class="toc-time-range"');
    expect(html).toContain('00:05.720–00:12.000');
    expect(html).toContain('定位到“缓存机制”的来源片段');
    expect(html).toContain('来源片段 s0001');
    expect(html).toContain('id="note-section-1"');
  });
  it('原始相对文件仅按清单中的完整 Markdown 路径映射为下载索引', () => {
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={'[字幕](../../原始资料/案例/字幕.srt)\n\n[其他字幕](../../其他/字幕.srt)'} diagrams={[]} originalAssets={[{ filename: '字幕.srt', path: 'E:/private/字幕.srt', markdown_path: '../../原始资料/案例/字幕.srt' }]} />);
    expect(html).toContain('/api/jobs/job-1/originals/0');
    expect(html).not.toContain('href="../../其他');
    expect(html).not.toContain('E:/private');
  });
  it('视频参考动画 WebP 通过清单原始素材 URL 嵌入，而非丢失或外链', () => {
    const relative = '../../原始资料/FlashAttention/平台材料/007/online-softmax.webp';
    const html = renderToStaticMarkup(<MarkdownView jobId="job-1" markdown={`![在线 Softmax 更新动画](${relative})`} diagrams={[]} originalAssets={[{ filename: 'online-softmax.webp', path: 'source-visuals/online-softmax.webp', markdown_path: relative }]} />);
    expect(html).toContain('src="/api/jobs/job-1/originals/0"');
    expect(html).toContain('alt="在线 Softmax 更新动画"');
    expect(html).not.toContain('图片未在本次资产清单中');
  });
});
