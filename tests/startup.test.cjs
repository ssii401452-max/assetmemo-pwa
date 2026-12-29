'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const source=fs.readFileSync(path.join(root,'app-v4.91.6.js'),'utf8');
const functions=source.slice(source.indexOf('function finishStartup(){'),source.indexOf('function showRecovery(e){'));
function setup({load,legacy=null,paused=false}={}){
  const log=[],frames=[],timers=[];let nextTimer=0;
  const screen={removed:false,remove(){this.removed=true;log.push('remove')}};
  const ctx={stateReady:false,state:null,lastGoodState:null,
    $:id=>id==='startupScreen'?screen:null,
    document:{querySelector:()=>null,documentElement:{classList:{remove(name){log.push('root:'+name)}}},body:{classList:{add(name){log.push(name)},remove(...names){log.push(...names)}}}},
    window:{history:{},requestAnimationFrame:cb=>{if(paused)frames.push(cb);else queueMicrotask(cb)},localStorage:{getItem:k=>k==='legacy'?legacy:null,removeItem:k=>log.push('delete:'+k)}},
    setTimeout:(fn,ms)=>{const id=++nextTimer;if(paused)timers.push({id,fn,ms});else if(ms!==1000)queueMicrotask(fn);return id},clearTimeout(){},vault:{load:load||(()=>Promise.resolve({records:[1]})),save:async()=>log.push('save')},
    security:{LEGACY_STORE:'legacy',LEGACY_PASSWORD_STORE:'password',validateState:s=>s,decryptLegacy:x=>x,parse:JSON.parse},
    normalizeState(){},emptyState:()=>({records:[]}),cloneState:s=>structuredClone(s),
    unlock(){log.push('render-home')},toast:t=>log.push('toast:'+t),showRecovery:e=>log.push('recovery:'+e.message)
  };
  vm.createContext(ctx);vm.runInContext(functions,ctx);
  return {ctx,log,screen,frames,timers};
}
const revealed=['startup-rendered','root:app-starting','startup-fading','remove','app-starting','startup-rendered','startup-fading','root:app-starting'];
test('first paint hides unfinished content, only white cover fades after home is ready',()=>{
  assert.match(html,/body\.app-starting:not\(\.startup-rendered\) > :not\(#startupScreen\)\{visibility:hidden!important\}/);
  assert.match(html,/<html lang="ja" class="app-starting">/);
  assert.match(html,/<body class="app-starting">\s*<div id="startupScreen">/);
  assert.ok(html.indexOf('id="startupScreen"')<html.indexOf('class="appbar"'));
  assert.ok(!source.includes('保存データを確認しています…'));
  assert.ok(!html.includes('読み込み中…'));
  assert.match(html,/startupRescue 0s linear 10s forwards/);
  assert.ok(!html.includes('startup-leaving'));
  assert.ok(!source.includes('startup-leaving'));
  assert.match(html,/opacity 240ms cubic-bezier/);
  assert.match(html,/background:#fff!important/);
});
test('fast startup stays covered until vault read and home paint are complete, with no toast or rewrite',async()=>{
  let complete;const {ctx,log,screen,frames,timers}=setup({load:()=>new Promise(resolve=>{complete=resolve}),paused:true});
  const task=ctx.startPasswordless();assert.deepEqual(log,[]);assert.equal(screen.removed,false);
  complete({records:[123]});await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(log,['delete:password','render-home','startup-rendered']);
  assert.equal(screen.removed,false);assert.equal(frames.length,1);
  frames.shift()();assert.equal(screen.removed,false);assert.equal(frames.length,1);
  frames.shift()();assert.equal(screen.removed,false);
  timers.find(t=>t.ms===220).fn();assert.equal(screen.removed,false);
  timers.find(t=>t.ms===270).fn();await task;
  assert.deepEqual(log,['delete:password','render-home',...revealed]);
  assert.deepEqual(ctx.state.records,[123]);assert.equal(ctx.stateReady,true);
});
test('initial setup commits before showing the home',async()=>{
  const {ctx,log}=setup({load:async()=>null});await ctx.startPasswordless();
  assert.deepEqual(log,['save','delete:password','render-home',...revealed]);
});
test('if iOS suspends animation frames, the cover is still removed exactly once',async()=>{
  const {ctx,log,screen,frames,timers}=setup({paused:true});const task=ctx.startPasswordless();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(screen.removed,false);
  timers.find(t=>t.ms===1000).fn();await task;frames.shift()();
  assert.equal(screen.removed,true);assert.deepEqual(log,['delete:password','render-home','startup-rendered','remove','app-starting','startup-rendered','startup-fading','root:app-starting']);
});
test('failed vault read leaves storage untouched and reveals recovery',async()=>{
  const {ctx,log,screen}=setup({load:async()=>{throw Error('failed')}});await ctx.startPasswordless();
  assert.deepEqual(log,['recovery:failed',...revealed]);assert.equal(screen.removed,true);assert.equal(ctx.stateReady,false);
});
test('legacy data is saved before removal; migration confirmation remains',async()=>{
  const {ctx,log}=setup({load:async()=>null,legacy:'{"records":[3]}'});await ctx.startPasswordless();
  assert.deepEqual(log,['save','delete:legacy','delete:password','render-home','toast:保存データを安全な形式へ移行しました',...revealed]);
});
test('script integrity and offline cache point to the new immutable app bundle',()=>{
  const crypto=require('node:crypto');
  const hash='sha384-'+crypto.createHash('sha384').update(source).digest('base64');
  assert.ok(html.includes("script-src '")&&html.includes(hash));
  assert.ok(html.includes('src="./app-v4.91.6.js" integrity="'+hash+'"'));
  const worker=fs.readFileSync(path.join(root,'service-worker.js'),'utf8');
  assert.ok(worker.includes("PREFIX + 'v4.91.6'")&&worker.includes("'app-v4.91.6.js'"));
});

test('iOS startup images match native screen dimensions and the solid first paint',()=>{
  const worker=fs.readFileSync(path.join(root,'service-worker.js'),'utf8');
  for(const [name,w,h,cw,ch,dpr,orientation] of [
    ['startup-iphone17-v494.png',1206,2622,402,874,3,'portrait'],
    ['startup-ipad12-v494.png',2048,2732,1024,1366,2,'portrait'],
    ['startup-ipad12-landscape-v494.png',2732,2048,1024,1366,2,'landscape']
  ]){
    assert.ok(html.includes(`rel="apple-touch-startup-image" href="./${name}" media="(device-width: ${cw}px) and (device-height: ${ch}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: ${orientation})"`));
    assert.ok(worker.includes("'"+name+"'"));
    const png=fs.readFileSync(path.join(root,name));
    assert.equal(png.readUInt32BE(16),w);assert.equal(png.readUInt32BE(20),h);
    const data=require('node:zlib').inflateSync(png.subarray(41,png.length-16));
    assert.equal(data.length,(w*3+1)*h);
    for(let y=0;y<h;y++){const offset=y*(w*3+1);assert.equal(data[offset],0);for(let x=offset+1;x<offset+1+w*3;x+=3){if (data[x]!==255||data[x+1]!==255||data[x+2]!==255) assert.fail('splash must be solid #ffffff');}}
  }
});
