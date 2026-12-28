// Node 20+. Receive the test snapshot via stdin.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const data = JSON.parse(fs.readFileSync(0, 'utf8'));
const el={},noop=()=>{};
const doc={documentElement:{removeAttribute:noop},getElementById:k=>el[k]??={classList:{remove:noop,add:noop,toggle:noop},addEventListener:noop},querySelectorAll:()=>[]};
const win={matchMedia:()=>({matches:false}),addEventListener:noop,navigator:{},scrollTo:noop};
const ctx={document:doc,window:win,navigator:win.navigator,localStorage:{getItem:noop},getComputedStyle:()=>({getPropertyValue:()=>''}),location:{hash:'',protocol:'file:'},history:{replaceState:noop},setTimeout:noop,clearTimeout:noop,structuredClone,console,fetch:async()=>({ok:true,json:async()=>data})};
vm.runInNewContext(fs.readFileSync('public/lab.js','utf8'),ctx);
vm.runInNewContext(fs.readFileSync('public/app.js','utf8'),ctx);
setImmediate(()=>{
  const app=win.__app;
  for (const route of ['overview','cycle159','gen3','snap2705','ratios']) app.go(route);
  for (const mm of ['m01','m05','m09']) {
    app.setRatioMonth(mm);
    app.go('ratios');
    for (const tab of ['q10y','live']) app.setRatioTab(tab);
    const display=el.main.innerHTML;
    if(data.lab){
      for(const tab of ["industry","risk","paths","audit"]){
        app.openLab(tab);
        for(const r of data.ratios){app.lab("key",r.key);app.lab("side","high");app.lab("side","low");}
        assert(!/NaN|undefined|Infinity/.test(el.main.innerHTML));
      }
    }
    app.go('calc');
    app.setCalcTab('spread');
    for (const row of data.ratios) {
      app.setSpreadKey(row.key);
      const cell=row[mm], [a,b]=row.key.split('/');
      const expected=cell.status==='live' ? (cell.closes[a]/cell.closes[b]).toFixed(5) : '待核验';
      assert(display.includes(expected),row.key+mm);
      assert(el.main.innerHTML.includes(expected),row.key+mm);
    }
  }
  console.log('OK 15 combinations');
});
const r={a:0.02,b:0.03,cov:0.0002};
const opt=win.research.optimize;
assert.equal(opt(10000,20000,r,null,1000),null);
assert.equal(opt(10000,20000,r,r,50),null);
const fit=opt(10000,20000,r,r,1000);
assert(fit.i>0 && fit.j>0 && fit.d20<=1000 && fit.d60<=1000 && fit.stress>fit.d60);
const e={buy:100,fx:7,ship:50,tax:20,wash:30,yieldPct:80,delivery:75};
assert.equal(win.research.delivered(e),1075);
assert.equal(win.research.delivered({...e,fx:null}),null);
assert.equal(win.research.delivered({...e,yieldPct:0}),null);
assert.equal(win.research.delivered({...e,yieldPct:101}),null);
