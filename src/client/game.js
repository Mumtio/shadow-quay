import * as THREE from "three";
import "./style.css";
import { audio } from "./audio.js";
import { navigateTo, requestExpandedMode, getWebViewMode, context } from "@devvit/web/client";


(function(){
"use strict";
const $=id=>document.getElementById(id);

/* =====================================================================
   THE DAY'S SKETCH
   ---------------------------------------------------------------------
   The puzzle arrives from the server already drawn: three silhouettes of
   one solid nobody gets to see — two walls of the quay and the deck they
   stand on.

   You do not get to watch your own shadows land. The walls show only what
   is wanted; whether you have matched them is something you find out by
   pressing Submit. Build, commit, see. The deck is the exception, and only
   because it has to be: a box standing on a square hides that square, so
   the plan painted on the deck is a guide you can see yourself covering.
   It tells you nothing your own build was not already telling you.
   ===================================================================== */
let puzzle=null;            // the day's puzzle, straight from /api/init

function parseKey(k){const p=k.split(",");return [+p[0],+p[1],+p[2]];}

// Two floodlights and one overhead lamp, so two walls and the deck. A third
// wall would be a mirror of one of these and would ask nothing new; the view
// from above is the one direction that genuinely cannot be guessed from them.
const WDEF={
  A:{col:(i,k,n)=>i,      color:0x62b093,css:"#62b093",name:"GREEN", face:[0,1], rot:0},
  B:{col:(i,k,n)=>n-1-k,  color:0xe6903a,css:"#e6903a",name:"ORANGE",face:[1,0], rot:Math.PI/2}
};
/** The upright shadow walls — the surfaces that get built as scenery. */
const WALLS=["A","B"];
/** Every surface the shadows must satisfy: the two walls, plus the deck. */
const SURFACES=["A","B","D"];
const SURF_NAME={A:"green wall",B:"orange wall",D:"deck"};
const wcols=(w,n)=>n;
/** Every silhouette grid is n columns by n rows. */
const surfLen=n=>n*n;

/**
 * Where a cell lands on a given surface. A wall reads rows by height and
 * columns by its own view of the floor. The deck reads rows by depth, which
 * puts its grid the same way round as the floor tiles under the boxes.
 */
function surfIdx(s,i,j,k,n){
  if(s==="D")return k*n+i;
  const d=WDEF[s];
  return d?j*n+d.col(i,k,n):-1;
}

function computeProj(keys,N,active){
  const out={};
  SURFACES.forEach(s=>{out[s]=new Uint8Array(surfLen(N));});
  for(const key of keys){
    const [i,j,k]=parseKey(key);
    SURFACES.forEach(s=>{out[s][surfIdx(s,i,j,k,N)]=1;});
  }
  return out;
}

/* =====================================================================
   RENDERER — flat cel shading + hand-inked outlines (post pass)
   ===================================================================== */
const canvas=$("c");
/*
 * preserveDrawingBuffer, because this game reads its own canvas back: the
 * card that goes on a challenge post, and every thumbnail on the front
 * door. Without it the buffer is only legible inside the task that drew it,
 * which held for the one capture that happened on a button press and does
 * not hold for a run of them.
 */
const renderer=new THREE.WebGLRenderer({canvas,antialias:false,alpha:true,preserveDrawingBuffer:true});
const DPR=Math.min(window.devicePixelRatio||1,2);
renderer.setPixelRatio(DPR);
renderer.setClearColor(0x000000,0);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFShadowMap;      // crisp, hard-edged shadow shapes
renderer.shadowMap.autoUpdate=false;

const scene=new THREE.Scene();
const camera=new THREE.OrthographicCamera(-10,10,10,-10,20,200);

/* =====================================================================
   THEMES
   ---------------------------------------------------------------------
   The same quay, lit two ways. A theme is nothing but colour: the sky
   behind the canvas, the water shader's four bands, the stone, the ink
   the outline pass draws with, the interface, and which set of props the
   scenery builder reaches for. No geometry is duplicated between them.

   Everything is read through `TH` at build time, so switching themes is a
   matter of pointing `TH` somewhere else and rebuilding the scenery.
   ===================================================================== */
const THEMES={
  quay:{
    id:"quay",
    label:"Harbour",
    blurb:"low sun, cold water, gulls",
    decor:"harbour",
    mood:1,
    /* interface */
    ui:{
      ink:"#1f2a30",paper:"#e8e2cd",paper2:"#f3eedb",
      accent:"#e6a63c",go:"#62b093",goHi:"#7cc4a7",hover:"#fbe3a0",
      kicker:"#db6a40",good:"#2e8b60",warn:"#b07a1b",mine:"#f6dc7a",
      sky1:"#8fe5d3",sky2:"#74cdc0",sky3:"#63bdb5",
      title:"#fbf7ea",titleEdge:"#1f2a30",glow:"rgba(255,255,255,.35)",
      scrim:"rgba(31,42,48,.26)",rule:"rgba(31,42,48,.22)",empty:"rgba(31,42,48,.09)",
      veil:"rgba(143,229,211,.5)",
      frost:"rgba(243,249,246,.58)",frostEdge:"rgba(255,255,255,.55)",name:"#bf4f27"
    },
    /* the outline pass */
    ink:[0.105,0.15,0.17],
    /* lighting */
    hemi:{sky:0xc4e6df,ground:0x8a8f7e,i:0.64},
    sun:{color:0xffefcc,i:0.42},
    /* solids */
    pal:{concrete:0xbdbfae,concreteD:0x969a8c,concreteL:0xd3d4c4,
      green:0x62b093,mustard:0xe6a63c,rust:0xdb6a40,navy:0x26333a,
      cream:0xe9e4d2,blue:0x3b9bc4,orange:0xe6903a,
      steel:0x5aa88d,dark:0x353f45,pole:0x6f6a5c,
      terra:0xb7704f,leaf:0x6aa77a,wood:0xc6a075,white:0xe9e6da},
    /* painted surfaces */
    tex:{
      quayTop:"#c9cbba",quayTopSpeck:"60,70,70",quayGrid:"rgba(90,95,84,.3)",quayLine:"#e6a63c",
      quaySide:"#b4b7a6",quayWet:["rgba(60,110,100,0)","rgba(50,95,92,.85)"],
      tileA:"#c5c7b6",tileB:"#bfc1b0",tileGrid:"#f5f3e8",
      foam:"238,252,246",
      wallTop:"#c4c5b4",wallBot:"#b3b5a4",wallEdge:"rgba(95,98,86,.35)",
      wallGrime:"60,70,64",shadow:"#21373c"
    },
    /* the water shader */
    water:{deep:[0.16,0.50,0.58],mid:[0.36,0.73,0.71],shal:[0.55,0.86,0.78],
      fres:[0.80,0.93,0.93],caustic:[0.55,0.85,0.75],glint:[1.0,0.95,0.80],chop:1.0}
  },

  blossom:{
    id:"blossom",
    label:"Blossom",
    blurb:"lantern light under the trees",
    decor:"grove",
    mood:0.72,
    ui:{
      ink:"#432d2c",paper:"#fbe6d6",paper2:"#fff5ea",
      accent:"#f2b04a",go:"#e8869a",goHi:"#f09bab",hover:"#ffd9c0",
      kicker:"#c7587c",good:"#58916f",warn:"#c08432",mine:"#ffd4c2",
      sky1:"#fde9d7",sky2:"#f8cebd",sky3:"#f2b5b2",
      title:"#fff6ee",titleEdge:"#5a3230",glow:"rgba(255,222,214,.5)",
      scrim:"rgba(74,48,46,.26)",rule:"rgba(90,50,48,.24)",empty:"rgba(90,50,48,.10)",
      veil:"rgba(253,233,215,.58)",
      frost:"rgba(255,246,238,.6)",frostEdge:"rgba(255,255,255,.6)",name:"#b1486a"
    },
    ink:[0.215,0.135,0.145],
    hemi:{sky:0xffd9c9,ground:0xb1907c,i:0.74},
    sun:{color:0xfff0d6,i:0.46},
    pal:{concrete:0xdcc6a8,concreteD:0xbda483,concreteL:0xefdec6,
      green:0x8fb97a,mustard:0xf2b04a,rust:0xd4738c,navy:0x4a3234,
      cream:0xfaeedd,blue:0xe08fa4,orange:0xf0a05f,
      steel:0x9c8470,dark:0x4a3234,pole:0x8c6049,
      terra:0xb07a5c,leaf:0x8fb97a,wood:0xd8b084,white:0xfaf1e4},
    tex:{
      quayTop:"#e2cdae",quayTopSpeck:"120,80,70",quayGrid:"rgba(150,115,90,.3)",quayLine:"#f2b04a",
      quaySide:"#d4ba9b",quayWet:["rgba(190,120,120,0)","rgba(150,90,95,.7)"],
      tileA:"#e6d2b5",tileB:"#dfcaac",tileGrid:"#fff6e8",
      foam:"255,240,236",
      wallTop:"#efdfc6",wallBot:"#e3cfb2",wallEdge:"rgba(150,110,90,.35)",
      wallGrime:"120,80,70",shadow:"#4b2b33"
    },
    water:{deep:[0.74,0.45,0.44],mid:[0.95,0.70,0.60],shal:[1.0,0.89,0.74],
      fres:[1.0,0.95,0.88],caustic:[1.0,0.88,0.74],glint:[1.0,0.95,0.84],chop:0.55}
  }
};

const THEME_IDS=Object.keys(THEMES);
/**
 * The theme everything is currently built from. A daily sketch is always the
 * harbour; a hand-made one is set in whatever scene its builder chose, which
 * arrives with the post. Nobody picks a scene while they are solving.
 */
let TH=THEMES.quay;
let PAL=TH.pal;


const hemi=new THREE.HemisphereLight(TH.hemi.sky,TH.hemi.ground,TH.hemi.i);
scene.add(hemi);
const sun=new THREE.DirectionalLight(TH.sun.color,TH.sun.i);
sun.castShadow=true;
sun.shadow.mapSize.set(2048,2048);
sun.shadow.bias=-0.0004;
sun.shadow.normalBias=0.03;
scene.add(sun);scene.add(sun.target);

// hard 3-step toon ramp: dark | soft | bright  (cast shadows fall to the dark step)
const ramp=new THREE.DataTexture(new Uint8Array([0,0,150,255]),4,1,THREE.LuminanceFormat);
ramp.minFilter=ramp.magFilter=THREE.NearestFilter;ramp.needsUpdate=true;
function toon(color,extra){return new THREE.MeshToonMaterial(Object.assign({color,gradientMap:ramp},extra||{}));}
function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

/* ---- post pass: normal + depth edge detection drawn as wobbly, broken ink ---- */
let rtC=null,rtN=null;
const postMat=new THREE.ShaderMaterial({
  uniforms:{tColor:{value:null},tNormal:{value:null},tDepth:{value:null},res:{value:new THREE.Vector2(1,1)},near:{value:20},far:{value:200},lw:{value:1.5*DPR},grain:{value:0.035},
    inkCol:{value:new THREE.Vector3().fromArray(TH.ink)}},
  vertexShader:"varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
  fragmentShader:[
  "precision highp float;",
  "uniform sampler2D tColor,tNormal,tDepth;uniform vec2 res;uniform float near,far,lw,grain;uniform vec3 inkCol;varying vec2 vUv;",
  "float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}",
  "float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}",
  "float zAt(vec2 uv){return near+texture2D(tDepth,uv).x*(far-near);}",
  "void main(){",
  " vec2 px=1./res; vec2 frag=vUv*res;",
  " vec2 wob=(vec2(vnoise(frag*0.03),vnoise(frag*0.03+19.))-.5)*3.2*px*lw/1.5;",
  " vec2 uv=vUv+wob;",
  " vec4 col=texture2D(tColor,vUv);",
  " float dc=texture2D(tDepth,uv).x; float zc=near+dc*(far-near);",
  " vec3 nc=texture2D(tNormal,uv).xyz*2.-1.;",
  " float eD=0.,eN=0.;",
  " for(int k=0;k<8;k++){",
  "  float a=float(k)*0.7853982; vec2 d=vec2(cos(a),sin(a));",
  "  vec2 o1=d*px*lw; float zn=zAt(uv+o1);",
  "  eD+=smoothstep(0.22,0.8,zn-zc);",
  "  vec2 o2=d*px*lw*0.7; float dn=texture2D(tDepth,uv+o2).x;",
  "  if(dn<0.9999&&dc<0.9999){ vec3 nn=texture2D(tNormal,uv+o2).xyz*2.-1.; float s=abs(zAt(uv+o2)-zc); eN+=(1.-smoothstep(0.55,0.88,dot(nn,nc)))*(1.-smoothstep(0.3,0.9,s)); }",
  " }",
  " eD=clamp(eD/3.,0.,1.); eN=clamp(eN/3.5,0.,1.);",
  " float br=smoothstep(0.1,0.34,vnoise(frag*0.05+3.));",
  " float e=clamp(eD*mix(1.,br,0.35)+eN*mix(1.,br,0.7)*0.85,0.,1.);",
  " e=smoothstep(0.25,0.7,e)*0.94;",
  " vec3 ink=inkCol;",
  " vec3 rgb=col.rgb*(1.-e)+ink*e; float a=col.a*(1.-e)+e;",
  " float g=(hash(floor(frag))-.5)*grain; rgb+=g*a;",
  " gl_FragColor=vec4(rgb,a);",
  "}"].join("\n"),
  depthTest:false,depthWrite:false,transparent:false
});
const postScene=new THREE.Scene();
const postCam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),postMat));
const normalMat=new THREE.MeshNormalMaterial();
function makeTargets(){
  const w=Math.max(2,Math.floor(innerWidth*DPR)),h=Math.max(2,Math.floor(innerHeight*DPR));
  if(rtC&&rtC.width===w&&rtC.height===h)return;
  if(rtC){rtC.dispose();rtN.dispose();if(rtN.depthTexture)rtN.depthTexture.dispose();}
  const gl2=renderer.capabilities.isWebGL2;
  rtC=gl2?new THREE.WebGLMultisampleRenderTarget(w,h,{format:THREE.RGBAFormat}):new THREE.WebGLRenderTarget(w,h,{format:THREE.RGBAFormat});
  if(gl2)rtC.samples=4;
  rtC.texture.minFilter=rtC.texture.magFilter=THREE.NearestFilter;
  rtN=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,format:THREE.RGBAFormat});
  rtN.depthTexture=new THREE.DepthTexture(w,h);rtN.depthTexture.type=THREE.UnsignedIntType;rtN.depthTexture.format=THREE.DepthFormat;
  rtN.depthTexture.minFilter=rtN.depthTexture.magFilter=THREE.NearestFilter;
  const u=postMat.uniforms;u.tColor.value=rtC.texture;u.tNormal.value=rtN.texture;u.tDepth.value=rtN.depthTexture;u.res.value.set(w,h);
  u.near.value=camera.near;u.far.value=camera.far;
}
const noLine=[];      // things that must not get ink lines (ghosts, decals, cables...)
function renderFrame(){
  renderer.shadowMap.needsUpdate=true;
  renderer.setRenderTarget(rtC);renderer.clear();renderer.render(scene,camera);
  const hidden=[];
  noLine.forEach(o=>{if(o.visible){o.visible=false;hidden.push(o);}});
  particles.forEach(p=>{if(p.m.visible){p.m.visible=false;hidden.push(p.m);}});
  Object.keys(walls).forEach(k=>{const w=walls[k];if(w&&w.userData.op<0.95&&w.visible){w.visible=false;hidden.push(w);}});
  scene.overrideMaterial=normalMat;
  renderer.setRenderTarget(rtN);renderer.clear();renderer.render(scene,camera);
  scene.overrideMaterial=null;
  hidden.forEach(o=>{o.visible=true;});
  renderer.setRenderTarget(null);renderer.clear();renderer.render(postScene,postCam);
}

/* =====================================================================
   GEOMETRY / TEXTURE HELPERS
   ===================================================================== */
function roundedBoxGeo(w,h,d,r,cap){
  const seg=dim=>Math.max(2,Math.min(cap||4,Math.ceil(dim/(r*0.5))));
  const g=new THREE.BoxGeometry(w,h,d,seg(w),seg(h),seg(d));
  const pos=g.attributes.position,nor=g.attributes.normal;
  const hx=w/2-r,hy=h/2-r,hz=d/2-r;
  const v=new THREE.Vector3(),c=new THREE.Vector3(),n=new THREE.Vector3();
  for(let i=0;i<pos.count;i++){
    v.fromBufferAttribute(pos,i);
    c.set(Math.max(-hx,Math.min(hx,v.x)),Math.max(-hy,Math.min(hy,v.y)),Math.max(-hz,Math.min(hz,v.z)));
    n.copy(v).sub(c);
    if(n.lengthSq()>1e-9){n.normalize();v.copy(c).addScaledVector(n,r);nor.setXYZ(i,n.x,n.y,n.z);}
    pos.setXYZ(i,v.x,v.y,v.z);
  }
  pos.needsUpdate=true;nor.needsUpdate=true;
  return g;
}
function slab(w,h,d,r,mat,x,y,z,cast){
  const m=new THREE.Mesh(roundedBoxGeo(w,h,d,r),mat);
  m.position.set(x,y,z);m.castShadow=cast!==false;m.receiveShadow=true;return m;
}
function cyl(rt,rb,h,mat,x,y,z,seg){
  const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||14),mat);
  m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;return m;
}
function disposeGroup(g){
  g.traverse(o=>{
    if(o.geometry)o.geometry.dispose();
    if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{if(m.map)m.map.dispose();m.dispose();});}
  });
}
function mkCanvas(w,h){const c=document.createElement("canvas");c.width=w;c.height=h;return c;}
function texFrom(cv,rep){const t=new THREE.CanvasTexture(cv);t.anisotropy=4;if(rep){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(rep[0],rep[1]);}return t;}
// subtle stains + speckle so flat concrete reads as painted
function stainTex(base,seed,streaks){
  const cv=mkCanvas(256,256),c=cv.getContext("2d"),r=mulberry(seed);
  c.fillStyle=base;c.fillRect(0,0,256,256);
  for(let n=0;n<(streaks||40);n++){
    c.fillStyle="rgba("+(r()<.5?60:255)+","+(r()<.5?70:255)+","+(r()<.5?60:240)+","+(0.05+r()*0.06)+")";
    const x=r()*256,w=4+r()*16;c.fillRect(x,r()*120,w,30+r()*140);
  }
  for(let n=0;n<260;n++){c.fillStyle="rgba(40,50,50,"+(0.05+r()*0.08)+")";c.fillRect(r()*256,r()*256,1+r()*2.5,1+r()*2.5);}
  return texFrom(cv);
}

/* =====================================================================
   SWITCHING THEMES
   ---------------------------------------------------------------------
   Everything a theme touches is either a uniform, a light, a CSS custom
   property, or a material built inside `buildScenery`. So a switch is:
   repoint `TH`, push the handful of live values, bin the cached materials,
   and let the next `buildScenery` draw the rest.
   ===================================================================== */
