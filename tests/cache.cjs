// Service worker migration simulation. No open text editor may be reloaded.
const vm = require('node:vm'), fs = require('node:fs'), assert = require('node:assert/strict');
const scope = 'https://example.org/futures-mobile-app/';
async function check(version) {
  const handlers = {}, navigated = [], urls = new Map();
  const clients = {claim: async()=>{}, matchAll: async()=>['#ratios','#overview','#notes','#calc'].map(hash=>({
    url:scope+hash,navigate:async url=>navigated.push(url)
  }))};
  const self={registration:{scope}, clients, skipWaiting:()=>{},addEventListener:(k,v)=>handlers[k]=v};
  const cache={
    match:async req=>urls.get(req.url||req),
    put:async(req,res)=>urls.set(req.url||req,res),
    addAll:async reqs=>assert(reqs.every(r=>r.url.startsWith(scope) && r.cache==='reload'))
  };
  const caches={keys:async()=>[version,'other'],delete:async k=>assert.notEqual(k,'other'),
    match:async req=>urls.get(req.url||req),open:async()=>cache};
  let offline=false;
  const fetch=async()=>{if (offline) throw Error('offline');return Response.json({meta:{ratioBasis:'fixed-close-v1',cutoffs:{market:'2026-12-29'}}})};
  vm.runInNewContext(fs.readFileSync('public/sw.js','utf8'),{self,caches,URL,Request,Response,fetch});
  let task;
  for(const phase of ['install','activate']) {
    handlers[phase]({waitUntil:p=>{task=p}});
    await task;
  }
  assert.deepEqual(navigated, version.endsWith('v3')?[scope+'#ratios',scope+'#overview']:[]);
  for(offline of [false,true]) {
    handlers.fetch({request:new Request(scope+'data/latest.json?check='+Number(offline)),respondWith:p=>{task=p}});
    const response=await task;
    assert.equal((await response.clone().json()).meta.ratioBasis,'fixed-close-v1');
    assert.equal(response.headers.get('X-Futures-Cache'),offline?'offline':null);
    assert(urls.has(scope+'data/latest.json'));
  }
}
Promise.all(['futures-kb-pwa-v3','futures-kb-pwa-close-v4'].map(check)).then(()=>console.log('Cache migration OK'));
