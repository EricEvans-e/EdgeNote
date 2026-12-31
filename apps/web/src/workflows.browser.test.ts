import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdir } from 'node:fs/promises';
import type { Job, Settings, Source } from './types';

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;
const settings: Settings = { base_url: 'https://model.example/v1', model: 'test-model', api_mode: 'responses', asr_model: 'small', has_api_key: true, has_cookie: false, configured: true };
const makeJob = (id: string, extra: Partial<Job> = {}): Job => ({ id, title: `笔记 ${id}`, status: 'ready', stage: 'ready', progress: 100, message: '已完成', created_at: `2026-11-18T12:${id === 'b' ? '02' : '01'}:00`, updated_at: '2026-11-18T12:03:00', source: {}, options: { diagrams: ['mindmap'] }, segments: [], note: { title: `笔记 ${id}` }, markdown: `# 完整正文 ${id}`, diagrams: [], revision: 1, manual_edited: false, ...extra });
type Fixture = { page: Page; requests: string[]; creates: string[]; jobs: Job[]; detailFailure: boolean; delayDetail: boolean; releaseDetail: (() => void) | null; regenerated: string[]; saves: Record<string, unknown>[]; illustrationRequests: string[]; browserErrors: string[]; resolvedSource: Source };

async function fixture(config: Partial<Settings> = {}): Promise<Fixture> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const state: Fixture = { page, requests: [], creates: [], jobs: [makeJob('b'), makeJob('a')], detailFailure: false, delayDetail: false, releaseDetail: null, regenerated: [], saves: [], illustrationRequests: [], browserErrors: [], resolvedSource: { title: '分 P 视频', page: 2, pages: [{ page: 1, title: '第一集' }, { page: 2, title: '第二集' }] } };
  page.on('pageerror', error => state.browserErrors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseUrl) { await route.abort(); return; }
    if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
    state.requests.push(url.pathname + url.search);
    const respond = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (url.pathname === '/api/library') return respond([
      { id: 'library-test', title: 'CS336 分词实验', author: '课程作者', date: '2026-12-14', excerpt: '' },
    ]);
    if (url.pathname === '/api/jobs/library-test') return respond(
      makeJob('library-test', { title:'CS336 分词实验', markdown:'# 只读分词笔记', read_only:true })
    );
    if (url.pathname === '/api/health') return respond({ status: 'ok', worker_alive: true });
    if (url.pathname === '/api/settings') {
      if (route.request().method() === 'PUT') { const saved = JSON.parse(route.request().postData() || '{}'); state.saves.push(saved); return respond({ ...settings, ...config, ...saved }); }
      return respond({ ...settings, ...config });
    }
    if (url.pathname === '/api/settings/test') return respond({ ok: true, message: '模型返回了可解析的测试结果。' });
    if (url.pathname === '/api/imagegen/status') return respond({ configured: true, model: 'test-image-model' });
    if (url.pathname === '/api/resolve') return respond(state.resolvedSource);
    if (url.pathname === '/api/jobs' && route.request().method() === 'POST') { state.creates.push(route.request().postData() || ''); return respond(makeJob('new')); }
    if (url.pathname === '/api/jobs') {
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 200);
      return respond(state.jobs.slice(offset, offset + limit).map(job => ({ ...job, note: null, markdown: '', segments: [], diagrams: [] })));
    }
    if (/^\/api\/jobs\/[^/]+\/illustrations\/previews\/[^/]+\/accept$/.test(url.pathname)) {
      const id = url.pathname.split('/')[3];
      const index = state.jobs.findIndex(job => job.id === id);
      const job = state.jobs[index];
      const filename = 'edgenote-a-illustration.png';
      const updated = { ...job, revision: (job.revision || 1) + 1,
        markdown: `${job.markdown}\n\n![手绘配图：在线更新](generated/${filename})\n\n**图示说明：** 手绘教学示意；具体主张以正文与来源为准。\n\n- 旧累计分子与分母使用同一系数（[s0001 · 00:12.300—00:15.000](#s0001)）`,
        original_assets: [...(job.original_assets || []), { path: `assets/illustrations/${filename}`, kind: 'generated_illustration', original_filename: filename, markdown_path: `generated/${filename}` }],
        illustration_previews: [{ id: 'preview-1', status: 'accepted', section_heading: '在线更新' }],
        illustrations: [{ id: 'preview-1', filename, section_heading: '在线更新', segment_ids: ['s0001'], model: 'test-image-model', sha256: 'a'.repeat(64), created_at: '2026-11-25T00:00:00+08:00', accepted_at: '2026-11-25T00:01:00+08:00' }] };
      state.jobs[index] = updated;
      return respond(updated);
    }
    if (/^\/api\/jobs\/[^/]+\/illustrations\/previews\/[^/]+\/reject$/.test(url.pathname)) {
      const id = url.pathname.split('/')[3];
      const index = state.jobs.findIndex(job => job.id === id);
      const job = state.jobs[index];
      const updated = { ...job, illustration_previews: (job.illustration_previews || []).map(preview => ({ ...preview, status: 'rejected' })) };
      state.jobs[index] = updated;
      return respond(updated);
    }
    if (/^\/api\/jobs\/[^/]+\/originals\/\d+$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
    }
    if (url.pathname.includes('/illustrations/previews/')) return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
    if (url.pathname.endsWith('/illustrations/previews') && route.request().method() === 'POST') {
      const id = url.pathname.split('/')[3];
      const body = route.request().postData() || '';
      state.illustrationRequests.push(body);
      const job = state.jobs.find(item => item.id === id)!;
      const preview = { id: 'preview-1', section_heading: '在线更新', model: 'test-image-model',
        preview_url: `/api/jobs/${id}/illustrations/previews/preview-1`,
        annotations: [{ text: '旧累计分子与分母使用同一系数', segment_id: 's0001', time_label: '00:12.300–00:15.000' }] };
      const updated = { ...job, illustration_previews: [{ id: 'preview-1', status: 'pending', section_heading: '在线更新', annotations: [{ text: '旧累计分子与分母使用同一系数', segment_id: 's0001', time_label: '00:12.300–00:15.000' }] }] };
      state.jobs[state.jobs.indexOf(job)] = updated;
      return respond({ job: updated, preview });
    }
    if (url.pathname.endsWith('/diagrams/regenerate')) { state.regenerated.push(route.request().postData() || ''); return respond(makeJob(url.pathname.split('/')[3], { status: 'queued', stage: 'queued' })); }
    if (/\/diagrams\/[^/]+\/retry$/.test(url.pathname)) {
      const job = state.jobs.find(job => job.id === url.pathname.split('/')[3])!;
      return respond({ ...job, diagrams: job.diagrams.map(diagram => ({ ...diagram, status: 'ready', svg_filename: 'mindmap.svg', error: null })) });
    }
    if (url.pathname.endsWith('/assets/mindmap.svg')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="160"><rect width="360" height="160" fill="#f5f9f4"/><text x="180" y="80" text-anchor="middle" fill="#426f58">教学图示</text></svg>' });
    if (/^\/api\/jobs\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split('/').at(-1)!;
      if (state.delayDetail) { state.delayDetail = false; await new Promise<void>(resolve => { state.releaseDetail = resolve; }); }
      return state.detailFailure ? respond({ detail: '暂时不可读' }, 503) : respond(state.jobs.find(job => job.id === id) || makeJob(id));
    }
    return respond({ detail: '未模拟的本机请求' }, 404);
  });
  await page.goto(baseUrl);
  await page.getByRole('button', { name: '开始整理', exact: true }).waitFor();
  return state;
}