function applyThemeChrome(){
  const u=TH.ui,root=document.documentElement.style;
  const vars={
    "--ink":u.ink,"--paper":u.paper,"--paper2":u.paper2,"--accent":u.accent,
    "--go":u.go,"--go-hi":u.goHi,"--hover":u.hover,"--kicker":u.kicker,
    "--good":u.good,"--warn":u.warn,"--mine":u.mine,
    "--sky1":u.sky1,"--sky2":u.sky2,"--sky3":u.sky3,
    "--title":u.title,"--title-edge":u.titleEdge,"--glow":u.glow,
    "--scrim":u.scrim,"--rule":u.rule,"--empty":u.empty,"--veil":u.veil,
    "--frost":u.frost,"--frost-edge":u.frostEdge,"--name":u.name
  };
  Object.keys(vars).forEach(k=>root.setProperty(k,vars[k]));
  document.body.dataset.theme=TH.id;
}

/** Repoint everything at `id` and redraw. Safe before the first puzzle loads. */
function setTheme(id,rebuild){
  if(!THEMES[id]||(TH.id===id&&rebuild!==true))return;
  TH=THEMES[id];
  PAL=TH.pal;
  applyThemeChrome();

  hemi.color.setHex(TH.hemi.sky);
  hemi.groundColor.setHex(TH.hemi.ground);
  hemi.intensity=TH.hemi.i;
  sun.color.setHex(TH.sun.color);
  sun.intensity=TH.sun.i;
  postMat.uniforms.inkCol.value.fromArray(TH.ink);

  PAL_CUBE=CUBE_PAL[TH.id]||CUBE_PAL.quay;
  cubeMats.forEach(m=>m.dispose());
  cubeMats=PAL_CUBE.map(c=>toon(c,{map:crateTex}));
  cubes.forEach(c=>{if(!c.locked)c.mesh.material=cubeMats[Math.min(c.j,cubeMats.length-1)];});

  resetPropMats();
  audio.setMood(TH.mood);

  // Nothing below here can run before the first puzzle has arrived.
  if(!puzzle)return;

  // Rebuild the whole quay around the player's work rather than on top of
  // it: the boxes they have placed come straight back where they were, and
  // so does their undo history.
  const keep=[...cubes.values()].filter(c=>!c.locked).map(c=>[c.i,c.j,c.k]);
  const history=undoStack;
  clearCubes();
  buildScenery();
  setFrustum();
  spawnProps([].concat(puzzle.anchors||[],puzzle.blockers||[]));
  keep.forEach(c=>addCube(c[0],c[1],c[2],false,true));
  undoStack=history;
  WALLS.forEach(w=>drawWall(w));drawDeck();
  // Let the new quay rise in again; it is the nicest part of the switch.
  loadTime=time;
  onChange();
}

/* =====================================================================
   STATE
   ===================================================================== */
let N=4,target=null,proj=null;
const activeWalls=WALLS;
const L_DIST=4.6;
const cubes=new Map();
let undoStack=[];
let mode="build",locked=false,hintsUsed=0;
/**
 * Carving rather than solving. In the builder there is no hidden answer:
 * the walls show what the solid in front of you actually casts, which is
 * the whole point — you are drawing the silhouettes by stacking blocks.
 */
let builder=false;
/** The day's sketch, kept aside while the builder borrows the quay. */
let dayPuzzle=null;
/** Wall clock for the day's attempt, so the result card can show a time. */
let startedAt=0;
/** Set once the server has confirmed a solve, to stop double submits. */
let solvedToday=false;
const DEF_YAW=Math.PI/4,PITCH=0.56;
let yaw=DEF_YAW,yawT=DEF_YAW,zoom=1;
const tmpV=new THREE.Vector3();
let scenery=null,walls={},floorPick=null,sea=null,boat=null;
/** The deck's canvas, context and texture, so the plan can be repainted. */
let deckSurface=null;
let particles=[],risers=[],bobbers=[],swayers=[];
/** The live scenery's materials, so prop helpers can reach them. */
let SCENE_M=null;
/** Falling blossom, recycled forever. Empty on any theme but the grove. */
let petals=[],petalGroup=null;
let time=0,winTime=-1,loadTime=0;
let preview=null,prevMatched={};
let blocked=new Set(),fixedProps=[];
const GROUND=-1.2,WATER=-2.75;

/* =====================================================================
   BOXES (the player's pieces) — painted wooden crates
   ===================================================================== */
const cubeGeo=roundedBoxGeo(0.94,0.94,0.94,0.06,6);
/** One painted crate colour per storey, so height reads at a glance. */
const CUBE_PAL={
  quay:[0x6d5b78,0xc6a075,0x86b08f,0x4f9ca2,0xe6a63c,0xd9683f],
  blossom:[0xb5758f,0xd9a97c,0x9bbd86,0xe2a0ae,0xf0bf63,0xcf6f6a]
};
let PAL_CUBE=CUBE_PAL.quay;
const crateTex=(function(){
  const cv=mkCanvas(128,128),c=cv.getContext("2d");
  c.fillStyle="#ffffff";c.fillRect(0,0,128,128);
  c.strokeStyle="rgba(40,30,40,.22)";c.lineWidth=5;c.strokeRect(11,11,106,106);
  c.strokeStyle="rgba(255,255,255,.55)";c.lineWidth=3;c.strokeRect(16,16,96,96);
  c.fillStyle="rgba(40,30,40,.14)";[[8,8],[112,8],[8,112],[112,112]].forEach(p=>{c.beginPath();c.arc(p[0],p[1],3,0,6.3);c.fill();});
  return texFrom(cv);
})();
let cubeMats=PAL_CUBE.map(c=>toon(c,{map:crateTex}));
const cw=(i,j,k)=>new THREE.Vector3(i-N/2+0.5,j+0.5,k-N/2+0.5);

function addCube(i,j,k,record,silent){
  const key=i+","+j+","+k;if(cubes.has(key))return false;
  const mesh=new THREE.Mesh(cubeGeo,cubeMats[Math.min(j,PAL_CUBE.length-1)]);
  const base=cw(i,j,k);
  mesh.position.copy(base);mesh.castShadow=true;mesh.receiveShadow=true;
  mesh.scale.setScalar(0.6);
  const c={i,j,k,mesh,base,born:time};
  mesh.userData.cell=c;
  scene.add(mesh);cubes.set(key,c);
  if(record)undoStack.push({t:"add",i,j,k});
  if(!silent)chime(j);
  return true;
}
function removeCube(i,j,k,record){
  const key=i+","+j+","+k,c=cubes.get(key);if(!c)return false;
  puff(c.base,0xe9e4d2,10,3);
  scene.remove(c.mesh);cubes.delete(key);
  if(record)undoStack.push({t:"rem",i,j,k});
  pop();return true;
}
function clearCubes(){cubes.forEach(c=>scene.remove(c.mesh));cubes.clear();undoStack=[];
  fixedProps.forEach(p=>scene.remove(p.g));fixedProps=[];blocked=new Set();}
const NB=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
function placeProblem(t){
  if(!inB(t.i,t.j,t.k))return "out";
  const key=t.i+","+t.j+","+t.k;
  if(cubes.has(key))return "occupied";
  if(blocked.has(key))return "Something is in the way there.";
  if(t.j===0)return "";
  for(const d of NB)if(cubes.has((t.i+d[0])+","+(t.j+d[1])+","+(t.k+d[2])))return "";
  return "Boxes must sit on the deck or touch another box.";
}
function removeProblem(i,j,k){
  const gone=i+","+j+","+k,seen=new Set(),q=[];
  cubes.forEach((c,key)=>{if(key!==gone&&(c.j===0||c.locked)){seen.add(key);q.push(c);}});
  while(q.length){
    const c=q.pop();
    for(const d of NB){const key=(c.i+d[0])+","+(c.j+d[1])+","+(c.k+d[2]);
      if(key!==gone&&cubes.has(key)&&!seen.has(key)){seen.add(key);q.push(cubes.get(key));}}
  }
  let ok=true;cubes.forEach((c,key)=>{if(key!==gone&&!seen.has(key))ok=false;});
  return ok?"":"Other boxes rest on that one. Take those away first.";
}

/* ---------------- props: things that live on the quay (all modelled in one cell, origin at its centre) */
const PM={};
/** Thrown away whenever the theme changes, then rebuilt on the next prop. */
function resetPropMats(){
  Object.keys(PM).forEach(k=>{
    const m=PM[k];
    if(m&&m.dispose)m.dispose();
    delete PM[k];
  });
}
function propMats(){
  if(PM.ok)return;
  const stone=toon(PAL.concrete,{map:stainTex("#ffffff",7,40)});
  Object.assign(PM,{ok:1,stone,stoneD:toon(PAL.concreteD),moss:toon(0x6aa77a),
    wood:toon(0xc6a075,{map:crateTex}),woodD:toon(0x8a6a4c),barrel:toon(0xb7704f),band:toon(0x353f45),
    lid:toon(0xd9c9a6),roof:toon(0xd9683f),white:toon(0xf3f0e4),grey:toon(0x9aa7ab),dark:toon(0x26333a),
    orange:toon(0xe6903a),yellow:toon(0xf4c13a),red:toon(0xd9453a),blue:toon(0x2f8bb3),
    car:toon(0xe6a63c),car2:toon(0x3b9bc4),glass:toon(0x8fc9d0),tire:toon(0x2a3338),hub:toon(0xd8d6c8),
    water:new THREE.MeshBasicMaterial({color:0x3aa6bf}),pad:toon(0x5fa06f),pink:toon(0xf0a0b4)});
}
const sph=(r,mat,x,y,z,sx,sy,sz)=>{const m=new THREE.Mesh(new THREE.SphereGeometry(r,14,10),mat);m.position.set(x,y,z);m.scale.set(sx||1,sy||1,sz||1);m.castShadow=true;m.receiveShadow=true;return m;};
function buildProp(p){
  propMats();const g=new THREE.Group(),a=(m)=>{g.add(m);return m;};
  if(p.t==="barrel"){
    const pts=[[0.33,-0.46],[0.41,-0.25],[0.45,0],[0.41,0.25],[0.33,0.46]].map(q=>new THREE.Vector2(q[0],q[1]));
    const b=new THREE.Mesh(new THREE.LatheGeometry(pts,20),PM.barrel);b.castShadow=b.receiveShadow=true;a(b);
    [-0.25,0.25].forEach(y=>a(cyl(0.425+(y?0:0),0.425,0.07,PM.band,0,y,0,20)));
    a(cyl(0.32,0.32,0.04,PM.lid,0,0.46,0,20));
    a(sph(0.07,PM.yellow,0,0.5,0));
  }
  else if(p.t==="birdhouse"){
    a(slab(0.74,0.58,0.66,0.06,PM.wood,0,-0.17,0));
    [-1,1].forEach(s=>{const r=slab(0.62,0.07,0.8,0.03,PM.roof,s*0.25,0.24,0);r.rotation.z=s*-0.6;a(r);});
    const hole=new THREE.Mesh(new THREE.CircleGeometry(0.13,16),PM.dark);hole.position.set(0,-0.08,0.335);a(hole);
    a(cyl(0.025,0.025,0.2,PM.woodD,0,-0.3,0.4,6)).rotation.x=Math.PI/2;
    const bird=new THREE.Group();bird.position.set(0.2,0.4,0);bird.rotation.y=0.6;
    bird.add(sph(0.1,PM.white,0,0,0,1.1,0.9,1.5),sph(0.065,PM.white,0,0.06,0.15),sph(0.03,PM.orange,0,0.05,0.22,1,.7,1.6),sph(0.03,PM.grey,0,0.02,-0.18,.6,.4,1.8));
    g.add(bird);g.userData.bird=bird;
  }
  else if(p.t==="car"){
    const col=p.color||PM.car;
    a(slab(1.82,0.32,0.78,0.1,col,0,-0.24,0));
    a(slab(0.96,0.2,0.7,0.08,PM.glass,-0.05,-0.02,0));
    a(slab(0.84,0.07,0.64,0.04,col,-0.05,0.13,0));
    a(slab(0.1,0.1,0.18,0.03,PM.yellow,0.92,-0.2,0.25));a(slab(0.1,0.1,0.18,0.03,PM.yellow,0.92,-0.2,-0.25));
    a(slab(0.07,0.1,0.18,0.03,PM.red,-0.92,-0.2,0.25));a(slab(0.07,0.1,0.18,0.03,PM.red,-0.92,-0.2,-0.25));
    [[0.55,0.37],[-0.55,0.37],[0.55,-0.37],[-0.55,-0.37]].forEach(w=>{
      const t=cyl(0.17,0.17,0.12,PM.tire,w[0],-0.33,w[1],14);t.rotation.x=Math.PI/2;a(t);
      const h=cyl(0.08,0.08,0.13,PM.hub,w[0],-0.33,w[1],10);h.rotation.x=Math.PI/2;a(h);});
    if(p.dir==="z")g.rotation.y=Math.PI/2;
  }
  else if(p.t==="pillar"){
    const H=p.h;
    a(slab(0.94,0.2,0.94,0.05,PM.stone,0,-0.4,0));
    a(cyl(0.34,0.39,H-0.5,PM.stone,0,(H-1.05)/2+0.0,0,16));
    for(let y=0.5;y<H-0.6;y+=1)a(cyl(0.395,0.395,0.06,PM.stoneD,0,y-0.5,0,16));
    a(slab(0.94,0.24,0.94,0.05,PM.stone,0,H-0.62,0));
    a(slab(0.8,0.1,0.8,0.04,PM.stoneD,0,H-0.45,0));
    a(sph(0.2,PM.moss,0.25,-0.28,0.25,1,0.45,1));a(sph(0.14,PM.moss,-0.2,0.6,0.3,1,0.5,0.7));
  }
  else if(p.t==="pond"){
    a(slab(1.0,0.1,0.14,0.03,PM.stoneD,0,-0.45,0.43));a(slab(1.0,0.1,0.14,0.03,PM.stoneD,0,-0.45,-0.43));
    a(slab(0.14,0.1,0.72,0.03,PM.stoneD,0.43,-0.45,0));a(slab(0.14,0.1,0.72,0.03,PM.stoneD,-0.43,-0.45,0));
    const w=new THREE.Mesh(new THREE.BoxGeometry(0.74,0.02,0.74),PM.water);w.position.set(0,-0.47,0);a(w);
    a(cyl(0.12,0.12,0.015,PM.pad,-0.2,-0.455,-0.18,12));a(cyl(0.09,0.09,0.015,PM.pad,0.22,-0.455,0.25,12));
    a(sph(0.04,PM.pink,-0.2,-0.43,-0.18));
    const duck=new THREE.Group();duck.position.set(0.05,-0.4,0);
    duck.add(sph(0.12,PM.white,0,0,0,1,0.75,1.3),sph(0.075,PM.white,0,0.1,0.13),sph(0.03,PM.orange,0,0.09,0.21,1,.6,1.6),sph(0.05,PM.white,0,0.03,-0.17,.8,.7,1));
    g.add(duck);g.userData.duck=duck;
  }
  else if(p.t==="gull"){
    const body=new THREE.Group();g.add(body);g.userData.body=body;
    body.add(sph(0.14,PM.white,0,0,0,0.9,0.75,1.7),sph(0.075,PM.white,0,0.04,0.25),sph(0.028,PM.orange,0,0.03,0.33,1,.7,1.8),sph(0.05,PM.grey,0,0,-0.27,1.4,.3,1.5));
    g.userData.wings=[];
    [-1,1].forEach(s=>{
      const piv=new THREE.Group();piv.position.set(s*0.07,0.04,0.02);
      const wing=slab(0.48,0.025,0.24,0.01,PM.white,s*0.26,0,0);const tip=slab(0.18,0.026,0.2,0.01,PM.grey,s*0.55,0,-0.02);
      piv.add(wing,tip);body.add(piv);g.userData.wings.push({piv,s});
    });
  }
  g.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  return g;
}
/** Which cells a prop occupies. Anchors hold one; clutter can hold more. */
function propCells(p,N){
  const [i,j,k]=p.at;
  if(p.t==="barrel"||p.t==="birdhouse"||p.t==="gull")return [[i,j,k]];
  if(p.t==="pond")return [[i,0,k]];
  if(p.t==="car")return p.dir==="z"?[[i,0,k],[i,0,k+1]]:[[i,0,k],[i+1,0,k]];
  if(p.t==="pillar"){const o=[];for(let y=0;y<N;y++)o.push([i,y,k]);return o;}
  return [];
}
/** Anchors are real boxes that happen to look like harbour furniture. */
const isLockedProp=p=>p.t==="barrel"||p.t==="birdhouse";

function spawnProps(props){
  const added=[];
  (props||[]).forEach((p,n)=>{
    const cells=propCells(p,N);
    if(isLockedProp(p)){
      const [i,j,k]=p.at,g=buildProp(p),base=cw(i,j,k);
      g.position.copy(base);scene.add(g);
      const c={i,j,k,mesh:g,base,born:time,locked:true,prop:p.t};g.userData.cell=c;
      cubes.set(i+","+j+","+k,c);added.push([i,j,k]);
    }else{
      const g=buildProp(Object.assign({h:N},p));
      let cx=0,cy=0,cz=0;cells.forEach(c=>{cx+=c[0];cy+=c[1];cz+=c[2];});
      const m=cells.length,pos=cw(cx/m,cy/m,cz/m);
      if(p.t==="pillar")pos.y=cw(0,0,0).y;
      g.position.copy(pos);g.userData.prop=p.t;g.scale.setScalar(0.001);scene.add(g);
      cells.forEach(c=>blocked.add(c.join(",")));
      fixedProps.push({g,p,base:pos.clone(),delay:0.25+n*0.09,ph:n*1.7});
    }
  });
  return added;
}

/** t = cells the target wants, m = of those we cast, x = shadows we cast wrongly. */
function stats(which){
  const want=target&&target[which],have=proj&&proj[which];
  if(!want||!have)return {t:0,m:0,x:0};
  let t=0,m=0,x=0;const n=surfLen(N);
  for(let q=0;q<n;q++){const a=want[q],b=have[q];if(a)t++;if(a&&b)m++;if(b&&!a)x++;}
  return {t,m,x};
}
const surfMatched=s=>{const q=stats(s);return q.m===q.t&&q.x===0;};
function onChange(){
  // The projection is kept up to date for Submit and for the hint, but it is
  // deliberately never drawn: the player is working blind until they commit.
  proj=computeProj(cubes.keys(),N,activeWalls);
  if(builder){
    // Carving is the opposite: the shadow is the thing being drawn, so it
    // has to appear on the walls the moment a block lands.
    SURFACES.forEach(q=>{target[q]=Uint8Array.from(proj[q]);});
    WALLS.forEach(w=>drawWall(w));drawDeck();
  }
  updateHUD();
}
function checkWin(){
  if(cubes.size===0)return false;
  return SURFACES.every(surfMatched);
}

/* =====================================================================
   WALLS — concrete slabs; the shadow is painted on the face
   ===================================================================== */
