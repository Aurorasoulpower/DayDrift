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
const fileURL=pathToFileURL(path.resolve(__dirname,'..','index.html')).href;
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
async function checkRefraction() {
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:320,deviceScaleFactor:1,mobile:true});
  await run(`(() => {
    const photo = document.querySelector('.card img');
    const dock = document.querySelector('#dock');
    window.scrollTo(0, Math.max(0, photo.getBoundingClientRect().bottom + scrollY - dock.getBoundingClientRect().bottom));
  })()`);
  await wait('document.querySelector("#dock").classList.contains("ready")');
  const pixels = `(() => {
    const lens = document.querySelector('#dock-lens');
    return [...lens.getContext('2d').getImageData(lens.width >> 1, 0, 1, lens.height).data];
  })()`;
  const before = await run(pixels);
  assert.ok(before.some((value, index) => index % 4 === 3 && value === 255));
  await run('window.scrollBy(0, 24)');
  await wait(pixels + '.join(",") !== ' + JSON.stringify(before.join(',')));
  await run('window.scrollTo(0, document.documentElement.scrollHeight)');
  await wait('!document.querySelector("#dock").classList.contains("ready")');
  assert.equal(await run(`[...document.querySelectorAll('.card')].at(-1).getBoundingClientRect().bottom
    <= document.querySelector('#dock').getBoundingClientRect().top`),true);
  await width(390);
  await run('window.scrollTo(0, 0)');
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
  assert.equal(await run('document.querySelector("#dock").classList.contains("ready")'),false);
  await click('#wander');
  assert.match(await run('document.querySelector("#status").textContent'),/还没有/);
  await click('#toggle-samples');
  assert.equal(await run('document.querySelectorAll(".card").length'),4);
  await fit();
  await snap('samples-390');
  await width(360);
  await fit();
  await snap('samples-360');
  const initial=await run('document.querySelector("#month-title").textContent');
  await click('#prev');
  assert.equal(await run('document.querySelectorAll(".card").length'),0);
  await click('#next');
  assert.equal(await run('document.querySelector("#month-title").textContent'),initial);
  const seen=new Set();
  await click('#wander');
  for(let i=0;i<4;i++){
    seen.add(await run('document.querySelector("#detail-title").textContent'));
    await fit();
    await click('#again');
  }
  assert.equal(seen.size,4);
  await click('#detail [data-close]');
  await click('#toggle-samples');
  await run('document.querySelector("#new").focus()');
  await click('#new');
  assert.equal(await run('document.activeElement === document.querySelector("#editor [data-close]")'),true);
  await fit();
  await snap('editor-360');
  await click('#save');
  assert.match(await run('document.querySelector("#form-error").textContent'),/请输入|输入文字/);
  const png=await run(`(() => {
    const c=document.createElement('canvas'); c.width=2200; c.height=1200;
    const context=c.getContext('2d');
    for(let y=0;y<1200;y+=45){
      context.fillStyle=['#204a3b','#c3aa76','#527bb0'][Math.floor(y/45)%3];
      context.fillRect(0,y,2200,45);
    }
    return c.toDataURL().split(',')[1];
  })()`);
  await fs.writeFile(dir+'/photo.png',Buffer.from(png,'base64'));
  await fs.writeFile(dir+'/bad.png','invalid image');
  await setFile('#photo',dir+'/bad.png');
  await wait('document.querySelector("#form-error").textContent.includes("无法读取")');
  await setFile('#photo',dir+'/photo.png');
  await wait('document.querySelector("#photo-preview").naturalWidth === 1600 && !document.querySelector("#save").disabled');
  await run('document.querySelector("#words").value="初稿"; document.querySelector("#place").value="河边"');
  await click('#save');
  await wait('document.querySelector("#detail").open');
  await click('#edit');
  assert.equal(await run('document.querySelector("#place").value'),'河边');
  await run('document.querySelector("#words").value="更新后的中文与照片\u2600"');
  await click('#save');
  await wait('document.querySelector("#detail").open && document.querySelector("#detail-text").textContent.includes("更新")');
  await click('#detail [data-close]');
  assert.equal(await run('document.activeElement.id'),'new');
  await click('#new');
  await run('document.querySelector("#date").value="2025-01-03"; document.querySelector("#words").value="<b>纯文字</b>"');
  await click('#save');
  await wait('document.querySelector("#detail").open');
  assert.equal(await run('document.querySelector("#detail-text").innerHTML'),'&lt;b&gt;纯文字&lt;/b&gt;');
  await click('#detail [data-close]');
  await click('#backup');
  await fit();
  await click('#export');
  let file;
  for(let i=0;i<100;i++){
    file=(await fs.readdir(dir)).find(name=>/^Daydrift.*\.json$/.test(name));
    if(file) break;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.ok(file);
  const backup=JSON.parse(await fs.readFile(dir+'/'+file,'utf8'));
  assert.equal(backup.entries.length,2);
  const picture=backup.entries.find(entry=>entry.photo);
  assert.ok(picture.photo.startsWith('data:image/jpeg;base64,'));
  assert.equal(picture.text,'更新后的中文与照片☀');
  await setFile('#restore',dir+'/'+file);
  await wait('document.querySelector("#backup-status").textContent.includes("跳过 2")');
  await fs.writeFile(dir+'/bad.json',JSON.stringify({...backup,entries:[{...picture,date:'2025-02-30'}]}));
  await setFile('#restore',dir+'/bad.json');
  await wait('document.querySelector("#backup-status").textContent.includes("无效")');
  await fs.writeFile(dir+'/conflict.json',JSON.stringify({...backup,entries:[{...picture,text:'旧版本'}]}));
  await setFile('#restore',dir+'/conflict.json');
  await wait('document.querySelector("#backup-status").textContent.includes("冲突版本 1")');
  await setFile('#restore',dir+'/conflict.json');
  await wait('document.querySelector("#backup-status").textContent.includes("跳过 1")');
  await call('Page.reload');
  await wait('!!document.querySelector("#new") && !document.querySelector("#new").disabled && document.querySelectorAll(".card").length === 2');
  const realSeen=new Set();
  await click('#wander');
  for(let i=0;i<3;i++){
    realSeen.add(await run('document.querySelector("#detail-text").textContent'));
    await click('#again');
  }
  assert.equal(realSeen.size,3);
  assert.ok(realSeen.has('旧版本') && realSeen.has('<b>纯文字</b>'));
  const {browserContextId}=await call('Target.createBrowserContext',{},null);
  const fresh=await call('Target.createTarget',{url:'about:blank',browserContextId},null);
  ({sessionId}=await call('Target.attachToTarget',{targetId:fresh.targetId,flatten:true},null));
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Network.enable');
  await width(390);
  await navigate(fileURL);
  assert.equal(await run('document.querySelectorAll(".card").length'),0);
  await click('#backup');
  await setFile('#restore',dir+'/'+file);
  await wait('document.querySelector("#backup-status").textContent.includes("已合并 2")');
  await click('#backup-dialog [data-close]');
  await checkRefraction();
  const restored=new Set();
  await click('#wander');
  for(let i=0;i<2;i++){
    restored.add(await run('document.querySelector("#detail-text").textContent'));
    const actual=await run('document.querySelector("#detail-image img")?.src');
    if(actual) assert.equal(actual,picture.photo);
    await click('#again');
  }
  assert.deepEqual(restored,new Set(['更新后的中文与照片☀','<b>纯文字</b>']));
  assert.deepEqual(errors,[]);
  assert.deepEqual(network,[]);
  console.log('PASS: file entry, sample isolation, empty state, months, create/edit, corrupt image, compression, rounds, export, duplicate/invalid/conflict imports, reload, fresh restore with identical image, 360/390 layout, no network or exceptions');
}
const timeout=setTimeout(()=>{chrome.kill();process.exit(1)},40000);
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{clearTimeout(timeout);ws?.close();chrome.kill();});