beforeAll(async () => {
  server = await createServer({ configFile: false, root: process.cwd(), plugins: [(await import('@vitejs/plugin-react')).default()], server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const address = server.httpServer!.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
}, 30_000);
afterAll(async () => { await browser?.close(); await server?.close(); }, 30_000);

describe('本机前端关键工作流', () => {
  it('未手动选择分 P 时不发送默认 P1，保留链接 p=2 的含义', async () => {
    const f = await fixture();
    await f.page.getByLabel('视频链接或分享文字').fill('https://www.bilibili.com/video/BV123?p=2');
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).not.toContain('name="page"');
    await f.page.close();
  });

  it('识别后明确选择分 P 才发送 page', async () => {
    const f = await fixture();
    await f.page.getByLabel('视频链接或分享文字').fill('https://www.bilibili.com/video/BV123?p=2');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    await f.page.getByLabel('选择视频分P').selectOption('1');
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).toMatch(/name="page"\r?\n\r?\n1/);
    await f.page.close();
  });

  it('字幕轨默认自动选择，显式选择英文轨后提交该编号', async () => {
    const f = await fixture();
    f.resolvedSource = { ...f.resolvedSource, subtitle_tracks: [{ id: 'zh', language: 'zh-CN', label: '简体中文', auto_generated: false }, { id: 'en', language: 'en-US', label: 'English', auto_generated: true }] };
    await f.page.getByLabel('视频链接或分享文字').fill('BV123');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    expect(await f.page.getByLabel('字幕轨道').inputValue()).toBe('');
    expect(await f.page.getByRole('option', { name: 'English · 自动字幕', exact: true }).count()).toBe(1);
    await f.page.getByLabel('字幕轨道').selectOption('en');
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).toMatch(/name="subtitle_track_id"\r?\n\r?\nen/);
    await f.page.close();
  });

  it('字幕轨选择在修改链接后清除，不误传上一视频的轨道', async () => {
    const f = await fixture();
    f.resolvedSource = { ...f.resolvedSource, subtitle_tracks: [{ id: 'en', language: 'en-US', label: 'English', auto_generated: false }] };
    await f.page.getByLabel('视频链接或分享文字').fill('BV123');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    await f.page.getByLabel('字幕轨道').selectOption('en');
    await f.page.getByLabel('视频链接或分享文字').fill('BV456');
    expect(await f.page.getByLabel('字幕轨道').count()).toBe(0);
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).not.toContain('name="subtitle_track_id"');
    await f.page.close();
  });

  it('字幕轨需要登录时提示替代材料，但仍可允许语音转写并提交', async () => {
    const f = await fixture();
    f.resolvedSource = { ...f.resolvedSource, subtitle_status: 'needs_login', subtitle_tracks: [] };
    await f.page.getByLabel('视频链接或分享文字').fill('BV123');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    await f.page.getByText('字幕需要登录后获取；可在设置中提供 Cookie，或导入字幕。仍可启用本地语音转写继续。', { exact: true }).waitFor();
    expect(await f.page.getByLabel('字幕轨道').count()).toBe(0);
    await f.page.getByText('允许本地语音转写', { exact: true }).click();
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).toMatch(/name="allow_asr"\r?\n\r?\ntrue/);
    expect(f.creates[0]).not.toContain('name="subtitle_track_id"');
    await f.page.close();
  });

  it('字幕轨保持自动选择时不发送轨道覆盖参数', async () => {
    const f = await fixture();
    f.resolvedSource = { ...f.resolvedSource, subtitle_tracks: [{ id: 'en', language: 'en-US', label: 'English', auto_generated: false }] };
    await f.page.getByLabel('视频链接或分享文字').fill('BV123');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    await f.page.getByLabel('字幕轨道').waitFor();
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).not.toContain('name="subtitle_track_id"');
    await f.page.close();
  });

  it('字幕轨在切换分 P 时重新读取并清除上次选择', async () => {
    const f = await fixture();
    f.resolvedSource = { ...f.resolvedSource, subtitle_tracks: [{ id: 'en-p2', language: 'en-US', label: 'English', auto_generated: false }] };
    await f.page.getByLabel('视频链接或分享文字').fill('https://www.bilibili.com/video/BV123?p=2');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    await f.page.getByLabel('字幕轨道').selectOption('en-p2');
    f.resolvedSource = { ...f.resolvedSource, page: 1, subtitle_tracks: [{ id: 'zh-p1', language: 'zh-CN', label: '简体中文', auto_generated: false }] };
    const metadata = f.page.waitForRequest(request => request.url().endsWith('/api/resolve') && request.postDataJSON().page === 1);
    await f.page.getByLabel('选择视频分P').selectOption('1');
    await metadata;
    await f.page.getByRole('option', { name: '简体中文', exact: true }).waitFor({ state: 'attached' });
    expect(await f.page.getByLabel('字幕轨道').inputValue()).toBe('');
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).not.toContain('name="subtitle_track_id"');
    expect(f.creates[0]).toMatch(/name="page"\r?\n\r?\n1/);
    await f.page.close();
  });

  it('直接归档的笔记可从最近列表和任务搜索打开，保持只读且不计入任务', async () => {
    const f = await fixture();
    await f.page.locator('.recent-jobs').getByText('CS336 分词实验').click();
    await f.page.getByRole('heading', { name: '只读分词笔记' }).waitFor();
    expect(new URL(f.page.url()).searchParams.get('note')).toBe('library-test');
    expect(await f.page.getByRole('button', { name: '编辑正文' }).count()).toBe(0);
    await f.page.getByRole('button', { name: /知识任务/ }).first().click();
    expect(await f.page.locator('.task-row').count()).toBe(2);
    await f.page.getByLabel('搜索知识任务').fill('cs336');
    await f.page.locator('.archive-hits').getByText('CS336 分词实验').click();
    await f.page.getByRole('heading', { name: '只读分词笔记' }).waitFor();
    expect(f.creates).toHaveLength(0);
    await f.page.close();
  });

  it('详情刷新失败时仍保留已读取正文', async () => {
    const f = await fixture();
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    f.detailFailure = true;
    const failed = f.page.waitForResponse(response => response.url().endsWith('/api/jobs/a') && response.status() === 503);
    await f.page.getByLabel('刷新服务与任务状态').click();
    await failed;
    expect(await f.page.getByRole('heading', { name: '完整正文 a' }).count()).toBe(1);
    await f.page.close();
  });

  it('较早刷新响应不能覆盖随后选中的另一篇笔记', async () => {
    const f = await fixture();
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    f.delayDetail = true;
    const requested = f.page.waitForRequest(request => request.url().endsWith('/api/jobs/a'));
    await f.page.getByLabel('刷新服务与任务状态').click();
    await requested;
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 b' }).click();
    await f.page.getByRole('heading', { name: '完整正文 b' }).waitFor();
    f.releaseDetail?.();
    await f.page.waitForTimeout(150);
    expect(await f.page.getByRole('heading', { name: '完整正文 b' }).count()).toBe(1);
    await f.page.close();
  });

  it('没有 API Key 时不能把模型显示为已配置或允许生成', async () => {
    const f = await fixture({ has_api_key: false, configured: true });
    await f.page.getByLabel('视频链接或分享文字').fill('BV123');
    expect(await f.page.getByRole('button', { name: '开始整理', exact: true }).isDisabled()).toBe(true);
    await f.page.getByRole('button', { name: '连接与设置', exact: true }).click();
    expect(await f.page.getByText('待配置模型', { exact: true }).count()).toBe(1);
    await f.page.close();
  });

  it('历史记录分批加载，可读取第 51 篇任务', async () => {
    const f = await fixture();
    f.jobs = Array.from({ length: 51 }, (_, i) => makeJob(`history-${i + 1}`));
    await f.page.getByLabel('刷新服务与任务状态').click();
    await f.page.getByRole('button', { name: /知识任务/ }).first().click();
    await f.page.getByRole('button', { name: '加载更多任务', exact: true }).click();
    expect(await f.page.getByText('笔记 history-51', { exact: true }).count()).toBe(1);
    expect(f.requests).toContain('/api/jobs?limit=50&offset=50');
    await f.page.close();
  });

  it('刷新会同步已经载入的历史页，而非只更新最近 50 篇', async () => {
    const f = await fixture();
    f.jobs = Array.from({ length: 51 }, (_, i) => makeJob(`history-${i + 1}`, i === 50 ? { status: 'running', stage: 'organizing' } : {}));
    await f.page.getByLabel('刷新服务与任务状态').click();
    await f.page.getByRole('button', { name: /知识任务/ }).first().click();
    await f.page.getByRole('button', { name: '加载更多任务', exact: true }).click();
    const row = f.page.locator('.task-row').filter({ hasText: '笔记 history-51' });
    await row.getByText('处理中', { exact: true }).waitFor();
    f.jobs[50] = { ...f.jobs[50], status: 'ready', stage: 'ready' };
    await f.page.getByLabel('刷新服务与任务状态').click();
    await row.getByText('已完成', { exact: true }).waitFor();
    expect(await row.count()).toBe(1);
    await f.page.close();
  });

  it('有正文的任务可重新选择图示类型并单独重建', async () => {
    const f = await fixture();
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    await f.page.getByRole('tab', { name: /图示/ }).click();
    const regenerated = f.page.waitForResponse(response => response.url().endsWith('/diagrams/regenerate'));
    await f.page.getByRole('button', { name: '补全 / 重新生成图示', exact: true }).click();
    await regenerated;
    expect(JSON.parse(f.regenerated[0])).toEqual({ kinds: ['mindmap'] });
    await f.page.close();
  });

  it.each([{ manual_edited: true }, { manual_edited: true, body_edited: true }])('自由修订正文后停止按旧结构自动补图 %j', async flags => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', {
      ...flags,
      note: { title: '已有章节', sections: [{ heading: '旧结构化章节', claims: [{ claim_id: 'c1', text: '旧结构主张', kind: 'source_claim', segment_ids: ['s0001'] }] }] },
      markdown: '# 手工修订正文\n\n## 当前有来源章节\n\n当前手工主张（[s0001 · 00:01.000—00:02.000](#s0001)）。\n\n## 无来源章节\n\n未标注来源的段落。',
      segments: [{ segment_id: 's0001', start_ms: 1000, end_ms: 2000, text: '当前来源。' }],
    });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '手工修订正文' }).waitFor();
    await f.page.getByText('此笔记有人工修订。配图将只依据所选当前章节中明确链接的字幕主张', { exact: false }).waitFor();
    await f.page.getByLabel('配图章节').selectOption('当前有来源章节');
    expect(await f.page.getByLabel('配图章节').locator('option').allTextContents()).toEqual(['当前有来源章节']);
    const generate = f.page.waitForResponse(response => response.url().endsWith('/illustrations/previews') && response.request().method() === 'POST');
    await f.page.getByRole('button', { name: '生成预览', exact: true }).click();
    await generate;
    expect(f.illustrationRequests[0]).toContain('当前有来源章节');
    expect(f.illustrationRequests[0]).not.toContain('旧结构化章节');
    await f.page.getByRole('tab', { name: /图示/ }).click();
    expect(await f.page.getByRole('button', { name: '补全 / 重新生成图示', exact: true }).count()).toBe(0);
    await f.page.getByText(/正文已自由修订/).waitFor();
    expect(f.regenerated).toEqual([]);
    await f.page.close();
  });

  it('仅改图且未改正文时仍可自动补图', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', { manual_edited: true, body_edited: false });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    await f.page.getByRole('tab', { name: /图示/ }).click();
    expect(await f.page.getByRole('button', { name: '补全 / 重新生成图示', exact: true }).isEnabled()).toBe(true);
    await f.page.close();
  });

  it('识别出的分 P 仍由链接解析，修改链接会清除上次手动选择', async () => {
    const f = await fixture();
    await f.page.getByLabel('视频链接或分享文字').fill('https://www.bilibili.com/video/BV123?p=2');
    await f.page.getByRole('button', { name: '识别', exact: true }).click();
    await f.page.getByLabel('选择视频分P').selectOption('1');
    await f.page.getByLabel('视频链接或分享文字').fill('https://www.bilibili.com/video/BV456?p=3');
    await f.page.getByRole('button', { name: '开始整理', exact: true }).click();
    await f.page.getByRole('heading', { name: '笔记 new', exact: true }).waitFor();
    expect(f.creates[0]).not.toContain('name="page"');
    await f.page.close();
  });

  it('既有案例保持只读并隐藏模型重建入口', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', { read_only: true, diagrams: [{ id: 'mindmap', kind: 'mindmap', title: '既有导图', source: 'mindmap\n  root((案例))', filename: 'mindmap.mmd', status: 'failed', error: '历史图示尚未渲染' }] });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    expect(await f.page.getByRole('button', { name: '编辑正文', exact: true }).count()).toBe(0);
    expect(await f.page.getByRole('button', { name: '归档', exact: true }).isDisabled()).toBe(true);
    await f.page.getByRole('tab', { name: /图示/ }).click();
    expect(await f.page.getByRole('button', { name: '编辑源码', exact: true }).isDisabled()).toBe(true);
    expect(await f.page.getByRole('button', { name: '补全 / 重新生成图示', exact: true }).count()).toBe(0);
    expect(await f.page.getByText('手绘配图', { exact: true }).count()).toBe(0);
    await f.page.close();
  });

  it('普通任务图示失败后可以使用保留的源码重试渲染', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', { diagrams: [{ id: 'mindmap', kind: 'mindmap', title: '缓存导图', source: 'mindmap\n  root((缓存))', filename: 'mindmap.mmd', status: 'failed', error: '渲染失败' }] });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    await f.page.getByRole('tab', { name: /图示/ }).click();
    await f.page.getByRole('button', { name: '重试渲染', exact: true }).click();
    await f.page.getByText('预览已生成', { exact: true }).waitFor();
    expect(f.requests).toContain('/api/jobs/a/diagrams/mindmap/retry');
    expect(await f.page.getByAltText('缓存导图').count()).toBe(1);
    await f.page.close();
  });

  it('可从已归档视频关键帧选择配图参考而不暴露本机文件路径', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', {
      note: { title: '在线更新笔记', sections: [{ heading: '在线更新', claims: [{ claim_id: 'c1', text: '保持缩放一致', kind: 'source_claim', segment_ids: ['s0001'] }] }] },
      markdown: '# 在线更新笔记\n\n## 在线更新\n\n正文说明。',
      segments: [{ segment_id: 's0001', start_ms: 12300, end_ms: 15000, text: '来源字幕。' }],
      original_assets: [{ path: 'private/video-frame.png', kind: 'source', original_filename: 'video-frame.png', markdown_path: '../../原始资料/案例/关键帧.png' }],
    });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '在线更新笔记', exact: true }).waitFor();
    await f.page.getByLabel('选择笔记原有视频关键帧').selectOption('0');
    const generated = f.page.waitForResponse(response => response.url().endsWith('/illustrations/previews') && response.request().method() === 'POST');
    await f.page.getByRole('button', { name: '生成预览', exact: true }).click();
    await generated;
    expect(f.requests).toContain('/api/jobs/a/originals/0');
    expect(f.illustrationRequests[0]).toContain('video-frame.png');
    expect(await f.page.locator('body').innerText()).not.toContain('private/video-frame.png');
    await f.page.close();
  });

  it('配置保存与连接成功是两个明确的状态，未保存修改不能误测旧配置', async () => {
    const f = await fixture();
    await f.page.getByRole('button', { name: '连接与设置', exact: true }).click();
    expect(await f.page.getByText('配置已保存', { exact: true }).count()).toBe(1);
    expect(await f.page.getByText('尚未测试', { exact: true }).count()).toBe(1);
    await f.page.getByRole('button', { name: '测试连接', exact: true }).click();
    await f.page.getByText('模型返回了可解析的测试结果。', { exact: true }).waitFor();
    await f.page.getByLabel('模型名称', { exact: false }).fill('another-model');
    expect(await f.page.getByRole('button', { name: '测试连接', exact: true }).isDisabled()).toBe(true);
    expect(await f.page.getByText('模型返回了可解析的测试结果。', { exact: true }).count()).toBe(0);
    await f.page.close();
  });

  it('高级选项默认折叠，保存流式、超时和容量参数且不传空密钥', async () => {
    const f = await fixture();
    await f.page.getByRole('button', { name: '连接与设置', exact: true }).click();
    expect(await f.page.locator('.advanced-settings').getAttribute('open')).toBeNull();
    await f.page.getByText('高级模型选项', { exact: false }).click();
    expect(await f.page.getByLabel('请求超时（秒）').inputValue()).toBe('300');
    expect(await f.page.getByLabel('上下文窗口（tokens）').inputValue()).toBe('128000');
    expect(await f.page.getByLabel('推理强度').inputValue()).toBe('default');
    await f.page.getByLabel('上下文窗口（tokens）').fill('1000000');
    await f.page.getByLabel('请求超时（秒）').fill('180');
    await f.page.getByLabel('使用流式响应').uncheck();
    await f.page.getByLabel('结构化输出兼容方式').selectOption('prompt');
    await f.page.getByLabel('推理强度').selectOption('xhigh');
    await f.page.getByRole('button', { name: '保存设置', exact: true }).click();
    await f.page.getByText('设置已保存。尚未检查模型连接；可点击「测试连接」。', { exact: true }).waitFor();
    expect(f.saves[0]).toMatchObject({ stream: false, timeout_seconds: 180, context_window_tokens: 1000000, max_output_tokens_limit: 65536, structured_output: true, structured_output_fallback: 'prompt', reasoning_effort: 'xhigh' });
    expect(f.saves[0]).not.toHaveProperty('api_key');
    await f.page.close();
  });

  it('来源材料按清单索引下载，界面不显示服务端路径', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', { original_assets: [{ kind: 'subtitle', original_filename: '原始字幕.srt', path: 'originals/private-name.srt' }] });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    await f.page.getByRole('tab', { name: /来源片段/ }).click();
    expect(await f.page.getByRole('link', { name: '原始字幕.srt', exact: true }).getAttribute('href')).toBe('/api/jobs/a/originals/0');
    expect(await f.page.locator('body').innerText()).not.toContain('private-name');
    await f.page.close();
  });

  it('只在手动请求后生成配图预览，并用本节字幕注释确认加入', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', {
      note: { title: '在线更新笔记', sections: [{ heading: '在线更新', claims: [{ claim_id: 'c1', text: '旧累计分子与分母使用同一系数', kind: 'source_claim', segment_ids: ['s0001'] }] }] },
      markdown: '# 在线更新笔记\n\n## 在线更新\n\n正文说明。',
      segments: [{ segment_id: 's0001', start_ms: 12300, end_ms: 15000, text: '来源字幕。' }],
    });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '在线更新笔记', exact: true }).waitFor();
    await f.page.getByText('手绘配图', { exact: true }).waitFor();
    expect(f.illustrationRequests).toHaveLength(0);
    expect(await f.page.getByText('参考帧会在点击生成后发送到图片服务。', { exact: true }).count()).toBe(1);
    await f.page.getByLabel('补充构图要求').fill('画成两步横向流程');
    await f.page.getByLabel('可选参考帧').setInputFiles({
      name: 'frame.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    });
    const generateResponse = f.page.waitForResponse(response => response.url().endsWith('/illustrations/previews') && response.request().method() === 'POST');
    await f.page.getByRole('button', { name: '生成预览', exact: true }).click();
    const generated = await generateResponse;
    expect(generated.status()).toBe(200);
    await f.page.getByText('旧累计分子与分母使用同一系数', { exact: true }).waitFor();
    expect(f.illustrationRequests).toHaveLength(1);
    expect(f.illustrationRequests[0]).toContain('在线更新');
    expect(f.illustrationRequests[0]).toContain('画成两步横向流程');
    expect(f.illustrationRequests[0]).toContain('frame.png');
    const originalMarkdown = f.jobs[1].markdown;
    await f.page.getByRole('button', { name: '不采用，重新生成', exact: true }).click();
    expect(f.jobs[1].markdown).toBe(originalMarkdown);
    expect(f.illustrationRequests).toHaveLength(1);
    const secondPreview = f.page.waitForResponse(response => response.url().endsWith('/illustrations/previews') && response.request().method() === 'POST');
    await f.page.getByRole('button', { name: '生成预览', exact: true }).click();
    await secondPreview;
    expect(f.illustrationRequests).toHaveLength(2);
    await f.page.getByRole('button', { name: '加入笔记', exact: true }).click();
    await f.page.locator('.note-figure img[alt="手绘配图：在线更新"]').waitFor();
    expect(await f.page.getByRole('button', { name: /s0001 · 00:12\.300/ }).count()).toBe(1);
    expect(f.browserErrors).toEqual([]);
    await f.page.close();
  }, 30000);

  it('来源信息说明已抽查的视频画面范围，且标明未逐帧核验全片', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', {
      coverage: { visuals_read: true, visual_review: { selected_times: ['10:25', '28:50'], full_video_review: false } },
    } as Partial<Job>);
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    await f.page.getByRole('button', { name: /来源信息/ }).click();

    const sourceDetails = await f.page.locator('.manifest-details').innerText();
    expect(sourceDetails).toContain('画面局部抽查：10:25、28:50');
    expect(sourceDetails).toContain('未逐帧核验全片');
    expect(sourceDetails).not.toContain('未查看画面');
    await f.page.close();
  });

  it('存在转写边界警告时显示核对提示并保留原文', async () => {
    const f = await fixture();
    f.jobs[1] = makeJob('a', { source: { coverage: { alignment_warnings: ['internal alignment detail'] } }, segments: [{ segment_id: 's0001', start_ms: 1000, end_ms: 2400, text: '这里保留完整的转写原文。', alignment_warning: 'internal alignment detail', alignment_method: 'segment' }] });
    await f.page.locator('.recent-jobs button').filter({ hasText: '笔记 a' }).click();
    await f.page.getByRole('heading', { name: '完整正文 a' }).waitFor();
    await f.page.getByRole('tab', { name: /来源片段/ }).click();
    expect(await f.page.locator('#segment-s0001').getByText('本段时间定位或转写需核对。', { exact: true }).count()).toBe(1);
    expect(await f.page.locator('#segment-s0001').getByText('这里保留完整的转写原文。', { exact: true }).count()).toBe(1);
    expect(await f.page.locator('body').innerText()).not.toContain('internal alignment detail');
    await f.page.close();
  });

  it('桌面与手机布局没有横向溢出或浏览器异常', async () => {
    const f = await fixture();
    await mkdir('output/playwright', { recursive: true });
    expect(await f.page.getByLabel('打开导航', { exact: true }).isVisible()).toBe(false);
    expect(await f.page.locator('.sidebar-backdrop').isVisible()).toBe(false);
    await f.page.screenshot({ path: 'output/playwright/workflow-desktop.png', fullPage: true, animations: 'disabled' });
    await f.page.setViewportSize({ width: 390, height: 844 });
    expect(await f.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    await f.page.screenshot({ path: 'output/playwright/workflow-mobile.png', fullPage: true, animations: 'disabled' });
    await f.page.getByLabel('打开导航', { exact: true }).click();
    await f.page.getByRole('button', { name: '连接与设置', exact: true }).click();
    await f.page.getByText('高级模型选项', { exact: false }).click();
    expect(await f.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    await f.page.screenshot({ path: 'output/playwright/settings-mobile.png', fullPage: true, animations: 'disabled' });
    expect(f.browserErrors).toEqual([]);
    await f.page.close();
  });
});