const CELL=64;
function blob(ctx,S,cols,rows,pred,fill){
  ctx.fillStyle=fill;
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){if(pred(c,r))ctx.fillRect(c*S,r*S,S,S);}
}
function makeWall(which){
  const def=WDEF[which],cols=wcols(which,N),cv=mkCanvas(cols*CELL,N*CELL);
  const tex=new THREE.CanvasTexture(cv);tex.anisotropy=4;tex.minFilter=THREE.LinearFilter;tex.generateMipmaps=false;
  const grp=new THREE.Group(),meshes=[];
  const add=m=>{grp.add(m);meshes.push(m);return m;};
  const bodyMat=toon(PAL.concrete,{map:stainTex("#ffffff",which.charCodeAt(0),50),transparent:true});
  const capMat=toon(PAL.concreteD,{transparent:true});
  const trimMat=toon(def.color,{transparent:true});
  const bulbMat=new THREE.MeshBasicMaterial({color:0xffe9a0,transparent:true});
  const bw=cols+0.9;
  add(slab(bw,N+0.75,0.6,0.05,bodyMat,0,(N-0.2)/2,0));
  const faceMat=new THREE.MeshBasicMaterial({map:tex,transparent:true,side:THREE.DoubleSide});
  const face=new THREE.Mesh(new THREE.PlaneGeometry(cols,N),faceMat);face.position.set(0,N/2,0.31);grp.add(face);
  add(slab(bw+0.4,0.34,0.95,0.05,capMat,0,N+0.5,0));
  add(slab(bw+0.42,0.2,0.97,0.04,trimMat,0,N+0.23,0));
  add(slab(bw+0.3,0.45,0.9,0.05,capMat,0,-0.22,0));
  [-1,1].forEach(s=>{
    add(slab(0.3,N+0.95,0.8,0.05,capMat,s*(bw/2+0.05),(N+0.5)/2-0.25,0));
    const bulb=new THREE.Mesh(new THREE.SphereGeometry(0.15,12,10),bulbMat);
    bulb.position.set(s*(bw/2+0.05),N+0.95,0);grp.add(bulb);
  });
  grp.userData={which,tex,cv,ctx:cv.getContext("2d"),cols,bodyMat,faceMat,trimMat,capMat,bulbMat,meshes,op:1};
  const d=N/2+L_DIST;
  grp.position.set(-def.face[0]*d,0,-def.face[1]*d);
  grp.rotation.y=def.rot;
  return grp;
}
function drawWall(which){
  const w=walls[which];if(!w)return;
  const def=WDEF[which],{ctx,tex,cols}=w.userData,S=CELL,Wd=cols*S,Hd=N*S;
  const g=ctx.createLinearGradient(0,0,0,Hd);g.addColorStop(0,TH.tex.wallTop);g.addColorStop(1,TH.tex.wallBot);
  ctx.fillStyle=g;ctx.fillRect(0,0,Wd,Hd);
  const rs=mulberry(which.charCodeAt(0)*7);
  for(let n=0;n<10+cols*3;n++){
    const x=rs()*Wd,y=rs()*Hd,ww=14+rs()*30,hh=8+rs()*14;
    ctx.strokeStyle=TH.tex.wallEdge;ctx.lineWidth=2;ctx.strokeRect(x,y,ww,hh);
  }
  for(let n=0;n<15+cols*3;n++){ctx.fillStyle="rgba("+TH.tex.wallGrime+","+(0.04+rs()*0.05)+")";ctx.fillRect(rs()*Wd,rs()*Hd*0.6,3+rs()*10,30+rs()*90);}
  if(def.diag){ // slanted-light stripes
    ctx.strokeStyle="rgba(255,255,255,.14)";ctx.lineWidth=5;ctx.beginPath();
    for(let d=-Hd;d<Wd+Hd;d+=26){ctx.moveTo(d,Hd);ctx.lineTo(d+Hd,0);}
    ctx.stroke();
  }
  // The wall shows what the light wants and nothing else. Your own shadow is
  // never drawn here — finding out whether it lands is what Submit is for.
  const idxOf=(c,r)=>(N-1-r)*cols+c;
  const want=target&&target[which];
  if(want){
    ctx.fillStyle=TH.tex.shadow;
    for(let r=0;r<N;r++)for(let c=0;c<cols;c++){
      if(want[idxOf(c,r)])ctx.fillRect(c*S,r*S,S,S);
    }
  }
  ctx.strokeStyle="rgba(255,255,255,.7)";ctx.lineWidth=2;ctx.beginPath();
  for(let n=0;n<=cols;n++){ctx.moveTo(n*S,0);ctx.lineTo(n*S,Hd);}
  for(let n=0;n<=N;n++){ctx.moveTo(0,n*S);ctx.lineTo(Wd,n*S);}
  ctx.stroke();
  tex.needsUpdate=true;
}
/**
 * The deck, which is the one surface a player stands their boxes on. The
 * silhouette goes down first and the tile grid is drawn over it, so a wanted
 * square still reads as a square you can aim at.
 */
function drawDeck(){
  if(!deckSurface)return;
  const {ctx,tex}=deckSurface,S=64,W=N*S,fr=mulberry(7);
  for(let i=0;i<N;i++)for(let k=0;k<N;k++){
    ctx.fillStyle=((i+k)&1)?TH.tex.tileA:TH.tex.tileB;ctx.fillRect(i*S,k*S,S,S);
  }
  for(let n=0;n<220;n++){
    ctx.fillStyle="rgba(60,70,60,"+(0.04+fr()*0.06)+")";
    ctx.fillRect(fr()*W,fr()*W,2+fr()*6,2+fr()*6);
  }
  // What the light overhead wants: the footprint of the hidden solid. Rows
  // run with k and columns with i, which is how the floor tiles are laid.
  const want=target&&target.D;
  if(want){
    ctx.save();ctx.globalAlpha=0.86;ctx.fillStyle=TH.tex.shadow;
    for(let k=0;k<N;k++)for(let i=0;i<N;i++){if(want[k*N+i])ctx.fillRect(i*S,k*S,S,S);}
    ctx.restore();
  }
  ctx.strokeStyle=TH.tex.tileGrid;ctx.lineWidth=3;ctx.beginPath();
  for(let n=0;n<=N;n++){ctx.moveTo(n*S,0);ctx.lineTo(n*S,W);ctx.moveTo(0,n*S);ctx.lineTo(W,n*S);}
  ctx.stroke();
  tex.needsUpdate=true;
}
function wallCellPos(which,q,j){
  const w=walls[which];w.updateMatrixWorld(true);
  return w.localToWorld(new THREE.Vector3(q-w.userData.cols/2+0.5,j+0.5,0.5));
}
function wallSparkle(which,q,j){
  if(!walls[which])return;
  const p=wallCellPos(which,q,j);
  for(let n=0;n<5;n++){
    const m=new THREE.Mesh(new THREE.OctahedronGeometry(0.08,0),new THREE.MeshBasicMaterial({color:0xffe27a}));
    m.position.copy(p);scene.add(m);
    particles.push({m,vx:(Math.random()-.5)*1.4,vy:0.8+Math.random()*1.6,vz:(Math.random()-.5)*1.4,life:0.9,g:1});
  }
}

/* =====================================================================
   THE QUAY — concrete harbour, sea, railings, pole, boat, crates
   ===================================================================== */
function quayTopTex(Qw){
  const cv=mkCanvas(512,512),c=cv.getContext("2d"),r=mulberry(9),T=TH.tex;
  c.fillStyle=T.quayTop;c.fillRect(0,0,512,512);
  const spk=T.quayTopSpeck.split(",");
  for(let n=0;n<500;n++){c.fillStyle="rgba("+(r()<.5?spk[0]:255)+","+(r()<.5?spk[1]:255)+","+spk[2]+","+(0.02+r()*0.035)+")";c.fillRect(r()*512,r()*512,2+r()*8,2+r()*8);}
  c.strokeStyle=T.quayGrid;c.lineWidth=2;
  for(let n=1;n<7;n++){c.beginPath();c.moveTo(n*512/7,0);c.lineTo(n*512/7,512);c.moveTo(0,n*512/7);c.lineTo(512,n*512/7);c.stroke();}
  c.strokeStyle=T.quayLine;c.lineWidth=9;const m=512*0.55/Qw;c.strokeRect(m,m,512-2*m,512-2*m);
  return texFrom(cv);
}
function quaySideTex(){
  const cv=mkCanvas(256,128),c=cv.getContext("2d"),r=mulberry(4),T=TH.tex;
  c.fillStyle=T.quaySide;c.fillRect(0,0,256,128);
  const g=c.createLinearGradient(0,60,0,128);g.addColorStop(0,T.quayWet[0]);g.addColorStop(1,T.quayWet[1]);
  c.fillStyle=g;c.fillRect(0,60,256,68);
  for(let n=0;n<70;n++){c.fillStyle="rgba(40,60,55,"+(0.05+r()*0.1)+")";c.fillRect(r()*256,r()*128,2+r()*5,6+r()*30);}
  c.strokeStyle=T.quayGrid;c.lineWidth=2;for(let n=1;n<5;n++){c.beginPath();c.moveTo(n*51,0);c.lineTo(n*51,128);c.stroke();}
  return texFrom(cv);
}
function seaTex(){
  const cv=mkCanvas(512,512),c=cv.getContext("2d"),r=mulberry(12);
  c.fillStyle="#63bdb5";c.fillRect(0,0,512,512);c.lineCap="round";
  for(let n=0;n<150;n++){
    const x=r()*512,y=r()*512,l=20+r()*40;
    c.strokeStyle=r()<.5?"rgba(46,140,140,.32)":"rgba(170,238,224,.42)";c.lineWidth=3+r()*3;
    c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(x+l*0.5,y-6-r()*5,x+l,y);c.stroke();
  }
  return texFrom(cv,[14,14]);
}
const SEA_VS="varying vec2 vP;void main(){vec4 wp=modelMatrix*vec4(position,1.);vP=wp.xz;gl_Position=projectionMatrix*viewMatrix*wp;}";
const SEA_FS=`
precision highp float;
varying vec2 vP;
uniform float uT;uniform float uQ;uniform vec3 uSun;uniform vec3 uView;
uniform vec3 uDeep,uMid,uShal,uFres,uCaustic,uGlint;uniform float uChop;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+vec2(17.3,9.1);a*=.5;}return s;}
float quayDist(vec2 p){vec2 q=abs(p)-vec2(uQ);return length(max(q,0.))+min(max(q.x,q.y),0.);}
float H(vec2 p){
  float t=uT,d=max(quayDist(p),0.);
  float h=0.;
  h+=sin(dot(p,vec2(.90,.40))*1.1+t*1.0)*.55;
  h+=sin(dot(p,vec2(-.55,.83))*1.9+t*1.4)*.32;
  h+=sin(dot(p,vec2(.30,-.95))*3.3+t*2.0)*.16;
  h+=(fbm(p*1.5+vec2(t*.12,t*.08))-.5)*.7;
  h+=sin(d*2.2-t*1.5)*exp(-d*.32)*.45;          // ripples spreading from the quay
  return h;
}
void main(){
  float t=uT;vec2 p=vP;float e=.06;
  float dx=(H(p+vec2(e,0.))-H(p-vec2(e,0.)))/(2.*e);
  float dz=(H(p+vec2(0.,e))-H(p-vec2(0.,e)))/(2.*e);
  vec3 n=normalize(vec3(-dx*.16*uChop,1.,-dz*.16*uChop));
  float d=max(quayDist(p),0.);
  float shallow=exp(-d*.16);
  vec3 col=mix(uDeep,uMid,smoothstep(0.,1.,.35+shallow*.65));
  col=mix(col,uShal,shallow*.5);
  col*=.9+.22*(fbm(p*.35+t*.02)-.5);
  vec3 V=normalize(uView);
  float fres=pow(1.-clamp(dot(n,V),0.,1.),3.);
  col=mix(col,uFres,fres*.55);
  float diff=clamp(dot(n,normalize(uSun)),0.,1.);
  col*=.86+.24*diff;
  // caustic web, strongest in the shallows
  float cs=fbm(p*2.1+vec2(t*.22,-t*.17));cs=pow(clamp(1.-abs(cs-.5)*2.4,0.,1.),5.);
  col+=uCaustic*cs*.20*shallow;
  // sun glints
  vec3 Hh=normalize(normalize(uSun)+V);
  float sp=pow(max(dot(n,Hh),0.),260.);
  col+=uGlint*sp*.5;
  // fine sparkle on crests
  float sw=smoothstep(.985,1.,noise(p*3.+vec2(t*.5,t*.3))*noise(p*1.7-vec2(t*.2,0.))*1.6);
  col+=uGlint*sw*.12;
  gl_FragColor=vec4(col,1.);
}`;
let seaU=null,foamMesh=null;
function foamTex(){
  const cv=mkCanvas(512,512),c=cv.getContext("2d"),r=mulberry(30);
  c.lineCap="round";
  for(let ring=0;ring<2;ring++){
    for(let n=0;n<140;n++){
      const t=r()*4,side=Math.floor(t),u=t-side,off=0.02+ring*0.035+r()*0.02,len=0.02+r()*0.05;
      const a=0.5-0.5*0.78-off;                        // fraction from edge (quay edge sits at 0.5*0.78)
      const p=(s,v)=>{ // point along perimeter at s in [0,1], offset out v
        const e=0.5-0.39-v; const q=0.5+ (0.39+v)*(2*s-1);
        return side===0?[q,0.5-0.39-v+0]:side===1?[0.5+0.39+v,q]:side===2?[q,0.5+0.39+v]:[0.5-0.39-v,q];};
      void a;void e_;
      const p1=p(u,off),p2=p(Math.min(1,u+len),off);
      c.strokeStyle="rgba("+TH.tex.foam+","+(0.55+r()*0.35)+")";c.lineWidth=4+r()*3;
      c.beginPath();c.moveTo(p1[0]*512,p1[1]*512);c.lineTo(p2[0]*512,p2[1]*512);c.stroke();
    }
  }
  return texFrom(cv);
}
var e_=0;

/**
 * A paper lantern: a short barrel of lit paper with a dark cap at each end
 * and a wick glowing inside. Deliberately unlit by the sun — it is its own
 * light source, so it has to read as bright even where the shadow falls.
 */
function makeLantern(M,scale){
  const g=new THREE.Group();
  const body=new THREE.Mesh(new THREE.CylinderGeometry(0.17,0.17,0.3,12),M.glow);
  g.add(body);
  const ribs=new THREE.Mesh(new THREE.CylinderGeometry(0.175,0.175,0.03,12),M.dark);
  ribs.position.y=0.02;g.add(ribs);
  [0.17,-0.17].forEach(y=>{
    const cap=new THREE.Mesh(new THREE.CylinderGeometry(0.085,0.085,0.05,10),M.dark);
    cap.position.y=y;g.add(cap);
  });
  const tail=cyl(0.015,0.015,0.14,M.dark,0,-0.26,0,6);g.add(tail);
  g.scale.setScalar(scale||1);
  noLine.push(body);
  return g;
}

/** A lantern hung on a thread, so it can sway on its own in the loop. */
function hangLantern(parent,x,y,z,drop,scale,phase){
  const piv=new THREE.Group();
  piv.position.set(x,y,z);
  const cord=cyl(0.008,0.008,drop,new THREE.MeshBasicMaterial({color:0x6a4a3c}),0,-drop/2,0,4);
  piv.add(cord);noLine.push(cord);
  const lamp=makeLantern(SCENE_M,scale);
  lamp.position.y=-drop-0.18*(scale||1);
  piv.add(lamp);
  parent.add(piv);
  swayers.push({o:piv,ph:phase||Math.random()*6.28,amp:0.05+Math.random()*0.05});
  return piv;
}

/**
 * A cherry tree. The canopy is a handful of overlapping lumps rather than
 * anything botanical — at this scale and with this outline pass, mass and
 * silhouette are the only things that read.
 */
function makeSakura(M,r,scale){
  const g=new THREE.Group();
  const h=2.0+r()*0.6;
  const trunk=cyl(0.13,0.26,h,M.bark,0,h/2,0,9);
  trunk.rotation.z=(r()-0.5)*0.12;g.add(trunk);

  const blobGeo=new THREE.IcosahedronGeometry(1,1);
  const tops=[M.petalA,M.petalB,M.petalC];
  const lumps=5+Math.floor(r()*3);
  for(let n=0;n<lumps;n++){
    const a=(n/lumps)*Math.PI*2+r()*0.6;
    const rad=0.5+r()*0.52;
    const m=new THREE.Mesh(blobGeo,tops[n%3]);
    m.position.set(Math.cos(a)*(0.45+r()*0.5),h+0.1+r()*0.62,Math.sin(a)*(0.45+r()*0.5));
    m.scale.set(rad,rad*0.74,rad);
    m.castShadow=true;m.receiveShadow=true;
    g.add(m);
  }
  // two branches reaching out from under the canopy
  for(let n=0;n<2;n++){
    const b=cyl(0.045,0.075,0.9,M.bark,0,h*0.74,0,6);
    b.rotation.set(0,n*2.2,(n?1:-1)*0.95);
    b.position.set((n?0.3:-0.3),h*0.78,(n?-0.2:0.2));
    g.add(b);
  }
  g.scale.setScalar(scale||1);
  return g;
}

function makeLamp(M,x,z){
  if(TH.decor==="grove"){
    // a tall wooden post with two lanterns hung off a crosspiece
    const g=new THREE.Group();
    g.add(cyl(0.07,0.09,2.7,M.bark,0,1.35,0,8));
    const arm=slab(0.9,0.09,0.09,0.03,M.bark,0.3,2.6,0);g.add(arm);
    const cap=new THREE.Mesh(new THREE.ConeGeometry(0.2,0.2,8),M.dark);cap.position.y=2.78;g.add(cap);
    hangLantern(g,0.08,2.55,0,0.22,1.05,0.4);
    hangLantern(g,0.64,2.55,0,0.4,0.85,2.1);
    g.position.set(x,GROUND,z);
    return g;
  }
  const g=new THREE.Group();
  g.add(cyl(0.06,0.08,2.6,M.navy,0,1.3,0,8));
  const shade=new THREE.Mesh(new THREE.ConeGeometry(0.34,0.3,14),M.blue);shade.position.set(0.28,2.55,0);shade.castShadow=true;g.add(shade);
  const arm=cyl(0.04,0.04,0.35,M.navy,0.15,2.5,0,6);arm.rotation.z=Math.PI/2;g.add(arm);
  const bulb=new THREE.Mesh(new THREE.SphereGeometry(0.11,10,8),new THREE.MeshBasicMaterial({color:0xffe9a0}));bulb.position.set(0.28,2.38,0);g.add(bulb);
  g.position.set(x,GROUND,z);return g;
}
function makePlant(M,r){
  if(TH.decor==="grove")return makeSakura(M,r,0.78+r()*0.18);
  const g=new THREE.Group();
  g.add(cyl(0.3,0.22,0.42,M.terra,0,0.21,0,12));
  for(let n=0;n<6;n++){
    const l=new THREE.Mesh(new THREE.ConeGeometry(0.1,0.7+r()*0.3,5),M.leaf);
    l.position.set(Math.cos(n)*0.12,0.7,Math.sin(n)*0.12);l.rotation.set(Math.sin(n)*0.5,0,-Math.cos(n)*0.5);l.castShadow=true;g.add(l);
  }
  return g;
}
function makeCrate(M,w,h,d,col,lid){
  const g=new THREE.Group();
  g.add(slab(w,h,d,0.05,col,0,h/2,0));
  g.add(slab(w+0.06,0.12,d+0.06,0.04,lid,0,h+0.02,0));
  return g;
}
function makeBoat(M){
  const g=new THREE.Group();
  const beam=2.6;
  const prof=(pts,depth)=>{
    const s=new THREE.Shape();pts.forEach((p,i)=>i?s.lineTo(p[0],p[1]):s.moveTo(p[0],p[1]));s.closePath();
    const geo=new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:true,bevelThickness:0.08,bevelSize:0.08,bevelSegments:2,steps:1});
    geo.translate(0,0,-depth/2);return geo;
  };
  const hull=new THREE.Mesh(prof([[-4,-0.55],[3.2,-0.7],[4.5,0.5],[4.5,1.2],[-4,1.2]],beam),M.white);hull.castShadow=true;hull.receiveShadow=true;g.add(hull);
  const low=new THREE.Mesh(prof([[-4,-0.55],[3.2,-0.7],[3.85,-0.1],[4.39,0.4],[-4,0.4]],beam+0.12),M.blueHull);low.castShadow=true;g.add(low);
  const cabin=slab(2.3,1.3,1.9,0.06,M.white,-1.5,1.85,0);g.add(cabin);
  const roof=slab(2.5,0.14,2.1,0.05,M.concreteD,-1.5,2.55,0);g.add(roof);
  const win=slab(0.05,0.45,1.2,0.02,M.navy,-0.34,1.95,0);g.add(win);
  const mast=cyl(0.06,0.06,2.4,M.navy,1.2,2.4,0,8);g.add(mast);
  [-1,1].forEach(s=>{const f=cyl(0.14,0.14,0.5,M.navy,1.5-s*2.1,0.95,s*(beam/2+0.2),8);f.rotation.x=Math.PI/2;f.scale.set(1,1,1);g.add(f);});
  g.userData.hullW=beam;
  return g;
}

