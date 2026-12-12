const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const dir=require('node:fs').mkdtempSync(path.join(os.tmpdir(),'daydrift-qa-'));
console.log('Isolated QA directory:',dir);
const chrome=spawn(process.env.CHROME_BIN || 'google-chrome',['--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--remote-debugging-port=0','--user-data-dir='+dir+'/profile'],{stdio:['ignore','ignore','ignore']});
let id=0, buffer='', sessionId;
const pending=new Map(), errors=[], network=[];
let ws;
function receive(chunk){
  buffer+=chunk+'\0';
  for(let end;(end=buffer.indexOf('\0'))>=0;){
    const data=JSON.parse(buffer.slice(0,end));
    buffer=buffer.slice(end+1);
    if(data.id){
      const [resolve,reject]=pending.get(data.id);
      pending.delete(data.id);
      data.error?reject(Error(JSON.stringify(data.error))):resolve(data.result);
    }
    if(data.method==='Runtime.exceptionThrown') errors.push(data.params.exceptionDetails);
    if(data.method==='Network.requestWillBeSent' && /^https?:/.test(data.params.request.url)) network.push(data.params.request.url);
  }
}
function call(method,params={},session=sessionId){
  return new Promise((resolve,reject)=>{
    pending.set(++id,[resolve,reject]);
    ws.send(JSON.stringify({id,method,params,sessionId:session??undefined}));
  });
}
async function run(expression){
  const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function wait(condition){
  for(let attempt=0;attempt<120;attempt++){
    if(await run(condition)) return;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error('Timed out: '+condition);
}
const click=selector=>run('document.querySelector('+JSON.stringify(selector)+').click()');
const fileURL=pathToFileURL(path.resolve(__dirname,'index.html')).href;
async function navigate(url){
  await call('Page.navigate',{url});
  await wait('location.href === '+JSON.stringify(url)+' && !!document.querySelector("#new") && !document.querySelector("#new").disabled');
}
async function setFile(selector,file){
  const {root}=await call('DOM.getDocument');
  const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector});
  await call('DOM.setFileInputFiles',{nodeId,files:[file]});
}
async function width(size){
  await call('Emulation.setDeviceMetricsOverride',{width:size,height:820,deviceScaleFactor:1,mobile:true});
}
async function fit(){
  assert.equal(await run('document.documentElement.scrollWidth === innerWidth && [...document.querySelectorAll("dialog[open]")].every(el => el.scrollWidth <= el.clientWidth)'),true);
}
async function snap(name){
  const {data}=await call('Page.captureScreenshot',{format:'png'});
  await fs.writeFile(dir+'/'+name+'.png',Buffer.from(data,'base64'));
}
async function main(){
  let data;
  for(let i=0;i<100&&!data;i++){try{data=await fs.readFile(dir+'/profile/DevToolsActivePort','utf8')}catch{};if(!data)await new Promise(r=>setTimeout(r,60))}
  if(!data) throw Error('Chrome did not launch');
  const [port,entry]=data.trim().split('\n');
  ws=new WebSocket('ws://127.0.0.1:'+port+entry);
  ws.addEventListener('message',e=>receive(e.data));
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});

  const {targetId}=await call('Target.createTarget',{url:'about:blank'});
  ({sessionId}=await call('Target.attachToTarget',{targetId,flatten:true}));
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Network.enable');
  await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir},undefined);
  await width(390);
  await navigate(fileURL);
  await fit();
  const value = (selector,text) => run(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(text)};
    input.dispatchEvent(new Event('input'));
  })()`);
  const back = () => run('window.onDaydriftBack()');
  const tab = name => click('[data-tab='+name+']');
  const dial = name => wait('document.getElementById('+JSON.stringify(name)+').open');
  const text = selector => run('document.querySelector('+JSON.stringify(selector)+').textContent');
  const count = selector => run('document.querySelectorAll('+JSON.stringify(selector)+').length');
  const legacyId = 'a'.repeat(32);
  assert.equal(await back(),false);
  assert.equal(await count('.card'),0);
  await click('#samples');
  assert.equal(await count('.card'),4);
  assert.equal(await count('.card canvas'),3);
  await click('.card');
  await dial('detail');
  assert.equal(await run('document.querySelector("#detail-actions").hidden'),true);
  assert.equal(await back(),true);
  assert.equal(await back(),true);
  assert.equal(await count('.card'),0);

  await width(320);
  await click('#new');
  await dial('editor');
  await fit();
  await value('#title','周末的风');
  await value('#words','树影落在路上。');
  await value('#place','东湖');
  await value('#tags','散步，春天');
  const photo = dir+'/picture.png';
  const png = await run(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1800;
    canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#aacdca';
    ctx.fillRect(0,0,1800,1200);
    return canvas.toDataURL().split(',')[1];
  })()`);
  await fs.writeFile(photo,Buffer.from(png,'base64'));
  await setFile('#photo',photo);
  await wait('!document.querySelector("#photo-preview").hidden');
  assert.equal(await run('document.querySelector("#photo-preview").naturalWidth'),1600);
  await click('#save');
  await dial('detail');
  assert.equal(await text('#detail-title'),'周末的风');
  await click('#edit');
  await value('#words','沿湖走了一段。');
  await click('#save');
  await wait('document.querySelector("#detail-words").textContent === "沿湖走了一段。"');
  await back();
  await tab('search');
  for (const keyword of ['周末','沿湖','东湖','春天']) {
    await value('#query',keyword);
    assert.equal(await count('.card'),1);
  }
  await value('#query','无匹配');
  assert.equal(await count('.card'),0);
  await fit();

  await tab('collections');
  for (const name of ['步行','周末']) {
    await run(`[...document.querySelectorAll('main button')].find(button => button.textContent === '新建合集').click()`);
    await value('#collection-name',name);
    await click('#name-form button');
    await wait('document.querySelector("main h1").textContent === '+JSON.stringify(name));
    await back();
  }
  await tab('album');
  await click('.card');
  await click('#membership');
  await dial('picker');
  await run('[...document.querySelectorAll("#options input")].forEach(input => input.click())');
  await click('#save-picker');
  await wait('!document.querySelector("#picker").open');
  await back();
  await tab('collections');
  assert.deepEqual(await run('[...document.querySelectorAll(".card .meta")].map(el => el.textContent)'),['1 条','1 条']);
  await click('.card');
  await run(`[...document.querySelectorAll('main button')].find(button => button.textContent === '重命名').click()`);
  await value('#collection-name','沿河散步');
  await click('#name-form button');
  await wait('document.querySelector("main h1").textContent === "沿河散步"');
  await run(`[...document.querySelectorAll('main button')].find(button => button.textContent === '管理收录').click()`);
  await click('#options input');
  await click('#save-picker');
  await wait('!document.querySelector("#picker").open');
  assert.equal(await count('.card'),0);
  await back();

  await tab('profile');
  assert.equal(await count('.heatmap button'),98);
  assert.deepEqual(await run('[...document.querySelectorAll(".stats strong")].map(el => el.textContent)'),['1','1']);
  assert.match(await text('#day-count'),/1 条记录/);
  await fit();
  await click('#open-backup');
  await run('window.DaydriftAndroid = {saveBackup(text) { window.exported = JSON.parse(text); }}');
  await click('#export');
  await wait('!!window.exported');
  const exported = await run('window.exported');
  assert.equal(exported.version,1);
  assert.equal(exported.entries[0].tags.length,2);
  assert.equal(exported.collections.length,2);
  assert.deepEqual(exported.collections.map(group => group.members.length).sort(),[0,1]);
  assert.equal(await run('document.querySelector("#export").disabled'),true);
  await run('window.onDaydriftBackupResult("success"); delete window.DaydriftAndroid');
  assert.match(await text('#backup-status'),/备份已保存/);
  await click('#export');
  await wait('document.querySelector("#backup-status").textContent.includes("浏览器下载")');
  const download = dir+'/'+await run('document.querySelector(".heatmap [aria-pressed=true]").dataset.date').then(date => 'Daydrift-'+date+'.json');
  for (let attempt=0; attempt<100; attempt++) {
    try { await fs.access(download); break; }
    catch { await new Promise(resolve => setTimeout(resolve,30)); }
  }
  assert.deepEqual(JSON.parse(await fs.readFile(download,'utf8')),exported);

  const legacy = {format:'Daydrift',version:1,entries:[
    {id:legacyId,date:exported.entries[0].date,place:'旧地点',text:'旧备份记录',photo:''}
  ]};
  const importFile = async (name,data,expected) => {
    const file = dir+'/'+name+'.json';
    await fs.writeFile(file,JSON.stringify(data));
    await setFile('#restore',file);
    await wait('document.querySelector("#backup-status").textContent.includes('+JSON.stringify(expected)+')');
  };
  await importFile('legacy',legacy,'已添加 1');
  await importFile('duplicate',exported,'已添加 0');
  const conflict = structuredClone(exported);
  conflict.entries[0].text = '另一版本';
  await importFile('conflict',conflict,'另存 1');
  await importFile('repeat-conflict',conflict,'已添加 0');
  const invalid = structuredClone(exported);
  invalid.collections[0].members = ['c'.repeat(32)];
  await importFile('invalid',invalid,'无效合集');
  await fs.writeFile(dir+'/oversize.json','');
  await fs.truncate(dir+'/oversize.json',49*1024*1024);
  await setFile('#restore',dir+'/oversize.json');
  await wait('document.querySelector("#backup-status").textContent.includes("容量上限")');

  await navigate(fileURL);
  await tab('profile');
  assert.match(await text('#day-count'),/3 条记录/);
  assert.deepEqual(await run('[...document.querySelectorAll(".stats strong")].map(el => el.textContent)'),['3','2']);
  await tab('album');
  await click('#wander');
  const round = new Set();
  for (let index=0; index<3; index++) {
    round.add(await text('#detail-words'));
    await click('#again');
  }
  assert.equal(round.size,3);
  assert.match(await text('#detail-status'),/已经翻完/);
  await back();
  await click('.card');
  await click('#delete-entry');
  await dial('confirm');
  assert.match(await text('#confirm-copy'),/原图会保留/);
  await back();
  assert.equal(await run('document.querySelector("#detail").open'),true);
  await click('#delete-entry');
  await click('#confirm-delete');
  await wait('document.querySelectorAll(".card").length === 2');
  assert.equal(Buffer.from(await fs.readFile(photo)).toString('base64'),png);

  await tab('collections');
  await click('.card');
  await run(`[...document.querySelectorAll('main button')].find(button => button.textContent === '删除合集').click()`);
  await click('#confirm-delete');
  await wait('document.querySelectorAll(".card").length === 1');
  await tab('album');
  assert.equal(await count('.card'),2);
  await width(390);
  await fit();

  // Fresh round trip of the browser download, including photos and membership.
  await call('Runtime.evaluate',{expression:'db.close()'});
  await run('new Promise((resolve,reject)=>{const request=indexedDB.deleteDatabase("daydrift-v01");request.onsuccess=resolve;request.onerror=reject;}).then(()=>true)');
  await navigate(fileURL);
  await tab('profile');
  await click('#open-backup');
  await setFile('#restore',download);
  await wait('document.querySelector("#backup-status").textContent.includes("已添加 1")');
  await run('window.DaydriftAndroid = {saveBackup(text) { window.restored = JSON.parse(text); }}');
  await click('#export');
  await wait('!!window.restored');
  assert.deepEqual(await run('window.restored'),exported);
  await run('window.onDaydriftBackupResult("success")');
  await back();
  await snap('profile-390');
  await tab('album');
  await snap('album-390');
  await click('.card');
  await snap('detail-390');
  assert.deepEqual(errors,[]);
  assert.deepEqual(network,[]);
  console.log('PASS: offline entry point, samples, CRUD, photo compression, search, collections, daily counts, shuffled round, both export paths, legacy/invalid/oversize/conflict imports, reload, fresh restore, Back, 320/390px layout.');
}
const timeout=setTimeout(()=>{chrome.kill();process.exit(1)},40000);
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{clearTimeout(timeout);ws?.close();chrome.kill();});
