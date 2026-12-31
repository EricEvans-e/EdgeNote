// Run against trusted EdgeNote exports only. No local server or model required.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir,readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const files=process.argv.slice(2);
if(!files.length) throw Error('用法：node apps/web/scripts/qa-reading.mjs <EdgeNote 导出的 HTML> ...');
const output=fileURLToPath(new URL('../../../output/playwright/reading-audit/', import.meta.url));
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:process.env.EDGENOTE_BROWSER||'chrome',headless:true});
try {
  for(const [index,file] of files.entries()){
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:820},reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('unexpected network request')});
    await page.goto(pathToFileURL(resolve(file)).href);
    await page.locator('.reader .markdown-body').waitFor();
    const shot=async (selector,tag)=>{
      const box=page.locator(selector).first();
      await box.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
      await box.screenshot({path:resolve(output,'offline-'+index+'-'+tag+'.png'),animations:'disabled'});
    };
    const button=(scope,name)=>scope.getByRole('button',{name});
    const job=await page.locator('#reading-data').evaluate(el=>JSON.parse(el.textContent).job);
    const outline=page.locator('.note-toc');
    const checkOutline=async()=>{
      const rows=await outline.locator('a').evaluateAll(links=>links.map(link=>{
        const heading=document.getElementById(link.hash.slice(1));
        const number=link.querySelector('.toc-index');
        return {hash:link.hash, label:link.innerText.trim(), heading:heading?.tagName,
          splitNumber:number && number.clientHeight>parseFloat(getComputedStyle(number).lineHeight)+1,
          nested:!!link.closest('ol ol'), overflow:link.scrollWidth>link.clientWidth+1};
      }));
      assert.ok(rows.every(row=>!row.splitNumber),'目录章号被挤到第二行');
      assert.ok(rows.every(row=>row.heading&&row.label&&!row.overflow), '目录有空项、无效链接或溢出');
      assert.ok(rows.every(row=>!row.nested||row.heading==='H3'), '子节层级错误');
      const child=rows.findIndex(row=>row.nested);
      const targets=new Set([rows[1],rows.find((row,i)=>!row.nested&&rows[i+1]?.nested&&i>child),rows[child]]);
      for(const target of targets) {
        if(!target)continue;
        await outline.locator('a[href="'+target.hash+'"]').click();
        assert.equal(new URL(page.url()).hash,target.hash);
        await outline.locator('a.current[aria-current="location"][href="'+target.hash+'"]').waitFor({state:'attached'});
      }
    };
    if(await outline.count()) {
      await checkOutline();
      await page.mouse.move(0,0);
      await shot('.note-toc','navigation');
    }
    const ops=job.note?.diagram_specs?.flatMap(d=>d.experiments?.map(l=>l.op)??[])??[];
    for(const op of ops){
      if(op==='pair_merge.v1'&&await page.locator('#bpe-lab').count())continue;
      await page.locator('[id="lab-'+op+'"]').waitFor();
    }
    const motion=page.locator('.markdown-body .motion-lab');
    for(const lab of await motion.all()){
      const op=await lab.getAttribute('data-lab');
      const slider=lab.getByLabel('演算进度');
      const initial=await lab.locator('.ml-result').innerText();
      const stages=lab.locator('.ml-tabs button');
      const frames=[];
      for(const [i,p] of [0,.5,1,1.5,2].entries()){
        if(i%2===0)await stages.nth(i/2).click();
        else await slider.evaluate((el,v)=>{
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,String(v));
          el.dispatchEvent(new Event('input',{bubbles:true}));
        },p);
        await page.waitForFunction(({op,p})=>Number(document.querySelector('[data-lab="'+op+'"]').dataset.cue)===p,{op,p});
        const board=lab.locator('.ml-board');
        assert.equal(await board.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
        await shot('[data-lab="'+op+'"]',op+'-'+i);
        frames.push(await board.innerText());
      }
      assert.notEqual(frames[0],frames[4]);
      await button(lab,/恢复课堂示例/).click();
      assert.equal(await lab.locator('.ml-result').innerText(),initial);
      if(op==='rope_shift.v1'){
        await stages.nth(1).click();
        await button(lab,/^坐标旋转$/).click();
        assert.equal(await lab.locator('.rp-matrix').count(),2);
        await button(lab,/^多频配对$/).click();
        assert.equal(await lab.locator('.rp-planes svg').count(),4);
        await button(lab,'+64 格').click();
        assert.equal(await lab.getByLabel('额外拉开距离').inputValue(),'64');
        await button(lab,/^注意力权重$/).click();
        assert.equal(await lab.locator('.rp-band').count(),2);
        await button(lab,/恢复课堂示例/).click();
      }
    }
    if(await motion.count()){
      const label=await motion.first().locator('.ml-head strong').innerText();
      const firstOp=await motion.first().getAttribute('data-lab');
      const names={'rope_shift.v1':'RoPE 旋转位置编码','kv_groups.v1':'键值共享','gated_width.v1':'门控预算'};
      const origin=page.locator('.scene-strip').getByRole('button',{name:names[firstOp]});
      await origin.click();
      const dialog=page.locator('dialog.browse-dialog');
      await dialog.getByText(label,{exact:true}).first().waitFor();
      const movement=dialog.locator('.motion-lab');
      const parameter=movement.locator('.ml-control input');
      await parameter.press('Home');
      const changed=await parameter.inputValue();
      await movement.locator('.ml-tabs button').nth(1).click();
      await button(dialog,/分镜与复核/).click();
      await button(dialog,/标记当前画面/).click();
      await dialog.getByLabel('修改意见').fill('核对第二个停顿');
      await button(dialog,/保存意见/).click();
      const [download]=await Promise.all([page.waitForEvent('download'),button(dialog,/导出清单/).click()]);
      const {marks,revision}=JSON.parse(await readFile(await download.path(),'utf8'));
      assert.equal(marks[0].cue,1);
      assert.equal(marks[0].parameter,Number(changed));
      assert.equal(revision,job.revision);
      assert.ok(Number.isFinite(marks[0].start_ms));
      await movement.locator('.ml-tabs button').last().click();
      await button(dialog,/核对第二个停顿/).click();
      await page.waitForFunction(()=>Number(document.querySelector('dialog .motion-lab').dataset.cue)===1);
      assert.equal(await parameter.inputValue(),changed);
      await page.keyboard.press('Escape');
    }
    const gallery=page.locator('.scene-strip').getByRole('button',{name:'配图索引'});
    if(await gallery.count()){
      await gallery.click();
      const dialog=page.locator('dialog.browse-dialog');
      const select=dialog.getByLabel('选择笔记配图');
      for(let i=0;i<await select.locator('option').count();i++){
        await select.selectOption({index:i});
        await dialog.locator('.sd-gallery img').evaluate(async img=>{img.loading='eager';await img.decode()});
      }
      await page.keyboard.press('Escape');
    }
    if(await page.locator('.map-wires').count()){
      await page.waitForFunction(()=>document.querySelectorAll('.map-wires path').length===document.querySelectorAll('.limb').length);
      await shot('.mind-canvas','map');
    }
    if(await page.locator('#bpe-lab').count()){
      const lab=page.locator('#bpe-lab');
      assert.equal(await page.locator('.markdown-body .bpe-lab').count(),5);
      await button(page,/展开 训练：统计相邻对/).click();
      await page.getByRole('link',{name:/进入实验/}).first().click();
      assert.equal(new URL(page.url()).hash,'#bpe-lab');
      await button(lab,/合并 aa/).click();
      await button(lab,/对照 · 选 Za/).click();
      await button(lab,/本节原例/).click();
      await page.keyboard.press('Escape');
      await button(lab,/合并 Wb/).click();
      assert.match(await lab.locator('.bp-decode').innerText(),/a a a b d a a a b a c/);
      assert.match(await lab.locator('.bp-fork').innerText(),/1 格[\s\S]*2 格/);
      await shot('#bpe-lab .bp-fork','fork');
      await lab.getByLabel('训练串').fill('aaaa');
      await button(lab,/合并 aa/).click();
      assert.match(await lab.locator('.bp-board').innerText(),/序列 2 格/);
      await button(lab,/恢复原例/).click();
    }
    if(ops.includes('independent_trials.v1')){
      const lab=page.locator('[id="lab-independent_trials.v1"]');
      const control=lab.getByLabel('单次成功率');
      await shot('[id="lab-independent_trials.v1"]','trials');
      await control.press('Home');
      assert.match(await lab.locator('.bp-why').innerText(),/上升 0 个百分点/);
      await button(lab,/重置/).click();
    }
    if(ops.includes('threshold_ge.v1')){
      const lab=page.locator('[id="lab-threshold_ge.v1"]');
      const [,cutoff]=job.note.diagram_specs.flatMap(d=>d.experiments??[]).find(l=>l.op==='threshold_ge.v1').inputs;
      await lab.getByRole('button',{name:cutoff,exact:true}).click();
      assert.match(await lab.locator('.bp-why').innerText(),/正好等于/);
      await shot('[id="lab-threshold_ge.v1"]','threshold');
    }
    if(await page.locator('.process-result input').count()){
      await page.locator('.process-result input').fill('我的预测');
      await button(page,/揭晓本步输出/).click();
      assert.match(await page.locator('.process-result').innerText(),/我的预测/);
    }
    await page.setViewportSize({width:390,height:844});
    if(await outline.count()){
      if(!await outline.locator('a').first().isVisible())await outline.locator('summary').click();
      await checkOutline();
    }
    for(const lab of await motion.all()){
      const op=await lab.getAttribute('data-lab');
      await lab.locator('.ml-tabs button').nth(1).click();
      await shot('[data-lab="'+op+'"]',op+'-mobile');
    }
    await page.evaluate(async()=>{await document.fonts.ready; await new Promise(r=>requestAnimationFrame(r))});
    const state=await page.evaluate(()=>({
      width:document.documentElement.scrollWidth,
      overflow:[...document.querySelectorAll('.markdown-table')].filter(el=>el.scrollWidth>el.clientWidth+1).length,
      tables:document.querySelectorAll('.markdown-table').length,
      missing:document.querySelectorAll('.unavailable-image').length
    }));
    console.log(file,ops,state,errors);
    assert.ok(state.width<=390&&state.overflow===0&&state.missing===0);
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{await browser.close()}