function buildScenery(){
  if(scenery){scene.remove(scenery);disposeGroup(scenery);}
  scenery=new THREE.Group();scene.add(scenery);
  risers=[];bobbers=[];walls={};deckSurface=null;noLine.length=0;
  const E=N/2+L_DIST,r=mulberry(11+N*5);
  const Q=E+2.3,Qw=Q*2;
  const grove=TH.decor==="grove";
  swayers=[];
  const M={
    concrete:toon(PAL.concrete,{map:stainTex("#ffffff",1,40)}),concreteD:toon(PAL.concreteD),concreteL:toon(PAL.concreteL),
    green:toon(PAL.green),navy:toon(PAL.navy),blue:toon(grove?0xe4919f:0x2f8bb3),mustard:toon(PAL.mustard),
    white:toon(PAL.white),blueHull:toon(PAL.blue),
    terra:toon(PAL.terra),leaf:toon(PAL.leaf),rust:toon(PAL.rust),
    lav:toon(grove?0xc98fae:0x6d5b78),tan:toon(PAL.wood),lid:toon(grove?0xeedcc0:0xd9c9a6),lidL:toon(grove?0xe2b9c6:0xa79bb0),
    steel:toon(PAL.steel),dark:toon(PAL.dark),pole:toon(PAL.pole),
    bark:toon(grove?0x9a6a50:0x6f6a5c),
    petalA:toon(0xf7b7c8),petalB:toon(0xefa0b8),petalC:toon(0xfdd3dd),
    glow:new THREE.MeshBasicMaterial({color:grove?0xffd98a:0xffe9a0}),
    paper:toon(0xffe2b0)
  };
  SCENE_M=M;

  // sea + foam ring
  const v3=a=>({value:new THREE.Vector3().fromArray(a)});
  seaU={uT:{value:0},uQ:{value:Q},uSun:{value:new THREE.Vector3(-0.4,0.9,0.5)},uView:{value:new THREE.Vector3(0.5,0.55,0.6)},
    uDeep:v3(TH.water.deep),uMid:v3(TH.water.mid),uShal:v3(TH.water.shal),
    uFres:v3(TH.water.fres),uCaustic:v3(TH.water.caustic),uGlint:v3(TH.water.glint),uChop:{value:TH.water.chop}};
  sea=new THREE.Mesh(new THREE.PlaneGeometry(220,220),new THREE.ShaderMaterial({uniforms:seaU,vertexShader:SEA_VS,fragmentShader:SEA_FS}));
  sea.rotation.x=-Math.PI/2;sea.position.y=WATER;scenery.add(sea);
  const foamS=Qw/0.78;
  const foam=new THREE.Mesh(new THREE.PlaneGeometry(foamS,foamS),new THREE.MeshBasicMaterial({map:foamTex(),transparent:true,depthWrite:false}));
  foam.rotation.x=-Math.PI/2;foam.position.y=WATER+0.02;scenery.add(foam);noLine.push(foam);foamMesh=foam;

  // quay body: concrete block with stained sea wall, painted yellow safety line on top
  const sideM=toon(0xffffff,{map:quaySideTex()}),topM=toon(0xffffff,{map:quayTopTex(Qw)}),botM=M.concreteD;
  const quay=new THREE.Mesh(roundedBoxGeo(Qw,2.6,Qw,0.08,4),[sideM,sideM,topM,botM,sideM,sideM]);
  quay.position.set(0,GROUND-1.3,0);quay.receiveShadow=true;quay.castShadow=true;scenery.add(quay);
  addRiser(quay,0,6);

  // stepped platform
  const s1=slab(N+3.4,0.6,N+3.4,0.07,M.concreteD,0,-0.9,0);
  const s2=slab(N+1.9,0.46,N+1.9,0.07,M.concrete,0,-0.48,0);
  const s3=slab(N+0.8,0.4,N+0.8,0.07,M.concreteL,0,-0.2,0);
  [s1,s2,s3].forEach((s,n)=>{scenery.add(s);addRiser(s,0.15+n*0.12,8);});

  // railing helper (used along the quay edge)
  const rail=(x0,z0,x1,z1,y0)=>{
    const len=Math.hypot(x1-x0,z1-z0),n=Math.max(2,Math.round(len/1.5));
    for(let q=0;q<=n;q++){const t=q/n;scenery.add(cyl(0.05,0.05,0.95,M.steel,x0+(x1-x0)*t,y0+0.475,z0+(z1-z0)*t,8));}
    [0.5,0.95].forEach(h=>{const m=cyl(0.04,0.04,len,M.steel,(x0+x1)/2,y0+h,(z0+z1)/2,8);
      m.lookAt(x1,y0+h,z1);m.rotateX(Math.PI/2);scenery.add(m);});
  };

  // The deck: tiled floor, a thin white grid so cells are easy to aim at,
  // and the third silhouette painted across it.
  const ft=mkCanvas(N*64,N*64);
  deckSurface={cv:ft,ctx:ft.getContext("2d"),tex:texFrom(ft)};
  drawDeck();
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(N,N),toon(0xffffff,{map:deckSurface.tex}));
  floor.rotation.x=-Math.PI/2;floor.position.y=0.004;floor.receiveShadow=true;scenery.add(floor);addRiser(floor,0.5,8);
  floorPick=new THREE.Mesh(new THREE.PlaneGeometry(N,N),new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false}));
  floorPick.rotation.x=-Math.PI/2;floorPick.position.y=0.006;scenery.add(floorPick);noLine.push(floorPick);

  // the two shadow walls
  const wd=N/2+L_DIST;
  activeWalls.forEach((w,n)=>{
    const def=WDEF[w],cols=wcols(w,N);
    walls[w]=makeWall(w);scenery.add(walls[w]);addRiser(walls[w],0.6+n*0.08,10);
    // footing under the wall (always visible, even when the wall fades)
    const plinth=slab(cols+1.6,0.75,1.9,0.06,M.concreteD,-def.face[0]*wd,-0.825,-def.face[1]*wd,true);
    plinth.rotation.y=def.rot;scenery.add(plinth);addRiser(plinth,0.5+n*0.06,8);
    // painted dashes leading from the platform to the wall
    const dg=new THREE.Group(),vx=-def.face[0],vz=-def.face[1];
    for(let r2=N/2+2.2;r2<wd-1.4;r2+=0.95){
      const dash=slab(vx?0.5:0.16,0.03,vx?0.16:0.5,0.01,M.white,vx*r2,GROUND+0.02,vz*r2,false);dg.add(dash);
    }
    scenery.add(dg);addRiser(dg,0.55,6);
  });

  // railing around the quay edge (low, so it never hides the stage)
  const qe=Q-0.55;
  [[-qe,-qe,qe,-qe],[qe,-qe,qe,qe],[qe,qe,-qe,qe],[-qe,qe,-qe,-qe]].forEach(e=>rail(e[0],e[1],e[2],e[3],GROUND));
  // bollards
  for(let n=0;n<8;n++){
    const t=(n+0.5)/8,side=n%4,pp=[[-qe+2*qe*t,-qe],[qe,-qe+2*qe*t],[qe-2*qe*t,qe],[-qe,qe-2*qe*t]][side];
    if(n%2===0){const b=cyl(0.2,0.26,0.5,M.dark,pp[0]*0.97,GROUND+0.25,pp[1]*0.97,10);scenery.add(b);const top=cyl(0.22,0.22,0.1,M.mustard,pp[0]*0.97,GROUND+0.55,pp[1]*0.97,10);scenery.add(top);}
  }
  // life ring hung on a quay railing post
  {
    const ring=new THREE.Group();
    const tor=new THREE.Mesh(new THREE.TorusGeometry(0.34,0.12,10,28),M.rust);tor.castShadow=true;ring.add(tor);
    for(let q=0;q<4;q++){const a=new THREE.Mesh(new THREE.TorusGeometry(0.34,0.125,8,6,0.5),M.white);a.rotation.z=q*Math.PI/2+0.2;ring.add(a);}
    ring.position.set(qe,GROUND+0.75,0.9);ring.rotation.y=Math.PI/2;scenery.add(ring);
  }

  // utility poles + sagging cables at the far corners
  const mkPole=(x,z)=>{
    const g=new THREE.Group();
    if(grove){
      // a weathered timber mast: no crossarms, just something to string from
      g.add(cyl(0.11,0.16,6.6,M.bark,0,3.3,0,9));
      const cap=new THREE.Mesh(new THREE.ConeGeometry(0.26,0.3,8),M.dark);cap.position.y=6.7;g.add(cap);
      const band=cyl(0.17,0.17,0.12,M.dark,0,5.9,0,10);g.add(band);
      g.position.set(x,GROUND,z);return g;
    }
    g.add(cyl(0.14,0.18,7.4,M.pole,0,3.7,0,10));
    const arm1=slab(2.2,0.14,0.14,0.03,M.pole,0,6.8,0),arm2=slab(1.7,0.14,0.14,0.03,M.pole,0,6.0,0);g.add(arm1,arm2);
    g.add(cyl(0.16,0.16,0.7,M.dark,0.3,5.2,0.18,10));
    g.position.set(x,GROUND,z);return g;
  };
  const p1=mkPole(-Q+1,-Q+1),p2=mkPole(Q-1,-Q+1),p3=mkPole(-Q+1,Q-1);
  scenery.add(p1,p2,p3);
  const cable=(a,b,off)=>{
    const top=GROUND+(grove?6.1:6.8),sag=grove?2.0:1.4;
    const A=new THREE.Vector3(a.x+off,top,a.z),B=new THREE.Vector3(b.x+off,top,b.z);
    const mid=A.clone().lerp(B,0.5);mid.y-=sag;
    const cur=new THREE.QuadraticBezierCurve3(A,mid,B);
    const t=new THREE.Mesh(new THREE.TubeGeometry(cur,28,0.03,4,false),
      new THREE.MeshBasicMaterial({color:grove?0x8a5f4a:0x1f2a30}));
    scenery.add(t);noLine.push(t);
    if(!grove)return;
    // lanterns strung along the curve, biggest in the middle where it dips
    for(let q=1;q<=7;q++){
      const u=q/8,pt=cur.getPoint(u);
      const near=1-Math.abs(u-0.5)*1.5;
      hangLantern(scenery,pt.x,pt.y,pt.z,0.18+near*0.5,0.8+near*0.45,q*1.7);
    }
  };
  [-0.9,0.9].forEach(o=>{cable(p1.position,p2.position,0);cable(p1.position,p3.position,0);});

  // lamps with blue enamel shades (nod to the reference)
  scenery.add(makeLamp(M,-Q+1.0,4.2));scenery.add(makeLamp(M,4.2,-Q+1.0));

  // crates + barrels in the front corner
  const cr1=makeCrate(M,1.5,0.9,1.2,M.lav,M.lidL);cr1.position.set(Q-1.5,GROUND,Q-1.6);cr1.rotation.y=0.2;
  const cr2=makeCrate(M,1.1,0.8,1.1,M.tan,M.lid);cr2.position.set(Q-1.5,GROUND+0.96,Q-1.5);cr2.rotation.y=-0.15;
  const cr3=makeCrate(M,1.2,0.7,1.0,M.green,M.lid);cr3.position.set(Q-3.2,GROUND,Q-1.2);cr3.rotation.y=0.45;
  const bar=cyl(0.42,0.42,0.95,M.blue,Q-1.2,GROUND+0.475,Q-3.4,14);
  const band1=cyl(0.44,0.44,0.08,M.dark,Q-1.2,GROUND+0.25,Q-3.4,14),band2=cyl(0.44,0.44,0.08,M.dark,Q-1.2,GROUND+0.7,Q-3.4,14);
  scenery.add(cr1,cr2,cr3,bar,band1,band2);
  // plants beside the arms
  const pl1=makePlant(M,r);pl1.position.set(-(N/2+1.9),GROUND,N/2+1.6);
  const pl2=makePlant(M,r);pl2.position.set(N/2+1.6,GROUND,-(N/2+1.9));
  scenery.add(pl1,pl2);
  [pl1,pl2].forEach((p,n)=>addRiser(p,1.1+n*0.1,0,"pop"));

  // Cherry trees stand at the corners, which are the only parts of the deck
  // with nothing on them and the only places a canopy will not cover a wall.
  if(grove){
    [[-Q+2.5,Q-2.4,1.75],[-Q+2.2,-Q+3.9,1.45],[Q-2.6,-Q+2.3,1.6]].forEach((t,n)=>{
      const tree=makeSakura(M,r,t[2]);
      tree.position.set(t[0],GROUND,t[1]);
      tree.rotation.y=r()*6.28;
      scenery.add(tree);
      addRiser(tree,0.9+n*0.12,0,"pop");
      // a lantern or two hung in the branches, as in the reference
      hangLantern(tree,0.75,2.0,0.3,0.3,0.6,n*2.0);
      if(n===0)hangLantern(tree,-0.8,1.9,-0.25,0.45,0.55,n+1.1);
    });
  }

  // the boat, tied up on the +x side
  boat=makeBoat(M);boat.position.set(Q+2.5,WATER+0.2,-2.2);boat.rotation.y=Math.PI/2+0.06;scenery.add(boat);
  bobbers.push({o:boat,base:WATER+0.2,ph:0,rz:0.015});

  // a few buoys out on the water
  [[-Q-7,-Q-1],[Q+8,Q+6],[-Q-3,Q+9],[Q+10,-Q-6]].forEach((p,n)=>{
    const b=new THREE.Group();
    b.add(cyl(0.12,0.45,0.9,M.rust,0,0.45,0,12));
    b.add(cyl(0.09,0.12,0.25,M.white,0,1.0,0,12));
    const lamp=new THREE.Mesh(new THREE.SphereGeometry(0.12,8,6),new THREE.MeshBasicMaterial({color:0xffe9a0}));lamp.position.y=1.25;b.add(lamp);
    b.position.set(p[0],WATER,p[1]);scenery.add(b);bobbers.push({o:b,base:WATER,ph:n*1.3,rz:0.05});
  });

  buildPetals(Q+3.5,GROUND+10);

  // lighting framing
  const ex=Q+5;
  sun.position.set(-Q*0.5,Q*1.5+10,Q*0.9);
  sun.target.position.set(0,0,0);
  sun.shadow.camera.left=-ex;sun.shadow.camera.right=ex;sun.shadow.camera.top=ex;sun.shadow.camera.bottom=-ex;
  sun.shadow.camera.near=1;sun.shadow.camera.far=90;sun.shadow.camera.updateProjectionMatrix();
}
/**
 * Blossom on the wind. A fixed pool of little quads that fall, drift, spin
 * and are reused the moment they reach the water, so the grove always has
 * petals in the air for no per-frame allocation at all.
 */
function buildPetals(spread,top){
  if(petalGroup){scene.remove(petalGroup);disposeGroup(petalGroup);}
  petals=[];petalGroup=null;
  if(TH.decor!=="grove")return;
  petalGroup=new THREE.Group();scene.add(petalGroup);
  const geo=new THREE.PlaneGeometry(0.17,0.12);
  const mats=[0xf9c3d2,0xf3a8c0,0xfde0e6].map(c=>
    new THREE.MeshBasicMaterial({color:c,transparent:true,opacity:0.95,side:THREE.DoubleSide,depthWrite:false}));
  for(let n=0;n<90;n++){
    const m=new THREE.Mesh(geo,mats[n%3]);
    petalGroup.add(m);noLine.push(m);
    petals.push({m,spread,top,
      x:(Math.random()-0.5)*spread*2,z:(Math.random()-0.5)*spread*2,
      y:WATER+Math.random()*(top-WATER),
      fall:0.5+Math.random()*0.55,ph:Math.random()*6.28,
      sway:0.5+Math.random()*0.9,spin:(Math.random()-0.5)*2.4});
  }
}
function respawn(q){
  q.x=(Math.random()-0.5)*q.spread*2;
  q.z=(Math.random()-0.5)*q.spread*2;
  q.y=q.top;
  q.ph=Math.random()*6.28;
}
function addRiser(obj,delay,dy,kind){
  risers.push({obj,delay,dy,kind:kind||"rise",base:obj.position.y,sc:obj.scale.x});
  obj.visible=false;
}

/* =====================================================================
   PARTICLES
   ===================================================================== */
const pGeo=new THREE.SphereGeometry(0.08,8,6);
function puff(pos,color,count,speed){
  for(let n=0;n<count;n++){
    const m=new THREE.Mesh(pGeo,new THREE.MeshBasicMaterial({color,transparent:true}));
    m.position.copy(pos);scene.add(m);
    particles.push({m,vx:(Math.random()-.5)*speed,vy:Math.random()*speed*0.9+0.5,vz:(Math.random()-.5)*speed,life:0.55+Math.random()*0.35});
  }
}
function sparkle(){
  const list=[...cubes.values()];if(!list.length)return;
  for(let n=0;n<70;n++){
    const c=list[(Math.random()*list.length)|0];
    const col=[0xf6c940,0xe9e4d2,0x86d6c0,0xe6903a][n%4];
    const m=new THREE.Mesh(new THREE.OctahedronGeometry(0.1,0),new THREE.MeshBasicMaterial({color:col,transparent:true}));
    m.position.copy(c.base);scene.add(m);
    particles.push({m,vx:(Math.random()-.5)*3,vy:2+Math.random()*4,vz:(Math.random()-.5)*3,life:1.2+Math.random()*0.8,g:3});
  }
}

/* =====================================================================
   SOUND
   ===================================================================== */
// Every sound the quay makes is synthesised in audio.js; these are just the
// names the game already called them by.
const chime=j=>audio.place(j);
const pop=()=>audio.remove();
const fanfare=()=>audio.win();

/* =====================================================================
   CAMERA
   ===================================================================== */
