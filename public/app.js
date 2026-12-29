/* 期货投研知识库 PWA v2 - 含 2026-12-23 两篇研究报告与第三代模型 (零外部依赖，离线可用) */
(() => {
  'use strict';

  const STORAGE_KEY = 'futures_pwa_state_v1';
  const DATA_URL = './data/latest.json';

  const WORKFLOW_STEPS = [
    { id: '01', title: '交易所数据', desc: '8 品种 01/05/09 收盘价与缺口核对' },
    { id: '02', title: '供需平衡表', desc: '双焦与螺纹/热卷/五大材周度平衡' },
    { id: '03', title: '库存与基差', desc: '库存斜率与近月升贴水验证' },
    { id: '04', title: '期限结构', desc: '01-05 月差与五组黑色比值' },
    { id: '05', title: '成本利润', desc: '焦化与高炉螺纹盘面利润公式复核' },
    { id: '06', title: '产业链验证', desc: '拿地、新开工、竣工与终端用钢' },
    { id: '07', title: '形态学分析', desc: '关键比值阈值与观察区间' },
    { id: '08', title: '多空情景', desc: '概率权重、触发与证伪条件' },
    { id: '09', title: '研究报告', desc: '导出 Markdown 投研摘要' }
  ];

  const GLOSSARY = [
    { t: '基差（Basis）', d: '现货价格 − 期货价格。正基差常见于 Back（近强远弱），负基差常见于 Contango（高库存升水）。' },
    { t: '煤焦比（J/JM）', d: '同交易日同交割月焦炭收盘价 ÷ 焦煤收盘价，衡量焦化毛利弹性与双焦强弱。' },
    { t: '159 循环', d: '主力按 01 → 05 → 09 依次交接，双腿成交 ≥ 100 手，前 4 月至首日前 7 天取样。' },
    { t: '螺纹盘面利润', d: 'RB − (0.5 × J + 1.6 × I) ÷ 0.9 − 900（元/吨钢）。' },
    { t: 'Brier 分数', d: '预测概率与实际 0/1 结果差值的平方均值，越低越好。条件回归联合模型 0.2980 差于纯历史频率 0.2567。' },
    { t: '基点（bp）', d: '1 bp = 双腿开仓名义总额的 0.01%。五组共享品种，不可直接相加当作账户回报。' },
    { t: '四象限库存', d: '用利润/价格方向 × 库存方向区分主动补库、被动去库、主动去库与被动累库。' },
    { t: '第三代模型（G3）', d: '利润激励 → 产业行为（减产/控采）→ 供需再平衡（库存象限/基差）→ 独立 R/A/T 赔率。' },
    { t: '以碱补氯', d: '烧碱高利润可补贴 PVC 亏损，支撑氯碱装置维持高开工。' }
  ];

  const DEFAULT_LOCAL = {
    theme: 'auto',
    installDismissed: false,
    reviews: {},
    notes: [
      { id: 'n1', date: '2026-12-23', stance: '中性', title: '暂停极端分位自动反向信号', body: '10年30笔中 18 次最终回归但仅 10 次先回归；分月加入 2701 后每笔仅 +547 元，双倍成本转负。' },
      { id: 'n2', date: '2026-12-23', stance: '中性', title: '第二代宏观利润模型未显著跑赢市场', body: '60次机会中利润增益仅 +0.96 bp (95% CI含零)，联合库存 -9.10 bp；高预测档（75–100%）实际仅 33.3% 回归。' },
      { id: 'n3', date: '2026-12-23', stance: '偏空', title: '2705 观察期：吨焦亏损但铁水仍降', body: 'Mysteel 吨焦利润 -38 元，但日均铁水降至 224.49 万吨(-2.31)，等待 2027-01 开窗冻结规则并核实减产兑现。' }
    ],
    extraEstate: [],
    g3ShadowLog: []
  };

  let local = loadLocal();
  let data = null;
  let route = 'overview';
  let ratioTab = 'live';      // live | q10y | retest
  let ratioMonth = 'm05';
  let c159Tab = 'query';      // query | decomp | trades


  let calcTab = 'rebar';
  let condTab = 'models';     // models | coke | robust
  let calcRebar = { rb: 2942, j: 1988.5, i: 619, coke: 0.5, iron: 1.6, yieldR: 0.9, fee: 900 };
  let calcSpread = { key: 'J/JM', la: 1, lb: 2 };
  let calcBasis = { spot: 1950, fut: 1988.5, days: 45 };
  let g3Inputs = { incentive: 65, behavior: 45, rebalance: 35, edge: 50, counterHit: true };
  let deferredInstallPrompt = null;

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return { ...structuredClone(DEFAULT_LOCAL), ...parsed };
    } catch {
      return structuredClone(DEFAULT_LOCAL);
    }
  }
  function saveLocal() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(local)); return true; } catch { toast('本机保存失败，请先导出备份'); return false; }
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function applyTheme() {
    const root = document.documentElement;
    if (local.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', local.theme);
    const meta = document.getElementById('meta-theme-color');
    const isDark = local.theme === 'dark' || (local.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (meta) meta.content = isDark ? '#0b1120' : '#f4f6fa';
  }

  function toggleTheme() {
    const order = ['auto', 'light', 'dark'];
    local.theme = order[(order.indexOf(local.theme) + 1) % order.length];
    saveLocal();
    applyTheme();
    render();
    toast(local.theme === 'auto' ? '主题：跟随系统' : local.theme === 'dark' ? '主题：深色' : '主题：浅色');
  }

  function cssVar(name, fb) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
  }

  function reviewedCount() {
    return currentDesk()?.steps.filter(isReviewed).length || 0;
  }

  let refreshing=false, lastCheck=0, cached=false;
  const canRefresh=()=>['overview','ratios','cycle159','sources','more'].includes(route)
    && !(route==='ratios' && ['risk','industry','paths'].includes(ratioTab))
    && !document.activeElement?.matches?.('input,textarea,select,[contenteditable]');
  const generation=()=>{
    const ms=Date.parse(data.meta.generatedAt);
    return Number.isFinite(ms)?new Date(ms+8*3600000).toISOString().slice(0,16).replace('T',' '):'待核验';
  };
  function resume() {
    if (document.visibilityState==='hidden' || !canRefresh() || Date.now()-lastCheck<60000) return;
    fetchData(false,true);
  }
  async function fetchData(forceToast = false,background=false) {
    if(refreshing) return;
    refreshing=true;
    lastCheck=Date.now();
    let redraw=!background;
    const startRoute=route;
    const btn = document.getElementById('btn-refresh');
    btn.classList.add('spinning');
    try {
      const res = await fetch(DATA_URL+'?check='+Math.floor(Date.now()/60000), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const next=await res.json();
      if (background && (startRoute!==route || !canRefresh())) return;
      if (next?.meta?.ratioBasis!==BASIS || !next.meta.cutoffs?.market) throw Error('snapshot');
      if(data && (next.meta.cutoffs.market<data.meta.cutoffs.market ||
          (next.meta.cutoffs.market===data.meta.cutoffs.market && Date.parse(next.meta.generatedAt)<Date.parse(data.meta.generatedAt)))) {
        if(forceToast) toast('收到旧快照，已保留较新行情');
        return;
      }
      const offline=res.headers?.get('X-Futures-Cache')==='offline';
      if(background && data?.meta.generatedAt===next.meta.generatedAt && cached===offline) return;
      cached=offline;
      redraw=true;
      data = next;

      const dft = data?.gen3Model?.current2705Assessment?.defaults;
      if (dft) g3Inputs = { ...dft };

      const j = data.contracts.find(c => c.code === 'J');
      const i = data.contracts.find(c => c.code === 'I');
      const rb = data.contracts.find(c => c.code === 'RB');
      if (rb?.price) calcRebar.rb = rb.price;
      if (j?.price) calcRebar.j = j.price;
      if (i?.price) calcRebar.i = i.price;

      if (forceToast) toast((cached?'离线缓存':'已联网读取')+' · 行情日 '+data.meta.cutoffs.market);
    } catch (e) {
      if (!data) {
        document.getElementById('main').innerHTML = `<div class="card"><div class="card-title">数据加载失败</div><p class="xs muted" style="margin-top:6px">请通过 HTTPS / 本地服务打开。</p></div>`;
      } else {
        cached=true;
        redraw=!background || canRefresh();
        if(forceToast) toast('更新失败，保留当前行情');
      }
    } finally {
      refreshing=false;
      btn.classList.remove('spinning');
      if(redraw) render();
    }
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  function sparkSvg(points, color) {
    if (!points || points.length < 2) return '';
    const vals = points.map(p => Number(p.p ?? p.v)).filter(v => Number.isFinite(v));
    if (vals.length < 2) return '';
    const W = 82, H = 26;
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const coords = vals.map((v, idx) => {
      const x = (idx / (vals.length - 1)) * (W - 2) + 1;
      const y = H - 3 - ((v - min) / span) * (H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${coords}"/></svg>`;
  }

  function fmtSign(v, dec = 0, suffix = '') {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    const txt = dec > 0 ? n.toFixed(dec) : Math.round(n).toLocaleString();
    return `${n > 0 ? '+' : ''}${txt}${suffix}`;
  }

  // ---- Router ----
  const MAIN_TABS = new Set(['overview', 'ratios', 'cycle159', 'calc', 'more']);
  const TITLES = {
    overview: '期货知识库',
    ratios: '黑色五组比值',
    cycle159: '煤焦比 159 循环',
    calc: '投研计算器',
    more: '更多与研究',
    gen3: '第三代模型 · G3',
    condreg: '条件均值回归检验',
    snap2705: '2705 前瞻观察站',
    weekly: '产业周报',
    rebar: '螺纹盘面利润',
    estate: '地产与土地',
    workflow: '九步投研底稿',
    notes: '研究笔记',
    glossary: '合约与词典',
    sources: '自动更新状态'
  };

  function readRoute(hash) {
    const [name,tab]=hash.replace(/^#/,'').split('/');
    if (name==='ratios' && (['live','q10y','retest'].includes(tab)||Object.hasOwn(window.research.tabs,tab))) ratioTab=tab;
    return Object.hasOwn(TITLES,name)?name:'overview';
  }
  function go(nextRoute) {
    route = TITLES[nextRoute] ? nextRoute : 'overview';
    const hash=route==='ratios'?'#ratios/'+ratioTab:'#'+route;
    if (location.hash !== hash) history.replaceState(null,'',hash);
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderHeaderAndTabs() {
    document.getElementById('topbar-title').textContent = TITLES[route] || '期货知识库';
    const sub = data ? `行情 ${data.meta.cutoffs.market} · 固定合约收盘价` : '加载中';
    document.getElementById('topbar-sub').textContent = sub;
    document.getElementById('btn-back').classList.toggle('hidden', MAIN_TABS.has(route));
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const t = btn.dataset.tab;
      btn.classList.toggle('active', t === route || (t === 'more' && !MAIN_TABS.has(route)));
    });
  }

  function render() {
    renderHeaderAndTabs();
    const main = document.getElementById('main');
    if (!data) return;
    const views = {
      overview: viewOverview,
      ratios: viewRatios,
      cycle159: viewCycle159,
      calc: viewCalc,
      more: viewMore,
      gen3: viewGen3,
      condreg: viewCondReg,
      snap2705: viewSnap2705,
      weekly: viewWeekly,
      rebar: viewRebar,
      estate: viewEstate,
      workflow: viewWorkflow,
      notes: viewNotes,
      glossary: viewGlossary,
      sources: viewSources
    };
    const frozen = ['condreg','snap2705','weekly','gen3'].includes(route)
      || (route==='ratios' && ratioTab==='retest') || (route==='cycle159' && c159Tab!=='query');
    const late=window.research.expired(data);
    main.innerHTML = (cached?'<div class="card xs">当前显示缓存 · 行情日 '+esc(data.meta.cutoffs.market)+'，请联网刷新。</div>':'') + (late?'<div class="card xs">当前为历史快照，行情日 '+esc(data.meta.cutoffs.market)+'。请核实是否休市、离线或更新失败，手数试算已暂停。</div>':'') + (frozen ? '<div class="card xs muted">旧报告及原事件仅存档，历史价格口径待核验。新计算仅使用同日同月固定合约收盘价。</div>' : '') + (views[route] || viewOverview)();
  }

  // ---- OVERVIEW ----
  function viewOverview() {
    const c159 = data.meta.ratioBasis === BASIS ? data.cycle159 : {};
    const isLive = data.meta.dataMode === 'live' && !cached && !window.research.expired(data);
    const showInstall = !isStandalone() && !local.installDismissed;
    const cPos = cssVar('--ok', '#10b981');
    const cNeg = cssVar('--err', '#ef4444');
    const cPri = cssVar('--primary', '#3b82f6');

    return `
      <div class="seg">${Object.entries(window.research.tabs).map(([k,t])=>`<button onclick="window.__app.openLab('${k}')">${t}</button>`).join('')}</div>
      <button class="card card-tight paper-link" onclick="window.__app.go('workflow')"><b>九步投研底稿</b><span class="xs muted">${esc(currentDesk()?.date||'等待更新')} · 复核 ${reviewedCount()}/9 →</span></button>
      ${showInstall ? `
        <div class="install-banner">
          <div class="list-main">
            <div class="xs" style="font-weight:700;color:var(--primary)">安装到手机主屏幕</div>
            <div class="xxs muted">像原生 App 一样全屏打开，离线可用</div>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button class="btn btn-primary btn-sm" onclick="window.__app.triggerInstall()">安装</button>
            <button class="btn btn-sm" onclick="window.__app.dismissInstall()">×</button>
          </div>
        </div>
      ` : ''}

      <div class="card card-tight" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <span class="chip ${isLive ? 'chip-ok' : 'chip-warn'}">${data.meta.ratioBasis===BASIS ? esc(data.meta.dataModeLabel) : '收盘价更新中，旧比值已停用'}</span>
        <span class="xxs muted tabular">行情 ${esc(data.meta.cutoffs.market)} · 底稿 ${esc(currentDesk()?.date||"待更新")}</span>
        <button class="btn btn-sm" onclick="window.__app.go('sources')">生成于 ${generation()} 北京时间 · 数据源 →</button>
      </div>

      <!-- NEW: Gen-3 Research Highlight -->
      <div class="card" onclick="window.__app.go('gen3')" style="cursor:pointer;border-color:color-mix(in srgb, var(--primary) 42%, var(--border))">
        <div class="card-head" style="margin-bottom:6px">
          <span class="chip chip-primary">研究存档 · 第三代模型 G3</span>
          <span class="xxs muted">2026-12-23</span>
        </div>
        <div style="font-size:15px;font-weight:700;line-height:1.35">利润激励 → 产业行为 → 供需再平衡</div>
        <p class="xs muted" style="margin:5px 0 10px">G2 实证：宏观利润增益仅 +0.96 bp（含零），联合库存 −9.10 bp。升级至 G3 三道行为门控，旁路跟踪 2705。</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap" onclick="event.stopPropagation()">
          <button class="btn btn-primary btn-sm" onclick="window.__app.go('gen3')">G3 评分器</button>
          <button class="btn btn-sm" onclick="window.__app.go('condreg')">条件回归检验</button>
          <button class="btn btn-sm" onclick="window.__app.go('snap2705')">2705 观察站</button>
        </div>
      </div>

      <!-- 159 Highlight -->
      <div class="card" onclick="window.__app.go('cycle159')" style="cursor:pointer">
        <div class="card-head" style="margin-bottom:6px">
          <span class="chip">煤焦比 159 · ${esc(c159.currentContract || '待核验')} · 收盘</span>
          <span class="xxs muted tabular">${esc(c159.currentDate || '待核验')}</span>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">
          <div>
            <div class="tabular" style="font-size:28px;font-weight:750;line-height:1.1">${fmtClose(c159.currentRatio)}</div>
            <div class="xs muted" style="margin-top:4px">20 日中位 <b class="tabular" style="color:var(--text)">${fmtClose(c159.median20d)}</b></div>
          </div>
          ${sparkSvg(c159.history, cPri)}
        </div>
      </div>

      <!-- 8 Varieties Watchlist -->
      <div class="card">
        <div class="card-head">
          <span class="card-title">8 品种主力行情</span>
          <span class="xxs muted">独立行情 · 不参与比值</span>
        </div>
        <div class="grid-2">
          ${data.contracts.map(c => {
            const hasP = c.price !== null && c.price !== undefined;
            const chg = c.changePct;
            const col = chg > 0 ? cPos : chg < 0 ? cNeg : cPri;
            return `
              <div class="kpi-box" style="display:flex;flex-direction:column;gap:4px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:4px">
                  <span style="font-weight:700;font-size:13px">${esc(c.name)}</span>
                  <span class="xxs muted tabular">${esc((c.contract || c.code) + (c.status==='stale' ? ' 旧值' : ''))}</span>
                </div>
                <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:4px">
                  <div>
                    <div class="tabular" style="font-size:16px;font-weight:700">${hasP ? Number(c.price).toFixed(c.tick < 1 ? 1 : 0) : '—'}</div>
                    <div class="xxs tabular ${chg > 0 ? 'pos' : chg < 0 ? 'neg' : 'muted'}">${chg !== null && chg !== undefined ? `${chg > 0 ? '+' : ''}${chg.toFixed(2)}%` : esc(c.updatedAt || '待更新')}</div>
                  </div>
                  ${sparkSvg(c.history, col)}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="grid-2">
        <button class="card card-tight" style="text-align:left;cursor:pointer" onclick="window.__app.openLab('industry')">
          <div class="xxs muted">247 家铁水 · ${esc(data.lab?.industry.hot?.date||'待补')}</div>
          <div class="tabular" style="font-size:17px;font-weight:700;margin-top:4px">${data.lab?.industry.hot?.value??'—'} 万吨/日</div>
          <div class="xxs muted">钢厂盈利率 ${data.lab?.industry.mills?.value??'—'}% →</div>
        </button>
        <button class="card card-tight" style="text-align:left;cursor:pointer" onclick="window.__app.go('rebar')">
          <div class="xxs muted">螺纹盘面利润</div>
          <div class="tabular ${data.rebarProfit.latest < 0 ? 'neg' : 'pos'}" style="font-size:17px;font-weight:700;margin-top:4px">${data.rebarProfit.latest !== null ? `${data.rebarProfit.latest} 元` : '3 组待核'}</div>
          <div class="xxs muted" style="margin-top:2px">${esc(data.rebarProfit.updatedAt || '查看公式审计')} →</div>
        </button>
      </div>
    `;
  }

  // ---- RATIOS (3 Tabs: live / 10y full quantiles / retest) ----
  function viewRatios() {
    const seg = `
      <div class="seg">
        <button class="${ratioTab==='live'?'active':''}" onclick="window.__app.setRatioTab('live')">收盘比值</button>
        <button class="${ratioTab==='q10y'?'active':''}" onclick="window.__app.setRatioTab('q10y')">收盘分位</button>
        <button class="${ratioTab==='retest'?'active':''}" onclick="window.__app.setRatioTab('retest')">五组再检验</button>
      </div>
    `;
    const lab=data.lab, panel=lab?.months?.[ratioMonth];
    const nav=seg+window.research.nav(ratioTab);
    if (Object.hasOwn(window.research.tabs,ratioTab))
      return nav+monthTabs()+window.research.view(ratioTab,data,ratioMonth,esc);
    const start=nav+monthTabs()+(panel ? window.research.header(panel) : '');
    if (ratioTab === 'q10y') {
      return start + data.ratios.map(r=>{
        const q=closeStats(r.key);
        return `<div class="card lab"><div class="card-title">${r.key} · ${fmtClose(quote(r.key)?.latest)}</div>
          <p class="xs muted">${referenceText(quote(r.key),q)}</p>
          ${q?.p50?'<div class="lab-grid">'+[1,5,10,25,50,75,90,95,99].map(x=>'<div><small>P'+x+'</small><br><b>'+fmtClose(q['p'+x])+'</b></div>').join('')+'</div>':''}
          <p class="xs muted">交割合约　${q?.contracts.join('、')||'无'}</p></div>`;
      }).join('')+'<div class="card xs muted">仅比较相同交割月份、相同剩余期限的前十个交割年。每腿成交至少 100 手。至少 3 个独立交割年和 30 个观察日，缺年不补。Z 按对数比值计算。</div>';
    }
    if (ratioTab === 'retest') {
      const cr = data.research.retest.crossRatios;
      return `
        ${seg}
        <div class="card">
          <div class="card-head">
            <span class="card-title">五组同尺度分月规则回放（bp）</span>
            <span class="chip chip-warn">2701 五组同误</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th class="sticky-col">比值</th><th class="tr-num">前15笔</th><th class="tr-num">2701</th><th class="tr-num">16笔均值</th><th class="tr-num">盈利</th><th class="tr-num">最差元</th></tr></thead>
              <tbody>
                ${cr.map(r => `
                  <tr>
                    <td class="sticky-col"><b>${esc(r.key)}</b></td>
                    <td class="tr-num tabular ${r.avg15bp>=0?'pos':'neg'}">${fmtSign(r.avg15bp, 1)}</td>
                    <td class="tr-num tabular neg">${fmtSign(r.bp2701, 1)}</td>
                    <td class="tr-num tabular ${r.avg16bp>=0?'pos':'neg'}"><b>${fmtSign(r.avg16bp, 1)}</b></td>
                    <td class="tr-num tabular">${esc(r.wins)}</td>
                    <td class="tr-num tabular neg">${r.worstYuan.toLocaleString()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <p class="xs muted" style="margin:10px 0 0;line-height:1.55">
            <b>核心警示：</b>2701 五组比值全部先回归，但分月规则全部误选顺势。<b>J/I</b> 前 15 笔有 13 笔为低侧且去首日后转亏（−5,962 元）；<b>RB/J</b> 值得保留简单回归对照（+101.9 bp），但改至 2σ 门槛后也转亏。
          </p>
        </div>
      `;
    }

    return start + data.ratios.map(r => {
      const m = quote(r.key);
      const q = closeStats(r.key);
      const [a,b] = r.key.split('/');
      const line = m ? `${a}${m.contractYm}　${m.closes[a]} ÷ ${b}${m.contractYm}　${m.closes[b]}` : '缺少同日双腿收盘价，暂停计算';
      return `<div class="card">
        <div class="card-head"><span class="card-title">${esc(r.name)} · ${r.key}</span><span class="xs muted">${m ? esc(m.updatedAt) : '待核验'}</span></div>
        <div class="xs muted tabular">${line}</div>
        ${m?.sources?`<div class="xxs muted">来源　${esc(m.sources[a])} / ${esc(m.sources[b])}${m.conflict?' · 跨源冲突，暂停信号':''}</div>`:''}
        <div style="display:flex;align-items:center;justify-content:space-between"><b class="tabular" style="font-size:23px">${fmtClose(m?.latest)}</b>${sparkSvg(m?.history,cssVar('--primary','#276596'))}</div>
        <div class="xs muted tabular">${referenceText(m,q)}</div></div>`;
    }).join('');
  }

  const BASIS = 'fixed-close-v1';
  const fmtClose = v => Number.isFinite(v) ? v.toFixed(5) : '—';
  function monthTabs() {
    return '<div class="seg">' + ['m01','m05','m09'].map(k =>
      `<button class="${ratioMonth===k?'active':''}" onclick="window.__app.setRatioMonth('${k}')">${esc(data.meta.ratioBasis===BASIS ? data.ratios[0][k].contractYm : k.slice(1))} 合约</button>`).join('') + '</div>';
  }
  function quote(key) {
    const m = data.ratios.find(r=>r.key===key)?.[ratioMonth];
    const [a,b] = key.split('/');
    if (data.meta.ratioBasis!==BASIS || m?.priceField!=='close' || m.status!=='live'
      || m.updatedAt!==data.meta.cutoffs.market || !m.contractYm.endsWith(ratioMonth.slice(1))
      || !(m.closes?.[a]>0 && m.closes?.[b]>0) || m.latest!==m.closes[a]/m.closes[b]) return null;
    return m;
  }
  function closeStats(key) {
    const lab=data.lab, m=lab?.months?.[ratioMonth];
    if (lab?.basis!==BASIS || lab.date!==data.meta.cutoffs.market || m?.ym!==quote(key)?.contractYm) return null;
    return m?.pairs[key]?.q;
  }
  function referenceText(m,q) {
    if (!m || !q) return '同月同期限收盘价基准待核验';
    const n=q.contracts.length+' 个合约 / '+q.n+' 日';
    if (!q.p50) return n+' · 样本不足';
    const stats=Object.values(data.lab.months[ratioMonth].pairs).find(p=>p.q===q);
    const rank=stats?.conflict ? '来源冲突，仅供核对' : !stats?.liquid ? '量仓不足，仅供观察' : window.research.expired(data)||data.lab.end!==m.updatedAt ? '更新延迟' : '分位 '+q.rank.toFixed(1)+'% · Z '+(Number.isFinite(q.z)?q.z.toFixed(2):'—');
    return `${rank} · P50 ${fmtClose(q.p50)} · ${n} · 偏离 ${fmtSign((m.latest/q.p50-1)*100,2,'%')}`;
  }

  // ---- CYCLE 159 (3 Tabs: query / decomp / trades) ----
  function viewCycle159() {
    const seg = `
      <div class="seg">
        <button class="${c159Tab==='query'?'active':''}" onclick="window.__app.set159Tab('query')">收盘对照</button>
        <button class="${c159Tab==='decomp'?'active':''}" onclick="window.__app.set159Tab('decomp')">30笔拆解</button>
        <button class="${c159Tab==='trades'?'active':''}" onclick="window.__app.set159Tab('trades')">16笔分月</button>
      </div>
    `;
    const rt = data.research.retest;
    if (c159Tab === 'decomp') {
      const s = rt.summary30;
      return `
        ${seg}
        <div class="card">
          <div class="card-head">
            <span class="card-title">十年 30 次首次偏离：三种结局</span>
            <span class="chip chip-err">均值 −1,443 元</span>
          </div>
          <div class="grid-3">
            <div class="kpi-box"><div class="kpi-label">先回归</div><div class="kpi-val pos tabular">${s.firstRevert}</div><div class="kpi-sub tabular">均 +19,774</div></div>
            <div class="kpi-box"><div class="kpi-label">先扩大</div><div class="kpi-val neg tabular">${s.firstExpand}</div><div class="kpi-sub tabular">均 −13,308</div></div>
            <div class="kpi-box"><div class="kpi-label">均未触及</div><div class="kpi-val tabular">${s.timeout}</div><div class="kpi-sub tabular">均 −4,928</div></div>
          </div>
          <p class="xs muted" style="margin:10px 0 0;line-height:1.55">30 次中最终 18 次回归，但 <b>8 次先越过风险线</b>（中位用时 39 日），真正等得到的先回归仅 10 次（中位 9.5 日）。</p>
        </div>

        <div class="card">
          <div class="card-title" style="margin-bottom:8px">分交割月表现</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>月</th><th class="tr-num">最终回归</th><th class="tr-num">先回归</th><th class="tr-num">回归天数</th><th class="tr-num">净均值元</th></tr></thead>
              <tbody>
                ${s.byMonth.map(m => `<tr>
                  <td><b>${m.month}</b></td>
                  <td class="tr-num tabular">${m.finalRevert}</td>
                  <td class="tr-num tabular">${m.firstRevert}</td>
                  <td class="tr-num tabular">${m.medDays}</td>
                  <td class="tr-num tabular ${m.avgPnl>=0?'pos':'neg'}"><b>${fmtSign(m.avgPnl)}</b></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-title" style="margin-bottom:8px">05 合约两侧：胜率相同，盈亏相反</div>
          ${rt.asymmetry05.map(a => `
            <div class="kpi-box" style="margin-bottom:8px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <b>${esc(a.side)} · ${esc(a.action)}</b>
                <span class="chip">先回归 ${a.firstRevert}</span>
              </div>
              <div class="xs tabular" style="margin-top:4px">
                均值 <b class="${a.avgPnl>=0?'pos':'neg'}">${fmtSign(a.avgPnl)} 元</b> · 最差 <b class="neg">${fmtSign(a.worst)} 元</b>
              </div>
              ${a.note ? `<div class="xxs muted" style="margin-top:3px">${esc(a.note)}</div>` : ''}
            </div>
          `).join('')}
        </div>

        <div class="card">
          <div class="card-title" style="margin-bottom:8px">规则对照（16 笔含 2701）</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th class="sticky-col">规则</th><th class="tr-num">前15均</th><th class="tr-num">2701</th><th class="tr-num">16均</th><th class="tr-num">双倍成本</th></tr></thead>
              <tbody>
                ${rt.ruleCompare.map(rc => `<tr>
                  <td class="sticky-col"><b>${esc(rc.rule)}</b></td>
                  <td class="tr-num tabular ${rc.avg15>=0?'pos':'neg'}">${fmtSign(rc.avg15)}</td>
                  <td class="tr-num tabular ${rc.pnl2701>=0?'pos':'neg'}">${fmtSign(rc.pnl2701)}</td>
                  <td class="tr-num tabular ${rc.avg16>=0?'pos':'neg'}"><b>${fmtSign(rc.avg16)}</b></td>
                  <td class="tr-num tabular ${rc.doubleCost>=0?'pos':'neg'}">${fmtSign(rc.doubleCost)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (c159Tab === 'trades') {
      const maxAbs = 82000;
      return `
        ${seg}
        <div class="card">
          <div class="card-head">
            <span class="card-title">分月策略 16 笔逐笔净额（元）</span>
            <span class="chip chip-warn">2701 吞掉前15笔 76% 盈利</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${rt.monthlyTrades16.map(t => {
              const pct = Math.min(100, Math.abs(t.pnl) / maxAbs * 100);
              return `
                <div style="display:grid;grid-template-columns:46px 38px 1fr 68px;align-items:center;gap:6px;font-size:12px">
                  <b class="tabular">${t.c}</b>
                  <span class="xxs muted">${t.dir}</span>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.max(3,pct).toFixed(1)}%;background:var(${t.pnl>=0?'--ok':'--err'})"></div></div>
                  <span class="tr-num tabular ${t.pnl>=0?'pos':'neg'}"><b>${fmtSign(t.pnl)}</b></span>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-title" style="margin-bottom:8px">仓位预算对尾部亏损的影响（前 15 笔）</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>方式</th><th class="tr-num">预算</th><th class="tr-num">净均值</th><th class="tr-num">最差一笔</th></tr></thead>
              <tbody>
                ${rt.riskSizing.map(rs => `<tr>
                  <td>${esc(rs.mode)}</td>
                  <td class="tr-num tabular">${esc(rs.budget)}</td>
                  <td class="tr-num tabular pos">${fmtSign(rs.avg)}</td>
                  <td class="tr-num tabular neg">${fmtSign(rs.worst)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <p class="xxs muted" style="margin:8px 0 0">单日标准差无法限定整笔损失（2701 入场风险仅 4,186 元，持有后仍亏 27,189 元）。</p>
        </div>
      `;
    }

    if (data.meta.ratioBasis!==BASIS) return seg+'<div class="card">等待固定合约收盘价</div>';
    const c = data.cycle159;
    const rows = data.ratios.find(r=>r.key==='J/JM');
    return seg + [c.frontContract,c.currentContract].map(ym => {
      const m = rows['m'+ym.slice(2)];
      if (m?.contractYm!==ym || m.status!=='live') return `<div class="card">${ym} · 收盘价待核验</div>`;
      const hist = m.history.slice(-20).map(x=>x.v).sort((a,b)=>a-b);
      const median = hist.length===20 ? (hist[9]+hist[10])/2 : null;
      return `<div class="card"><div class="card-title">J${ym} / JM${ym} · 收盘比值</div>
        <div class="xs muted">${esc(m.updatedAt)} · ${m.closes.J} ÷ ${m.closes.JM}</div>
        <div class="kpi-val tabular">${fmtClose(m.latest)}</div>
        <p class="xs">本合约 20 日中位数　${fmtClose(median)}</p>${sparkSvg(m.history,cssVar('--primary','#276596'))}</div>`;
    }).join('')+'<div class="xs muted">159 观察窗口保留原提前 15 日换月规则。分月面板另保留临近交割的 01、05、09 合约。</div>';
  }

  // ---- NEW: GEN-3 MODEL (利润激励 -> 产业行为 -> 供需再平衡) ----
  function computeG3Score() {
    const g = g3Inputs;
    const raw = 0.25 * g.incentive + 0.35 * g.behavior + 0.25 * g.rebalance + 0.15 * g.edge;
    const penalty = g.counterHit ? 25 : 0;
    const score = Math.max(0, Math.min(100, Math.round(raw - penalty)));
    let verdict = '观察待确认', cls = 'chip-warn', desc = '三阶传导尚未形成闭环，仅做旁路记录。';
    if (g.counterHit) {
      verdict = '反证警示 / 暂缓'; cls = 'chip-err';
      desc = '命中反证条件（如减产后库存反升或铁水续降），按 G3 硬规则不予放行。';
    } else if (g.behavior < 50) {
      verdict = '行为未兑现'; cls = 'chip-warn';
      desc = '利润虽有激励，但尚未看到真减产/控采行为（防重演 2301）。';
    } else if (score >= 70 && g.rebalance >= 55) {
      verdict = '旁路达标 · 可记录'; cls = 'chip-ok';
      desc = '激励、行为与供需确认三阶对齐，建议冻结记录进入 6 窗口前瞻考验。';
    }
    return { raw: Math.round(raw), penalty, score, verdict, cls, desc };
  }

  function g3OutHtml() {
    const res = computeG3Score();
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div>
          <div class="xxs muted">G3 综合传导分（含反证惩罚 −${res.penalty}）</div>
          <div class="tabular" style="font-size:32px;font-weight:750;line-height:1.1">${res.score}<span class="xs muted" style="font-weight:400"> / 100</span></div>
        </div>
        <span class="chip ${res.cls}">${esc(res.verdict)}</span>
      </div>
      <div class="bar-track" style="margin:8px 0"><div class="bar-fill" style="width:${res.score}%;background:${res.cls==='chip-ok'?'var(--ok)':res.cls==='chip-err'?'var(--err)':'var(--warn)'}"></div></div>
      <div class="xs muted">${esc(res.desc)}</div>
    `;
  }

  function renderG3BacktestCard() {
    const raw = data?.gen3Model?.liveBacktest;
    const lb = raw?.ratioBasis===BASIS ? raw : null;
    const bt = lb?.publicProxyBacktest;
    const wStatus = lb?.weeklyCsvStatus;
    const csvEval = local.g3CsvEval;

    return `
      <div class="card">
        <div class="card-head">
          <span class="card-title">真实数据回测 & CSV 补录通道</span>
          <span class="chip ${bt ? 'chip-ok' : 'chip-warn'}">${bt ? '公开代理已实测' : '待 Actions 拉取'}</span>
        </div>
        <p class="xxs muted" style="margin:0 0 10px;line-height:1.55">
          说明：Mysteel/Wind 连续周度「焦企开工率 / 焦炭总库存」属付费专有数据，<b>绝不伪造</b>。本卡片展示 ① GitHub Actions 实拉的 <b>2022 年起固定合约收盘价回放</b>，以及 ② 供你直接导入自有 CSV 对旧报告事件分组的通道。
        </p>

        ${lb?.extendedProxy?`<div class="kpi-box xs">
          <b>全部已覆盖窗口 · ${esc(lb.extendedProxy.window)}</b>
          <p>${lb.extendedProxy.tradingDays} 个观察日 · ${lb.extendedProxy.eventCount} 次事件</p>
          ${lb.extendedProxy.summaries.map(x=>`<p>${esc(x.name)} · ${x.n} 次，先回归 ${x.r}、先扩大 ${x.a}、超时 ${x.t}</p>`).join('')}
          <p class="muted">以下单列 2022 年起的同规则对照。止盈先于止损的频率与扣成本胜率定义不同。</p>
        </div>`:''}
        ${bt ? `
          <div class="xxs muted tabular" style="margin-bottom:6px">样本：${esc(bt.window)}（${bt.tradingDays} 交易日 · ${bt.eventCount} 次 |Z|≥1.5 事件 · 扣 4bp 假设成本，四品种归档缺失窗口 ${lb.missing?.join("、") || "无"}）</div>
          <div class="table-wrap" style="margin-bottom:10px">
            <table>
              <thead><tr><th class="sticky-col">方案（固定合约收盘）</th><th class="tr-num">笔数</th><th class="tr-num">先回归</th><th class="tr-num">胜率</th><th class="tr-num">均bp</th></tr></thead>
              <tbody>
                ${(bt.summaries || []).map(s => `
                  <tr>
                    <td class="sticky-col"><b>${esc(s.name)}</b></td>
                    <td class="tr-num tabular">${s.n}</td>
                    <td class="tr-num tabular">${s.revertRate ?? 0}%</td>
                    <td class="tr-num tabular">${s.winRate}%</td>
                    <td class="tr-num tabular ${s.avgBp>=0?'pos':'neg'}"><b>${fmtSign(s.avgBp, 1)}</b></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `<div class="kpi-box xxs muted" style="margin-bottom:10px">正在等待首次 Gen-3 公开因子拉取任务完成（运行 <code>backtest-gen3.yml</code> 后自动呈现）。</div>`}

        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">
          <a class="btn btn-sm" href="./data/coke_weekly_template.csv" download="coke_weekly_template.csv">下载周度模板 CSV</a>
          ${lb?.csvFiles?.daily ? `<a class="btn btn-sm" href="${esc(lb.csvFiles.daily)}" download="j_jm_daily_2022_2026.csv">下载固定合约收盘归档</a>` : ''}
          ${lb?.csvFiles?.basis ? `<a class="btn btn-sm" href="${esc(lb.csvFiles.basis)}" download="j_jm_spot_basis_2022_2026.csv">下载真实基差 CSV</a>` : ''}
          <label class="btn btn-primary btn-sm" style="cursor:pointer">
            上传周度 CSV 立即回测
            <input type="file" accept=".csv,text/csv" style="display:none" onchange="window.__app.uploadG3WeeklyCsv(this)" />
          </label>
        </div>

        ${csvEval ? `
          <div class="kpi-box" style="margin-top:6px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
              <b class="xs">本地 CSV 旧事件分组：${esc(csvEval.fileName)}</b>
              <button class="btn btn-sm" onclick="window.__app.clearG3CsvEval()">清除</button>
            </div>
            <div class="xxs muted">共 ${csvEval.totalRows} 行 · 严格防未来匹配 <b>${csvEval.matched}/12</b> 个报告事件</div>
            <div class="grid-2" style="margin-top:6px">
              <div class="xxs"><b>S1/S2 对齐组</b>：${csvEval.aligned.r}/${csvEval.aligned.n} 回归 · <span class="${csvEval.aligned.pnl>=0?'pos':'neg'}">${fmtSign(csvEval.aligned.pnl)} 元</span></div>
              <div class="xxs"><b>错配组</b>：${csvEval.misaligned.r}/${csvEval.misaligned.n} 回归 · <span class="${csvEval.misaligned.pnl>=0?'pos':'neg'}">${fmtSign(csvEval.misaligned.pnl)} 元</span></div>
            </div>
          </div>
        ` : (wStatus?.aligned ? `
          <div class="kpi-box" style="margin-top:6px">
            <b class="xs">仓库周度 CSV（data/coke_weekly.csv）已生效</b>
            <div class="grid-2" style="margin-top:6px">
              <div class="xxs"><b>对齐组</b>：${wStatus.aligned.r}/${wStatus.aligned.n} 回归 · <span class="${wStatus.aligned.pnl>=0?'pos':'neg'}">${fmtSign(wStatus.aligned.pnl)} 元</span></div>
              <div class="xxs"><b>错配组</b>：${wStatus.misaligned.r}/${wStatus.misaligned.n} 回归 · <span class="${wStatus.misaligned.pnl>=0?'pos':'neg'}">${fmtSign(wStatus.misaligned.pnl)} 元</span></div>
            </div>
          </div>
        ` : `<div class="xxs muted">${esc(wStatus?.note || '提示：将你的 Mysteel/Wind 周度导出按模板列名上传，即可在手机本地即时验证 S1/S2 筛选增益。')}</div>`)}
      </div>
    `;
  }

  function viewGen3() {
    const g3 = data.gen3Model;
    return `
      <div class="card" style="border-color:color-mix(in srgb, var(--primary) 40%, var(--border))">
        <div class="card-head">
          <span class="card-title">${esc(g3.name)}</span>
          <span class="chip chip-primary">${esc(g3.version)}</span>
        </div>
        <p class="xs muted" style="margin:0;line-height:1.6">${esc(g3.coreThesis)}</p>
      </div>

      <button class="btn btn-primary" onclick="window.__app.openLab('industry')">查看最新产业数据与基差</button>
      <p class="xs muted">旧事件复核须填 published（实际发布日期）和 source_note，开工与库存周变均不可缺。</p>
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">交互式 G3 门控评估器（旧案例参数）</div>
        <div id="g3-out" class="kpi-box" style="margin-bottom:12px">${g3OutHtml()}</div>
        <div style="display:flex;flex-direction:column;gap:10px">
          <label class="fl"><span>S0 利润激励（权重 25%）：<b id="g3-l-inc" class="tabular">${g3Inputs.incentive}</b></span>
            <input type="range" min="0" max="100" value="${g3Inputs.incentive}" oninput="window.__app.setG3('incentive',this.value)" />
          </label>
          <label class="fl"><span>S1 产业行为响应（权重 35%）：<b id="g3-l-beh" class="tabular">${g3Inputs.behavior}</b></span>
            <input type="range" min="0" max="100" value="${g3Inputs.behavior}" oninput="window.__app.setG3('behavior',this.value)" />
          </label>
          <label class="fl"><span>S2 供需/基差确认（权重 25%）：<b id="g3-l-reb" class="tabular">${g3Inputs.rebalance}</b></span>
            <input type="range" min="0" max="100" value="${g3Inputs.rebalance}" oninput="window.__app.setG3('rebalance',this.value)" />
          </label>
          <label class="fl"><span>S3 距离赔率/R-A-T（权重 15%）：<b id="g3-l-edg" class="tabular">${g3Inputs.edge}</b></span>
            <input type="range" min="0" max="100" value="${g3Inputs.edge}" oninput="window.__app.setG3('edge',this.value)" />
          </label>
          <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
            <span>触发反证否决（如减产后库存反升/铁水续降）</span>
            <input type="checkbox" ${g3Inputs.counterHit?'checked':''} onchange="window.__app.setG3Flag(this.checked)" style="width:18px;height:18px;accent-color:var(--err)" />
          </label>
          <div style="display:flex;gap:8px">
            <button class="btn btn-primary" style="flex:1" onclick="window.__app.saveG3Log()">保存至 2705 旁路日志</button>
            <button class="btn" onclick="window.__app.resetG3()">重置</button>
          </div>
        </div>
      </div>

      ${local.g3ShadowLog.length ? `
        <div class="card">
          <div class="card-title" style="margin-bottom:8px">本地旁路记录（t0 快照 · ${local.g3ShadowLog.length} 条）</div>
          ${local.g3ShadowLog.slice(0, 5).map(l => `
            <div class="kpi-box" style="margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:8px">
              <div class="xxs">
                <b class="tabular">${esc(l.date)}</b> · 得分 <b>${l.score}</b>（S0:${l.inc}/S1:${l.beh}/S2:${l.reb}/S3:${l.edg}）${l.counter?' · <span class="neg">反证</span>':''}
              </div>
              <span class="chip">${esc(l.verdict)}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <!-- Live Real-Data G3 Backtest + CSV Downloads & Upload -->
      ${renderG3BacktestCard()}

      <!-- 3-Generation Comparison -->
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">三代模型演进对比</div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${g3.generations.map(g => `
            <div class="kpi-box">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <b>${esc(g.gen)} · ${esc(g.name)}</b>
              </div>
              <div class="xxs muted" style="margin-top:4px"><b>输入：</b>${esc(g.inputs)}</div>
              <div class="xxs muted" style="margin-top:2px"><b>证据：</b>${esc(g.evidence)}</div>
              <div class="xxs warn-text" style="margin-top:2px"><b>边界：</b>${esc(g.limitation)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- 4 Stages -->
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">G3 三阶传导＋赔率层结构</div>
        ${g3.stages.map(s => `
          <div class="kpi-box" style="margin-bottom:8px">
            <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">
              <b>${esc(s.title)}</b><span class="xxs muted">${esc(s.timing)}</span>
            </div>
            <div class="xxs muted" style="margin:4px 0">${esc(s.desc)}</div>
            <div style="display:flex;flex-wrap:wrap;gap:4px">
              ${s.metrics.map(m => `<span class="chip">${esc(m)}</span>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>

      <!-- Inventory Quadrants -->
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">四象限库存判别（取代单一厂库旬变）</div>
        <div class="grid-2">
          ${g3.quadrants.map(q => `
            <div class="kpi-box">
              <b class="xs">${esc(q.code)}</b>
              <div class="xxs" style="color:var(--primary);margin:2px 0">${esc(q.cond)}</div>
              <div class="xxs muted">${esc(q.meaning)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- 2301 vs 2409 Counterexample -->
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">${esc(g3.counterCase.title)}</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col">维度</th><th>2301 (失败)</th><th>2409 (成功)</th></tr></thead>
            <tbody>
              ${g3.counterCase.rows.map(r => `<tr>
                <td class="sticky-col"><b>${esc(r.item)}</b></td>
                <td style="white-space:normal;min-width:160px">${esc(r.c2301)}</td>
                <td style="white-space:normal;min-width:160px">${esc(r.c2409)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="xs muted" style="margin:8px 0 0">${esc(g3.counterCase.lesson)}</p>
      </div>

      <!-- Promotion Criteria -->
      <div class="card">
        <div class="card-title" style="margin-bottom:6px">晋级实盘参考的硬标准</div>
        <ul class="xs muted" style="margin:0;padding-left:18px;line-height:1.65">
          ${g3.promotionCriteria.map(c => `<li>${esc(c)}</li>`).join('')}
        </ul>
      </div>
    `;
  }

  // ---- NEW: CONDITIONAL REGRESSION REPORT (12 Windows) ----
  function viewCondReg() {
    const cr = data.research.conditional;
    const seg = `
      <div class="seg">
        <button class="${condTab==='models'?'active':''}" onclick="window.__app.setCondTab('models')">11 方案与校准</button>
        <button class="${condTab==='coke'?'active':''}" onclick="window.__app.setCondTab('coke')">吨焦盈亏 12 笔</button>
        <button class="${condTab==='robust'?'active':''}" onclick="window.__app.setCondTab('robust')">换样本与改法</button>
      </div>
    `;

    if (condTab === 'coke') {
      return `
        ${seg}
        <div class="card">
          <div class="card-head">
            <span class="card-title">偏离方向 × 焦化盈亏（2×2）</span>
            <span class="chip">Fisher p≈0.57</span>
          </div>
          <div class="grid-2">
            ${cr.matrix2x2.map(m => `
              <div class="kpi-box">
                <div class="xs"><b>${esc(m.combo)}</b>（${m.n} 次）</div>
                <div class="tabular ${m.pnl>=0?'pos':'neg'}" style="font-size:16px;font-weight:700;margin-top:2px">${fmtSign(m.pnl)} 元</div>
                <div class="xxs muted">先回归 ${m.r}/${m.n} · 盈利 ${m.w}/${m.n}</div>
                <div class="xxs muted" style="margin-top:2px">${esc(m.contracts)}</div>
              </div>
            `).join('')}
          </div>
        </div>
        <div class="card">
          <div class="card-title" style="margin-bottom:8px">12 次煤焦比逐笔核对</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th class="sticky-col">合约</th><th class="tr-num">J/JM</th><th class="tr-num">Z</th><th class="tr-num">吨焦元</th><th>结局</th><th class="tr-num">净额元</th></tr></thead>
              <tbody>
                ${cr.cokeProfit12.map(x => `<tr>
                  <td class="sticky-col tabular"><b>${esc(x.c)}</b></td>
                  <td class="tr-num tabular">${x.ratio.toFixed(4)}</td>
                  <td class="tr-num tabular">${fmtSign(x.z, 2)}</td>
                  <td class="tr-num tabular">${x.cokeP===null?'待核':fmtSign(x.cokeP)}</td>
                  <td><span class="chip ${x.out==='回归'?'chip-ok':x.out==='扩大'?'chip-err':'chip-warn'}">${esc(x.out)}</span></td>
                  <td class="tr-num tabular ${x.pnl>=0?'pos':'neg'}"><b>${fmtSign(x.pnl)}</b></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (condTab === 'robust') {
      return `
        ${seg}
        <div class="card">
          <div class="card-title" style="margin-bottom:8px">两种事后对照改法</div>
          ${cr.fixes.map(f => `
            <div class="kpi-box" style="margin-bottom:8px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <b class="xs">${esc(f.name)}</b>
                <span class="chip chip-primary tabular">${f.bpBefore} → ${f.bpAfter} bp</span>
              </div>
              <div class="xxs muted" style="margin-top:4px">${esc(f.note)}</div>
            </div>
          `).join('')}
        </div>
        <div class="card">
          <div class="card-title" style="margin-bottom:8px">换样本稳健性（每机会 bp）</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th class="sticky-col">范围</th><th class="tr-num">全做</th><th class="tr-num">市场</th><th class="tr-num">加利润</th><th class="tr-num">联合</th></tr></thead>
              <tbody>
                ${cr.robustness.map(r => `<tr>
                  <td class="sticky-col"><b>${esc(r.scope)}</b></td>
                  <td class="tr-num tabular ${r.all>=0?'pos':'neg'}">${fmtSign(r.all,2)}</td>
                  <td class="tr-num tabular ${r.mkt>=0?'pos':'neg'}">${fmtSign(r.mkt,2)}</td>
                  <td class="tr-num tabular ${r.prof>=0?'pos':'neg'}">${fmtSign(r.prof,2)}</td>
                  <td class="tr-num tabular ${r.joint>=0?'pos':'neg'}">${fmtSign(r.joint,2)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    // models + calibration SVG
    const cMuted = cssVar('--muted', '#888');
    const c1 = cssVar('--c1', '#3b82f6');
    const c2 = cssVar('--c3', '#f59e0b');
    const calSvg = cr.calibration.map((b, i) => {
      const y = 16 + i * 36;
      const wp = b.pred / 100 * 195;
      const wa = b.actual / 100 * 195;
      return `
        <text x="58" y="${y+14}" text-anchor="end" font-size="11" fill="${cMuted}">${b.bucket}</text>
        <rect x="66" y="${y+2}" width="${wp.toFixed(1)}" height="9" rx="3" fill="${c1}"/>
        <text x="${66+wp+4}" y="${y+10}" font-size="10" fill="${cMuted}">预 ${b.pred}%</text>
        <rect x="66" y="${y+14}" width="${wa.toFixed(1)}" height="9" rx="3" fill="${c2}"/>
        <text x="${66+wa+4}" y="${y+22}" font-size="10" fill="${cMuted}">实 ${b.actual}%</text>
      `;
    }).join('');

    return `
      ${seg}
      <div class="card">
        <div class="grid-3">
          <div class="kpi-box"><div class="kpi-label">先回归</div><div class="kpi-val pos tabular">${cr.outcomes.R}</div><div class="kpi-sub">/ 60 次</div></div>
          <div class="kpi-box"><div class="kpi-label">先扩大</div><div class="kpi-val neg tabular">${cr.outcomes.A}</div><div class="kpi-sub">/ 60 次</div></div>
          <div class="kpi-box"><div class="kpi-label">未触及</div><div class="kpi-val tabular">${cr.outcomes.T}</div><div class="kpi-sub">/ 60 次</div></div>
        </div>
        <p class="xs muted" style="margin:10px 0 0;line-height:1.55">${esc(cr.verdict)}</p>
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">联合模型概率校准图（警惕过度自信）</span>
          <span class="chip chip-err">75%+ 档仅 33.3%</span>
        </div>
        <svg viewBox="0 0 330 162" style="width:100%;height:auto">${calSvg}</svg>
      </div>

      <div class="card">
        <div class="card-title" style="margin-bottom:8px">11 方案滚动回放（bp）</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col">方案</th><th class="tr-num">入选</th><th class="tr-num">先回归</th><th class="tr-num">Brier</th><th class="tr-num">每机会bp</th><th class="tr-num">双倍bp</th></tr></thead>
            <tbody>
              ${cr.strategies.map(st => `<tr>
                <td class="sticky-col"><b>${esc(st.name)}</b></td>
                <td class="tr-num tabular">${st.n}</td>
                <td class="tr-num tabular">${st.r}</td>
                <td class="tr-num tabular muted">${st.brier!==null?st.brier.toFixed(4):'—'}</td>
                <td class="tr-num tabular ${st.bp>0?'pos':st.bp<0?'neg':''}"><b>${fmtSign(st.bp,2)}</b></td>
                <td class="tr-num tabular ${st.bp2x>0?'pos':st.bp2x<0?'neg':''}">${fmtSign(st.bp2x,2)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ---- NEW: 2705 FORWARD OBSERVATION ----
  function viewSnap2705() {
    const s = data.research.snapshot2705;
    const ms = s.mysteel;
    const nt = data.research.conditional.nextThreshold;
    return `
      <div class="card">
        <div class="card-head">
          <span class="card-title">2705 冻结截面（${esc(s.asOf)}）</span>
          <span class="chip chip-primary">门槛 ${nt.breakevenPct}%</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col">比值</th><th class="tr-num">原报告值</th><th class="tr-num">9–11月中枢</th><th class="tr-num">偏离σ</th><th class="tr-num">12月分位</th><th>05历史</th></tr></thead>
            <tbody>
              ${s.ratios.map(r => `<tr>
                <td class="sticky-col"><b>${esc(r.key)}</b></td>
                <td class="tr-num tabular"><b>${r.val.toFixed(4)}</b></td>
                <td class="tr-num tabular muted">${r.center.toFixed(4)}</td>
                <td class="tr-num tabular ${Math.abs(r.z)>=1.5?'warn-text':''}">${fmtSign(r.z,2)}</td>
                <td class="tr-num tabular">${r.decPct}%</td>
                <td><span class="chip">${esc(r.histDir)}</span></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        ${s.live?.priceField==='close' ? `<div class="xxs muted tabular" style="margin-top:8px">2705 固定合约收盘价 (${esc(s.live.updatedAt)})：J ${s.live.prices.J} · JM ${s.live.prices.JM} · RB ${s.live.prices.RB} · I ${s.live.prices.I}</div>` : ''}
      </div>

      <div class="grid-2">
        <div class="kpi-box"><div class="kpi-label">独立焦企吨焦利润</div><div class="kpi-val neg tabular">${ms.cokeProfitYuan} 元</div><div class="kpi-sub">前周 ${ms.cokeProfitPrev} · ${ms.cokeProfitDate}</div></div>
        <div class="kpi-box"><div class="kpi-label">247 家日均铁水</div><div class="kpi-val tabular">${ms.hotMetal} 万吨</div><div class="kpi-sub neg">周减 ${Math.abs(ms.hotMetalWow)} · 盈利 ${ms.millProfitPct}%</div></div>
        <div class="kpi-box"><div class="kpi-label">45 港进口矿库存</div><div class="kpi-val tabular">${ms.portOreInv.toLocaleString()} 万吨</div><div class="kpi-sub neg">周增 ${ms.portOreWow}</div></div>
        <div class="kpi-box"><div class="kpi-label">下一窗口盈亏平衡率</div><div class="kpi-val tabular">${nt.breakevenPct}%</div><div class="kpi-sub">G +${nt.G} / L ${nt.L} bp</div></div>
      </div>

      <div class="card">
        <div class="card-title" style="margin-bottom:8px">近期产业事件（旁路记录）</div>
        ${s.events.map(e => `<div class="kpi-box" style="margin-bottom:6px"><div class="xxs"><b>${esc(e.date)}</b> · ${esc(e.source)}</div><div class="xs muted" style="margin-top:2px">${esc(e.note)}</div></div>`).join('')}
      </div>

      <div class="card">
        <div class="card-title" style="margin-bottom:8px">前瞻验证三条假设</div>
        ${s.hypotheses.map(h => `
          <div class="kpi-box" style="margin-bottom:8px">
            <b class="xs">${esc(h.name)}</b>
            <div class="xxs muted" style="margin-top:3px">验证：${esc(h.check)}</div>
            <div class="xxs warn-text" style="margin-top:2px">反证：${esc(h.falsify)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  // ---- CALCULATORS ----
  function calcRebarHtml() {
    const c = calcRebar;
    const coke = (c.coke * c.j) / c.yieldR;
    const iron = (c.iron * c.i) / c.yieldR;
    const total = coke + iron + c.fee;
    const p = c.rb - total;
    const maxB = Math.max(c.rb, total, 1);
    return `
      <div class="xxs muted">高炉螺纹盘面利润（试算）</div>
      <div class="tabular ${p >= 0 ? 'pos' : 'neg'}" style="font-size:30px;font-weight:750;margin:2px 0 8px">${p >= 0 ? '+' : ''}${p.toFixed(1)} <span class="xs muted" style="font-weight:400">元/吨</span></div>
      <div style="display:flex;flex-direction:column;gap:6px" class="xs">
        <div><div style="display:flex;justify-content:space-between"><span>焦炭折算</span><span class="tabular">${coke.toFixed(1)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${(coke/maxB*100).toFixed(1)}%;background:var(--c1)"></div></div></div>
        <div><div style="display:flex;justify-content:space-between"><span>铁矿折算</span><span class="tabular">${iron.toFixed(1)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${(iron/maxB*100).toFixed(1)}%;background:var(--c2)"></div></div></div>
        <div><div style="display:flex;justify-content:space-between"><span>加工费</span><span class="tabular">${c.fee.toFixed(1)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${(c.fee/maxB*100).toFixed(1)}%;background:var(--c3)"></div></div></div>
      </div>
    `;
  }

  function calcSpreadHtml() {
    const s = calcSpread;
    const m = quote(s.key);
    if (!m) return '<div class="card-title">'+esc(s.key)+' · 收盘价待核验</div><p class="xs">缺少同日同月双腿收盘价，暂停试算。</p>';
    const [a,b] = s.key.split('/');
    const lots = code=>data.contracts.find(c=>c.code===code).lot;
    const v1 = m.closes[a]*lots(a)*s.la, v2 = m.closes[b]*lots(b)*s.lb;
    return `<div class="xs muted">${esc(m.updatedAt)} · ${a}${m.contractYm} / ${b}${m.contractYm} 收盘比值</div>
      <div class="tabular" style="font-size:30px;font-weight:750">${fmtClose(m.latest)}</div>
      <div class="xs tabular">${referenceText(m,closeStats(s.key))}</div>
      <div class="xs muted tabular">双腿名义金额　${v1.toLocaleString()} / ${v2.toLocaleString()} 元</div>`;
  }

  function calcBasisHtml() {
    const b = calcBasis;
    const diff = b.spot - b.fut;
    const pct = b.spot ? diff / b.spot * 100 : 0;
    const ann = b.days > 0 ? pct * (365 / b.days) : 0;
    return `
      <div class="xxs muted">基差（现货 − 期货）</div>
      <div class="tabular ${diff >= 0 ? 'pos' : 'neg'}" style="font-size:30px;font-weight:750;margin:2px 0">${diff >= 0 ? '+' : ''}${diff.toFixed(1)} <span class="xs muted" style="font-weight:400">元/吨</span></div>
      <div class="grid-2" style="margin-top:8px">
        <div class="kpi-box"><div class="kpi-label">基差率</div><div class="kpi-val tabular">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</div></div>
        <div class="kpi-box"><div class="kpi-label">年化升贴水</div><div class="kpi-val tabular">${ann >= 0 ? '+' : ''}${ann.toFixed(1)}%</div></div>
      </div>
    `;
  }

  function viewCalc() {
    let body = '';
    if (calcTab === 'rebar') {
      const c = calcRebar;
      body = `
        <div class="card"><div id="calc-out">${calcRebarHtml()}</div></div>
        <div class="card">
          <div class="grid-2">
            <label class="fl">螺纹钢 RB<input type="number" class="field tabular" value="${c.rb}" oninput="window.__app.setRebar('rb',this.value)" /></label>
            <label class="fl">焦炭 J<input type="number" class="field tabular" value="${c.j}" oninput="window.__app.setRebar('j',this.value)" /></label>
            <label class="fl">铁矿石 I<input type="number" class="field tabular" value="${c.i}" oninput="window.__app.setRebar('i',this.value)" /></label>
            <label class="fl">加工费<input type="number" class="field tabular" value="${c.fee}" oninput="window.__app.setRebar('fee',this.value)" /></label>
          </div>
          <label class="fl" style="margin-top:10px"><span>成材率 <b id="yield-lbl" class="tabular">${c.yieldR.toFixed(2)}</b></span>
            <input type="range" min="0.80" max="1.00" step="0.01" value="${c.yieldR}" oninput="window.__app.setRebar('yieldR',this.value)" />
          </label>
        </div>
      `;
    } else if (calcTab === 'spread') {
      const s = calcSpread;
      const m = quote(s.key);
      const [a,b] = s.key.split('/');
      body = `
        ${monthTabs()}
        <div class="card"><div id="calc-out">${calcSpreadHtml()}</div></div>
        <div class="card">
          <label class="fl" style="margin-bottom:10px">组合<select class="field" onchange="window.__app.setSpreadKey(this.value)">${data.ratios.map(r=>`<option value="${r.key}" ${r.key===s.key?'selected':''}>${r.name} (${r.key})</option>`).join('')}</select></label>
          <div class="grid-2">
            <div class="kpi-box">${a} 收盘价<br><b>${m?.closes[a] ?? '—'}</b></div>
            <div class="kpi-box">${b} 收盘价<br><b>${m?.closes[b] ?? '—'}</b></div>
            <label class="fl">分子手数<input type="number" min="1" class="field tabular" value="${s.la}" oninput="window.__app.setSpread('la',this.value)" /></label>
            <label class="fl">分母手数<input type="number" min="1" class="field tabular" value="${s.lb}" oninput="window.__app.setSpread('lb',this.value)" /></label>
          </div>
        </div>
      `;
    } else {
      const b = calcBasis;
      body = `
        <div class="card"><div id="calc-out">${calcBasisHtml()}</div></div>
        <div class="card">
          <div class="grid-2">
            <label class="fl">现货价<input type="number" class="field tabular" value="${b.spot}" oninput="window.__app.setBasis('spot',this.value)" /></label>
            <label class="fl">期货价<input type="number" class="field tabular" value="${b.fut}" oninput="window.__app.setBasis('fut',this.value)" /></label>
          </div>
          <label class="fl" style="margin-top:10px">距交割天数<input type="number" min="1" class="field tabular" value="${b.days}" oninput="window.__app.setBasis('days',this.value)" /></label>
        </div>
      `;
    }
    return `
      <div class="seg">
        <button class="${calcTab==='rebar'?'active':''}" onclick="window.__app.setCalcTab('rebar')">螺纹利润</button>
        <button class="${calcTab==='spread'?'active':''}" onclick="window.__app.setCalcTab('spread')">跨品种比值</button>
        <button class="${calcTab==='basis'?'active':''}" onclick="window.__app.setCalcTab('basis')">基差年化</button>
      </div>
      ${body}
    `;
  }

  // ---- MORE ----
  function viewMore() {
    const newItems = [
      ['gen3', '第三代模型 · 利润→行为→供需', '交互式 G3 门控评估器 · 2301 vs 2409 · 晋级标准'],
      ['condreg', '条件均值回归检验（12窗口）', '11方案回放 · 校准图 · 吨焦盈亏 2×2 · 稳健性'],
      ['snap2705', '2705 前瞻观察站', '12-22 截面 · Mysteel 高频 · 3 条待验假设']
    ];
    const items = [
      ['weekly', '产业周报存档', `盛达煤焦钢周报 · ${data.weekly.reportDate}`],
      ['rebar', '螺纹盘面利润与异常', '3 组复盘差额 + 2015 年均值差异核验'],
      ['estate', '地产与土地', `${data.estate.period} · 含本地最新月份补录`],
      ['workflow', '九步投研底稿', `${currentDesk()?.date||"等待更新"} · 个人复核 ${reviewedCount()}/9`],
      ['notes', '研究笔记与证据', `本地保存 ${local.notes.length} 条记录`],
      ['glossary', '合约规格与词典', '8 品种规格与 9 条核心术语'],
      ['sources', '数据自动更新状态', 'GitHub Actions / AKShare 源健康与备份']
    ];
    return `
      <div class="xxs muted" style="padding:0 4px;font-weight:600">2026-12-23 研究存档</div>
      <div class="list-group">
        ${newItems.map(([id, title, sub]) => `
          <button class="list-row" onclick="window.__app.go('${id}')">
            <div class="list-main">
              <div class="list-title" style="color:var(--primary)">${esc(title)}</div>
              <div class="list-sub">${esc(sub)}</div>
            </div>
            <span class="chip chip-primary">新</span>
          </button>
        `).join('')}
      </div>
      <div class="xxs muted" style="padding:0 4px;font-weight:600">基础模块</div>
      <div class="list-group">
        ${items.map(([id, title, sub]) => `
          <button class="list-row" onclick="window.__app.go('${id}')">
            <div class="list-main">
              <div class="list-title">${esc(title)}</div>
              <div class="list-sub">${esc(sub)}</div>
            </div>
            <span class="muted">›</span>
          </button>
        `).join('')}
      </div>
    `;
  }

  function viewWeekly() {
    const w = data.weekly;
    return `
      <div class="card"><div class="card-head"><span class="card-title">${esc(w.title)}</span><span class="chip">${esc(w.reportDate)}</span></div><p class="xs muted" style="margin:0">${esc(w.summary)}</p></div>
      <div class="grid-2">${w.metrics.map(m => `<div class="card card-tight"><div class="xxs muted">${esc(m.label)}</div><div class="tabular" style="font-size:17px;font-weight:700;margin-top:3px">${esc(m.value)}</div><div class="xxs ${m.tone==='pos'?'pos':m.tone==='neg'?'neg':'muted'}" style="margin-top:2px">${esc(m.wow)}</div></div>`).join('')}</div>
    `;
  }

  function viewRebar() {
    const r = data.rebarProfit;
    return `
      <div class="card">
        <div class="card-title">标准公式（元/吨钢）</div>
        <div class="kpi-box tabular" style="margin-top:8px;font-size:13px;font-weight:600">${esc(r.formula)}</div>
        ${r.latest !== null ? `<div class="xs ${r.latest<0?'neg':'pos'}" style="margin-top:8px">最新主力连续试算：<b>${r.latest} 元/吨</b>（${esc(r.updatedAt)}）</div>` : ''}
        <p class="xxs warn-text" style="margin:8px 0 0">${esc(r.note2015)}</p>
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">待核验历史复盘（3 组）</div>
        <div class="table-wrap"><table><thead><tr><th>区间</th><th class="tr-num">原表变动</th><th class="tr-num">复算</th><th class="tr-num">差额</th><th>状态</th></tr></thead><tbody>${r.anomalies.map(a => `<tr><td class="tabular">${esc(a.range)}</td><td class="tr-num tabular">${a.orig}</td><td class="tr-num tabular">${a.recalc}</td><td class="tr-num tabular neg"><b>${a.diff}</b></td><td><span class="chip chip-warn">${esc(a.status)}</span></td></tr>`).join('')}</tbody></table></div>
      </div>
    `;
  }

  function viewEstate() {
    const list = [...local.extraEstate, ...data.estate.kpis];
    return `
      <div class="grid-2">${list.map(k => `<div class="card card-tight"><div class="xxs muted">${esc(k.name)}</div><div style="display:flex;align-items:baseline;gap:4px;margin-top:3px;flex-wrap:wrap"><span class="tabular" style="font-size:18px;font-weight:700">${esc(k.value)}</span><span class="xxs muted nowrap">${esc(k.unit)}</span></div><div class="xxs neg tabular" style="margin-top:2px">同比 ${esc(k.yoy)}% · ${esc(k.source)}</div></div>`).join('')}</div>
      <div class="card"><div class="card-title" style="margin-bottom:8px">本地补录最新月份</div><form onsubmit="window.__app.addEstate(event)" style="display:flex;flex-direction:column;gap:8px"><div class="grid-2"><input id="est-name" class="field" placeholder="指标名" value="房屋新开工面积" required /><input id="est-val" class="field tabular" placeholder="累计值" required /><input id="est-unit" class="field" value="万平方米" required /><input id="est-yoy" class="field tabular" placeholder="同比数字 如 -23.1" required /></div><button type="submit" class="btn btn-primary">保存到手机本地</button></form></div>
    `;
  }

  function currentDesk() {
    const d=data?.desk;
    return d && d.date===data.meta.cutoffs.market && d.steps?.length===9 &&
      d.steps.every((s,i)=>s.id===WORKFLOW_STEPS[i].id) ? d : null;
  }

  function isReviewed(step) {
    const stamp=local.deskReviews?.[step.id];
    return !!stamp && stamp.date===currentDesk()?.date && stamp.content===JSON.stringify(step);
  }

  function deskMarkdown() {
    const d=currentDesk();
    if (!d) return '';
    const out=['# 黑色产业链九步投研底稿','', '行情日 '+d.date+' · 已复核 '+reviewedCount()+'/9',
      '','仅使用同一交易日、同交割年月的固定合约收盘价。产业和月度数据按各自观察日列示。'];
    if(window.research.expired(data)) out.push('','当前为历史快照，请核对最新行情。');
    d.steps.forEach((s,i)=>{
      out.push('', '## '+s.id+'　'+WORKFLOW_STEPS[i].title, '',s.summary+' · '+(isReviewed(s)?'已复核':'待复核'),'');
      s.lines.forEach(x=>out.push('- '+x));
      if(s.issues.length) out.push('','待核验或使用限制','',...s.issues.map(x=>'- '+x));
      const refs=Object.entries(s.sources);
      if(refs.length) out.push('',refs.map(([label,url])=>'['+label+']('+url+')').join(' · '));
      const note=local.deskNotes?.[d.date]?.[s.id];
      if(note?.trim()) out.push('','个人批注','','    '+note.replace(/\r?\n/g,'\n    '));
    });
    return out.join('\n')+'\n';
  }

  function viewWorkflow() {
    const d=currentDesk();
    if(!d) return '<div class="card">暂无与当前行情日一致的九步底稿，请联网刷新。此前的复核记录保留在本机。</div>';
    const n=d.steps.filter(s=>s.issues.length).length;
    const old=WORKFLOW_STEPS.filter(s=>local.reviews?.[s.id]).map(s=>s.id);
    const shortcuts=['audit',null,'industry','live','industry','estate','q10y','paths',null];
    return `<div class="card lab"><div class="card-head"><b>盘后底稿 · ${esc(d.date)}</b>
        <span class="chip chip-primary">复核 ${reviewedCount()}/9</span></div>
        <div class="xs muted">${n} 步有缺口或使用限制。复核只表示已阅读，数据有修订或换日需重核。批注只存本机，导出时包含当日批注。</div>
        ${old.length?`<p class="xs muted">旧版已核步骤 ${old.join('、')}，未计入本期。</p>`:''}
        <button class="btn btn-primary btn-sm" onclick="window.__app.exportDesk()">导出 Markdown 底稿</button>
      </div>`+d.steps.map((s,i)=>{
        const ok=isReviewed(s),dest=shortcuts[i],issues=s.issues,refs=Object.entries(s.sources);
        const note=local.deskNotes?.[d.date]?.[s.id]||'';
        const jump=dest==='estate'?"window.__app.go('estate')":`window.__app.openLab('${dest}')`;
        return `<details class="card lab paper" id="paper-${s.id}" ${i===8?'open':''}>
          <summary><span class="paper-state chip ${ok?'chip-ok':''}">${ok?'已复核':'待复核'}</span>
          <b>${s.id}　${esc(WORKFLOW_STEPS[i].title)}</b>
          <div class="xs muted">${esc(s.summary)}</div>
          ${issues.length?'<small>有待核验项或使用限制</small>':''}</summary>
          ${s.lines.map(x=>`<p class="tabular">${esc(x)}</p>`).join('')}
          ${issues.length?`<div class="kpi-box xs">${issues.map(x=>esc(x)).join('<br>')}</div>`:''}
          ${refs.length?`<p class="xs">${refs.map(([label,url])=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`).join(' · ')}</p>`:''}
          <textarea rows="2" class="field" aria-label="${s.id} 本机批注" placeholder="本机批注 · 输入后自动保存" oninput="window.__app.deskNote('${s.id}',this.value)">${esc(note)}</textarea>
          <div class="paper-actions">
          <button class="btn btn-primary btn-sm" onclick="window.__app.toggleStep('${s.id}')">${ok?'撤销复核':'标记已复核'}</button>
          ${dest?`<button class="btn btn-sm" onclick="${jump}">查看明细</button>`:''}
          ${i===8?'<button class="btn btn-sm" onclick="window.__app.exportDesk()">导出全部九步</button>':''}
          </div></details>`;
      }).join('');
  }

  function viewNotes() {
    return `
      <div class="card"><form onsubmit="window.__app.addNote(event)" style="display:flex;flex-direction:column;gap:8px"><input id="nt-title" class="field" placeholder="笔记标题" required /><div class="grid-2"><select id="nt-stance" class="field"><option>中性</option><option>偏多</option><option>偏空</option></select><button type="submit" class="btn btn-primary">新增本地笔记</button></div><textarea id="nt-body" class="field" rows="2" placeholder="记录核心论据或证伪条件…" required></textarea></form></div>
      ${local.notes.map(n => `<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div style="font-weight:650">${esc(n.title)}</div><button class="btn btn-sm" onclick="window.__app.delNote('${n.id}')">删</button></div><div style="display:flex;gap:6px;align-items:center;margin:6px 0"><span class="chip ${n.stance==='偏多'?'chip-ok':n.stance==='偏空'?'chip-err':''}">${esc(n.stance)}</span><span class="xxs muted tabular">${esc(n.date)}</span></div><p class="xs muted" style="margin:0">${esc(n.body)}</p></div>`).join('')}
    `;
  }

  function viewGlossary() {
    return `
      <div class="card"><div class="card-title" style="margin-bottom:8px">8 品种合约规格</div><div class="table-wrap"><table><thead><tr><th class="sticky-col">品种</th><th>代码</th><th>交易所</th><th class="tr-num">交易单位</th><th class="tr-num">最小跳</th></tr></thead><tbody>${data.contracts.map(c => `<tr><td class="sticky-col"><b>${esc(c.name)}</b></td><td><span class="chip">${esc(c.code)}</span></td><td>${esc(c.exchange)}</td><td class="tr-num tabular">${c.lot} 吨/手</td><td class="tr-num tabular">${c.tick} 元</td></tr>`).join('')}</tbody></table></div></div>
      <div class="list-group">${GLOSSARY.map(g => `<div class="list-row" style="cursor:default;align-items:flex-start;flex-direction:column;gap:3px"><div class="list-title">${esc(g.t)}</div><div class="list-sub">${esc(g.d)}</div></div>`).join('')}</div>
    `;
  }

  function viewSources() {
    const s = data.meta.sources || {};
    return `
      <div class="card"><div class="card-title">自动更新状态</div><p class="xs muted" style="margin:6px 0 10px">${esc(data.meta.dataModeLabel)}</p><div class="xxs muted tabular">快照生成于 ${generation()} 北京时间 · 行情日 ${esc(data.meta.cutoffs.market)}</div></div>
      <div class="list-group">${Object.entries(s).map(([k, v]) => `<div class="list-row" style="cursor:default"><div class="list-main"><div class="list-title">${esc(k)}</div><div class="list-sub">${esc(v.note)} · ${esc(v.updatedAt || '—')}</div></div><span class="chip ${v.status==='live'||v.status==='verified'?'chip-ok':v.status==='stale'?'chip-err':'chip-warn'}">${esc(v.status)}</span></div>`).join('')}</div>
      <div class="card" style="display:flex;flex-wrap:wrap;gap:8px"><button class="btn btn-primary" onclick="window.__app.exportBackup()">导出本地笔记与G3日志备份</button><button class="btn" onclick="window.__app.resetLocal()">重置本地数据</button></div>
    `;
  }

  // ---- Sheet ----
  function openSheet(html) { document.getElementById('sheet-panel').innerHTML = html; document.getElementById('sheet-backdrop').classList.remove('hidden'); }
  function closeSheet() { document.getElementById('sheet-backdrop').classList.add('hidden'); }

  function showInstallGuide() {
    const tip = isIos()
      ? '在 iPhone Safari 打开本页面 → 点底部「分享」↑ → 选「添加到主屏幕」→ 点「添加」。'
      : '在 Android Chrome / Edge 打开本页面 → 点右上角菜单 ⋮ → 选「安装应用」或「添加到主屏幕」。';
    openSheet(`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b style="font-size:16px">安装到手机主屏幕</b><button class="btn btn-sm" onclick="window.__app.closeSheet()">关闭</button></div><p class="xs muted" style="margin:0;line-height:1.6">${tip}</p>`);
  }

  async function triggerInstall() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (outcome === 'accepted') { local.installDismissed = true; saveLocal(); render(); }
      return;
    }
    showInstallGuide();
  }

  // ---- Public Handlers ----
  window.__app = {
    go, closeSheet, showInstallGuide, triggerInstall,
    dismissInstall() { local.installDismissed = true; saveLocal(); render(); },
    openLab(tab) { ratioTab=tab; go('ratios'); },
    lab(k,v) { window.research.set(k,v); render(); },
    setRatioTab(t) { ratioTab = t; go('ratios'); },
    setRatioMonth(m) { ratioMonth = m; render(); },
    set159Tab(t) { c159Tab = t; render(); },
    setCondTab(t) { condTab = t; render(); },
    setG3(k, v) {
      g3Inputs[k] = Number(v) || 0;
      const idMap = { incentive: 'g3-l-inc', behavior: 'g3-l-beh', rebalance: 'g3-l-reb', edge: 'g3-l-edg' };
      const lbl = document.getElementById(idMap[k]); if (lbl) lbl.textContent = g3Inputs[k];
      const out = document.getElementById('g3-out'); if (out) out.innerHTML = g3OutHtml();
    },
    setG3Flag(checked) {
      g3Inputs.counterHit = !!checked;
      const out = document.getElementById('g3-out'); if (out) out.innerHTML = g3OutHtml();
    },
    saveG3Log() {
      const res = computeG3Score();
      local.g3ShadowLog.unshift({
        date: new Date().toISOString().slice(0, 10),
        score: res.score, verdict: res.verdict,
        inc: g3Inputs.incentive, beh: g3Inputs.behavior, reb: g3Inputs.rebalance, edg: g3Inputs.edge, counter: g3Inputs.counterHit
      });
      saveLocal(); render(); toast('已保存至 2705 旁路日志');
    },
    resetG3() {
      const dft = data?.gen3Model?.current2705Assessment?.defaults;
      if (dft) g3Inputs = { ...dft };
      render();
    },
    uploadG3WeeklyCsv(input) {
      const file = input?.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const text = String(reader.result || '').replace(/^\uFEFF/, '');
          const fields = line => {
            const cols=['']; let quoted=false;
            for(let i=0;i<line.length;i++){
              if(line[i]==='"'){
                if(quoted && line[i+1]==='"'){cols[cols.length-1]+='"';i++;}
                else quoted=!quoted;
              } else if(line[i]===',' && !quoted) cols.push('');
              else cols[cols.length-1]+=line[i];
            }
            if(quoted) throw Error('CSV 引号不匹配');
            return cols.map(s=>s.trim());
          };
          const lines = text.split(/\r?\n/).filter(l => l.trim());
          if (lines.length < 2) { toast('CSV 行数不足'); return; }
          const headers = fields(lines[0]);
          const rows = lines.slice(1).map(l => {
            const cols = fields(l);
            const obj = {};
            headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
            return obj;
          });
          const events = data?.research?.conditional?.cokeProfit12 || [];
          const num = v => { const n = v==null || v.trim()==="" ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
          const rowsSorted = rows.filter(r => r.date && r.published && r.source_note && r.date<=r.published).sort((a,b)=>a.published.localeCompare(b.published));
          const matched = [];
          events.forEach(ev => {
            const sd = new Date(ev.sig + 'T00:00:00Z').getTime();
            const cands = rowsSorted.filter(r => {
              const rd = new Date((r.date || '').slice(0, 10) + 'T00:00:00Z').getTime();
              const diffDays = (sd - rd) / 86400000;
              return r.published<ev.sig && Number.isFinite(diffDays) && diffDays > 0 && diffDays <= 21;
            });
            if (!cands.length) return;
            const pick = cands[cands.length - 1];
            const uWow = num(pick.coke_util_wow);
            const invWow = num(pick.coke_total_inv_wow);
            if (uWow === null || invWow === null) return;
            const lowSide = ev.z < 0;
            const aligned = (lowSide && (uWow !== null ? uWow < 0 : true) && (invWow !== null ? invWow <= 0 : true))
              || (!lowSide && (uWow !== null ? uWow > 0 : true) && (invWow !== null ? invWow >= 0 : true));
            matched.push({ c: ev.c, out: ev.out, pnl: ev.pnl, obsDate: pick.date, uWow, invWow, aligned });
          });
          const al = matched.filter(x => x.aligned);
          const nal = matched.filter(x => !x.aligned);
          local.g3CsvEval = {
            fileName: file.name,
            totalRows: rows.length,
            matched: matched.length,
            aligned: { n: al.length, r: al.filter(x => x.out === '回归').length, pnl: al.reduce((s, x) => s + x.pnl, 0) },
            misaligned: { n: nal.length, r: nal.filter(x => x.out === '回归').length, pnl: nal.reduce((s, x) => s + x.pnl, 0) },
            at: new Date().toISOString().slice(0, 10)
          };
          saveLocal(); render(); toast(`已匹配 ${matched.length}/12 个事件`);
        } catch {
          toast('CSV 解析失败，请对照模板列名');
        }
      };
      reader.readAsText(file, 'utf-8');
    },
    clearG3CsvEval() { delete local.g3CsvEval; saveLocal(); render(); toast('已清除本地 CSV 回测缓存'); },
    setCalcTab(t) { calcTab = t; render(); },
    setRebar(k, v) {
      calcRebar[k] = Number(v) || 0;
      if (k === 'yieldR') { const l = document.getElementById('yield-lbl'); if (l) l.textContent = calcRebar.yieldR.toFixed(2); }
      const out = document.getElementById('calc-out'); if (out) out.innerHTML = calcRebarHtml();
    },
    setSpreadKey(k) { calcSpread.key = k; render(); },
    setSpread(k, v) { calcSpread[k] = Number(v) || 0; const out = document.getElementById('calc-out'); if (out) out.innerHTML = calcSpreadHtml(); },
    setBasis(k, v) { calcBasis[k] = Number(v) || 0; const out = document.getElementById('calc-out'); if (out) out.innerHTML = calcBasisHtml(); },
    toggleStep(id) {
      const step=currentDesk()?.steps.find(s=>s.id===id);
      if (!step) return;
      const open=Array.from(document.querySelectorAll('details.paper[open]'),e=>e.id);
      const state=local.deskReviews??={};
      if (isReviewed(step)) delete state[id];
      else state[id]={date:data.desk.date,content:JSON.stringify(step)};
      const saved=saveLocal();
      render();
      for(const key of open) document.getElementById(key).open=true;
      if (saved) toast(isReviewed(step)?'已复核 '+id:'已撤销 '+id);
    },
    deskNote(id,text) {
      const d=currentDesk();
      if(!d || !d.steps.some(s=>s.id===id)) return;
      const notes=local.deskNotes??={};
      (notes[d.date]??={})[id]=text;
      saveLocal();
    },
    exportDesk() {
      const md=deskMarkdown();
      if(!md) return;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([md],{type:'text/markdown;charset=utf-8'}));
      a.download='九步投研底稿_'+data.desk.date+'.md';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    },
    addNote(e) {
      e.preventDefault();
      local.notes.unshift({ id: 'n-' + Date.now(), date: new Date().toISOString().slice(0, 10), title: document.getElementById('nt-title').value.trim(), stance: document.getElementById('nt-stance').value, body: document.getElementById('nt-body').value.trim() });
      saveLocal(); render(); toast('已保存笔记');
    },
    delNote(id) { local.notes = local.notes.filter(n => n.id !== id); saveLocal(); render(); toast('已删除'); },
    addEstate(e) {
      e.preventDefault();
      local.extraEstate.unshift({ name: document.getElementById('est-name').value.trim(), value: document.getElementById('est-val').value.trim(), unit: document.getElementById('est-unit').value.trim(), yoy: document.getElementById('est-yoy').value.trim(), source: '本地补录' });
      saveLocal(); render(); toast('已保存本地补录');
    },
    exportBackup() {
      const blob = new Blob([JSON.stringify(local, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'futures-pwa-backup.json'; a.click();
      toast('已导出备份 JSON');
    },
    resetLocal() {
      if (!confirm('确认清空本地笔记、复核与 G3 旁路日志？')) return;
      localStorage.removeItem(STORAGE_KEY); local = structuredClone(DEFAULT_LOCAL); applyTheme(); render(); toast('已重置本地数据');
    }
  };

  document.querySelectorAll('.tab-btn').forEach(btn => btn.addEventListener('click', () => go(btn.dataset.tab)));
  document.getElementById('btn-back').addEventListener('click', () => go(MAIN_TABS.has(route) ? 'overview' : 'more'));
  document.getElementById('btn-refresh').addEventListener('click', () => fetchData(true));
  document.getElementById('btn-theme').addEventListener('click', toggleTheme);
  document.getElementById('sheet-backdrop').addEventListener('click', (e) => { if (e.target.id === 'sheet-backdrop') closeSheet(); });
  window.addEventListener('hashchange', () => go(readRoute(location.hash)));
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; render(); });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('pageshow',resume);
  window.addEventListener('online',resume);
  document.addEventListener?.('visibilitychange',resume);
  window.setInterval?.(resume,300000);
  applyTheme();
  route = readRoute(location.hash);
  fetchData(false);
})();
