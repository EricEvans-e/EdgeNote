// Same Mermaid source produces a portable SVG and optional companion PNG.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const [input, output] = process.argv.slice(2);
if (!input || !output || path.extname(output) !== '.svg') {
  console.error('Usage: node render-diagram.mjs input.mmd output.svg');
  process.exit(2);
}
const require = createRequire(import.meta.url);
const mermaidRoot = path.join(path.dirname(require.resolve('mermaid/package.json')), 'dist');
const mindmapModule = await fs.readFile(new URL('./mindmap-layout.mjs', import.meta.url), 'utf8');
const source = await fs.readFile(input, 'utf8');
const html = `<!doctype html><html lang="zh-CN"><meta charset="UTF-8">
<style>body{margin:0;background:#fff;font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif}#graph{padding:40px;display:inline-block}svg{max-width:none!important}.node,.cluster{filter:none!important}.cluster-label text{font-weight:650!important;letter-spacing:.02em}.edgeLabel{font-size:14px!important}.nodeLabel{font-size:16px!important}</style>
<div id="graph"></div><script type="module">import mermaid from '/mermaid/mermaid.esm.min.mjs';
import {parseMindmap,layoutMindmap,mindmapToSvg,MINDMAP_FONT} from '/mindmap-layout.mjs';
mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,theme:'base',
  fontFamily:'Microsoft YaHei, Noto Sans CJK SC, sans-serif',
  themeVariables:{fontSize:'17px',primaryColor:'#eeedff',primaryTextColor:'#182342',primaryBorderColor:'#8278f1',lineColor:'#655ce6',secondaryColor:'#eaf3ff',tertiaryColor:'#fff0e8',background:'#ffffff',mainBkg:'#ffffff',secondBkg:'#eaf3ff',tertiaryBkg:'#fff0e8'},
  flowchart:{htmlLabels:false,useMaxWidth:false,curve:'basis',nodeSpacing:48,rankSpacing:64,padding:19,diagramPadding:32},mindmap:{useMaxWidth:false}});
window.renderDiagram=async(source)=>{
  await document.fonts.ready;
  let svg;
  if(/^\\s*mindmap(?:\\r?\\n|$)/u.test(source)){
    const context=document.createElement('canvas').getContext('2d');
    const measure=(text,size,weight)=>{
      context.font=weight+' '+size+'px '+MINDMAP_FONT;
      return context.measureText(text).width;
    };
    const layout=layoutMindmap(parseMindmap(source),measure);
    svg=mindmapToSvg(layout);
    window.mindmapLayout=layout;
  }else{
    svg=(await mermaid.render('edgenoteDiagram',source)).svg;
    document.querySelector('#graph').innerHTML=svg;
    const root=document.querySelector('#graph svg');
    const terminalIds=new Set([...source.matchAll(/^\\s*([A-Za-z][A-Za-z0-9_]*)\\(\\["/gmu)].map(match=>match[1]));
    const branchColors=['#5046df','#3773cf','#d26b3c','#258d96'];
    const decisionIds=new Set([...root.querySelectorAll('.node polygon.label-container')].map(shape=>
      shape.closest('.node')?.id.match(/^edgenoteDiagram-flowchart-(.+)-\\d+$/u)?.[1]).filter(Boolean));
    root.style.background='#ffffff';
    root.style.overflow='visible';
    root.querySelectorAll('.node').forEach(node=>{
      node.style.fontFamily='Microsoft YaHei, Noto Sans CJK SC, sans-serif';
      node.style.filter='none';
      const match=node.id.match(/^edgenoteDiagram-flowchart-(.+)-\\d+$/u);
      const terminal=match&&terminalIds.has(match[1]);
      node.querySelector('.basic.label-container')?.setAttribute('rx',terminal?'24':'11');
      if(terminal)node.querySelector('.basic.label-container')?.setAttribute('style','fill:#eeedff;stroke:#8278f1;stroke-width:1.8px');
      else if(match&&decisionIds.has(match[1]))node.querySelector('polygon.label-container')?.setAttribute('style','fill:#fff0e8;stroke:#d26b3c;stroke-width:2px');
      node.querySelectorAll('.label-container').forEach(shape=>{
        shape.style.strokeWidth='1.8px';
        if(shape.tagName.toLowerCase()==='polygon'){
          shape.style.fill='#fff0e8';
          shape.style.stroke='#d26b3c';
        } else if([...terminalIds].some(id=>node.id.includes('flowchart-'+id+'-'))) {
          shape.style.fill='#eeedff';
          shape.style.stroke='#8278f1';
        } else {
          shape.style.fill='#ffffff';
          shape.style.stroke='#a9b2c8';
        }
      });
      node.querySelectorAll('text').forEach(label=>{label.style.fill='#182342';label.style.fontWeight='550'});
    });
    root.querySelectorAll('.cluster').forEach(group=>{group.style.filter='none';group.querySelectorAll('rect').forEach(shape=>{shape.style.fill='#f6f5ff';shape.style.stroke='#c8c5ef';shape.style.strokeWidth='1.6px';shape.setAttribute('rx','14')})});
    root.querySelectorAll('.flowchart-link').forEach(edge=>{
      edge.style.stroke='#756df0';edge.style.strokeWidth='1.9px';
      const edgeId=edge.getAttribute('data-id')||'';
      for(const decisionId of decisionIds){
        if(!edgeId.startsWith('L_'+decisionId+'_'))continue;
        const outgoing=[...root.querySelectorAll('.flowchart-link')].filter(path=>(path.getAttribute('data-id')||'').startsWith('L_'+decisionId+'_'));
        edge.style.stroke=branchColors[Math.max(0,outgoing.indexOf(edge))%branchColors.length];
        edge.style.strokeWidth='2.2px';
        break;
      }
    });
    root.querySelectorAll('.edgeLabel .background').forEach(label=>{label.style.fill='#ffffff';label.style.stroke='#e4e6f1';label.style.strokeWidth='1px';label.setAttribute('rx','8')});
    svg=root.outerHTML;
  }
  document.querySelector('#graph').innerHTML=svg;
  await document.fonts.ready;
  return svg;
};
</script></html>`;
const server = http.createServer(async(req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') { res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}); res.end(html); return; }
    if (url.pathname === '/mindmap-layout.mjs') { res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'}); res.end(mindmapModule); return; }
    if (!url.pathname.startsWith('/mermaid/')) { res.writeHead(404); res.end(); return; }
    const filename = path.resolve(mermaidRoot, decodeURIComponent(url.pathname.slice(9)));
    if (!filename.startsWith(mermaidRoot + path.sep) || !/\.(?:m?js|json)$/.test(filename)) { res.writeHead(403); res.end(); return; }
    const data = await fs.readFile(filename);
    res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'}); res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  const candidates = [process.env.EDGENOTE_BROWSER_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
  let executablePath;
  for (const candidate of candidates) { try { await fs.access(candidate); executablePath = candidate; break; } catch {} }
  browser = await chromium.launch({headless:true, ...(executablePath ? {executablePath} : {})});
  const page = await browser.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1});
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await page.goto(origin, {waitUntil:'networkidle',timeout:15000});
  await page.waitForFunction(() => typeof window.renderDiagram === 'function', {timeout:15000});
  let svg = await page.evaluate(async text => window.renderDiagram(text), source);
  // ForeignObject labels are nonportable; convert rendered labels to native SVG text.
  // This uses the final browser layout, retaining Mermaid geometry and label content.
  svg = await page.evaluate(() => {
    const root = document.querySelector('#graph svg');
    for (const foreign of Array.from(root.querySelectorAll('foreignObject'))) {
      const raw = foreign.innerText || foreign.textContent || '';
      const lines = raw.split(/\n+/).map(s=>s.trim()).filter(Boolean);
      const text = document.createElementNS('http://www.w3.org/2000/svg','text');
      const x = Number(foreign.getAttribute('x') || 0), y = Number(foreign.getAttribute('y') || 0);
      const width = Number(foreign.getAttribute('width') || 0), height = Number(foreign.getAttribute('height') || 20);
      text.setAttribute('x', String(x + width/2)); text.setAttribute('y', String(y + height/2));
      text.setAttribute('text-anchor','middle'); text.setAttribute('dominant-baseline','central');
      text.setAttribute('font-family','Microsoft YaHei, sans-serif');text.setAttribute('font-size','16');text.setAttribute('fill','#193b35');
      lines.forEach((line,i)=>{let t=document.createElementNS('http://www.w3.org/2000/svg','tspan');t.setAttribute('x',String(x+width/2));t.setAttribute('dy',i?'1.25em':String(-(lines.length-1)*10));t.textContent=line;text.append(t)});
      foreign.replaceWith(text);
    }
    // Some Mermaid releases leave numeric entities in native SVG text. Decode
    // our small label alphabet on text nodes only, never as active markup.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.parentElement?.closest('text')) continue;
      text.nodeValue = text.nodeValue.replace(/&#(34|38|60|62|96|124);/gu,
        (_, code) => String.fromCharCode(Number(code)));
    }
    return root.outerHTML;
  });
  // Validate with the actual loaded browser font, rather than assuming that
  // character counts match painted glyph widths. Fail rather than save clipping.
  const diagnostics = await page.evaluate(() => {
    if (!window.mindmapLayout) return null;
    const layout=window.mindmapLayout, overlaps=[], overflow=[], changedLabels=[];
    for(let i=0;i<layout.nodes.length;i++){
      const a=layout.nodes[i];
      for(const b of layout.nodes.slice(i+1)) if(a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y) overlaps.push([a.id,b.id]);
    }
    for(const group of document.querySelectorAll('[data-node]')){
      const rect=group.querySelector('rect').getBBox(), text=group.querySelector('text').getBBox();
      if(text.x<rect.x-0.5||text.y<rect.y-0.5||text.x+text.width>rect.x+rect.width+0.5||text.y+text.height>rect.y+rect.height+0.5) overflow.push(group.getAttribute('data-node'));
      const expected=layout.nodes.find(node=>node.id===group.getAttribute('data-node'));
      if(group.querySelector('text').textContent!==expected.label) changedLabels.push(expected.id);
    }
    return {renderer:'mindmap-branch-cards',nodes:layout.nodes.length,width:layout.width,height:layout.height,overlaps,textOverflow:overflow,changedLabels};
  });
  if (diagnostics && (diagnostics.overlaps.length || diagnostics.textOverflow.length || diagnostics.changedLabels.length)) throw new Error('Mindmap geometry validation failed: '+JSON.stringify(diagnostics));
  await fs.mkdir(path.dirname(output), {recursive:true});
  await fs.writeFile(output, svg, 'utf8');
  try { await page.locator(diagnostics ? '#graph > svg' : '#graph').screenshot({path:output.replace(/\.svg$/,'.png'),timeout:10000}); } catch {}
  if (diagnostics) console.log(JSON.stringify(diagnostics));
} catch (error) {
  console.error('Diagram render failed:', String(error.message).slice(0,600));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