const camTarget=new THREE.Vector3();
function setFrustum(){
  const w=innerWidth,h=innerHeight,a=w/h;
  const E=N/2+L_DIST,hw=(wcols(activeWalls[activeWalls.length-1],N)+0.9)/2;
  const halfW=(E+hw)/1.414+2.6;
  let H=Math.max(halfW/a,(E+hw)*0.45+N*0.6+2.4)*1.22/zoom;
  camera.left=-H*a;camera.right=H*a;camera.top=H;camera.bottom=-H;camera.updateProjectionMatrix();
  renderer.setSize(w,h,false);
  makeTargets();
}
function updateCamera(dt){
  yaw+=(yawT-yaw)*(1-Math.exp(-dt*7));
  camTarget.set(0,N*0.42,0);
  const cp=Math.cos(PITCH),sp=Math.sin(PITCH),D=100;
  camera.position.set(Math.sin(yaw)*cp*D,camTarget.y+sp*D,Math.cos(yaw)*cp*D);
  camera.lookAt(camTarget);
  const dx=Math.sin(yaw)*cp,dz=Math.cos(yaw)*cp;
  activeWalls.forEach(w=>{const f=WDEF[w].face;fadeWall(walls[w],f[0]*dx+f[1]*dz<-0.02,dt);});
}
function fadeWall(w,away,dt){
  if(!w)return;
  const u=w.userData;
  u.op+=((away?0:1)-u.op)*Math.min(1,dt*9);
  const o=u.op<0.015?0:u.op;
  [u.bodyMat,u.capMat,u.trimMat,u.faceMat,u.bulbMat].forEach(m=>{m.opacity=o;m.visible=o>0;m.depthWrite=o>0.95;});
  const cast=o>0.5;
  u.meshes.forEach(m=>{m.castShadow=cast;});
}

/**
 * Put the quay in the state a photograph wants, whatever the clock says.
 *
 * Everything arrives by animation: the quay, the deck and the props rise
 * out of the water over the first second and a half, the two far walls
 * last of all, and the camera eases to its home angle while the walls fade
 * up. A capture taken on a timer races all of that, and the pictures that
 * lost the race came back as open water with no walls in them — which is
 * the one thing the picture exists to show.
 *
 * So rather than wait longer and hope, run the arrival to its end first.
 * The clock is pushed past the last riser as well as the risers being
 * placed, because the loop recomputes every one of them from the clock on
 * the next frame and would otherwise drop them straight back under.
 */
function settleScene(){
  // Risers take 0.9s from their own delay, props 0.7s from theirs.
  let need=0;
  for(let n=0;n<risers.length;n++)need=Math.max(need,risers[n].delay+0.9);
  for(let n=0;n<fixedProps.length;n++)need=Math.max(need,fixedProps[n].delay+0.7);
  if(time-loadTime<need)time=loadTime+need+0.05;
  for(let n=0;n<risers.length;n++){
    const R=risers[n];
    R.obj.visible=true;
    if(R.kind==="pop")R.obj.scale.setScalar(R.sc);
    else R.obj.position.y=R.base;
  }
  for(let n=0;n<fixedProps.length;n++){
    const f=fixedProps[n];
    f.g.visible=true;f.g.scale.setScalar(1);
  }
  // Squared up at the home angle with both far walls at full strength. A
  // whole second of dt drives the camera ease and the wall fade to their
  // ends in one step.
  yaw=yawT;
  updateCamera(1);
}

/* =====================================================================
   INPUT
   ===================================================================== */
const ray=new THREE.Raycaster(),mouse=new THREE.Vector2();
function pick(cx,cy){
  const r=canvas.getBoundingClientRect();
  mouse.set(((cx-r.left)/r.width)*2-1,-((cy-r.top)/r.height)*2+1);
  ray.setFromCamera(mouse,camera);
  const objs=[floorPick];cubes.forEach(c=>objs.push(c.mesh));fixedProps.forEach(p=>objs.push(p.g));
  const hits=ray.intersectObjects(objs,true);
  if(!hits.length)return null;
  const h=hits[0];
  if(h.object===floorPick){
    const i=Math.floor(h.point.x+N/2),k=Math.floor(h.point.z+N/2);
    if(i<0||k<0||i>=N||k>=N)return null;
    return {type:"floor",i,j:0,k};
  }
  let o=h.object;while(o&&!o.userData.cell&&!o.userData.prop)o=o.parent;
  if(!o)return null;
  if(o.userData.prop)return {type:"block"};
  const c=o.userData.cell,n=h.face.normal.clone().transformDirection(h.object.matrixWorld);
  const ax=Math.abs(n.x),ay=Math.abs(n.y),az=Math.abs(n.z);
  const di=ax>=ay&&ax>=az?Math.sign(n.x):0,dj=ay>ax&&ay>=az?Math.sign(n.y):0,dk=az>ax&&az>ay?Math.sign(n.z):0;
  return {type:"cube",i:c.i,j:c.j,k:c.k,ni:c.i+di,nj:c.j+dj,nk:c.k+dk};
}
const inB=(i,j,k)=>i>=0&&j>=0&&k>=0&&i<N&&j<N&&k<N;
function placeCell(p){if(!p)return null;if(p.type==="floor")return {i:p.i,j:0,k:p.k};return {i:p.ni,j:p.nj,k:p.nk};}
function act(button,p){
  if(locked||!p)return;
  // Look mode is for turning the quay and nothing else.
  if(mode==="look")return;
  const erase=button===2||mode==="erase";
  if(erase){
    if(p.type==="block"){toast("That can't be moved.");return;}
    if(p.type==="cube"){
      const c=cubes.get(p.i+","+p.j+","+p.k);
      if(c&&c.locked){toast("That one is fixed in place.");return;}
      const why=removeProblem(p.i,p.j,p.k);if(why){toast(why);return;}
      removeCube(p.i,p.j,p.k,true);onChange();
    }
  }else{
    if(p.type==="block"){toast("That's in the way.");return;}
    const t=placeCell(p);if(!t||!inB(t.i,t.j,t.k))return;
    const why=placeProblem(t);if(why){if(why!=="occupied"&&why!=="out")toast(why);return;}
    if(addCube(t.i,t.j,t.k,true)){onChange();clearHint();}
  }
}
const ZOOM_MIN=0.55,ZOOM_MAX=2.6;
const setZoom=z=>{zoom=Math.max(ZOOM_MIN,Math.min(ZOOM_MAX,z));setFrustum();};

/** True on anything driven by a finger, where the edge gestures matter. */
const coarse=!!(window.matchMedia&&matchMedia("(pointer:coarse)").matches);
let ptr=null,hoverP=null;
/** Every finger currently on the canvas, so a pinch can be told from a drag. */
const touches=new Map();
let pinch=null;

const pinchSpan=()=>{
  const p=[...touches.values()];
  return Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
};

canvas.addEventListener("contextmenu",e=>e.preventDefault());

/**
 * Phones hand the outer few millimetres of the screen to the system — in the
 * Reddit app that is the gesture that walks you back out of the post. A drag
 * that starts there is theirs, not ours, so we never claim it; the rotate
 * buttons and Look mode are there to turn the quay instead.
 */
const EDGE=26;
const inEdgeZone=x=>coarse&&(x<EDGE||x>innerWidth-EDGE);

canvas.addEventListener("pointerdown",e=>{
  if(inEdgeZone(e.clientX)&&touches.size===0)return;
  canvas.setPointerCapture(e.pointerId);
  touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(touches.size===1){
    ptr={id:e.pointerId,sx:e.clientX,sy:e.clientY,lx:e.clientX,moved:false,button:e.button};
  }else if(touches.size===2){
    // A second finger turns the gesture into a pinch; whatever the first one
    // was doing is abandoned so it cannot also place a box.
    pinch={span:pinchSpan(),zoom};
    if(ptr)ptr.moved=true;
    canvas.classList.remove("drag");
  }
});

canvas.addEventListener("pointermove",e=>{
  if(touches.has(e.pointerId))touches.set(e.pointerId,{x:e.clientX,y:e.clientY});

  if(pinch&&touches.size>=2){
    const span=pinchSpan();
    if(span>8&&pinch.span>8)setZoom(pinch.zoom*(span/pinch.span));
    return;
  }
  if(ptr&&ptr.id===e.pointerId){
    if(!ptr.moved&&Math.hypot(e.clientX-ptr.sx,e.clientY-ptr.sy)>7){ptr.moved=true;canvas.classList.add("drag");}
    if(ptr.moved)yaw-=(e.clientX-ptr.lx)*0.008,yawT=yaw;
    ptr.lx=e.clientX;
  }else if(e.pointerType==="mouse"){hoverP=pick(e.clientX,e.clientY);}
});

function snapYaw(y){return Math.round((y-DEF_YAW)/(Math.PI/2))*(Math.PI/2)+DEF_YAW;}
function endPtr(e,cancel){
  touches.delete(e.pointerId);
  if(pinch){
    // Hold the pinch until the last finger lifts, so releasing one of two
    // fingers does not suddenly spin the quay.
    if(touches.size<2)pinch=null;
    if(touches.size===0){ptr=null;canvas.classList.remove("drag");}
    return;
  }
  if(!ptr||ptr.id!==e.pointerId)return;
  if(ptr.moved)yawT=snapYaw(yaw);
  else if(!cancel)act(ptr.button,pick(e.clientX,e.clientY));
  ptr=null;canvas.classList.remove("drag");
}
canvas.addEventListener("pointerup",e=>endPtr(e,false));
canvas.addEventListener("pointercancel",e=>endPtr(e,true));
canvas.addEventListener("pointerleave",()=>{hoverP=null;});
canvas.addEventListener("wheel",e=>{e.preventDefault();setZoom(zoom*Math.exp(-e.deltaY*0.001));},{passive:false});

function turn(d){yawT=snapYaw(yawT)+d*Math.PI/2;}
function resetView(){yawT=DEF_YAW+Math.round((yaw-DEF_YAW)/(Math.PI*2))*Math.PI*2;zoom=1;setFrustum();}
window.addEventListener("keydown",e=>{
  const k=e.key.toLowerCase();
  if(k==="q"||k==="arrowleft")turn(-1);
  else if(k==="e"||k==="arrowright")turn(1);
  else if(k==="r")resetView();
  else if(k==="z")undo();
  else if(k==="x"||k==="b")setMode(mode==="build"?"erase":"build");
  else if(k==="c")setMode(mode==="look"?"build":"look");
  else if(k==="h")hint();
});
$("bL").onclick=()=>turn(-1);$("bR").onclick=()=>turn(1);$("bView").onclick=resetView;
$("bUndo").onclick=undo;$("bHint").onclick=hint;
function submit(){
  if(builder||locked)return;
  if(![...cubes.values()].some(c=>!c.locked)){toast("Place some boxes first.");return;}
  proj=computeProj(cubes.keys(),N,activeWalls);
  if(checkWin()){win();return;}
  // Name only the surfaces that are still wrong. That is the whole feedback
  // loop, so it has to be exact without giving the answer away.
  const bad=SURFACES.filter(s=>!surfMatched(s));
  const names=bad.map(s=>"the "+SURF_NAME[s]);
  const list=names.length>1?names.slice(0,-1).join(", ")+" and "+names[names.length-1]:names[0];
  toast(bad.length===SURFACES.length?"Not quite — nothing matches yet: both walls and the deck are still wrong.":
    "Not quite — "+list+(names.length>1?" do not":" does not")+" match yet.");
  audio.reject();
  shakeBar();
}
function shakeBar(){const b=$("bSubmit");b.classList.remove("shake");void b.offsetWidth;b.classList.add("shake");}
$("bSubmit").onclick=submit;
window.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.repeat&&!builder)submit();});
$("bReset").onclick=()=>{if(locked)return;[...cubes.values()].filter(c=>!c.locked).forEach(c=>removeCube(c.i,c.j,c.k,false));undoStack=[];onChange();};
$("bSound").onclick=()=>{
  audio.setMuted(!audio.muted);
  $("bSound").classList.toggle("on",audio.muted);
  $("bSound").textContent=audio.muted?"×":"♪";
  $("bSound").title=audio.muted?"Sound off":"Sound on";
};
function setMode(m){
  mode=m;
  $("mBuild").classList.toggle("on",m==="build");
  $("mErase").classList.toggle("on",m==="erase");
  $("mLook").classList.toggle("on",m==="look");
  canvas.classList.toggle("look",m==="look");
}
$("mBuild").onclick=()=>setMode("build");
$("mErase").onclick=()=>setMode("erase");
$("mLook").onclick=()=>setMode(mode==="look"?"build":"look");
function undo(){
  if(locked||!undoStack.length)return;
  const a=undoStack.pop();
  if(a.t==="add")removeCube(a.i,a.j,a.k,false);else addCube(a.i,a.j,a.k,false);
  onChange();
}

const ghostGeo=roundedBoxGeo(0.98,0.98,0.98,0.06,6);
const ghost=new THREE.Mesh(ghostGeo,new THREE.MeshBasicMaterial({color:0xf6dc7a,transparent:true,opacity:0.5,depthWrite:false}));
const ghostEdges=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.98,0.98,0.98)),new THREE.LineBasicMaterial({color:0x1f2a30}));
ghost.add(ghostEdges);ghost.visible=false;scene.add(ghost);
const hintBox=new THREE.Mesh(ghostGeo,new THREE.MeshBasicMaterial({color:0xf6c940,transparent:true,opacity:0.6,depthWrite:false}));
hintBox.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.98,0.98,0.98)),new THREE.LineBasicMaterial({color:0x1f2a30})));
hintBox.visible=false;scene.add(hintBox);
let hintUntil=0;
function clearHint(){hintBox.visible=false;hintUntil=0;}
/**
 * Point at the most useful box that cannot possibly be wrong: a free cell
 * inside all three silhouettes, preferring the one that closes the most gaps.
 * Because such a cell always exists while anything is missing, nobody is ever
 * truly stuck — though leaning on it costs you a clean scorecard.
 */
function hint(){
  if(locked)return;
  let best=null,bs=0;
  for(let j=0;j<N;j++)for(let i=0;i<N;i++)for(let k=0;k<N;k++){
    if(placeProblem({i,j,k})!=="")continue;
    let ok=true,sc=0;
    for(const s of SURFACES){
      const idx=surfIdx(s,i,j,k,N);
      if(!target[s][idx]){ok=false;break;}
      if(!proj[s][idx])sc++;
    }
    if(ok&&sc>bs){bs=sc;best={i,j,k};}
  }
  if(!best){
    toast("Every safe spot is taken — something you have built is casting a shadow that does not belong.",5000);
    return;
  }
  hintsUsed++;updateHUD();
  hintBox.position.copy(cw(best.i,best.j,best.k));hintBox.visible=true;hintUntil=time+6;
  toast(bs>1?"This box closes a gap on "+bs+" shadows at once.":"This box closes a gap on one shadow.");
}
let toastT=0;
function toast(msg,ms){const t=$("toast");t.textContent=msg;t.classList.add("show");clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove("show"),ms||3200);}

/* =====================================================================
   HUD  —  three silhouettes, a box count, a clock, and one scorecard
   ===================================================================== */

function updateHUD(){
  const n=[...cubes.values()].filter(c=>!c.locked).length;
  $("nCubes").textContent=n;
  if(builder){
    $("nCubes").nextElementSibling.textContent="blocks";
    $("nPar").textContent="\u2014";
    $("count").classList.remove("over","under");
    $("bUndo").disabled=!undoStack.length;
    $("bHint").disabled=true;
    $("bPublish").disabled=n<MIN_BLOCKS;
    return;
  }
  $("nCubes").nextElementSibling.textContent="boxes";
  const par=puzzle?puzzle.par:0;
  $("nPar").textContent=par||"–";
  const cnt=$("count");
  cnt.classList.toggle("over",!!par&&n>par);
  cnt.classList.toggle("under",!!par&&n<par&&checkWin());
  $("bUndo").disabled=!undoStack.length||locked;
  $("bHint").disabled=locked;
}

/* ---------- loading the day ------------------------------------------ */

function loadDaily(p){
  puzzle=p;N=p.n;
  setSolvedChrome(false);
  cardDismissed=false;clearTimeout(cardTimer);
  lastShot=null;
  clearCubes();clearHint();locked=false;solvedToday=false;winTime=-1;hintsUsed=0;preview=null;
  particles.forEach(q=>{scene.remove(q.m);q.m.material.dispose();});particles.length=0;
  $("win").classList.remove("show");

  target={};
  SURFACES.forEach(s=>{target[s]=Uint8Array.from(p.targets[s]);});
  // An empty board, so the thumbnails read correctly before anything is placed.
  proj=computeProj([],N,activeWalls);

  buildScenery();setFrustum();
  spawnProps([].concat(p.anchors||[],p.blockers||[]));
  proj=computeProj(cubes.keys(),N,activeWalls);
  WALLS.forEach(w=>drawWall(w));drawDeck();
  loadTime=time;startedAt=Date.now();clockRunning=false;showClock(0);

  // A practice sketch borrows a far-off date to get a fresh puzzle, so it is
  // labelled as practice rather than being dated like a real daily.
  $("sName").textContent=p.name;

  // A challenge post is somebody's score, put up to be beaten. Say whose.
  const ch=state.challenge;
  const chip=$("sChallenge");
  chip.classList.toggle("show",!!ch);
  if(ch){
    chip.innerHTML="Challenge by u/"+esc(ch.by)+" \u00b7 beat <b>"+
      plural(ch.boxes,"box")+"</b>";
  }

  if(builder){
    $("sMeta").textContent="Builder";
  }else if(ch){
    $("sMeta").textContent="A challenge";
  }else if(state.custom){
    $("sMeta").textContent=state.custom.author
      ?"Built by u/"+state.custom.author
      :"A hand-made sketch";
  }else if(state.isPractice){
    // A practice post borrows a far-off date, so there is no honest sketch
    // number or day to print. Better to print nothing than to print a lie.
    $("sMeta").textContent="";
  }else{
    const when=new Date(p.date+"T00:00:00Z").toLocaleDateString(undefined,{day:"numeric",month:"long",timeZone:"UTC"});
    $("sMeta").textContent="Sketch #"+p.dayNumber+" · "+when;
  }
  updateHUD();
  yawT=DEF_YAW+Math.round((yaw-DEF_YAW)/(Math.PI*2))*Math.PI*2;
}

/* ---------- the builder ----------------------------------------------
   The quay is the same quay; only what the walls mean changes. Carving
   borrows the board, swaps the walls over to a live reading of the solid,
   and hands everything back untouched when you leave.
   ---------------------------------------------------------------------- */

/** Fewer than this and there is no puzzle in it. Matches the server. */
const MIN_BLOCKS=4;
const SIZES=[3,4,5,6];
/** What the builder picked, remembered between visits in one sitting. */
const draft={n:4,theme:"quay"};

function builderChrome(on){
  // One class; the stylesheet decides which half of the toolbar is in play.
  document.body.classList.toggle("building",on);
}

/** Hand the quay over to the builder. */
function enterBuilder(){
  if(!dayPuzzle&&puzzle)dayPuzzle=puzzle;
  builder=true;
  setTheme(draft.theme);
  builderChrome(true);
  setMode("build");
  loadDaily({
    date:"builder",dayNumber:0,name:"Your sketch",n:draft.n,
    targets:emptyTargets(draft.n),par:0,anchors:[],blockers:[]
  });
  locked=false;
  onChange();
  toast("Stack blocks into a shape. The walls show the shadows it casts.",5200);
}

/** Give it back. */
function leaveBuilder(){
  builder=false;
  builderChrome(false);
  setTheme(state.theme||"quay");
  if(dayPuzzle){loadDaily(dayPuzzle);showStart();}
}

function emptyTargets(n){
  const out={};
  SURFACES.forEach(q=>{out[q]=new Array(n*n).fill(0);});
  return out;
}

/** The two rows of pills on the "make a sketch" card. */
function drawMakePicks(){
  $("mkSize").innerHTML=SIZES.map(n=>
    '<button data-size="'+n+'"'+(n===draft.n?' class="on"':'')+'>'+n+'&#215;'+n+'</button>').join("");
  $("mkTheme").innerHTML=THEME_IDS.map(id=>
    '<button data-theme="'+id+'"'+(id===draft.theme?' class="on"':'')+'>'+esc(THEMES[id].label)+'</button>').join("");
  [...$("mkSize").querySelectorAll("button")].forEach(b=>{
    b.onclick=()=>{draft.n=+b.dataset.size;drawMakePicks();};
  });
  [...$("mkTheme").querySelectorAll("button")].forEach(b=>{
    b.onclick=()=>{draft.theme=b.dataset.theme;drawMakePicks();};
  });
}

