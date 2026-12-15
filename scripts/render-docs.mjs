import fs from 'node:fs'
import { marked } from 'marked'
const stem='docs/智能图像文字检测与识别系统-开发文档';
const screenshot = fs.readFileSync('docs/images/workbench.png').toString('base64')
const md=fs.readFileSync(stem+'.md','utf8').trim().replaceAll('\r','');
const [top,...chapters]=md.split(/^## /m);
const [title,meta]=top.trim().slice(2).split('\n\n');
let nav='',body='';
for(const section of chapters){
const heading=section.split('\n')[0], [id,name]=heading.split('　');
if (!/^\d{2}$/.test(id) || !name) throw Error('章节标题须使用两位编号和全角空格 ' + heading)
nav+='<a href="#s'+id+'"><span>'+id+'</span>'+name+'</a>';
let main=marked.parse(section.slice(heading.length)).replaceAll('<table>','<div class="grid"><table>').replaceAll('</table>','</table></div>').replaceAll('<a href="https:', '<a target="_blank" rel="noopener noreferrer" href="https:');
main=main.replace(/<li><input disabled="" type="checkbox"> (.*?)<\/li>/g,'<li class="check"><label><input type="checkbox"><span>$1</span></label></li>');
main=main.replace('src="images/workbench.png"', 'src="data:image/png;base64,' + screenshot + '"');
body+='<section id="s'+id+'"><h2><span>'+id+'</span>'+name+'</h2>'+main+'</section>';
}
const html=`<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}　开发文档</title>
<style>
*{box-sizing:border-box}
img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:8px}
:root{--ink:#182d3b;--sub:#526776;--line:#d9e4e7;--light:#ecf5f4;--accent:#006f67}
html{color:var(--ink);font:16px/1.85 "Microsoft YaHei UI","PingFang SC","Noto Sans SC",sans-serif;background:#fff;scroll-padding-top:24px}
body{margin:0}a{color:var(--accent);text-underline-offset:3px;overflow-wrap:anywhere}a:hover{text-decoration-thickness:2px}
main{max-width:1320px;margin:0 auto;display:grid;grid-template-columns:250px minmax(0,1fr);gap:5.2%;padding:0 4% 90px}
aside{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;padding:48px 0 25px}article{min-width:0}
.mark{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:700;letter-spacing:1px}
.mark svg{width:28px;color:var(--accent)}
nav{margin:26px 0 24px}nav a{color:#395063;display:flex;gap:12px;font-size:14px;line-height:1.55;padding:10px 8px 10px 11px;text-decoration:none;border-radius:5px}
nav a span,h2 span{font-family:Consolas,monospace;color:var(--accent);font-weight:500}
nav a:hover{background:#f4f7f8}nav a.active{background:var(--light);color:var(--accent);font-weight:700}
button{font:inherit;color:var(--sub);border:1px solid var(--line);background:white;border-radius:6px;cursor:pointer;font-size:13px;padding:6px 14px}
button:hover{color:var(--accent);border-color:currentColor}
header{padding:45px 0 30px}h1{font-size:clamp(27px,3.1vw,39px);line-height:1.4;margin:0 0 11px;letter-spacing:-.6px}
.meta{color:var(--sub);font-size:14px;line-height:1.8}
section{padding:35px 0 41px;border-top:1px solid var(--line)}section:first-of-type{border-top:3px solid var(--accent)}
h2,h3{line-height:1.4;break-after:avoid}h2{margin:0 0 19px;font-size:25px;display:flex;gap:14px;align-items:baseline}
h2 span{font-size:21px}h3{margin:27px 0 12px;font-size:18px;color:#17495a}
p{margin:0 0 13px}li{margin:8px 0}strong{color:#163b4f}ol,ul{padding-left:1.4em}li::marker{color:var(--accent);font-weight:700}
.grid{margin:15px 0 22px;border-radius:8px;border:1px solid var(--line);overflow:hidden}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:14.5px;line-height:1.75}
th,td{text-align:left;vertical-align:top;padding:12px 14px;overflow-wrap:anywhere}
th{background:#eaf3f3;color:#244958;font-weight:700}
td{border-top:1px solid var(--line)}tr:nth-child(even) td{background:#fafcfc}tr{break-inside:avoid}
th:first-child{width:21%}td:first-child{font-weight:600;color:#203f50}
th:nth-child(2):not(:last-child){width:37%}#s05 th:first-child{width:17%}#s05 th:nth-child(2){width:34%}
pre,code{font-family:Consolas,"Microsoft YaHei",monospace;font-size:.93em;overflow-wrap:anywhere}code{color:#145d66;background:#edf5f5;padding:2px 4px;border-radius:4px}
pre{background:#172f40;border-radius:8px;padding:18px 22px;line-height:1.6;white-space:pre-wrap;break-inside:avoid}
pre code{color:#e0f8f5;background:none;padding:0}
.check{list-style:none;margin-left:-1.35em}.check label{display:flex;align-items:flex-start;gap:10px;cursor:pointer}.check input{width:17px;height:17px;flex:none;margin:6px 0 0;accent-color:var(--accent)}.check input:checked+span{color:var(--accent)}
small{color:var(--sub);font-size:12px;display:block;line-height:1.65;margin-top:12px}
.mobile{display:none}
@media screen and (max-width:1000px){
main{display:block;padding:0 5% 45px}aside{display:none}header{padding:27px 0 15px}.mobile{display:block;margin-bottom:22px}
summary{cursor:pointer;color:var(--accent);font-size:15px;font-weight:bold}.mobile nav{margin:8px 0;display:grid;grid-template-columns:1fr 1fr}
}
@media screen and (max-width:680px){
html{font-size:15px}h1{font-size:24px;letter-spacing:-.5px}.meta{font-size:12px}h2{font-size:20px;gap:9px}h2 span{font-size:18px}h3{font-size:17px}section{padding:22px 0 25px}
table,tbody,tr,td{display:block;width:100%}thead{display:none}td{padding:5px 14px;border:none}td:first-child{background:var(--light)!important;border-top:1px solid var(--line);padding:8px 14px;color:#075b57}td:nth-child(2){padding-top:11px}td:last-child{padding-bottom:13px}
td:not(:first-child)::before{content:attr(data-label);display:block;color:var(--sub);font-size:12px;letter-spacing:.4px;font-weight:600}
pre{padding:12px;font-size:13px}.mobile nav{display:block}
}
@page{size:A4;margin:17mm 16mm}
@media print{html{font-size:10.5pt;line-height:1.55}main{display:block;padding:0}aside,.mobile{display:none}header,section{padding:0}header{margin-bottom:16pt}section{border:none!important}section+section{break-before:page}h1{font-size:22pt}h2{font-size:16pt;margin:0 0 10pt}h3{margin:13pt 0 6pt;font-size:12pt}.grid{overflow:visible;border:none;margin:8pt 0}table{font-size:9.5pt;line-height:1.5}td,th{border:1px solid #c7d4d6;padding:5pt 6pt}pre{border:1px solid var(--line);padding:7pt}pre code{color:var(--ink)}p,li{orphans:2;widows:2;margin:4pt 0}a{color:var(--ink)}}
</style></head>
<body><main>
<aside><div class="mark"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10V4h6m14 0h6v6m0 12v6h-6M9 28H3v-6M10 11h12m-12 5h12m-12 5h7"/></svg>开发文档</div><nav>${nav}</nav><button onclick="window.print()">打印或另存 PDF</button><small>清单勾选仅在本次阅读中有效。</small></aside>
<article><header><h1>${title}</h1><div class="meta">${meta}</div></header>
<details class="mobile"><summary>章节目录</summary><nav>${nav}</nav><small>清单勾选仅在本次阅读中有效。</small></details>
${body}</article></main>
<script>
const chapters=[...document.querySelectorAll('section')],entries=[...document.querySelectorAll('aside nav a')];
function update(){let n=0;chapters.forEach((el,i)=>{if(el.getBoundingClientRect().top<innerHeight*.28)n=i});entries.forEach((a,i)=>a.classList.toggle('active',n===i))}
addEventListener('scroll',update,{passive:true});update();
document.querySelectorAll('table').forEach(t=>{let names=[...t.querySelectorAll('th')].map(h=>h.textContent);t.querySelectorAll('tbody tr').forEach(r=>[...r.cells].forEach((c,i)=>c.dataset.label=names[i]))})
</script></body></html>`
fs.writeFileSync(stem+'.html',html);
