import puppeteer from 'puppeteer-core';
// PORT lets a second harness run beside a stale one.
const HOST=`http://localhost:${process.env.PORT??7337}`;
const CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe';
const b=await puppeteer.launch({executablePath:CHROME,headless:true,
  args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
const errs=[];
const p=await b.newPage();
p.on('pageerror',e=>errs.push('pageerror: '+(e.stack||e.message)));
await p.setViewport({width:390,height:740,isMobile:true,hasTouch:true});
await p.goto(`${HOST}/?date=2027-04-11`,{waitUntil:'networkidle2'});
await p.waitForFunction(()=>!document.getElementById('boot').classList.contains('show'),{timeout:30000});
await p.evaluate(()=>document.getElementById('bPlay').click());
await p.waitForFunction(()=>window.__sq.clock().since>2.5,{timeout:60000});

const yaw=()=>p.evaluate(()=>+window.__sq.yaw.toFixed(3));
const boxes=()=>p.evaluate(()=>window.__sq.boxes);

async function drag(x0,y0,x1,y1){
  await p.touchscreen.touchStart(x0,y0);
  for(let q=1;q<=6;q++)await p.touchscreen.touchMove(x0+(x1-x0)*q/6,y0+(y1-y0)*q/6);
  await p.touchscreen.touchEnd();
  await new Promise(r=>setTimeout(r,450));
}

const y0=await yaw();
await drag(8,400,120,400);           // starts in the system gesture strip
const yEdge=await yaw(), bEdge=await boxes();
await drag(195,400,310,400);         // starts well inside
const yMid=await yaw();

// Look mode: a tap must not place anything
await p.evaluate(()=>document.getElementById('mLook').click());
const bBefore=await boxes();
await p.touchscreen.tap(195,380);
await new Promise(r=>setTimeout(r,350));
const bAfter=await boxes();
await drag(195,400,120,400);
const yLook=await yaw();
const mode=await p.evaluate(()=>document.getElementById('mLook').classList.contains('on'));

console.log(JSON.stringify({
  edgeDragIgnored:yEdge===y0&&bEdge===0,
  insideDragTurned:yMid!==y0,
  lookModeOn:mode,
  lookTapPlacedNothing:bAfter===bBefore,
  lookDragTurned:yLook!==yMid
},null,1));
console.log(errs.length?errs.join('\n'):'no page errors');
await b.close();