$("bMake").onclick=()=>{drawMakePicks();$("start").classList.remove("show");$("make").classList.add("show");};
$("bMakeClose").onclick=()=>{$("make").classList.remove("show");$("start").classList.add("show");};
$("bMakeGo").onclick=ev=>{openFully(ev,"build");audio.start();$("make").classList.remove("show");enterBuilder();};
$("bLeave").onclick=()=>{
  const n=[...cubes.values()].length;
  if(n&&!confirm("Leave the builder? The blocks you have placed will be lost."))return;
  leaveBuilder();
};

$("bPublish").onclick=()=>{
  const cells=[...cubes.values()].map(c=>[c.i,c.j,c.k]);
  if(cells.length<MIN_BLOCKS){toast("A sketch needs at least "+MIN_BLOCKS+" blocks.");return;}
  // Tell the builder up front how lean the puzzle they have drawn really is.
  $("pubPar").textContent=plural(cells.length,"block");
  $("pubMsg").textContent=
    "That solid casts three silhouettes. Anyone who matches all three has solved it — "+
    "and the game will work out, from the shadows alone, the leanest build that does.";
  $("pub").classList.add("show");
  setTimeout(()=>{try{$("pubName").focus();}catch(e){}},80);
};
$("bPubClose").onclick=()=>{$("pub").classList.remove("show");};

/**
 * The picture a published sketch is remembered by.
 *
 * Taken from the builder's own quay, with the solid itself taken out of
 * shot: what is left is the two walls and the deck wearing the silhouettes it casts,
 * which is exactly what the next person will see when they open the post.
 * Showing the solid would be handing them the answer.
 *
 * One readback, on a button press, is what this game already does for a
 * challenge card. Doing it here means the front door never has to render
 * anybody else's sketch to picture it.
 */
/*
 * What to say about a post that went up.
 *
 * Reddit accepts a post and then its spam filter may quietly take it back
 * out again, and a filtered post looks, from here, exactly like one that
 * posted fine. The server now goes and looks, so say what it found rather
 * than congratulating somebody on a post nobody can see.
 */
function feedWord(feed,good){
  if(feed==="held")return "Posted — but the subreddit's spam filter is holding it, so a mod has to let it through.";
  if(feed==="unknown")return good+" If it is not in the feed, check the mod queue.";
  return good;
}

function publishShot(){
  const hidden=[];
  cubes.forEach(c=>{if(c.mesh.visible){c.mesh.visible=false;hidden.push(c.mesh);}});
  // Snap the view first, so every stored picture is the same picture: the
  // quay squared up at its home angle with both far walls at full strength.
  // A wall caught half-faded is the one thing this photograph cannot lose.
  settleScene();
  try{
    return scenePng();
  }finally{
    hidden.forEach(m=>{m.visible=true;});
  }
}

$("bPubGo").onclick=async()=>{
  const b=$("bPubGo");
  b.disabled=true;b.textContent="Posting…";
  const data=await api("/api/create-level",{
    n:N,
    cells:[...cubes.values()].map(c=>[c.i,c.j,c.k]),
    theme:TH.id,
    title:$("pubName").value||"",
    shot:publishShot()
  });
  b.disabled=false;b.textContent="Post it to the community";
  if(data&&data.ok){
    $("pub").classList.remove("show");
    toast(feedWord(data.feed,"Posted “"+data.title+"” — par "+data.par+" blocks."),7000);
    leaveBuilder();
    // Straight to the post itself. A sketch that posts but is never shown
    // to the person who built it is indistinguishable from one that did not.
    if(data.url)navigateTo(data.url);
  }else{
    toast((data&&data.reason)||"Could not post that just now.");
  }
};

/* ---------- finishing ------------------------------------------------- */

const plural=(n,w)=>n+" "+(n===1?w:w+(/[sxz]$|ch$|sh$/.test(w)?"es":"s"));
function fmtTime(sec){
  if(sec<60)return sec+"s";
  const m=Math.floor(sec/60);
  return m+"m "+String(sec%60).padStart(2,"0")+"s";
}

/* ---------- the clock ------------------------------------------------- */

/** Runs from the moment you start building until the sketch is submitted. */
let clockRunning=false;
const fmtClock=sec=>Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");
const elapsed=()=>Math.max(0,Math.round((Date.now()-startedAt)/1000));
function showClock(sec){$("clock").textContent=fmtClock(sec);}
function startClock(){startedAt=Date.now();clockRunning=true;showClock(0);}
function stopClock(){clockRunning=false;}
setInterval(()=>{if(clockRunning)showClock(elapsed());},250);

/** The cells as they stood when the puzzle was solved, for the card. */
let lastBuild=null;
/** A photograph of the solid, taken at the moment it was finished. */
let lastShot=null;
/** What the scorecard last said, so the posted picture can say it too. */
let lastCard=null;

/** Solved: the quay becomes something to look at rather than to build on. */
function setSolvedChrome(on){
  document.body.classList.toggle("solved",on);
  if(on)setMode("look");
}

function win(){
  locked=true;winTime=time;stopClock();
  lastBuild=[...cubes.values()].map(c=>[c.i,c.j,c.k]);
  // Photograph it before the celebration starts throwing sparks about, and
  // before the chrome change can move the camera.
  lastShot=buildPortrait();
  setSolvedChrome(true);
  fanfare();
  setTimeout(sparkle,350);setTimeout(sparkle,900);
  updateHUD();
  const boxes=[...cubes.values()].filter(c=>!c.locked).length;
  const seconds=Math.max(1,elapsed());
  // Show the card on local knowledge straight away, then let the server confirm.
  showResult({boxes,par:puzzle.par,seconds,pending:true});
  reportSolve(boxes,seconds);
}

/** Hand the build to the server, which is the only judge that counts. */
async function reportSolve(boxes,seconds){
  const cells=lastBuild||[...cubes.values()].map(c=>[c.i,c.j,c.k]);
  const data=await api("/api/solve",{cells,hints:hintsUsed,seconds});
  if(!data){
    $("wNote").textContent="Saved locally — the harbour office did not answer.";
    return;
  }
  if(!data.ok){
    $("wNote").textContent="The harbour office could not verify that build"+(data.reason?" ("+data.reason+")":"")+".";
    return;
  }
  solvedToday=true;
  state.me=data.me||state.me;
  state.community=data.community||state.community;
  showResult({
    boxes:data.boxes,par:data.par,seconds,grade:data.grade,gradeLabel:data.gradeLabel,
    improved:data.improved,firstFinish:data.firstFinish,anonymous:data.anonymous,cells
  });
}

function gradeOf(boxes,par){return boxes<par?"masterwork":boxes===par?"par":"solved";}
const GRADE_TEXT={
  masterwork:"Masterwork",
  par:"Shipshape",
  solved:"Shadows aligned"
};

function showResult(r){
  const grade=r.grade||gradeOf(r.boxes,r.par);
  const label=r.gradeLabel||GRADE_TEXT[grade];
  $("wGrade").textContent=label;
  $("wGrade").className="kicker grade-"+grade;
  $("wScore").textContent=plural(r.boxes,"box");

  const under=r.par-r.boxes;
  $("winMsg").textContent=
    grade==="masterwork"?"That is "+plural(under,"box")+" under par — better than the harbour’s own drawing.":
    grade==="par"?"Exactly par. The sketch could not be drawn more plainly.":
    "Par is "+r.par+". There is a leaner way through this one.";

  const rows=[["Time",fmtTime(r.seconds)],["Hints",hintsUsed?String(hintsUsed):"none"]];
  const me=state.me||{};
  if(me.streak)rows.push(["Streak",plural(me.streak,"day")]);
  // How the rest of the community did is the leaderboard's job, right below.
  const com=state.community||{};
  $("wStats").innerHTML=rows.map(q=>'<div><b>'+q[1]+'</b><small>'+q[0]+'</small></div>').join("");

  const leaders=(com.leaders||[]).slice(0,5);
  $("wBoard").innerHTML=leaders.length
    ?'<div class="bhead">Leanest builds today</div>'+leaders.map((l,n)=>
      '<div class="brow'+(me.username&&l.name===me.username?" mine":"")+'"><span>'+(n+1)+'</span><b>u/'+esc(l.name)+'</b><i>'+l.boxes+'</i></div>').join("")
    :"";

  drawBuildCard(r.cells||lastBuild,N);

  // Kept so the posted picture can carry the same words as the panel.
  lastCard={
    boxes:r.boxes,
    par:r.par||(puzzle?puzzle.par:0),
    seconds:r.seconds,
    hints:hintsUsed,
    grade,
    gradeLabel:label,
    footer:puzzle?puzzle.name:""
  };

  $("wNote").textContent=r.pending?"Checking with the harbour office…":
    r.anonymous?"Sign in to Reddit to keep a streak.":
    r.improved===false?"Your best today still stands.":"";

  $("bShare").disabled=!!r.pending||!!r.anonymous;
  $("bReopen").disabled=false;
  const chal=$("bChallenge");
  chal.disabled=!!r.pending||!!r.anonymous;
  // There is no point challenging people to beat a build on a post that is
  // already somebody else's challenge; post a fresh one from the daily.
  chal.style.display=state.canBuild&&!state.challenge?"":"none";
  countdownTick();

  // The card is drawn twice — once on local knowledge, once when the harbour
  // office confirms — and the second one must not shove itself back in front
  // of somebody who has already waved it away to go and look at their build.
  clearTimeout(cardTimer);
  if(!cardDismissed){
    cardTimer=setTimeout(()=>{if(locked&&!cardDismissed)$("win").classList.add("show");},1300);
  }
}

/** Set once the player closes the scorecard; cleared when a sketch loads. */
let cardDismissed=false,cardTimer=0;

$("bAdmire").onclick=()=>{
  cardDismissed=true;
  clearTimeout(cardTimer);
  $("win").classList.remove("show");
};
$("bReopen").onclick=()=>{if(locked)$("win").classList.add("show");};

$("bShare").onclick=async()=>{
  const b=$("bShare");b.disabled=true;b.textContent="Posting…";
  const shot=lastCard?shareCardPng(lastCard,lastBuild,N):null;
  const data=await api("/api/share",shot?{shot}:{});
  if(data&&data.ok){
    b.textContent="Posted ✓";
    toast("Your card is in the comments.");
  }else{
    b.disabled=false;b.textContent="Post my card";
    toast((data&&data.reason)||"Could not post that just now.");
  }
};

/**
 * Put the finished build up as its own post. The card in the feed then reads
 * as a score to beat rather than as another copy of the daily.
 */
$("bChallenge").onclick=async()=>{
  const b=$("bChallenge");
  b.disabled=true;b.textContent="Posting…";
  // The card in the feed wants the quay itself, wide, with room for type.
  $("win").classList.remove("show");
  const shot=scenePng();
  $("win").classList.add("show");
  const data=await api("/api/challenge",shot?{shot}:{});
  if(data&&data.ok){
    b.textContent="Challenge posted \u2713";
    toast(feedWord(data.feed,"Your challenge is up. Anyone who opens it gets your number to beat."),7000);
  }else{
    b.disabled=false;b.textContent="Put this build up as a challenge";
    toast((data&&data.reason)||"Could not post that just now.");
  }
};

/* ---------- the wait for tomorrow ------------------------------------- */

let nextDayAt=0;
function countdownTick(){
  if(!nextDayAt)return;
  const left=Math.max(0,nextDayAt-Date.now());
  const h=Math.floor(left/3600000),m=Math.floor(left/60000)%60;
  const txt="Next sketch in "+(h?h+"h "+m+"m":m+"m");
  const el=$("wNext");if(el)el.textContent=txt;
}
setInterval(countdownTick,30000);

$("ctl").textContent=(window.matchMedia&&matchMedia("(pointer:coarse)").matches)
  ?"Tap to place · swipe to turn · pinch to zoom · Erase to remove"
  :"Click: place · Right-click or X: erase · Drag or Q/E: turn · Wheel: zoom · Z: undo";

/* =====================================================================
   MAIN LOOP
   ===================================================================== */
const easeBack=t=>{const c1=1.70158,c3=c1+1;return 1+c3*Math.pow(t-1,3)+c1*Math.pow(t-1,2);};
let last=performance.now();
function loop(now){
  requestAnimationFrame(loop);
  let dt=(now-last)/1000;last=now;if(dt>0.05)dt=0.05;
  time+=dt;

  updateCamera(dt);

  for(let n=0;n<risers.length;n++){
    const R=risers[n],t=Math.max(0,Math.min(1,(time-loadTime-R.delay)/0.9));
    if(t<=0){R.obj.visible=false;continue;}
    R.obj.visible=true;const e=easeBack(t);
    if(R.kind==="pop")R.obj.scale.setScalar(Math.max(0.001,R.sc*e));
    else R.obj.position.y=R.base-(1-e)*R.dy;
  }

  cubes.forEach(c=>{
    const age=time-c.born,T=0.4,m=c.mesh;
    let sx=1,sy=1;
    if(age<T){
      const t=age/T;
      m.position.set(c.base.x,c.base.y+2.0*(1-t)*(1-t),c.base.z);
      const s=0.65+0.35*t;sx=s*(1-0.08*(1-t));sy=s*(1+0.18*(1-t));
    }else{
      m.position.copy(c.base);
      const u=age-T,k=Math.exp(-u*9)*Math.sin(u*26)*0.15;
      sy=1-k;sx=1+k*0.6;
    }
    let w=1;
    if(winTime>=0){const q=time-winTime-(c.i+c.j+c.k)*0.07;if(q>0&&q<0.6){w=1+0.2*Math.sin(q/0.6*Math.PI);m.position.y+=0.15*Math.sin(q/0.6*Math.PI);}}
    m.scale.set(sx*w,sy*w,sx*w);
  });

  fixedProps.forEach(f=>{
    const t=Math.max(0,Math.min(1,(time-loadTime-f.delay)/0.7)),e=easeBack(t),g=f.g;
    g.visible=t>0;g.scale.setScalar(Math.max(0.001,e));
    const u=g.userData;
    if(u.wings){const fl=Math.sin(time*9+f.ph)*0.55;u.wings.forEach(w=>{w.piv.rotation.z=w.s*fl;});
      g.position.y=f.base.y+Math.sin(time*1.6+f.ph)*0.07;g.rotation.y=Math.sin(time*0.5+f.ph)*0.35;}
    if(u.duck){u.duck.position.y=-0.4+Math.sin(time*1.8+f.ph)*0.015;u.duck.rotation.y=Math.sin(time*0.6+f.ph)*0.8;}
  });
  cubes.forEach(c=>{if(c.locked&&c.mesh.userData.bird)c.mesh.userData.bird.rotation.y=0.6+Math.sin(time*1.1+c.i)*0.25;});

  let pv=null;
  if(!locked&&!ptr&&hoverP){
    if(mode==="build"){
      const t=placeCell(hoverP);
      const why=t&&inB(t.i,t.j,t.k)?placeProblem(t):"out";
      if(why===""){
        ghost.visible=true;ghost.position.copy(cw(t.i,t.j,t.k));
        ghost.material.color.set(0xf6dc7a);ghost.material.opacity=0.42+0.15*Math.sin(time*5);pv=t;
      }else if(why!=="out"&&why!=="occupied"&&hoverP.type!=="block"){
        ghost.visible=true;ghost.position.copy(cw(t.i,t.j,t.k));
        ghost.material.color.set(0xe0603a);ghost.material.opacity=0.28;
      }else ghost.visible=false;
    }else if(hoverP.type==="cube"&&!(cubes.get(hoverP.i+","+hoverP.j+","+hoverP.k)||{}).locked){
      ghost.visible=true;ghost.position.copy(cw(hoverP.i,hoverP.j,hoverP.k));
      ghost.material.color.set(0xe0603a);ghost.material.opacity=0.45+0.15*Math.sin(time*7);
    }else ghost.visible=false;
  }else ghost.visible=false;
  noLine.indexOf(ghost)<0&&noLine.push(ghost,hintBox);
  const pk=pv?pv.i+","+pv.j+","+pv.k:"";
  const ck=preview?preview.i+","+preview.j+","+preview.k:"";
  preview=pv;

  if(hintBox.visible){
    if(time>hintUntil)hintBox.visible=false;
    else{hintBox.material.opacity=0.4+0.3*Math.sin(time*6);hintBox.scale.setScalar(1+0.05*Math.sin(time*6));}
  }

  if(seaU){
    seaU.uT.value=time;
    camera.getWorldDirection(tmpV);seaU.uView.value.copy(tmpV).multiplyScalar(-1);
    seaU.uSun.value.set(-0.45,0.85,0.45);
  }
  if(foamMesh){foamMesh.material.opacity=0.78+0.22*Math.sin(time*1.3);foamMesh.scale.setScalar(1+0.012*Math.sin(time*0.9));}
  bobbers.forEach(b=>{b.o.position.y=b.base+Math.sin(time*0.9+b.ph)*0.08;b.o.rotation.z=Math.sin(time*0.7+b.ph)*b.rz;});
  swayers.forEach(sw=>{sw.o.rotation.z=Math.sin(time*0.8+sw.ph)*sw.amp;sw.o.rotation.x=Math.cos(time*0.62+sw.ph)*sw.amp*0.7;});
  for(let n=0;n<petals.length;n++){
    const q=petals[n];
    q.y-=q.fall*dt;
    if(q.y<WATER){respawn(q);continue;}
    const drift=Math.sin(time*q.sway+q.ph);
    q.m.position.set(q.x+drift*0.7,q.y,q.z+Math.cos(time*q.sway*0.8+q.ph)*0.5);
    q.m.rotation.set(time*q.spin*0.7+q.ph,time*q.spin+q.ph,drift*0.6);
  }

  for(let n=particles.length-1;n>=0;n--){
    const p=particles[n];p.life-=dt;
    p.vy-=(p.g===undefined?9:p.g===1?0.5:-0.2)*dt;
    p.m.position.x+=p.vx*dt;p.m.position.y+=p.vy*dt;p.m.position.z+=p.vz*dt;
    p.m.rotation.x+=dt*4;p.m.rotation.y+=dt*3;
    p.m.material.opacity=Math.max(0,Math.min(1,p.life*1.6));
    if(p.life<=0){scene.remove(p.m);p.m.material.dispose();particles.splice(n,1);}
  }

  renderFrame();
}
window.addEventListener("resize",setFrustum);

/* =====================================================================
   TALKING TO THE HARBOUR OFFICE
   ---------------------------------------------------------------------
   The server owns the calendar, the verdict and the streaks. The client
   draws, and asks.
   ===================================================================== */

/** Everything the server has told us about this player and this day. */
const state={me:{},community:{},isToday:true,isPractice:false};

