const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const store=new Map();
const storage=new Map();
const mime='data:image/jpeg;base64,/9j/AA==';
let downloaded;
function load() {
  class Element {
    constructor() {
      this.children=[];
      this.classList={toggle(){}};
      this.value=this.textContent='';
      this.open=false;
      this.closeButton={};
    }
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    showModal(){this.open=true;}
    close(){this.open=false;}
    setAttribute(){}
    removeAttribute(){}
    querySelector(){return this.closeButton;}
    reset(){}
    click(){}
    remove(){}
    getContext(){return new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(a,k)=>a[k]||(()=>{})});}
    toDataURL(){return mime;}
  }
  class Image {
    async decode(){
      if(this.src.includes('bad')) throw Error('decode');
      this.naturalWidth=this.src.startsWith('blob')?2200:1600;
      this.naturalHeight=1000;
    }
  }
  const nodes=new Map([...html.matchAll(/id="([^"]+)"/g)].map(([,id])=>[id,new Element()]));
  const document={getElementById:id=>nodes.get(id),createElement:()=>new Element(),querySelectorAll:()=>[],body:new Element()};
  const db={
    transaction() {
      const transaction={
        abort(){transaction.aborted=true;queueMicrotask(()=>transaction.onabort());},
        objectStore(){return {
          getAll(){
            const request={result:structuredClone([...store.values()])};
            queueMicrotask(()=>{
              request.onsuccess();
              if(!transaction.aborted) transaction.oncomplete?.();
            });
            return request;
          },
          put(entry){store.set(entry.id,structuredClone(entry));}
        };}
      };
      return transaction;
    }
  };
  const indexedDB={open(){const request={result:db};queueMicrotask(()=>request.onsuccess());return request;}};
  const sessionStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
  const URL={createObjectURL(file){if(file instanceof Blob) downloaded=file;return 'blob:'+(file.name||'test');},revokeObjectURL(){}};
  const context=vm.createContext({document,Image,indexedDB,sessionStorage,crypto,URL,Blob,setTimeout:()=>{},structuredClone});
  vm.runInContext(script,context);
  return {nodes,context,el:id=>nodes.get(id),run:code=>vm.runInContext(code,context)};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const submit=el=>el('entry-form').onsubmit({preventDefault(){}});
async function main() {
  let {el,run}=load();
  await settle();
  assert.equal(el('new').disabled,false);
  el('wander').onclick();
  assert.match(el('status').textContent,/还没有/);
  el('toggle-samples').onclick();
  assert.equal(el('album').children.length,4);
  el('prev').onclick();
  assert.equal(el('month-count').textContent.startsWith('0'),true);
  el('next').onclick();
  el('wander').onclick();
  const samples=new Set();
  for(let i=0;i<4;i++){
    samples.add(el('detail-title').textContent);
    if(i<3) el('again').onclick();
  }
  assert.equal(samples.size,4);
  el('detail').close();
  el('toggle-samples').onclick();
  el('new').onclick();
  await submit(el);
  assert.match(el('form-error').textContent,/请填写/);
  el('photo').files=[{name:'bad',size:10}];
  await el('photo').onchange();
  assert.match(el('form-error').textContent,/无法读取/);
  el('photo').files=[{name:'huge',size:30*1024*1024}];
  await el('photo').onchange();
  assert.match(el('form-error').textContent,/25 MiB/);
  el('photo').files=[{name:'synthetic',size:10}];
  await el('photo').onchange();
  assert.equal(el('photo-preview').src,mime);
  el('words').value='初稿';
  el('place').value='河堤';
  await submit(el);
  assert.equal(el('detail-text').textContent,'初稿');
  el('edit').onclick();
  assert.equal(el('photo-preview').src,mime);
  el('words').value='编辑过的文字';
  await submit(el);
  assert.equal(el('detail-text').textContent,'编辑过的文字');
  el('detail').close();
  el('new').onclick();
  el('date').value='2025-01-03';
  el('place').value='';
  el('words').value='<b>纯文字</b>';
  await submit(el);
  el('detail').close();
  el('backup').onclick();
  await el('export').onclick();
  const backup=JSON.parse(await downloaded.text());
  assert.equal(backup.entries.length,2);
  assert.equal(backup.entries[0].photo,mime);
  const restore=async data=>{
    el('restore').files=[new Blob([JSON.stringify(data)])];
    await el('restore').onchange();
    return el('backup-status').textContent;
  };
  assert.match(await restore(backup),/跳过 2/);
  assert.match(await restore({...backup,entries:[{...backup.entries[0],date:'2025-02-30'}]}),/无效/);
  const conflict={...backup,entries:[{...backup.entries[0],text:'旧版本'}]};
  assert.match(await restore(conflict),/冲突版本 1/);
  assert.match(await restore(conflict),/跳过 1/);
  assert.equal(store.size,3);
  ({el,run}=load());
  await settle();
  assert.equal(el('album').children.length,2);
  el('wander').onclick();
  const seen=new Set([el('detail-text').textContent]);
  ({el,run}=load());
  await settle();
  el('wander').onclick();
  seen.add(el('detail-text').textContent);
  el('again').onclick();
  seen.add(el('detail-text').textContent);
  assert.equal(seen.size,3);
  store.clear();
  storage.clear();
  ({el,run}=load());
  await settle();
  assert.match(await restore(backup),/已合并 2/);
  assert.deepEqual([...store.values()],backup.entries);
  assert.equal(run("validDate('2024-02-29')"),true);
  assert.equal(run("validDate('1900-02-29')"),false);
  console.log('PASS: application event handlers, sample isolation, month navigation, empty/wander, invalid/oversize photo paths, create/edit, export, merge/dedupe/conflict/reject invalid, reload, fresh restore and exact payload round-trip (mock browser APIs).');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
