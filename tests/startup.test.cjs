'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const source=fs.readFileSync(path.join(root,'app-v4.91.1.js'),'utf8');
const functions=source.slice(source.indexOf('function finishStartup(){'),source.indexOf('function showRecovery(e){'));
function setup({load,legacy=null,now=100,reduce=false}={}){
  const log=[];
  const screen={removed:false,remove(){this.removed=true;log.push('remove')},classList:{add(name){log.push(name)}},setAttribute(){},addEventListener(){}};
  const ctx={stateReady:false,state:null,lastGoodState:null,
    $:id=>id==='startupScreen'?screen:null,
    document:{body:{classList:{remove(name){log.push(name)}}}},
    performance:{now:()=>now},window:{matchMedia:()=>({matches:reduce}),localStorage:{getItem:k=>k==='legacy'?legacy:null,removeItem:k=>log.push('delete:'+k)}},
    setTimeout:fn=>log.push('timer'),vault:{load:load||(()=>Promise.resolve({records:[1]})),save:async()=>log.push('save')},
    security:{LEGACY_STORE:'legacy',LEGACY_PASSWORD_STORE:'password',validateState:s=>s,decryptLegacy:x=>x,parse:JSON.parse},
    normalizeState(){},emptyState:()=>({records:[]}),cloneState:s=>structuredClone(s),
    unlock(){log.push('render-home')},toast:t=>log.push('toast:'+t),showRecovery:e=>log.push('recovery:'+e.message)
  };
  vm.createContext(ctx);vm.runInContext(functions,ctx);
  return {ctx,log,screen};
}
test('initial HTML suppresses incomplete chrome before deferred scripts run',()=>{
  assert.match(html,/body\.app-starting > :not\(#startupScreen\)\{visibility:hidden!important\}/);
  assert.match(html,/body\.app-starting::before,body\.app-starting::after\{visibility:hidden!important\}/);
  assert.match(html,/<body class="app-starting">\s*<div id="startupScreen">/);
  assert.ok(html.indexOf('id="startupScreen"')<html.indexOf('class="appbar"'));
  assert.ok(!source.includes('保存データを確認しています…'));
});
test('fast startup stays covered until vault read and rendering finish, with no toast or rewrite',async()=>{
  let complete;const {ctx,log,screen}=setup({load:()=>new Promise(resolve=>{complete=resolve})});
  const task=ctx.startPasswordless();assert.deepEqual(log,[]);assert.equal(screen.removed,false);
  complete({records:[123]});await task;
  assert.deepEqual(log,['delete:password','render-home','app-starting','remove']);
  assert.deepEqual(ctx.state.records,[123]);assert.equal(ctx.stateReady,true);
});
test('initial setup commits before showing the home',async()=>{
  const {ctx,log}=setup({load:async()=>null});await ctx.startPasswordless();
  assert.deepEqual(log,['save','delete:password','render-home','app-starting','remove']);
});
test('slow startup reveals completed home before fade; reduced motion skips fade',async()=>{
  const a=setup({now:1500});await a.ctx.startPasswordless();
  assert.deepEqual(a.log,['delete:password','render-home','app-starting','startup-leaving','timer']);
  const b=setup({now:1500,reduce:true});await b.ctx.startPasswordless();
  assert.equal(b.screen.removed,true);
});
test('failed vault read leaves storage untouched and reveals recovery',async()=>{
  const {ctx,log,screen}=setup({load:async()=>{throw Error('failed')}});await ctx.startPasswordless();
  assert.deepEqual(log,['recovery:failed','app-starting','remove']);assert.equal(screen.removed,true);assert.equal(ctx.stateReady,false);
});
test('legacy data is saved before removal; migration confirmation remains',async()=>{
  const {ctx,log}=setup({load:async()=>null,legacy:'{"records":[3]}'});await ctx.startPasswordless();
  assert.deepEqual(log,['save','delete:legacy','delete:password','render-home','toast:保存データを安全な形式へ移行しました','app-starting','remove']);
});
test('script integrity and offline cache point to the new immutable app bundle',()=>{
  const crypto=require('node:crypto');
  const hash='sha384-'+crypto.createHash('sha384').update(source).digest('base64');
  assert.ok(html.includes("script-src '")&&html.includes(hash));
  assert.ok(html.includes('src="./app-v4.91.1.js" integrity="'+hash+'"'));
  const worker=fs.readFileSync(path.join(root,'service-worker.js'),'utf8');
  assert.ok(worker.includes("PREFIX + 'v4.91.1'")&&worker.includes("'app-v4.91.1.js'"));
});
