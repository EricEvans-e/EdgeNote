import { chromium } from 'playwright';
import fs from 'node:fs/promises';
const port=process.argv[2]??'8765';
if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)throw Error('请选择有效的本机端口');
const base='http://127.0.0.1:'+port;

async function verifyScenes(page, count) {
  const list = page.locator('.atlas-list button');
  const stage = page.locator('.atlas-stage');
  const seen = new Set();
  for(let i=0;i<await list.count();i++){
    await list.nth(i).click();
    await stage.locator('section,article').first().waitFor();
    const card = stage.locator('.diagram-card');
    if(!await card.count()) continue; // A lab or walkthrough is a scene, not a diagram asset.
    const original = card.getByRole('button',{name:'原始导图',exact:true});
    if(await original.count()) await original.click();
    const picture=card.locator('.diagram-preview img').first();
    await picture.waitFor({state:'attached'});
    seen.add(await picture.evaluate(async image=>{
      image.loading='eager';
      await image.decode();
      return image.src;
    }));
  }
  if(seen.size!==count) throw new Error('已解码的图示数量不符：'+seen.size+' / '+count);
  if(await list.count()) await list.first().click();
}

const browser = await chromium.launch({headless:true,channel:process.env.EDGENOTE_BROWSER||'msedge'});
const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
const errors = [];
const imageGenerationRequests = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => {
  if (request.method() === 'POST' && request.url().includes('/illustrations/previews')) imageGenerationRequests.push(request.url());
});
await fs.mkdir('.edgenote', {recursive:true});
try {
  const response = await page.goto(base+'/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: '.edgenote/home-desktop.png', fullPage: true });
  const title = await page.title();
  const bodyText = await page.locator('body').innerText();
  await page.getByRole('button',{name:'全部图解'}).click();
  if (!response?.ok() || !bodyText.includes('新建') || !(await page.locator('body').innerText()).includes('思维导图')) throw new Error('首页未完整加载');
  let fullJob = null;
  try {
    const id=(await fs.readFile('.edgenote/full-validation-id.txt','utf8')).trim();
    const data=await page.request.get(base+'/api/jobs/'+encodeURIComponent(id));
    if(data.ok()) fullJob=await data.json();
  } catch {}
  if(fullJob){
    await page.goto(base+'/?note='+encodeURIComponent(fullJob.id));
    await page.locator('.job-title-block').getByRole('heading',{name:fullJob.title,exact:true}).waitFor();
    await page.locator('.markdown-body').waitFor();
    await page.screenshot({path:'.edgenote/result-desktop.png',fullPage:false});
    if (fullJob.note?.sections?.length) {
      const illustrationPanel = page.locator('.illustration-panel');
      if (await illustrationPanel.count() !== 1) throw new Error('可生成配图的笔记没有显示手绘配图面板');
      if (await illustrationPanel.getByRole('button', {name:'生成预览', exact:true}).count() !== 1) throw new Error('手绘配图入口不可用');
      const previewImages = illustrationPanel.locator('.illustration-preview-image img');
      if (await previewImages.count()) {
        await page.waitForFunction(() => Array.from(document.querySelectorAll('.illustration-preview-image img')).every(image => image.complete && image.naturalWidth > 0));
        if (await illustrationPanel.locator('.illustration-annotations li').count() < 1) throw new Error('待确认配图缺少来源注释');
        if (await illustrationPanel.getByRole('button', {name:'加入笔记', exact:true}).count() !== await previewImages.count()) throw new Error('配图预览缺少显式确认入口');
      }
      await illustrationPanel.scrollIntoViewIfNeeded();
      await page.screenshot({path:'.edgenote/illustration-panel-desktop.png',fullPage:false});
      if (imageGenerationRequests.length) throw new Error('打开笔记时意外自动调用了图片模型');
    }
    const ready=fullJob.diagrams.filter(d=>d.status==='ready').length;
    if(ready){
      await page.getByRole('tab',{name:/图示/}).click();
      await verifyScenes(page,ready);
      await page.screenshot({path:'.edgenote/diagrams-desktop.png',fullPage:true});
    }
    await page.getByRole('tab',{name:/来源片段/}).click();
    const more = page.getByRole('button',{name:/继续查看 · 还有/});
    while(await more.count()) await more.click();
    if(await page.locator('.segment-list .segment').count()!==fullJob.segments.length) throw new Error('来源片段显示不完整');
    await page.screenshot({path:'.edgenote/sources-desktop.png',fullPage:false});
    await page.goto(base+'/',{waitUntil:'networkidle'});
  }
  const demoButton = page.locator('.examples').getByRole('button', { name: /CPU、GPU 与 NPU/ });
  const hasDemo=(await page.request.get(base+'/api/jobs/library-cpu')).ok();
  if (hasDemo) {
    await demoButton.click();
    await page.locator('.existing-case').waitFor({ timeout: 5000 });
    if (!(await page.locator('.existing-case').innerText()).includes('非新生成')) throw new Error('案例来源说明缺失');
    await page.getByRole('tab', { name: /笔记/ }).click();
    await page.locator('.reader').getByRole('heading', { name: 'CPU、GPU、NPU：按任务结构理解分工与选型', exact: true }).waitFor({ timeout: 5000 });
    if (await page.locator('.note-toc').count() !== 1) throw new Error('案例阅读导航没有显示');
    if ((await page.locator('.markdown-body').innerText()).includes('entry_kind:')) throw new Error('案例元数据泄漏到正文预览');
    const figures=page.locator('.markdown-body .note-figure');
    if (await figures.count() !== 3 || await figures.locator('.mind-canvas .limb').count()===0) throw new Error('案例正文缺少图示或导图分支');
    await page.screenshot({ path: '.edgenote/demo-note-desktop.png', fullPage: false });
    await page.getByRole('tab', { name: /图示/ }).click();
    await verifyScenes(page,3);
    await page.screenshot({ path: '.edgenote/demo-diagrams-desktop.png', fullPage: true });
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('tab', {name:/笔记/}).click();
    if(!(await page.locator('.note-toc a').first().isVisible())) await page.locator('.note-toc summary').click();
    await page.locator('.note-toc a').filter({hasText:'三类处理器的侧重点'}).first().click();
    if (!(await page.locator('.markdown-body .markdown-table').first().isVisible())) throw new Error('案例对比表未显示');
    if (await page.evaluate(()=>document.documentElement.scrollWidth > document.documentElement.clientWidth)) throw new Error('案例手机阅读发生横向溢出');
    await page.screenshot({path:'.edgenote/demo-note-mobile.png',fullPage:false});
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base+'/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: '.edgenote/home-mobile.png', fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  if (overflow) throw new Error('移动端出现横向溢出');
  if (errors.length) throw new Error('浏览器运行错误：' + errors.join('; '));
  console.log(JSON.stringify({ title, desktop: 'ok', fullGeneratedNote:fullJob?'ok':'not present', segments:fullJob?.segments.length, readyDiagrams:fullJob?.diagrams.filter(d=>d.status==='ready').length, illustrationPanel:fullJob?.note?.sections?.length?'ok':'not applicable', imageGenerationRequests:imageGenerationRequests.length, demo: hasDemo?'ok':'not present', mobile: 'ok', browserErrors: errors.length }));
} finally {
  await browser.close();
}
