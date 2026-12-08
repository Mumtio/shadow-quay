import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
// PORT lets a second harness run beside a stale one.
const HOST=`http://localhost:${process.env.PORT??7337}`;
mkdirSync('.screenshots/new',{recursive:true});
const CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe';
const b=await puppeteer.launch({executablePath:CHROME,headless:true,
  args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
const errs=[];
const p=await b.newPage();
p.on('pageerror',e=>errs.push('pageerror: '+(e.stack||e.message)));
p.on('console',m=>{if(m.type()==='error')errs.push('console: '+m.text());});
p.on('dialog',d=>d.accept());
await p.setViewport({width:1100,height:820});
await p.goto(`${HOST}/?date=2026-12-20`,{waitUntil:'networkidle2'});
await p.waitForFunction(()=>!document.getElementById('boot').classList.contains('show'),{timeout:30000});
const settle=async(since=3)=>p.waitForFunction(s=>window.__sq.clock().since>s,{timeout:60000},since);

console.log('title:',await p.evaluate(()=>({
  how:document.getElementById('sHow').textContent,
  par:document.getElementById('sPar').textContent,
  make:document.getElementById('bMake').offsetParent!==null,
  themePick:!!document.getElementById('sTheme')
})));

// into the builder
await p.evaluate(()=>document.getElementById('bMake').click());
await new Promise(r=>setTimeout(r,250));
await p.evaluate(()=>{
  [...document.querySelectorAll('#mkSize button')].find(b=>b.textContent.startsWith('4')).click();
  [...document.querySelectorAll('#mkTheme button')].find(b=>/Blossom/i.test(b.textContent)).click();
});
await p.evaluate(()=>document.getElementById('bMakeGo').click());
await settle(3);
console.log('builder HUD:',await p.evaluate(()=>({
  publish:getComputedStyle(document.getElementById('bPublish')).display,
  submit:getComputedStyle(document.getElementById('bSubmit')).display,
  leave:getComputedStyle(document.getElementById('bLeave')).display,
  n:window.__sq.puzzle.n, theme:window.__sq.theme()
})));

// carve an L-shaped solid
await p.evaluate(()=>{
  const sq=window.__sq;
  sq.place(0,0,0);sq.place(1,0,0);sq.place(2,0,0);
  sq.place(0,1,0);sq.place(0,2,0);sq.place(2,1,0);sq.place(1,0,1);
});
await new Promise(r=>setTimeout(r,400));
await p.screenshot({path:'.screenshots/new/builder.png'});
console.log('carved:',await p.evaluate(()=>window.__sq.boxes));

await p.evaluate(()=>document.getElementById('bPublish').click());
await new Promise(r=>setTimeout(r,250));
await p.evaluate(()=>{document.getElementById('pubName').value='The Test Arch';});
await p.screenshot({path:'.screenshots/new/publish.png'});
const url=await p.evaluate(async()=>{
  document.getElementById('bPubGo').click();
  await new Promise(r=>setTimeout(r,900));
  return document.getElementById('toast').textContent;
});
console.log('publish toast:',url);
await settle(3);
await p.screenshot({path:'.screenshots/new/after-publish.png'});
console.log(errs.length?errs.join('\n'):'no page errors');
await b.close();
