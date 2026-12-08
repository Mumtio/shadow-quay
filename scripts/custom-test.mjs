import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
// PORT lets a second harness run beside a stale one.
const HOST=`http://localhost:${process.env.PORT??7337}`;
mkdirSync('.screenshots/new',{recursive:true});
const CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe';
// the exact level the builder test published
const packed='0.0.0 1.0.0 2.0.0 0.1.0 0.2.0 2.1.0 1.0.1';
const url=`${HOST}/?level=`+encodeURIComponent(packed)+
  '&n=4&theme=blossom&title='+encodeURIComponent('The Test Arch')+'&by=dev_player';
const b=await puppeteer.launch({executablePath:CHROME,headless:true,
  args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
const errs=[];
const p=await b.newPage();
p.on('pageerror',e=>errs.push('pageerror: '+(e.stack||e.message)));
p.on('console',m=>{if(m.type()==='error')errs.push('console: '+m.text());});
await p.setViewport({width:1100,height:820});
await p.goto(url,{waitUntil:'networkidle2'});
await p.waitForFunction(()=>!document.getElementById('boot').classList.contains('show'),{timeout:30000});
console.log('custom title card:',await p.evaluate(()=>({
  name:document.getElementById('sName').textContent,
  meta:document.getElementById('sMeta').textContent,
  par:document.getElementById('sPar').textContent,
  theme:window.__sq.theme()
})));
await p.evaluate(()=>document.getElementById('bPlay').click());
await p.waitForFunction(()=>window.__sq.clock().since>3,{timeout:60000});
await p.screenshot({path:'.screenshots/new/custom-play.png'});
await p.evaluate(()=>{window.__sq.autoSolve();window.__sq.submit();});
await new Promise(r=>setTimeout(r,1500));
await p.waitForFunction(()=>document.getElementById('win').classList.contains('show'),{timeout:20000}).catch(()=>errs.push('no win card'));
console.log('result:',await p.evaluate(()=>({
  grade:document.getElementById('wGrade').textContent,
  score:document.getElementById('wScore').textContent,
  card:!!document.querySelector('#wCard .wcIso'),
  key:(document.querySelector('#wCard .wcKey')||{}).textContent,
  iso:((document.querySelector('#wCard .wcIso')||{}).src||'').slice(0,22)
})));
await p.screenshot({path:'.screenshots/new/custom-result.png'});
// and share, so the harness prints the card
await p.evaluate(()=>document.getElementById('bShare').click());
await new Promise(r=>setTimeout(r,900));
console.log(errs.length?errs.join('\n'):'no page errors');
await b.close();