function esc(s){
  return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

/**
 * POST some JSON, or GET when `body` is null. Never throws.
 *
 * The page's own query string is passed along. A Devvit post has none, so
 * this does nothing in production; locally it is what lets `?date=` pick a
 * different day's sketch.
 */
async function api(path,body){
  try{
    const q=location.search;
    if(q&&q.length>1)path+=q;
    const res=await fetch(path,body===null?{method:"GET"}:{
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(body||{})
    });
    if(!res.ok)return null;
    return await res.json();
  }catch(e){
    console.error("api "+path+" failed",e);
    return null;
  }
}

/* ---------- the build card -------------------------------------------
   A small isometric portrait of what you built, in the same three-tone
   flat style the quay is drawn in. It is painted rather than rendered: a
   2D canvas, cubes sorted back to front, which costs nothing, needs no
   second GL context and comes out crisp at any size.
   ---------------------------------------------------------------------- */

/** Three tones from one crate colour: lit top, plain side, shaded side. */
function faceTones(hex){
  const r=(hex>>16)&255,g=(hex>>8)&255,b=hex&255;
  const mix=(f,t)=>"rgb("+[r,g,b].map(v=>Math.round(v+(t-v)*f)).join(",")+")";
  return {top:mix(0.28,255),right:mix(0.04,255),left:mix(0.3,0)};
}

/**
 * Paint the solid at `px` to the cube: half a tile is `px` wide and `px/2`
 * tall, and a cube stands `px` high, which is the usual two-to-one
 * isometric. Returns nothing; the canvas is resized to fit what it drew.
 */
function paintIso(cv,cells,n,px){
  const c=cv.getContext("2d");
  const w=px,h=px*0.5,hh=px;

  /** Centre of a cell's top face. */
  const at=(i,j,k)=>({x:(i-k)*w,y:(i+k)*h-j*hh});
  /** A corner of the deck grid, which runs 0..n between the cells. */
  const g=(gi,gk)=>({x:(gi-gk)*w,y:(gi+gk-1)*h+hh});

  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  const note=(x,y)=>{if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;};
  [g(0,0),g(n,0),g(n,n),g(0,n)].forEach(q=>note(q.x,q.y));
  cells.forEach(cl=>{
    const q=at(cl[0],cl[1],cl[2]);
    note(q.x-w,q.y-h);note(q.x+w,q.y+h+hh);
  });

  const pad=px*0.6;
  const W=Math.max(8,Math.ceil(x1-x0+pad*2)),H=Math.max(8,Math.ceil(y1-y0+pad*2));
  cv.width=W;cv.height=H;
  const ox=-x0+pad,oy=-y0+pad;

  c.clearRect(0,0,W,H);
  c.lineJoin="round";
  c.strokeStyle=TH.ui.ink;

  const poly=(pts,fill)=>{
    c.beginPath();
    pts.forEach((q,m)=>m?c.lineTo(q.x+ox,q.y+oy):c.moveTo(q.x+ox,q.y+oy));
    c.closePath();
    c.fillStyle=fill;c.fill();c.stroke();
  };

  // The deck, so a tall build is standing on something.
  c.lineWidth=Math.max(1,px*0.075);
  poly([g(0,0),g(n,0),g(n,n),g(0,n)],TH.ui.paper2);

  // Its grid, faint, so the footprint can be read off the picture.
  c.save();
  c.globalAlpha=0.22;
  c.lineWidth=Math.max(1,px*0.05);
  for(let q=1;q<n;q++){
    const a=g(q,0),b=g(q,n),d=g(0,q),e=g(n,q);
    c.beginPath();c.moveTo(a.x+ox,a.y+oy);c.lineTo(b.x+ox,b.y+oy);c.stroke();
    c.beginPath();c.moveTo(d.x+ox,d.y+oy);c.lineTo(e.x+ox,e.y+oy);c.stroke();
  }
  c.restore();

  // Back to front: with the eye over the far corner, the nearest cube is
  // simply the one with the largest i + j + k.
  c.lineWidth=Math.max(1,px*0.075);
  cells.slice().sort((a,b)=>(a[0]+a[1]+a[2])-(b[0]+b[1]+b[2])).forEach(cl=>{
    const q=at(cl[0],cl[1],cl[2]);
    const t=faceTones(PAL_CUBE[Math.min(cl[1],PAL_CUBE.length-1)]);
    poly([{x:q.x,y:q.y-h},{x:q.x+w,y:q.y},{x:q.x,y:q.y+h},{x:q.x-w,y:q.y}],t.top);
    poly([{x:q.x,y:q.y+h},{x:q.x+w,y:q.y},{x:q.x+w,y:q.y+hh},{x:q.x,y:q.y+h+hh}],t.right);
    poly([{x:q.x,y:q.y+h},{x:q.x-w,y:q.y},{x:q.x-w,y:q.y+hh},{x:q.x,y:q.y+h+hh}],t.left);
  });
}

/* ---------- the picture that gets posted ------------------------------
   Two grabs, both out of the running game. The comment gets a drawn card:
   the scorecard, flattened onto a canvas, so the numbers travel with the
   picture. A challenge post gets the quay itself, because that is what a
   post card in a feed wants — a wide photograph with room for type over it.
   ---------------------------------------------------------------------- */

/**
 * The live WebGL canvas, read back as a picture of the quay.
 *
 * Straight off a retina canvas that is several megabytes of PNG, which is
 * more than a request body should carry and more than an upload wants. A
 * photograph of a scene is what JPEG is for, so it is copied down to a
 * sensible width and encoded as one.
 */
const SHOT_WIDTH=1200;
function scenePng(){
  try{
    // The drawing buffer is not preserved between frames, so the only safe
    // moment to read it is immediately after drawing one, in this same task.
    renderFrame();
    const w=Math.min(SHOT_WIDTH,canvas.width);
    const h=Math.round(canvas.height*(w/canvas.width));
    const cv=mkCanvas(w,h);
    const c=cv.getContext("2d");
    // The sky is part of the page, not of the canvas, so paint it in first
    // or the picture arrives with a transparent top half.
    const g=c.createLinearGradient(0,0,0,h);
    g.addColorStop(0,TH.ui.sky1);g.addColorStop(0.5,TH.ui.sky2);g.addColorStop(1,TH.ui.sky3);
    c.fillStyle=g;c.fillRect(0,0,w,h);
    c.drawImage(canvas,0,0,w,h);
    return cv.toDataURL("image/jpeg",0.86);
  }catch(e){
    console.error("could not read the canvas",e);
    return null;
  }
}

/**
 * A portrait of the solid, photographed out of the game rather than drawn.
 *
 * The quay is hidden for one frame and the renderer run again, which leaves
 * the boxes alone on a transparent background — the real cel shading, the
 * real ink outlines, the real camera angle the player left it at. The frame
 * is then trimmed to whatever actually has paint on it.
 *
 * It can only be taken while the build is standing on the board, so a
 * player returning to a day they already solved gets the painted version
 * instead. Nothing here throws; a null just means "paint it".
 */
function buildPortrait(){
  if(!cubes.size)return null;
  const hidden=[];
  const hide=o=>{if(o&&o.visible){o.visible=false;hidden.push(o);}};
  // The gameplay camera frames the whole quay, which leaves the solid a
  // small thing in the middle of a big picture. For the portrait the
  // frustum is pulled in around the build and the camera aimed at its
  // centre, then put back exactly as it was.
  const keep={
    left:camera.left,right:camera.right,top:camera.top,bottom:camera.bottom,
    pos:camera.position.clone(),target:camTarget.clone()
  };
  try{
    hide(scenery);
    hide(ghost);
    particles.forEach(q=>hide(q.m));
    if(petalGroup)hide(petalGroup);
    // Ponds, cars and pillars are things the build had to work around, not
    // things anybody placed. The anchors stay: those are real boxes.
    fixedProps.forEach(q=>hide(q.g));

    // World-space extent of the solid, in whole cells.
    let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    cubes.forEach(q=>{
      const c=[q.i,q.j,q.k];
      for(let d=0;d<3;d++){if(c[d]<lo[d])lo[d]=c[d];if(c[d]>hi[d])hi[d]=c[d];}
    });
    const mid=cw((lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(lo[2]+hi[2])/2);
    // Half the diagonal of the box, which is the radius any view of it fits in.
    const span=Math.max(1,Math.hypot(hi[0]-lo[0]+1,hi[1]-lo[1]+1,hi[2]-lo[2]+1)/2);

    const a=canvas.width/canvas.height;
    const H=span*1.12;
    camera.left=-H*a;camera.right=H*a;camera.top=H;camera.bottom=-H;
    camera.updateProjectionMatrix();
    const cp=Math.cos(PITCH),sp=Math.sin(PITCH),D=100;
    camera.position.set(mid.x+Math.sin(yaw)*cp*D,mid.y+sp*D,mid.z+Math.cos(yaw)*cp*D);
    camera.lookAt(mid);

    renderFrame();

    const w=canvas.width,h=canvas.height;
    const flat=mkCanvas(w,h);
    const fc=flat.getContext("2d");
    fc.drawImage(canvas,0,0);

    // Trim to the paint. Stepping four pixels at a time is plenty to find
    // an edge on something this size and keeps the scan off the main thread
    // budget; the box is then padded back out by the same step.
    const px=fc.getImageData(0,0,w,h).data;
    let x0=w,y0=h,x1=-1,y1=-1;
    for(let y=0;y<h;y+=4){
      for(let x=0;x<w;x+=4){
        if(px[(y*w+x)*4+3]>8){
          if(x<x0)x0=x;if(x>x1)x1=x;
          if(y<y0)y0=y;if(y>y1)y1=y;
        }
      }
    }
    if(x1<0)return null;
    const pad=10;
    x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);
    x1=Math.min(w-1,x1+pad);y1=Math.min(h-1,y1+pad);

    // Not `cw`: that is the cell-to-world helper this function calls above,
    // and a local of the same name shadows it for the whole body.
    const cropW=x1-x0+1,cropH=y1-y0+1;
    const out=mkCanvas(cropW,cropH);
    out.getContext("2d").drawImage(flat,x0,y0,cropW,cropH,0,0,cropW,cropH);
    return out;
  }catch(e){
    console.error("could not photograph the build",e);
    return null;
  }finally{
    hidden.forEach(o=>{o.visible=true;});
    camera.left=keep.left;camera.right=keep.right;
    camera.top=keep.top;camera.bottom=keep.bottom;
    camera.updateProjectionMatrix();
    camera.position.copy(keep.pos);
    camTarget.copy(keep.target);
    camera.lookAt(camTarget);
  }
}

const SHARE_W=640;

/** A rounded rectangle, because canvas still does not have one everywhere. */
function roundRect(c,x,y,w,h,r){
  c.beginPath();
  c.moveTo(x+r,y);
  c.arcTo(x+w,y,x+w,y+h,r);
  c.arcTo(x+w,y+h,x,y+h,r);
  c.arcTo(x,y+h,x,y,r);
  c.arcTo(x,y,x+w,y,r);
  c.closePath();
}

/** Canvas has no letter-spacing, so wide type is set a glyph at a time. */
function spacedText(c,text,cx,y,gap){
  const chars=[...text];
  let w=0;
  chars.forEach(ch=>{w+=c.measureText(ch).width+gap;});
  w-=gap;
  let x=cx-w/2;
  const was=c.textAlign;
  c.textAlign="left";
  chars.forEach(ch=>{c.fillText(ch,x,y);x+=c.measureText(ch).width+gap;});
  c.textAlign=was;
}

/**
 * The picture that gets posted.
 *
 * Not the scorecard panel flattened — that panel has to carry everything the
 * player might want, and a thing people scroll past has to carry one idea.
 * So: the sky the sketch was set under, the build standing in the middle of
 * it, the number, and almost nothing else.
 */
function shareCardPng(r,cells,n){
  if(!cells||!cells.length||!n)return null;
  const S=2; // drawn at twice the size, for a crisp picture on a phone
  const W=SHARE_W*S;
  const pad=38*S;
  const u=TH.ui;

  // The portrait, scaled to its box but never blown up past its own pixels.
  const iso=lastShot||(()=>{
    const c=mkCanvas(8,8);
    paintIso(c,cells,n,Math.round(Math.max(13,92/n))*S);
    return c;
  })();
  const boxW=W-pad*2,boxH=290*S;
  const fit=Math.min(boxW/iso.width,boxH/iso.height,1.3);
  const isoW=Math.round(iso.width*fit),isoH=Math.round(iso.height*fit);

  // A card people scroll past wants to be close to square, so the vertical
  // rhythm is set tight and the picture is what gets the room.
  const topH=66*S;                 // wordmark
  const gapA=10*S;                 // wordmark to build
  const gapB=28*S;                 // build to number
  const numH=56*S;
  const pillH=36*S;
  const statH=38*S;
  const footH=42*S;                // footer baseline plus the bottom edge
  const H=topH+gapA+isoH+gapB+numH+pillH+statH+footH;

  const cv=mkCanvas(W,H);
  const c=cv.getContext("2d");
  const face=(w,px)=>w+" "+Math.round(px*S)+"px 'Zen Kaku', system-ui, sans-serif";
  const mid=W/2;

  /* ---- the sky this sketch is set under ---- */
  const sky=c.createLinearGradient(0,0,0,H);
  sky.addColorStop(0,u.sky1);
  sky.addColorStop(0.55,u.sky2);
  sky.addColorStop(1,u.sky3);
  c.fillStyle=sky;c.fillRect(0,0,W,H);

  // A soft light behind the build, so the eye lands there first.
  const glow=c.createRadialGradient(mid,topH+isoH*0.55,10,mid,topH+isoH*0.55,W*0.62);
  glow.addColorStop(0,"rgba(255,255,255,.42)");
  glow.addColorStop(1,"rgba(255,255,255,0)");
  c.fillStyle=glow;c.fillRect(0,0,W,H);

  /* ---- the wordmark ---- */
  c.textAlign="center";
  c.textBaseline="alphabetic";
  c.fillStyle=u.ink;
  c.globalAlpha=0.5;
  c.font=face(900,12);
  spacedText(c,"SHADOW QUAY",mid,52*S,5*S);
  c.globalAlpha=1;

  /* ---- the build ---- */
  let y=topH+gapA;
  c.save();
  c.shadowColor="rgba(0,0,0,.22)";
  c.shadowBlur=26*S;
  c.shadowOffsetY=10*S;
  c.drawImage(iso,mid-isoW/2,y,isoW,isoH);
  c.restore();
  y+=isoH+gapB;

  /* ---- the number ---- */
  c.fillStyle=u.ink;
  c.font=face(900,50);
  c.fillText(plural(r.boxes,"box"),mid,y+numH*0.72);
  y+=numH;

  /* ---- the verdict, as a pill ---- */
  const label=(r.gradeLabel||"Shadows aligned").toUpperCase();
  const tone=r.grade==="masterwork"?u.good:r.grade==="par"?u.accent:u.paper;
  c.font=face(900,12);
  const pw=[...label].reduce((a,ch)=>a+c.measureText(ch).width+4.5*S,0)-4.5*S+34*S;
  c.fillStyle=tone;
  roundRect(c,mid-pw/2,y,pw,26*S,13*S);
  c.fill();
  c.strokeStyle=u.ink;c.lineWidth=2.5*S;c.stroke();
  c.fillStyle=u.ink;
  spacedText(c,label,mid,y+17.5*S,4.5*S);
  y+=pillH;

  /* ---- one line of numbers, and nothing more ---- */
  const bits=[fmtTime(r.seconds),"par "+r.par];
  if(r.hints)bits.push(plural(r.hints,"hint"));
  c.fillStyle=u.ink;
  c.globalAlpha=0.72;
  c.font=face(700,16);
  c.fillText(bits.join("   ·   "),mid,y+20*S);
  c.globalAlpha=1;
  y+=statH;

  /* ---- what it was ---- */
  c.fillStyle=u.ink;
  c.globalAlpha=0.5;
  c.font=face(700,13);
  c.fillText(r.footer||"",mid,y+14*S);
  c.globalAlpha=1;

  // The finished card is opaque and mostly photograph, so it travels as a
  // JPEG: a PNG of this comes out several times larger than a request body
  // ought to be, for no visible gain.
  return cv.toDataURL("image/jpeg",0.92);
}

/** Put that portrait into the result panel. */
function drawBuildCard(cells,n){
  const box=$("wCard");
  if(!cells||!cells.length||!n){box.style.display="none";return;}
  box.style.display="";

  // The photograph if the build is still standing, the drawing if not.
  const cv=lastShot||(()=>{
    const c=mkCanvas(8,8);
    paintIso(c,cells,n,Math.round(Math.max(14,96/n))*2);
    return c;
  })();

  const storeys=cells.reduce((a,c)=>Math.max(a,c[1]+1),0);
  box.innerHTML=
    '<div class="wcHead">What I built</div>'+
    '<img class="wcIso" alt="An isometric view of the solid I stacked" src="'+cv.toDataURL("image/png")+'">'+
    '<div class="wcKey">'+n+'×'+n+' deck · '+plural(storeys,"storey")+' tall</div>';
}

/* ---------- the start card -------------------------------------------- */

function showStart(){
  const me=state.me||{},com=state.community||{};
  const done=me.result;

  const rows=[];
  if(puzzle)rows.push(["Par",String(puzzle.par)]);
  if(me.streak)rows.push(["Streak",String(me.streak)+(me.streak===1?" day":" days")]);
  else if(me.bestStreak)rows.push(["Best streak",String(me.bestStreak)]);
  if(com.solvers)rows.push(["Solved today",String(com.solvers)]);
  $("sStats").innerHTML=rows.map(q=>'<div><b>'+q[1]+'</b><small>'+q[0]+'</small></div>').join("");

  $("sHow").textContent=done
    ?"You finished this one in "+plural(done.boxes,"box")+". Build it again if you think you can go leaner."
    :"";
  $("sHow").style.display=done?"":"none";

  // Par only ever reads as a rule until it is put as a question — and on a
  // challenge the number that matters is the one somebody else already hit.
  const ch2=state.challenge;
  // On a challenge the target is whichever is harder: par, or one under the
  // number somebody has already posted.
  const aim=ch2?Math.max(1,Math.min(puzzle?puzzle.par:1,ch2.boxes-1)):(puzzle?puzzle.par:0);
  $("sPar").innerHTML=!puzzle?"":
    "Can you recreate the object in <b>"+plural(aim,"block")+"</b> or fewer?";

  $("bPlay").textContent=done?"BUILD IT LEANER":"BEGIN";
  $("bMake").style.display=state.canBuild?"":"none";
  $("start").classList.add("show");
}

/* ---------- the hub ---------------------------------------------------
   The pinned post carries no sketch. It asks the server what today is and
   what people have been building, so one post stays right every morning
   without anybody re-posting it.
   ---------------------------------------------------------------------- */

/**
 * A photograph of a sketch, taken in the running game.
 *
 * There is no second renderer and no offscreen scene, so the only honest
 * way to picture a level is to put it on the quay, read the canvas, and put
 * the quay back. On the front door that costs nothing: nothing is being
 * played, so the world is free to be borrowed.
 *
 * What it photographs is the quay as anybody opening that post would first
 * see it — two lit walls and the deck, the silhouettes the light wants, the props, and
 * an empty deck. Never the solved solid, which is the one thing the game
 * exists to withhold.
 */
function sceneCrop(w,h){
  const cv=mkCanvas(w,h);
  const c=cv.getContext("2d");
  if(!c)return cv;
  // The sky lives on the page, not in the canvas, so it is painted first or
  // the picture comes back with a transparent top half.
  const g=c.createLinearGradient(0,0,0,h);
  g.addColorStop(0,TH.ui.sky1);g.addColorStop(0.5,TH.ui.sky2);g.addColorStop(1,TH.ui.sky3);
  c.fillStyle=g;c.fillRect(0,0,w,h);

  // Cover-crop: take the widest band of the canvas that matches the frame,
  // biased a little above centre, which is where the quay actually sits.
  const sAR=canvas.width/canvas.height,dAR=w/h;
  let sw,sh;
  if(sAR>dAR){sh=canvas.height;sw=sh*dAR;}else{sw=canvas.width;sh=sw/dAR;}
  const sx=(canvas.width-sw)/2;
  const sy=Math.max(0,Math.min(canvas.height-sh,(canvas.height-sh)*0.42));
  c.imageSmoothingEnabled=true;c.imageSmoothingQuality="high";
  try{c.drawImage(canvas,sx,sy,sw,sh,0,0,w,h);}catch(e){/* a blank frame is survivable */}
  return cv;
}

/**
 * Wait until the quay has actually been drawn again.
 *
 * Rendering a frame by hand and reading the canvas in the same breath comes
 * back empty: what ends up on the canvas is the loop's frame, not ours. So a
 * photograph waits for the loop to come round — twice, because the first
 * frame after a level is swapped in is the one that builds it.
 */
/**
 * Does this picture show anything but open water?
 *
 * The sky is a vertical gradient, so every row of empty sea is one flat
 * colour all the way across. Anything standing on the water breaks that row.
 * It is a cheap, exact test for the one failure that matters here: a
 * photograph taken before the quay was on screen.
 */
function hasScene(cv){
  try{
    const g=cv.getContext("2d");
    if(!g)return true;
    const w=Math.min(48,cv.width),h=Math.min(48,cv.height);
    if(w<2||h<1)return true;
    const d=g.getImageData(Math.floor((cv.width-w)/2),Math.floor((cv.height-h)/2),w,h).data;
    for(let r=0;r<h;r++){
      const o=r*w*4;
      for(let c=1;c<w;c++){
        const q=o+c*4;
        if(Math.abs(d[q]-d[o])>6||Math.abs(d[q+1]-d[o+1])>6||Math.abs(d[q+2]-d[o+2])>6)return true;
      }
    }
    return false;
  }catch(e){
    // A canvas that cannot be read is not evidence of an empty one.
    return true;
  }
}

const wait=ms=>new Promise(r=>setTimeout(r,ms));

/**
 * Photograph the quay as it stands, into the headline slot.
 *
 * Only ever the sketch already loaded — today's. Putting other people's
 * sketches on the quay one after another to photograph them costs a scenery
 * rebuild, a shadow map and the surface textures each time, and on a weaker
 * device that is enough to lose the WebGL context outright. Their pictures
 * are taken once, by the person who built them, and stored with the sketch.
 *
 * How long the first frame takes is the device's business, so rather than
 * guess at a delay this looks at what it got and asks again if it came back
 * as open water.
 */
async function hangCurrent(el){
  if(!el)return;
  const box=el.getBoundingClientRect();
  const q=Math.min(2,Math.max(1,window.devicePixelRatio||1));
  const w=Math.round(Math.max(60,Math.round(box.width||240))*q);
  const h=Math.round(Math.max(40,Math.round(box.height||140))*q);
  let cv=null;
  for(let tries=0;tries<12;tries++){
    // Finish the arrival before each attempt, so what is photographed is
    // the quay standing with both its walls rather than the water it was
    // still rising out of.
    settleScene();
    await wait(110);
    cv=sceneCrop(w,h);
    if(hasScene(cv))break;
  }
  if(!cv)return;
  cv.style.width="100%";cv.style.height="100%";cv.style.display="block";
  el.replaceChildren(cv);
}

/* ---------- browse ----------------------------------------------------
   Everything the community has carved, as a wall of pictures. Each one is
   the photograph taken on that sketch's own quay, so the list shows the
   shadows you would be matching rather than a row of names.
   ---------------------------------------------------------------------- */

async function showBrowse(){
  const wrap=$("browse");
  const list=$("browseList");
  $("browseCount").textContent="Looking…";
  list.replaceChildren();
  wrap.classList.add("show");

  const data=await api("/api/browse",null);
  const all=(data&&data.sketches)||[];
  $("browseCount").textContent=all.length
    ?plural(data.total||all.length,"sketch")
    :"Nothing carved yet";

  if(!all.length){
    const e=document.createElement("div");
    e.className="empty";
    e.textContent="Nobody has carved a sketch yet. Yours would be the first.";
    list.replaceChildren(e);
    return;
  }

  list.replaceChildren(...all.map(sk=>{
    const card=document.createElement("button");
    card.type="button";
    card.className="bCard"+(sk.mine?" here":"");

    const pic=document.createElement("div");
    pic.className="pic";
    if(sk.shot){
      const img=document.createElement("img");
      img.src=sk.shot;img.alt="";img.loading="lazy";img.decoding="async";
      // A picture that will not load leaves the plain frame, not a broken one.
      img.onerror=()=>{img.remove();pic.classList.add("none");pic.textContent="no picture yet";};
      pic.append(img);
    }else{
      pic.classList.add("none");
      pic.textContent="no picture yet";
    }

    const cap=document.createElement("div");
    cap.className="cap";
    const name=document.createElement("b");
    name.textContent=sk.title||"A hand-made sketch";
    const who=document.createElement("small");
    who.textContent=sk.by?"by u/"+sk.by:"anonymous";
    const nums=document.createElement("div");
    nums.className="nums";
    nums.textContent=(sk.par?"par "+sk.par+" · ":"")+plural(sk.plays||0,"play");
    cap.append(name,who,nums);

    card.append(pic,cap);
    // The sketch you are already standing in is marked, not a dead link.
    card.onclick=()=>{if(sk.mine)closeBrowse();else navigateTo(sk.url);};
    return card;
  }));
}

function closeBrowse(){$("browse").classList.remove("show");}
$("bBrowseClose").onclick=closeBrowse;

/** One of the little outlined facts under a card's heading. */
const hubChip=t=>{const e=document.createElement("span");e.className="hubChip";e.textContent=t;return e;};

/** Put the hub away and give the play chrome back. */
function closeHub(){
  $("hub").classList.remove("show");
  document.body.classList.remove("hub-open");
}

/** Draw the front door and wire it up. */
async function showHub(){
  document.body.classList.add("hub-open");
  $("hub").classList.add("show");

  const data=await api("/api/hub",null);
  if(!data){
    $("hubName").textContent="The harbour office is not answering";
    $("hubChips").replaceChildren();
    $("hubPicksList").replaceChildren(Object.assign(document.createElement("li"),
      {className:"empty",textContent:"Try again in a moment."}));
    return;
  }

  const t=data.today||{};
  $("hubKicker").textContent="today’s challenge"+(t.date?" · "+t.date:"");
  $("hubName").textContent=t.name||"Today’s sketch";

  const chips=[];
  if(t.puzzle&&t.puzzle.par)chips.push(hubChip("par "+t.puzzle.par));
  if(t.solvers)chips.push(hubChip(plural(t.solvers,"solve")));
  if(t.solvers&&t.parOrBetter)chips.push(hubChip(Math.round(t.parOrBetter/t.solvers*100)+"% at par"));
  $("hubChips").replaceChildren(...chips);

  /*
   * The day's post is the right place to play, because that is where the
   * day's scores and everybody else's builds live. Before the cron has put
   * it up there is nowhere to send anybody, so the hub plays it in place
   * instead of showing a button that goes nowhere.
   */
  $("bHubPlay").textContent=t.url?"LET’S BUILD":"BUILD IT HERE";
  $("bHubPlay").onclick=()=>{
    if(t.url){navigateTo(t.url);return;}
    closeHub();
    showStart();
  };

  const list=$("hubPicksList");
  const picks=data.picks||[];
  if(!picks.length){
    list.replaceChildren(Object.assign(document.createElement("li"),
      {className:"empty",textContent:"Nothing carved yet — build the first one."}));
  }else{
    list.replaceChildren(...picks.map(pk=>{
      const li=document.createElement("li");
      const b=document.createElement("button");
      b.type="button";
      b.onclick=()=>navigateTo(pk.url);

      // The picture the builder's own quay took when they published it.
      const shot=document.createElement("div");
      shot.className="hubMini";
      if(pk.shot){
        const img=document.createElement("img");
        img.src=pk.shot;
        img.alt="";
        img.loading="lazy";
        img.decoding="async";
        // A picture that will not load leaves the plain tile rather than a
        // broken one; the sketch is still perfectly playable without it.
        img.onerror=()=>img.remove();
        shot.append(img);
      }
      b.append(shot);

      const who=document.createElement("span");
      who.className="hubWho";
      const name=document.createElement("b");
      name.textContent=pk.title||"A hand-made sketch";
      const sub=document.createElement("small");
      sub.textContent=(pk.by?"u/"+pk.by:"anonymous")+" · "+plural(pk.plays||0,"play");
      who.append(name,sub);
      b.append(who);

      const par=pk.puzzle&&pk.puzzle.par;
      if(par){const e=document.createElement("span");e.className="hubPar";e.textContent="par "+par;b.append(e);}
      li.append(b);
      return li;
    }));
  }

  /*
   * Now the photographs. Every one of them borrows the quay, so they are
   * taken in one run and the day's own sketch is put back at the end —
   * whatever happens in between, the world is left as the hub found it.
   */
  // Today's sketch is already on the quay behind this card, so its picture
  // is simply the quay. Nothing is loaded, swapped or put back.
  hangCurrent($("hubShot")).catch((e)=>console.error("could not photograph the quay",e));

  $("bHubBrowse").onclick=(ev)=>{openFully(ev,"browse");showBrowse();};
  $("bHubRandom").onclick=async()=>{
    const r=await api("/api/random",{});
    if(r&&r.url)navigateTo(r.url);
    else if(data.subredditUrl)navigateTo(data.subredditUrl);
  };
  $("bHubCreate").onclick=()=>{
    if(!state.canBuild){toast("Open this from the community to build a sketch.");return;}
    drawMakePicks();
    closeHub();
    $("make").classList.add("show");
  };
  $("bHubHow").onclick=()=>{$("help").classList.add("show");};
}

$("bPlay").onclick=ev=>{openFully(ev,"play");beginPlay();};
function beginPlay(){
  $("start").classList.remove("show");
  audio.start();
  if(!locked&&!builder)startClock();
  if(!locked)toast("Fill the dark shadows, then press Submit.",5200);
  // The control crib is for the first half-minute; after that it is clutter.
  setTimeout(()=>$("ctl").classList.add("gone"),16000);
}
$("bHow").onclick=()=>{$("help").classList.add("show");};
$("bHowClose").onclick=()=>{$("help").classList.remove("show");};

/* ---------- boot ------------------------------------------------------- */

function bootFail(msg){
  $("bootMsg").textContent=msg;
  $("bootRetry").style.display="";
}
$("bootRetry").onclick=()=>{$("bootRetry").style.display="none";start();};

async function start(){
  $("boot").classList.add("show");
  $("bootMsg").textContent="Opening the harbour…";
  const data=await api("/api/init",null);
  if(!data||!data.puzzle){
    bootFail("Could not reach the harbour office. Check your connection and try again.");
    return;
  }
  state.me=data.me||{};
  state.community=data.community||{};
  state.isToday=data.isToday!==false;
  state.isPractice=!!data.isPractice;
  state.custom=data.custom||null;
  state.challenge=data.challenge||null;
  state.canBuild=data.canBuild!==false;
  // A hand-made sketch carries the scene its builder chose; the dailies are
  // always the harbour, so nobody has to pick a mood before they can play.
  state.theme=(state.custom&&THEMES[state.custom.theme])?state.custom.theme:"quay";
  setTheme(state.theme,true);
  nextDayAt=Date.now()+(data.msUntilNextDay||0);

  loadDaily(data.puzzle);
  $("boot").classList.remove("show");

  /*
   * The pinned post is a front door, not a sketch. It draws the hub and
   * stops there: no clock, and no scorecard, because whatever the player
   * did today they did on the day's own post and that is where it belongs.
   */
  const handoff=takeHandoff();
  if(handoff)armAudio();
  if(data.isHub){
    showHub();
    if(handoff&&handoff.intent==="browse")showBrowse();
    countdownTick();
    return;
  }

  // Every other post counts as opened, which is what ranks the hub's picks.
  api("/api/played",{});

  /*
   * A sketch the server posted has no picture of itself, because nothing was
   * rendering when it went up. This screen is rendering it right now, so it
   * sends one back — once, by the first person through the door, and with
   * the player's own blocks left out of shot the same way publishing does.
   */
  if(data.wantShot){
    (async()=>{
      try{
        /*
         * Not on a timer. The quay may not even have been built yet when
         * this runs, and a picture of the empty sea is worse than none at
         * all, so each attempt settles the scene, looks at what it got,
         * and only sends a photograph that has the quay in it.
         */
        for(let tries=0;tries<14;tries++){
          await wait(tries?150:500);
          settleScene();
          renderFrame();
          if(!hasScene(sceneCrop(96,64)))continue;
          const shot=publishShot();
          if(shot){api("/api/shot",{shot});return;}
        }
        console.warn("the quay never came up, so no picture was sent");
      }catch(e){
        console.error("could not send a picture of this sketch",e);
      }
    })();
  }

  // Someone who already finished today lands straight on their scorecard.
  const mine=state.me.result;
  if(mine){
    showClock(mine.seconds||0);
    lastBuild=mine.cells||null;
    // Put their solid back on the quay, so "Admire it" has something to admire.
    (mine.cells||[]).forEach(([i,j,k])=>addCube(i,j,k,false,true));
    locked=true;
    updateHUD();
    setSolvedChrome(true);
    showResult({boxes:mine.boxes,par:data.puzzle.par,seconds:mine.seconds||1,grade:mine.grade,cells:mine.cells});
    $("win").classList.add("show");
    $("bShare").disabled=false;
  }else{
    showStart();
    // Carry on with whatever the feed was asked to do, rather than making
    // the player ask a second time now the post has opened properly.
    if(handoff&&handoff.intent==="play")beginPlay();
    else if(handoff&&handoff.intent==="build"&&state.canBuild){
      if(handoff.draft)Object.assign(draft,handoff.draft);
      $("start").classList.remove("show");
      enterBuilder();
    }
  }
  countdownTick();
}

/* ---------- interface clicks ------------------------------------------- */

/**
 * One listener covers every button on the page, including the ones built
 * later. It runs on pointerdown so the click lands with the finger rather
 * than after it, and in the capture phase so nothing can swallow it.
 *
 * It deliberately does not start the audio. A Reddit feed keeps several
 * posts alive at once, and a post that has not been entered has no business
 * making a sound — so the harbour only wakes when somebody presses BEGIN.
 */
document.addEventListener("pointerdown",e=>{
  const b=e.target&&e.target.closest&&e.target.closest("button");
  if(!b||b.disabled)return;
  if(b.classList.contains("go"))audio.clickPrimary();
  else audio.click();
},true);

/* ---------- staying out of the feed's way -----------------------------
   Scrolling past an open post does not hide its document, so the usual
   visibility event never fires and two quays end up playing at once. The
   fix is to listen for everything that means "this is no longer the thing
   you are looking at" and let any one of them put the harbour to sleep.
   ---------------------------------------------------------------------- */
let onScreen=true,hasFocus=true;
const settleAudio=()=>audio.setAwake(onScreen&&hasFocus&&!document.hidden);

window.addEventListener("blur",()=>{hasFocus=false;settleAudio();});
window.addEventListener("focus",()=>{hasFocus=true;settleAudio();});
window.addEventListener("pagehide",()=>{onScreen=false;settleAudio();});
document.addEventListener("visibilitychange",settleAudio);

if(typeof IntersectionObserver!=="undefined"){
  // The canvas scrolling out of the feed is the signal the events miss.
  new IntersectionObserver(entries=>{
    entries.forEach(q=>{onScreen=q.isIntersecting;});
    settleAudio();
  },{threshold:0.12}).observe(canvas);
}

/**
 * Open the post properly rather than playing it in the middle of a feed.
 * Devvit calls this expanded mode; it needs the real gesture that asked for
 * it, and it does nothing at all outside a Devvit post, which is exactly
 * what the local harness wants.
 */
function openFully(ev,intent){
  try{
    if(!ev||!ev.isTrusted||getWebViewMode()!=="inline")return;
    /*
     * The expanded post is a fresh page that remembers nothing, so leave it
     * a note saying what was pressed. It reads the note once and carries on.
     */
    try{
      localStorage.setItem(HANDOFF,JSON.stringify({intent,draft,post:postKey(),t:Date.now()}));
    }catch(e){/* storage refused: the player just presses it again */}
    requestExpandedMode(ev,"default");
  }catch(e){/* not inside a Devvit post */}
}

const HANDOFF="sq-handoff";
const postKey=()=>{try{return (context&&context.postId)||"";}catch(e){return "";}};

/** The note openFully left, if this page is the post it was left for. */
function takeHandoff(){
  try{
    if(getWebViewMode()!=="expanded")return null;
    const raw=localStorage.getItem(HANDOFF);
    localStorage.removeItem(HANDOFF);
    const h=raw&&JSON.parse(raw);
    if(!h||Date.now()-h.t>30000||h.post!==postKey())return null;
    return h;
  }catch(e){return null;}
}

/** No gesture came with the handoff, so the harbour wakes on the first touch. */
function armAudio(){
  document.addEventListener("pointerdown",()=>audio.start(),{once:true,capture:true});
}

yaw=DEF_YAW;yawT=DEF_YAW;
builderChrome(false);
requestAnimationFrame(loop);
start();

/* ---------- a handle for automated play-throughs ---------------------- */

/**
 * Fill every cell that all three silhouettes allow. This is the beginner
 * strategy, and it always finishes the puzzle — which is exactly why the
 * score is boxes used rather than whether you got there.
 */
function autoSolve(){
  if(!puzzle)return {error:"no puzzle"};
  let placed=0,grew=true;
  while(grew){
    grew=false;
    for(let j=0;j<N;j++)for(let i=0;i<N;i++)for(let k=0;k<N;k++){
      if(placeProblem({i,j,k})!=="")continue;
      if(!SURFACES.every(s=>target[s][surfIdx(s,i,j,k,N)]))continue;
      if(addCube(i,j,k,true)){placed++;grew=true;}
    }
  }
  onChange();
  return {placed,par:puzzle.par,matched:checkWin()};
}

window.__sq={
  get puzzle(){return puzzle;},
  get zoom(){return zoom;},
  get boxes(){return [...cubes.values()].filter(c=>!c.locked).length;},
  get locked(){return locked;},
  cells:()=>[...cubes.values()].map(c=>[c.i,c.j,c.k]),
  stats,autoSolve,submit,hint,turn,audio,
  /** For the harness: the deck's painted plan, to check the third surface. */
  deck:()=>deckSurface?deckSurface.cv.toDataURL():null,
  /** For the harness: place a block without going through the pointer. */
  place:(i,j,k)=>{const ok=addCube(i,j,k,true);if(ok)onChange();return ok;},
  get builder(){return builder;},
  get yaw(){return yaw;},
  get mode(){return mode;},
  setYaw:y=>{yaw=y;yawT=y;},
  theme:id=>id?setTheme(id):TH.id,
  clock:()=>({time,loadTime,since:+(time-loadTime).toFixed(2),fixed:fixedProps.length}),
  /** For the harness: a listing photograph, taken this instant. */
  shot:()=>publishShot(),
  /** For the harness: how far up each wall is, 0 flat under, 1 standing. */
  wallOp:()=>Object.fromEntries(Object.keys(walls).map(k=>[k,+(walls[k].userData.op||0).toFixed(3)])),
};

})();
