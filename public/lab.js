/* Fixed delivery research panel. Inputs remain in this tab. */
window.research = (() => {
  let key='J/JM', side='low', cost=4, capital=null, percent=1;
  const expenses={buy:null,fx:null,ship:null,tax:null,wash:null,yieldPct:null,delivery:null};
  const tabs={paths:'极值路径',risk:'组合风险',industry:'产业验证',audit:'数据巡检'};
  const f=(n,i=2)=>Number.isFinite(n)?n.toFixed(i):'—';
  const sign=n=>Number.isFinite(n)?(n>0?'+':'')+f(n):'—';
  const card=(title,body)=>`<section class="card lab"><div class="card-title">${title}</div>${body}</section>`;
  const line=(l,r)=>`<div class="lab-row"><span>${l}</span><b>${r}</b></div>`;
  const note=t=>`<p class="xs muted">${t}</p>`;
  const button=(label,active,op)=>`<button class="${active?'active':''}" onclick="${op}">${label}</button>`;
  const nav=tab=>'<div class="seg">'+Object.entries(tabs).map(([id,t])=>button(t,id===tab,`window.__app.setRatioTab('${id}')`)).join('')+'</div>';
  const choose=(field,v)=>`window.__app.lab('${field}','${v}')`;
  const input=(name,title,value)=>`<label class="lab-row">${title}<input type="number" min="0" step="any" inputmode="decimal" placeholder="请输入" value="${value??''}" onchange="window.__app.lab('${name}',this.value)"></label>`;
  function set(k,v) {
    if(Object.hasOwn(expenses,k)) expenses[k]=v!=='' && +v>=0 && Number.isFinite(+v)?+v:null;
    if(k==='key') key=v;
    if(k==='side') side=v;
    if(k==='cost') cost=v!=='' && Number.isFinite(+v) && +v>=0 ? +v : 4;
    if(k==='capital') capital=+v>0 && Number.isFinite(+v) ? +v : null;
    if(k==='percent') percent=+v>0 && +v<=100 ? +v : 1;
  }
  function header(m) {
    return card(`${m.ym} · 距交割月首日 ${m.t} 天`,note(`按自然日分组 · ${m.band?m.band+' 天':'超出可比区间'}。不代表最后交易日或实际可持仓期限。`));
  }
  function pathTable(title,s) {
    let out=note(`${s.n} 次完整观察 · ${s.years} 个交割年 · 另有 ${s.gaps} 次途中缺失或流动性不足`);
    if(s.years<3) return card(title,out+note('不足 3 个交割年，暂不估计回归频率和收益。'));
    out+=line('期限内回到中位数',`${s.hit}/${s.n} · ${f(100*s.hit/s.n,1)}%`)+
      line('成功样本耗时中位数',s.median==null?'—':s.median+' 个交易日')+
      line('回归前或超时前先逆行 ≥ 1σ',f(100*s.adverse/s.n,1)+'%')+
      line('最差持有期浮动损益',sign(s.mae)+' bp')+
      line('平均毛收益',sign(s.gross)+' bp')+line('扣成本后均值',sign(s.gross-cost)+' bp')+
      line('双倍成本后均值',sign(s.gross-2*cost)+' bp')+
      note('固定持有至下列期限的毛收益，独立于提前回归退出。各期限单独统计，跨年不足则留空。')+
      s.horizons.map(([n,count,r])=>line(n+' 日 · '+count+' 次',sign(r)+' bp')).join('');
    return card(title,out);
  }
  function paths(p) {
    const a=p[side];
    return '<div class="seg">'+button('低侧 ≤ P10',side==='low',choose('side','low'))+button('高侧 ≥ P90',side==='high',choose('side','high'))+'</div>'+
      card('首次触及极值 · 历史研究',input('cost','双腿合计往返成本（bp）',cost)+
        note('每合约每档每侧仅取第一次。次日收盘仍未回归才入样，低侧多分子、高侧空分子，两腿各占总名义金额一半。以入样时价格为基准，1 bp 等于万分之一。成本为可改假设。'))+
      pathTable('同月 · 同期限档',a.stage)+(a.loss?pathTable('其中 · 信号前已披露吨焦亏损',a.loss)+pathTable('其中 · 与当前六项产业条件相同',a.match):'')+
      pathTable('同月 · 所有期限档合计',a.all)+
      card('统计边界',note('使用信号前已结束的同月合约冻结中位数和对数标准差。首次收盘回归、持有满 60 个交易日或交割月前最后一个观察日退出，以最早者为准。逆行和回归可能先后发生。跨档事件可能重叠，合计频率不能用作当前概率。')+
        '<a class="btn btn-sm" href="./data/paths.csv" download>下载逐笔路径 CSV</a>');
  }
  function sigma(x,y,r) {
    return Math.sqrt(Math.max(0,(x*r.a)**2+(y*r.b)**2-2*x*y*r.cov));
  }
  function optimize(a,b,r,s,budget) {
    if(!r||!s||![a,b,budget,r.a,r.b,s.a,s.b].every(x=>Number.isFinite(x)&&x>0)) return null;
    let best=null;
    const ra=a*Math.max(r.a,s.a),rb=b*Math.max(r.b,s.b);
    for(let i=1;i<=Math.min(250,Math.floor(budget/ra));i++){
      for(let j=1;j<=Math.min(250,Math.floor(budget/rb));j++){
        const x=i*a,y=j*b,d20=sigma(x,y,r),d60=sigma(x,y,s),d=Math.max(d20,d60);
        if(d>budget) continue;
        const score=Math.abs(ra*i-rb*j)/(ra*i+rb*j)+0.5*(1-d/budget);
        if(!best||score<best.score) best={score,i,j,d20,d60,uncorrelated:Math.hypot(i*ra,j*rb),stress:1.5*(i*ra+j*rb)};
      }
    }
    return best;
  }
  function risk(data,m,p) {
    const [a,b]=key.split('/'),lot=k=>m.bars[k]?.close*data.contracts.find(c=>c.code===k).lot;
    const budget=capital*percent/100;
    let body=input('capital','研究资金（元）',capital)+input('percent','单日标准差预算（%）',percent)+
      note('输入仅在本页计算。对冲两腿方向相反，未指定买卖方向。');
    const h=optimize(lot(a),lot(b),p.r20,p.r60,budget);
    if(expired(data)||!p.valid||!p.r60||!p.r20||m.t<=7) body+=note('暂停手数估计。需行情及时、两腿可用、同档样本充足、距月首超过 7 天，且最近 61 个观察交易日都有成交。');
    else if(capital) body+=line('预算上限',f(budget)+' 元')+(h?
      line(a+m.ym+' ／ '+b+m.ym,h.i+' 手 ／ '+h.j+' 手')+line('20 日 / 60 日单日标准差',f(h.d20,0)+' / '+f(h.d60,0)+' 元')+
      line('相关性归零',f(h.uncorrelated,0)+' 元')+line('相关性 −1、波动放大 50%',f(h.stress,0)+' 元')+
      note('压力结果是单日标准差估计，不是最大亏损。未核验保证金、交易限制或成交滑点。'):note('预算内没有同时满足约束的双腿整数解。'));
    let out=card('波动率配比试算',body+note('每腿最多 250 手，单腿和组合的 20、60 日风险均不得超预算。最小化两腿风险差占比与一半预算闲置率之和，压力测试取各腿较大波动率。'));
    for(const n of [20,60]) {
      const r=p['r'+n],matrix=m['corr'+n];
      out+=card(n+' 日 · 收盘对数收益', (r?
        line(a+' / '+b+' 日波动率',f(100*r.a,3)+'% / '+f(100*r.b,3)+'%')+
        line('两腿相关系数',f(r.rho,3))+line('两腿协方差',f(r.cov,8)):note('窗口不足、缺成交或方差为零'))+
        (matrix.length?note('与 '+key+' 的比值收益相关系数')+data.ratios.map((x,i)=>line(x.key,f(matrix[data.ratios.findIndex(x=>x.key===key)][i],3))).join(''):''));
    }
    return out+card('共同风险敞口',note('RB/JM = RB/J × J/JM，RB/I = RB/J × J/I。五组比值仅有三个独立的对数价格差。共同持有时应先按品种抵消反向手数，不能把五组信号当作五笔独立风险。'));
  }
  function delivered(e) {
    if(!Object.values(e).every(x=>Number.isFinite(x)&&x>=0) || !e.buy || !e.fx || !e.yieldPct || e.yieldPct>100) return null;
    return (e.buy*e.fx+e.ship+e.tax+e.wash)*100/e.yieldPct+e.delivery;
  }
  function importForm(){
    const fields={buy:'原煤采购（外币/吨）',fx:'每单位外币折人民币',ship:'至洗煤厂运杂费',tax:'净税费与口岸费用',wash:'洗选净成本',yieldPct:'精煤回收率（%）',delivery:'精煤到厂运费'};
    const v=delivered(expenses);
    return card('蒙煤进口成本 · 本地情景',note('境外原煤价乘汇率，加至洗煤厂运杂、净税费和洗选净成本，除以精煤回收率，再加到厂运费。费用以元/吨填报，避免重复计入短盘。')+
      Object.entries(fields).map(([k,t])=>input(k,t,expenses[k])).join('')+
      line('精煤到厂成本',v==null?'请补齐同口径参数':f(v)+' 元/吨')+note('仅作情景试算，不写入历史样本。'));
  }
  function industry(lab,m,esc) {
    const c=lab.condition, items=lab.industry;
    const summary=c.missing.length?'有数据缺失、超过 10 天或尚未在前一日披露，暂停联合判断。':
      [c.loss?'吨焦亏损':'吨焦未亏损',c.cut?'开工下降':'开工未降',c.draw?'焦炭去库':'焦炭未去库',c.coalBuild?'焦煤累库':'焦煤未累库',c.demand?'铁水与盈利率同步改善':'铁水和盈利率尚未同步改善'].join(' · ');
    let out=card('G3 · 产业验证',note(summary)+note('行为判断使用 230 家焦企与 247 家钢厂。并列展示全样本供核对。单期数据只描述条件，无法据此估计联合回归概率。'));
    let basis='';
    for(const k of ['spotJ','spotJM']){
      const v=items[k];basis+=line(k.slice(4)+m.ym+' · '+(v?.date||'待补'),sign(v?.basis?.[m.ym])+' 元/吨');
    }
    const sorted=Object.values(lab.months).sort((a,b)=>a.ym.localeCompare(b.ym));
    for(const [i,x] of sorted.entries()) for(const y of sorted.slice(i+1)){
      const spread=k=>sign(x.bars[k]?.close-y.bars[k]?.close);
      basis+=line(x.ym+' − '+y.ym,'J '+spread('J')+' · JM '+spread('JM'));
    }
    out+=card('同日参考基差与月差',basis+note('基差取报价日现货减同日合约收盘，未调整质量、运费与交割地。月差取行情日较近月减较远月，单位为元/吨。'));
    out+=card('周度与口岸数据',Object.values(items).map(r=>line(`<a href="${esc(r.source)}" target="_blank" rel="noopener noreferrer">${esc(r.name)}</a><br><small>${esc(r.date)} · 发布 ${esc(r.published)}${r.age>10?' · 过期':''}</small>`,
      r.value+esc(r.unit)+(r.change!==''?`<br><small>周变 ${sign(+r.change)}${r.unit==='%'?' 个百分点':''}</small>`:''))).join('')+
      note('蒙煤完整进口成本待核验。口岸现货含有已发生费用，不能重复加短盘运费。需补境外采购、汇率、税费、洗选回收率及到厂运费。'));
    return out+importForm();
  }
  function audit(lab,m) {
    const cmp=lab.comparison,err=m.errors.filter(Number.isFinite);
    return card('行情日 '+lab.date,line('预期截止日',lab.end)+line('时效',lab.end===lab.date?'已对齐':'核对休市或延迟')+
      line('乘法恒等式',err.length+' / 2 已核验')+
      Object.entries(m.bars).map(([k,r])=>line(k+m.ym,r?f(r.close)+' 元 · 成交 '+(r.volume??'—')+' · 持仓 '+(r.oi??'—'):'缺收盘')).join('')+
      Object.entries(m.pairs).map(([k,r])=>line(k,!r.liquid?'量仓不足或缺失':!r.valid?'时效或历史样本不足':!r.r60?'可比较 · 缺 60 日风险':'可比较')).join('')+
      note('两腿均需成交至少 100 手、持仓为正。行情延迟时暂停当前信号。若全源失败，页面可能保留上一次成功快照，请核对日期。'))+
      card('历史数据核对',line('交易所与新浪重叠', (cmp.overlap??'—')+' 条')+line('收盘价差异',cmp.overlap?(cmp.different||0)+' 条':'待核验')+
        note('核对批次 '+(cmp.through||'待补')+'。历史冲突优先采用交易所记录。')+
        line('四品种空窗口',lab.missing.join('、')||'无')+
        line('首触 / 入样 / 中途截断',lab.signals+' / '+lab.events+' / '+lab.gaps)+
        note('以下为四合约共同有收盘价的日期范围与日数。覆盖范围不等于连续完整。')+
        note('缺口以月首前 270 个自然日内归档交易日并集为准，可能包含上市时间差。')+
        Object.entries(lab.coverage).sort().map(([k,[a,b,n,g]])=>line(k,n?a+' 至 '+b+' · '+n:'缺失')+
          (g?'<details><summary>四腿缺口 '+g+' 日</summary>'+note(lab.holes[k].join('、'))+'</details>':'')).join(''));
  }
  function expired(data) {
    const now=new Date(Date.now()+8*3600000);
    if(now.getUTCHours()<17) now.setUTCDate(now.getUTCDate()-1);
    while([0,6].includes(now.getUTCDay())) now.setUTCDate(now.getUTCDate()-1);
    return data.lab?.date<now.toISOString().slice(0,10);
  }
  function view(tab,data,mm,esc) {
    const lab=data.lab,m=lab?.months[mm];
    if(!m||lab.date!==data.meta.cutoffs.market||lab.basis!==data.meta.ratioBasis) return card('等待同批次研究数据','请在联网后刷新。');
    const p=m.pairs[key];
    const pick='<div class="seg">'+data.ratios.map(r=>button(r.key,r.key===key,choose('key',r.key))).join('')+'</div>';
    const info=(tab==='paths'||tab==='risk')?card(key+' · 当前状态',note(expired(data)||!p.valid?'时效、量仓或历史不足，仅展示可核验记录。':p.q.rank<=10?'处于历史低侧，查看低侧样本。':p.q.rank>=90?'处于历史高侧，查看高侧样本。':'当前未进入 P10 或 P90 极值区间。')):'';
    return header(m)+(tab==='industry'?industry(lab,m,esc):tab==='audit'?audit(lab,m):pick+info+(tab==='risk'?risk(data,m,p):paths(p)));
  }
  return {nav,view,set,header,tabs,optimize,delivered,expired};
})();
