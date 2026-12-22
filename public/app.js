/* 期货投研知识库 PWA - 客户端核心逻辑 (零外部依赖，离线可用) */
(() => {
  'use strict';

  const STORAGE_KEY = 'futures_pwa_state_v1';
  const DATA_URL = './data/latest.json';

  const WORKFLOW_STEPS = [
    { id: '01', title: '交易所数据', desc: '8 品种 01/05/09 结算价与缺口核对' },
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
    { t: '煤焦比（J/JM）', d: '同日同交割月焦炭 ÷ 焦煤，衡量焦化毛利弹性与双焦强弱。' },
    { t: '159 循环', d: '主力按 01 → 05 → 09 依次交接，双腿成交 ≥ 100 手，前 4 月至首日前 7 天取样。' },
    { t: '螺纹盘面利润', d: 'RB − (0.5 × J + 1.6 × I) ÷ 0.9 − 900（元/吨钢）。' },
    { t: '表观需求', d: '周产量 + 上周总库存 − 本周总库存。' },
    { t: 'P10/P50/P90 分位', d: '中间 80% 历史常态位于 P10–P90；低于 P10 偏低估，高于 P90 偏高估。' },
    { t: 'MAE', d: '平均绝对误差。159 滚动检验沿用 20 日中位数 MAE = 0.0562，优于复杂校正模型。' },
    { t: '以碱补氯', d: '烧碱高利润可补贴 PVC 亏损，支撑氯碱装置维持高开工。' }
  ];

  const DEFAULT_LOCAL = {
    theme: 'auto', // auto | light | dark
    installDismissed: false,
    reviews: {},
    notes: [
      { id: 'n1', date: '2026-12-09', stance: '中性', title: '2705 煤焦比位于 05 中枢附近', body: '结算比值 1.4415，20 日中位数 1.4339，接近历年 05 估计中枢 1.4202。' },
      { id: 'n2', date: '2026-11-08', stance: '偏空', title: '铁水下行与去库并行', body: '日均铁水降至 230.69 万吨/日（-1.18），五大材表需降 10.92 万吨，核对焦炭近月升水。' },
      { id: 'n3', date: '2026-12-22', stance: '中性', title: '【待核】螺纹利润 3 组复盘差异', body: '2024–2026 差额 -108、2025-09~11 差额 -52、2025-11 差额 -34；2015 年原表 55 vs 复算 226.44。' }
    ],
    extraEstate: []
  };

  let local = loadLocal();
  let data = null;
  let route = 'overview'; // overview | ratios | cycle159 | calc | more | weekly | rebar | estate | workflow | notes | glossary | sources
  let ratioMonth = 'm05';
  let c159Tier = 'low';
  let c159Val = 1.4415;
  let calcTab = 'rebar';
  let calcRebar = { rb: 3150, j: 1852, i: 770, coke: 0.5, iron: 1.6, yieldR: 0.9, fee: 900 };
  let calcSpread = { key: 'J/JM', a: 1852, b: 1284.77, la: 1, lb: 2 };
  let calcBasis = { spot: 1920, fut: 1852, days: 45 };
  let deferredInstallPrompt = null;

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? { ...structuredClone(DEFAULT_LOCAL), ...JSON.parse(raw) } : structuredClone(DEFAULT_LOCAL);
    } catch {
      return structuredClone(DEFAULT_LOCAL);
    }
  }
  function saveLocal() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(local)); } catch {}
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
    return WORKFLOW_STEPS.filter(s => !!local.reviews[s.id]).length;
  }

  async function fetchData(forceToast = false) {
    const btn = document.getElementById('btn-refresh');
    btn.classList.add('spinning');
    try {
      const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
      if (data?.cycle159?.currentRatio) c159Val = data.cycle159.currentRatio;
      const jm = data.contracts.find(c => c.code === 'JM');
      const j = data.contracts.find(c => c.code === 'J');
      const i = data.contracts.find(c => c.code === 'I');
      const rb = data.contracts.find(c => c.code === 'RB');
      if (rb?.price) calcRebar.rb = rb.price;
      if (j?.price) { calcRebar.j = j.price; calcSpread.a = j.price; }
      if (i?.price) calcRebar.i = i.price;
      if (jm?.price) calcSpread.b = jm.price;
      if (forceToast) toast('已拉取最新数据');
    } catch (e) {
      if (!data) {
        document.getElementById('main').innerHTML = `<div class="card"><div class="card-title">数据加载失败</div><p class="xs muted" style="margin-top:6px">请通过 HTTPS / 本地服务打开（PWA 不可直接双击 file:// 访问）。</p></div>`;
      } else if (forceToast) {
        toast('离线模式：保留当前缓存');
      }
    } finally {
      btn.classList.remove('spinning');
      render();
    }
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  // ---- Sparkline SVG ----
  function sparkSvg(points, color) {
    if (!points || points.length < 2) return '';
    const vals = points.map(p => Number(p.p ?? p.v)).filter(v => Number.isFinite(v));
    if (vals.length < 2) return '';
    const W = 88, H = 28;
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const coords = vals.map((v, idx) => {
      const x = (idx / (vals.length - 1)) * (W - 2) + 1;
      const y = H - 3 - ((v - min) / span) * (H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${coords}"/></svg>`;
  }

  // ---- Router ----
  const MAIN_TABS = new Set(['overview', 'ratios', 'cycle159', 'calc', 'more']);
  const TITLES = {
    overview: '期货知识库',
    ratios: '黑色五组比值',
    cycle159: '煤焦比 159 循环',
    calc: '投研计算器',
    more: '更多模块',
    weekly: '产业周报',
    rebar: '螺纹盘面利润',
    estate: '地产与土地',
    workflow: '九步投研底稿',
    notes: '研究笔记',
    glossary: '合约与词典',
    sources: '自动更新状态'
  };

  function go(nextRoute) {
    route = TITLES[nextRoute] ? nextRoute : 'overview';
    if (location.hash !== `#${route}`) history.replaceState(null, '', `#${route}`);
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderHeaderAndTabs() {
    document.getElementById('topbar-title').textContent = TITLES[route] || '期货知识库';
    const sub = data?.meta?.dataMode === 'live'
      ? `自动更新 · 行情 ${data.meta.cutoffs.market}`
      : `基准行情 ${data?.meta?.cutoffs?.market || '—'} · 每日盘后自动同步`;
    document.getElementById('topbar-sub').textContent = sub;

    const backBtn = document.getElementById('btn-back');
    backBtn.classList.toggle('hidden', MAIN_TABS.has(route));

    document.querySelectorAll('.tab-btn').forEach(btn => {
      const t = btn.dataset.tab;
      const isActive = t === route || (t === 'more' && !MAIN_TABS.has(route));
      btn.classList.toggle('active', isActive);
    });
  }

  function render() {
    renderHeaderAndTabs();
    const main = document.getElementById('main');
    if (!data) return;
    if (route === 'overview') main.innerHTML = viewOverview();
    else if (route === 'ratios') main.innerHTML = viewRatios();
    else if (route === 'cycle159') main.innerHTML = viewCycle159();
    else if (route === 'calc') main.innerHTML = viewCalc();
    else if (route === 'more') main.innerHTML = viewMore();
    else if (route === 'weekly') main.innerHTML = viewWeekly();
    else if (route === 'rebar') main.innerHTML = viewRebar();
    else if (route === 'estate') main.innerHTML = viewEstate();
    else if (route === 'workflow') main.innerHTML = viewWorkflow();
    else if (route === 'notes') main.innerHTML = viewNotes();
    else if (route === 'glossary') main.innerHTML = viewGlossary();
    else if (route === 'sources') main.innerHTML = viewSources();
  }

  // ---- Views ----
  function viewOverview() {
    const c159 = data.cycle159;
    const isLive = data.meta.dataMode === 'live';
    const showInstall = !isStandalone() && !local.installDismissed;
    const cPos = cssVar('--ok', '#10b981');
    const cNeg = cssVar('--err', '#ef4444');
    const cPri = cssVar('--primary', '#3b82f6');

    return `
      ${showInstall ? `
        <div class="install-banner">
          <div class="list-main">
            <div class="xs" style="font-weight:700;color:var(--primary)">安装到手机主屏幕</div>
            <div class="xxs muted">像原生 App 一样全屏打开，离线可用</div>
          </div>
          <div style="display:flex;gap:6px;shrink:0">
            <button class="btn btn-primary btn-sm" onclick="window.__app.triggerInstall()">安装</button>
            <button class="btn btn-sm" onclick="window.__app.dismissInstall()">×</button>
          </div>
        </div>
      ` : ''}

      <div class="card card-tight" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <span class="chip ${isLive ? 'chip-ok' : 'chip-warn'}">${isLive ? '● 已自动更新' : '● 初始核实基准'}</span>
        <span class="xxs muted tabular">行情 ${esc(data.meta.cutoffs.market)} · 周报 ${esc(data.meta.cutoffs.weekly)} · 地产 ${esc(data.meta.cutoffs.estate)}</span>
      </div>

      <!-- 159 Highlight -->
      <div class="card" onclick="window.__app.go('cycle159')" style="cursor:pointer">
        <div class="card-head" style="margin-bottom:6px">
          <span class="chip chip-primary">煤焦比 159 · ${esc(c159.currentContract)}</span>
          <span class="xxs muted tabular">${esc(c159.currentDate)}</span>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">
          <div>
            <div class="tabular" style="font-size:28px;font-weight:750;line-height:1.1">${Number(c159.currentRatio).toFixed(4)}</div>
            <div class="xs muted" style="margin-top:4px">20 日中位 <b class="tabular" style="color:var(--text)">${Number(c159.median20d).toFixed(4)}</b> · 05 中枢 <b class="tabular" style="color:var(--text)">${Number(c159.center05).toFixed(4)}</b></div>
          </div>
          ${sparkSvg(c159.history, cPri)}
        </div>
      </div>

      <!-- 8 Varieties Watchlist -->
      <div class="card">
        <div class="card-head">
          <span class="card-title">8 品种主力行情</span>
          <span class="xxs muted">${isLive ? 'AKShare 盘后更新' : '部署后每日自动填充'}</span>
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
                  <span class="xxs muted tabular">${esc(c.contract || c.code)}</span>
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

      <!-- Quick KPIs: Weekly + Rebar Profit + Estate -->
      <div class="grid-2">
        <button class="card card-tight" style="text-align:left;cursor:pointer" onclick="window.__app.go('weekly')">
          <div class="xxs muted">盛达周报 · ${esc(data.weekly.dataCutoff)}</div>
          <div class="tabular" style="font-size:17px;font-weight:700;margin-top:4px">铁水 230.69 万吨</div>
          <div class="xxs neg" style="margin-top:2px">五大材表需 -10.92 万吨</div>
        </button>
        <button class="card card-tight" style="text-align:left;cursor:pointer" onclick="window.__app.go('rebar')">
          <div class="xxs muted">螺纹盘面利润</div>
          <div class="tabular" style="font-size:17px;font-weight:700;margin-top:4px">${data.rebarProfit.latest !== null ? `${data.rebarProfit.latest} 元/吨` : '3 组待核验'}</div>
          <div class="xxs warn-text" style="margin-top:2px">查看公式与异常审计 →</div>
        </button>
      </div>

      <!-- Estate Summary -->
      <div class="card" onclick="window.__app.go('estate')" style="cursor:pointer">
        <div class="card-head">
          <span class="card-title">地产链 · ${esc(data.estate.period)}</span>
          <span class="xxs muted">国家统计局 / 财政部</span>
        </div>
        <div class="grid-3">
          ${data.estate.kpis.slice(0, 3).map(k => `
            <div class="kpi-box" style="padding:8px">
              <div class="xxs muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(k.name.replace('面积',''))}</div>
              <div class="tabular" style="font-size:14px;font-weight:700;margin-top:2px">${esc(k.value)}</div>
              <div class="xxs neg tabular">${k.yoy}%</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card card-tight" style="display:flex;align-items:center;justify-content:space-between;cursor:pointer" onclick="window.__app.go('workflow')">
        <div>
          <div class="xs" style="font-weight:650">九步投研底稿复核</div>
          <div class="xxs muted">底稿已备 9/9 · 基准日 ${esc(data.meta.cutoffs.workflow)}</div>
        </div>
        <span class="chip chip-ok tabular">已复核 ${reviewedCount()}/9</span>
      </div>
    `;
  }

  function viewRatios() {
    const mLabel = ratioMonth === 'm01' ? '01' : ratioMonth === 'm09' ? '09' : '05';
    const cText = cssVar('--muted', '#888');
    const cGrid = cssVar('--border', '#333');
    const cPos = cssVar('--ok', '#10b981');
    const cNeg = cssVar('--err', '#ef4444');
    const W = 340, H = 180, padL = 56, padR = 44;
    const rowsSvg = data.ratios.map((r, i) => {
      const m = r[ratioMonth];
      const dev = (m.latest - m.p50) / m.p50 * 100;
      const y = 20 + i * 32;
      const midX = padL + (W - padL - padR) * 0.72;
      const scale = 5.0; // px per 1%
      const w = Math.min(Math.abs(dev) * scale, dev < 0 ? midX - padL : W - padR - midX);
      const x = dev < 0 ? midX - w : midX;
      return `
        <text x="${padL - 8}" y="${y + 12}" text-anchor="end" font-size="11" fill="${cText}">${r.key}</text>
        <line x1="${midX}" y1="${y - 2}" x2="${midX}" y2="${y + 18}" stroke="${cGrid}" stroke-width="1"/>
        <rect x="${x.toFixed(1)}" y="${y + 2}" width="${Math.max(2, w).toFixed(1)}" height="12" rx="3" fill="${dev < 0 ? cNeg : cPos}"/>
        <text x="${W - 4}" y="${y + 12}" text-anchor="end" font-size="11" fill="${cText}">${dev >= 0 ? '+' : ''}${dev.toFixed(1)}%</text>
      `;
    }).join('');

    return `
      <div class="seg">
        ${[['m01','01 合约'],['m05','05 合约'],['m09','09 合约']].map(([k, lbl]) => `
          <button class="${ratioMonth === k ? 'active' : ''}" onclick="window.__app.setRatioMonth('${k}')">${lbl}</button>
        `).join('')}
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">${mLabel} 合约最新相对 10 年 P50 偏离</span>
          <span class="xxs muted tabular">${esc(data.meta.cutoffs.ratios)}</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="五组比值偏离图">${rowsSvg}</svg>
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">五组比值统计明细（左滑查看更多）</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="sticky-col">组合</th>
                <th class="tr-num">覆盖率</th>
                <th class="tr-num">P50 中位</th>
                <th class="tr-num">最新</th>
                <th class="tr-num">偏离</th>
              </tr>
            </thead>
            <tbody>
              ${data.ratios.map(r => {
                const m = r[ratioMonth];
                const dev = (m.latest - m.p50) / m.p50 * 100;
                return `
                  <tr>
                    <td class="sticky-col"><b>${esc(r.name)}</b> <span class="muted">${esc(r.key)}</span></td>
                    <td class="tr-num tabular">${m.cov.toFixed(2)}%</td>
                    <td class="tr-num tabular muted">${m.p50.toFixed(5)}</td>
                    <td class="tr-num tabular"><b>${m.latest.toFixed(5)}</b></td>
                    <td class="tr-num tabular ${dev < 0 ? 'neg' : 'pos'}">${dev >= 0 ? '+' : ''}${dev.toFixed(2)}%</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-title" style="margin-bottom:8px">口径说明</div>
        <p class="xs muted" style="margin:0">近 10 年窗口配对同一交易日、同一交割月（01/05/09），剔除零成交观测。启用 GitHub Actions 后，脚本每日自动刷新各组合最新比值与最近 60 日曲线。</p>
      </div>
    `;
  }

  function eval159(val, tier) {
    if (val < tier.p10) return { label: '极端低估 (<P10)', cls: 'chip-ok', text: `低于 P10（${tier.p10}）` };
    if (val < tier.p25) return { label: '偏低区', cls: 'chip-primary', text: `位于 P10–P25（${tier.p10}–${tier.p25}）` };
    if (val <= tier.p75) return { label: '常态合理区', cls: '', text: `位于核心区 P25–P75（中枢 ${tier.p50}）` };
    if (val <= tier.p90) return { label: '偏高区', cls: 'chip-warn', text: `位于 P75–P90（${tier.p75}–${tier.p90}）` };
    if (val <= tier.p95) return { label: '高位警戒', cls: 'chip-warn', text: `位于 P90–P95（${tier.p90}–${tier.p95}）` };
    return { label: '极端高位 (>P95)', cls: 'chip-err', text: `高于 P95（${tier.p95}），历史均值回归概率高` };
  }

  function viewCycle159() {
    const c = data.cycle159;
    const tier = c.tiers.find(t => t.id === c159Tier) || c.tiers[0];
    const info = eval159(c159Val, tier);
    const cPri = cssVar('--primary', '#3b82f6');
    const cErr = cssVar('--err', '#ef4444');
    const cMuted = cssVar('--muted', '#888');
    const cGrid = cssVar('--border', '#333');
    const W = 340, H = 140, padL = 56, padR = 12;
    const minX = 1.22, maxX = 1.88;
    const xOf = v => padL + ((Math.max(minX, Math.min(maxX, v)) - minX) / (maxX - minX)) * (W - padL - padR);
    const grid = [1.3, 1.45, 1.6, 1.75].map(t => `
      <line x1="${xOf(t).toFixed(1)}" y1="18" x2="${xOf(t).toFixed(1)}" y2="${H-22}" stroke="${cGrid}" stroke-dasharray="3,3"/>
      <text x="${xOf(t).toFixed(1)}" y="${H-6}" text-anchor="middle" font-size="11" fill="${cMuted}">${t.toFixed(2)}</text>
    `).join('');
    const bands = c.tiers.map((t, i) => {
      const y = 38 + i * 32;
      return `
        <text x="${padL-6}" y="${y+4}" text-anchor="end" font-size="11" fill="${cMuted}">${t.label}</text>
        <line x1="${xOf(t.p10).toFixed(1)}" y1="${y}" x2="${xOf(t.p95).toFixed(1)}" y2="${y}" stroke="${cMuted}" stroke-width="2" opacity="0.5"/>
        <rect x="${xOf(t.p25).toFixed(1)}" y="${y-8}" width="${(xOf(t.p75)-xOf(t.p25)).toFixed(1)}" height="16" rx="4" fill="${cPri}" opacity="${t.id===c159Tier?0.82:0.35}"/>
        <line x1="${xOf(t.p50).toFixed(1)}" y1="${y-10}" x2="${xOf(t.p50).toFixed(1)}" y2="${y+10}" stroke="${cPri}" stroke-width="2.5"/>
      `;
    }).join('');
    const qx = xOf(c159Val);

    return `
      <div class="grid-2">
        <div class="kpi-box">
          <div class="kpi-label">${esc(c.currentContract)} 结算比值</div>
          <div class="kpi-val tabular">${Number(c.currentRatio).toFixed(4)}</div>
          <div class="kpi-sub tabular">${esc(c.currentDate)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">近 20 日中位 / 05 中枢</div>
          <div class="kpi-val tabular">${Number(c.median20d).toFixed(4)}</div>
          <div class="kpi-sub tabular">中枢 ${Number(c.center05).toFixed(4)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title" style="margin-bottom:8px">按钢铁行业利润率查询分位</div>
        <div class="seg" style="margin-bottom:10px">
          ${c.tiers.map(t => `<button class="${c159Tier===t.id?'active':''}" onclick="window.__app.set159Tier('${t.id}')">${t.label}</button>`).join('')}
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
          <input id="c159-input" type="number" step="0.005" class="field tabular" value="${c159Val}" oninput="window.__app.on159Input(this.value)" />
          <button class="btn btn-sm" onclick="window.__app.set159Val(${c.currentRatio})">现值</button>
          <button class="btn btn-sm" onclick="window.__app.set159Val(1.8)">1.80</button>
        </div>
        <div id="c159-out" class="kpi-box" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px">
          <span class="xs">${esc(info.text)}</span>
          <span class="chip ${info.cls}">${esc(info.label)}</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">${grid}${bands}
          <line x1="${qx.toFixed(1)}" y1="14" x2="${qx.toFixed(1)}" y2="${H-22}" stroke="${cErr}" stroke-width="2" stroke-dasharray="4,2"/>
          <text x="${qx.toFixed(1)}" y="11" text-anchor="middle" font-size="11" fill="${cErr}">${Number(c159Val).toFixed(4)}</text>
        </svg>
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">1.80 高位交接复盘</span>
          <span class="chip chip-ok">全段 5/5 回落</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>交接合约</th><th>全段</th><th>接手后</th></tr></thead>
            <tbody>
              ${c.highEvents.map(e => `<tr><td class="tabular"><b>${esc(e.pair)}</b></td><td><span class="chip chip-ok">${esc(e.full)}</span></td><td><span class="chip ${e.post==='回落'?'chip-ok':'chip-warn'}">${esc(e.post)}</span></td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-title" style="margin-bottom:8px">15 次滚动检验 MAE（越低越好）</div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${c.mae.map((m, i) => `
            <div>
              <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px">
                <span>${esc(m.label)}</span><b class="tabular">${m.value.toFixed(4)}</b>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${(m.value/0.075*100).toFixed(1)}%;background:var(${i===0?'--c2':i===1?'--c3':'--err'})"></div></div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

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
    const map = { 'J/JM': [100,60], 'RB/JM': [10,60], 'RB/J': [10,100], 'RB/I': [10,100], 'J/I': [100,100] };
    const [u1, u2] = map[s.key] || [100, 60];
    const ratio = s.b ? s.a / s.b : 0;
    const v1 = s.a * u1 * s.la;
    const v2 = s.b * u2 * s.lb;
    const ref = data.ratios.find(r => r.key === s.key)?.m05?.p50 || 1;
    const dev = (ratio - ref) / ref * 100;
    return `
      <div class="xxs muted">实时比值 · ${esc(s.key)}</div>
      <div class="tabular" style="font-size:30px;font-weight:750;margin:2px 0">${ratio.toFixed(4)}</div>
      <div class="xs tabular ${dev < 0 ? 'neg' : 'pos'}">相对 05 P50 (${ref.toFixed(4)})：${dev >= 0 ? '+' : ''}${dev.toFixed(2)}%</div>
      <div class="xs muted tabular" style="margin-top:8px">名义配比：${v1.toLocaleString()} vs ${v2.toLocaleString()} 元（${(v1/Math.max(1,v2)).toFixed(2)} : 1）</div>
    `;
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
      body = `
        <div class="card"><div id="calc-out">${calcSpreadHtml()}</div></div>
        <div class="card">
          <label class="fl" style="margin-bottom:10px">组合<select class="field" onchange="window.__app.setSpreadKey(this.value)">${data.ratios.map(r=>`<option value="${r.key}" ${r.key===s.key?'selected':''}>${r.name} (${r.key})</option>`).join('')}</select></label>
          <div class="grid-2">
            <label class="fl">分子价格<input type="number" step="0.5" class="field tabular" value="${s.a}" oninput="window.__app.setSpread('a',this.value)" /></label>
            <label class="fl">分母价格<input type="number" step="0.5" class="field tabular" value="${s.b}" oninput="window.__app.setSpread('b',this.value)" /></label>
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

  function viewMore() {
    const items = [
      ['weekly', '产业周报', `盛达煤焦钢周报 · ${data.weekly.reportDate}`],
      ['rebar', '螺纹盘面利润与异常', '3 组复盘差额 + 2015 年均值差异核验'],
      ['estate', '地产与土地', `${data.estate.period} · 含本地最新月份补录`],
      ['workflow', '九步投研底稿', `已备 9/9 · 个人复核 ${reviewedCount()}/9`],
      ['notes', '研究笔记与证据', `本地保存 ${local.notes.length} 条记录`],
      ['glossary', '合约规格与词典', '8 品种规格与 8 条核心术语'],
      ['sources', '数据自动更新状态', 'GitHub Actions / AKShare 源健康与备份']
    ];
    return `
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

      <div class="card card-tight" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div class="xs muted">部署到 GitHub Pages 后，可通过 Safari / Chrome 安装到桌面。</div>
        <button class="btn btn-sm" onclick="window.__app.showInstallGuide()">安装教程</button>
      </div>
    `;
  }

  function viewWeekly() {
    const w = data.weekly;
    return `
      <div class="card">
        <div class="card-head">
          <span class="card-title">${esc(w.title)}</span>
          <span class="chip">${esc(w.reportDate)}</span>
        </div>
        <p class="xs muted" style="margin:0">${esc(w.summary)}</p>
      </div>
      <div class="grid-2">
        ${w.metrics.map(m => `
          <div class="card card-tight">
            <div class="xxs muted">${esc(m.label)}</div>
            <div class="tabular" style="font-size:17px;font-weight:700;margin-top:3px">${esc(m.value)}</div>
            <div class="xxs ${m.tone==='pos'?'pos':m.tone==='neg'?'neg':'muted'}" style="margin-top:2px">${esc(m.wow)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function viewRebar() {
    const r = data.rebarProfit;
    return `
      <div class="card">
        <div class="card-title">标准公式（元/吨钢）</div>
        <div class="kpi-box tabular" style="margin-top:8px;font-size:13px;font-weight:600">${esc(r.formula)}</div>
        ${r.latest !== null ? `<div class="xs pos" style="margin-top:8px">最新主力连续试算：<b>${r.latest} 元/吨</b>（${esc(r.updatedAt)}）</div>` : ''}
        <p class="xxs warn-text" style="margin:8px 0 0">${esc(r.note2015)}</p>
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">待核验历史复盘（3 组）</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>区间</th><th class="tr-num">原表变动</th><th class="tr-num">复算</th><th class="tr-num">差额</th><th>状态</th></tr></thead>
            <tbody>
              ${r.anomalies.map(a => `
                <tr>
                  <td class="tabular">${esc(a.range)}</td>
                  <td class="tr-num tabular">${a.orig}</td>
                  <td class="tr-num tabular">${a.recalc}</td>
                  <td class="tr-num tabular neg"><b>${a.diff}</b></td>
                  <td><span class="chip chip-warn">${esc(a.status)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function viewEstate() {
    const list = [...local.extraEstate, ...data.estate.kpis];
    return `
      <div class="grid-2">
        ${list.map(k => `
          <div class="card card-tight">
            <div class="xxs muted">${esc(k.name)}</div>
            <div style="display:flex;align-items:baseline;gap:4px;margin-top:3px;flex-wrap:wrap">
              <span class="tabular" style="font-size:18px;font-weight:700">${esc(k.value)}</span>
              <span class="xxs muted nowrap">${esc(k.unit)}</span>
            </div>
            <div class="xxs neg tabular" style="margin-top:2px">同比 ${esc(k.yoy)}% · ${esc(k.source)}</div>
          </div>
        `).join('')}
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">本地补录最新月份</div>
        <form onsubmit="window.__app.addEstate(event)" style="display:flex;flex-direction:column;gap:8px">
          <div class="grid-2">
            <input id="est-name" class="field" placeholder="指标名" value="房屋新开工面积" required />
            <input id="est-val" class="field tabular" placeholder="累计值" required />
            <input id="est-unit" class="field" value="万平方米" required />
            <input id="est-yoy" class="field tabular" placeholder="同比数字 如 -23.1" required />
          </div>
          <button type="submit" class="btn btn-primary">保存到手机本地</button>
        </form>
      </div>
    `;
  }

  function viewWorkflow() {
    return `
      <div class="card card-tight" style="display:flex;justify-content:space-between;align-items:center">
        <span class="xs muted">底稿已备 9/9 · 基准日 ${esc(data.meta.cutoffs.workflow)}</span>
        <span class="chip chip-ok tabular">已复核 ${reviewedCount()}/9</span>
      </div>
      <div class="list-group">
        ${WORKFLOW_STEPS.map(s => {
          const ok = !!local.reviews[s.id];
          return `
            <button class="list-row" onclick="window.__app.toggleStep('${s.id}')">
              <div class="list-main">
                <div class="list-title">${s.id} · ${esc(s.title)}</div>
                <div class="list-sub">${esc(s.desc)}</div>
              </div>
              <span class="chip ${ok?'chip-ok':''}">${ok?'✓ 已核':'待核'}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function viewNotes() {
    return `
      <div class="card">
        <form onsubmit="window.__app.addNote(event)" style="display:flex;flex-direction:column;gap:8px">
          <input id="nt-title" class="field" placeholder="笔记标题" required />
          <div class="grid-2">
            <select id="nt-stance" class="field"><option>中性</option><option>偏多</option><option>偏空</option></select>
            <button type="submit" class="btn btn-primary">新增本地笔记</button>
          </div>
          <textarea id="nt-body" class="field" rows="2" placeholder="记录核心论据或证伪条件…" required></textarea>
        </form>
      </div>
      ${local.notes.map(n => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
            <div style="font-weight:650">${esc(n.title)}</div>
            <button class="btn btn-sm" onclick="window.__app.delNote('${n.id}')">删</button>
          </div>
          <div style="display:flex;gap:6px;align-items:center;margin:6px 0">
            <span class="chip ${n.stance==='偏多'?'chip-ok':n.stance==='偏空'?'chip-err':''}">${esc(n.stance)}</span>
            <span class="xxs muted tabular">${esc(n.date)}</span>
          </div>
          <p class="xs muted" style="margin:0">${esc(n.body)}</p>
        </div>
      `).join('')}
    `;
  }

  function viewGlossary() {
    return `
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">8 品种合约规格</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="sticky-col">品种</th><th>代码</th><th>交易所</th><th class="tr-num">交易单位</th><th class="tr-num">最小跳</th></tr></thead>
            <tbody>
              ${data.contracts.map(c => `
                <tr>
                  <td class="sticky-col"><b>${esc(c.name)}</b></td>
                  <td><span class="chip">${esc(c.code)}</span></td>
                  <td>${esc(c.exchange)}</td>
                  <td class="tr-num tabular">${c.lot} 吨/手</td>
                  <td class="tr-num tabular">${c.tick} 元</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="list-group">
        ${GLOSSARY.map(g => `
          <div class="list-row" style="cursor:default;align-items:flex-start;flex-direction:column;gap:3px">
            <div class="list-title">${esc(g.t)}</div>
            <div class="list-sub">${esc(g.d)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function viewSources() {
    const s = data.meta.sources || {};
    return `
      <div class="card">
        <div class="card-title">自动更新状态</div>
        <p class="xs muted" style="margin:6px 0 10px">${esc(data.meta.dataModeLabel)}</p>
        <div class="xxs muted tabular">JSON 生成时间：${esc(data.meta.generatedAt)}</div>
      </div>
      <div class="list-group">
        ${Object.entries(s).map(([k, v]) => `
          <div class="list-row" style="cursor:default">
            <div class="list-main">
              <div class="list-title">${esc(k)}</div>
              <div class="list-sub">${esc(v.note)} · ${esc(v.updatedAt || '—')}</div>
            </div>
            <span class="chip ${v.status==='live'||v.status==='verified'?'chip-ok':v.status==='stale'?'chip-err':'chip-warn'}">${esc(v.status)}</span>
          </div>
        `).join('')}
      </div>
      <div class="card" style="display:flex;flex-wrap:wrap;gap:8px">
        <button class="btn btn-primary" onclick="window.__app.exportBackup()">导出本地笔记备份 JSON</button>
        <button class="btn" onclick="window.__app.resetLocal()">重置本地数据</button>
      </div>
    `;
  }

  // ---- Sheet ----
  function openSheet(html) {
    document.getElementById('sheet-panel').innerHTML = html;
    document.getElementById('sheet-backdrop').classList.remove('hidden');
  }
  function closeSheet() {
    document.getElementById('sheet-backdrop').classList.add('hidden');
  }

  function showInstallGuide() {
    const tip = isIos()
      ? '在 iPhone Safari 打开本页面 → 点击底部「分享」按钮 ↑ → 选择「添加到主屏幕」→ 点击右上角「添加」，即可全屏使用。'
      : '在 Android Chrome / Edge 打开本页面 → 点击右上角菜单 ⋮ → 选择「安装应用」或「添加到主屏幕」，即可作为独立 App 启动。';
    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <b style="font-size:16px">安装到手机主屏幕</b>
        <button class="btn btn-sm" onclick="window.__app.closeSheet()">关闭</button>
      </div>
      <p class="xs muted" style="margin:0 0 12px;line-height:1.6">${tip}</p>
      <p class="xxs muted" style="margin:0">提示：安装后每次打开会在后台自动检查最新 <code>data/latest.json</code>，无网时仍可使用缓存与计算器。</p>
    `);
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

  // ---- Public API for inline handlers ----
  window.__app = {
    go, closeSheet, showInstallGuide, triggerInstall,
    dismissInstall() { local.installDismissed = true; saveLocal(); render(); },
    setRatioMonth(m) { ratioMonth = m; render(); },
    set159Tier(t) { c159Tier = t; render(); },
    set159Val(v) { c159Val = Number(v); render(); },
    on159Input(v) {
      c159Val = parseFloat(v) || 1.4415;
      const tier = data.cycle159.tiers.find(t => t.id === c159Tier) || data.cycle159.tiers[0];
      const info = eval159(c159Val, tier);
      const out = document.getElementById('c159-out');
      if (out) out.innerHTML = `<span class="xs">${esc(info.text)}</span><span class="chip ${info.cls}">${esc(info.label)}</span>`;
    },
    setCalcTab(t) { calcTab = t; render(); },
    setRebar(k, v) {
      calcRebar[k] = Number(v) || 0;
      if (k === 'yieldR') { const l = document.getElementById('yield-lbl'); if (l) l.textContent = calcRebar.yieldR.toFixed(2); }
      const out = document.getElementById('calc-out'); if (out) out.innerHTML = calcRebarHtml();
    },
    setSpreadKey(k) { calcSpread.key = k; render(); },
    setSpread(k, v) { calcSpread[k] = Number(v) || 0; const out = document.getElementById('calc-out'); if (out) out.innerHTML = calcSpreadHtml(); },
    setBasis(k, v) { calcBasis[k] = Number(v) || 0; const out = document.getElementById('calc-out'); if (out) out.innerHTML = calcBasisHtml(); },
    toggleStep(id) { local.reviews[id] = !local.reviews[id]; saveLocal(); render(); toast(`步骤 ${id} 已${local.reviews[id]?'复核':'取消'}`); },
    addNote(e) {
      e.preventDefault();
      local.notes.unshift({
        id: 'n-' + Date.now(),
        date: new Date().toISOString().slice(0, 10),
        title: document.getElementById('nt-title').value.trim(),
        stance: document.getElementById('nt-stance').value,
        body: document.getElementById('nt-body').value.trim()
      });
      saveLocal(); render(); toast('已保存笔记');
    },
    delNote(id) { local.notes = local.notes.filter(n => n.id !== id); saveLocal(); render(); toast('已删除'); },
    addEstate(e) {
      e.preventDefault();
      local.extraEstate.unshift({
        name: document.getElementById('est-name').value.trim(),
        value: document.getElementById('est-val').value.trim(),
        unit: document.getElementById('est-unit').value.trim(),
        yoy: document.getElementById('est-yoy').value.trim(),
        source: '本地补录'
      });
      saveLocal(); render(); toast('已保存本地补录');
    },
    exportBackup() {
      const blob = new Blob([JSON.stringify(local, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'futures-pwa-backup.json';
      a.click();
      toast('已导出备份 JSON');
    },
    resetLocal() {
      if (!confirm('确认清空本地笔记与复核记录？')) return;
      localStorage.removeItem(STORAGE_KEY);
      local = structuredClone(DEFAULT_LOCAL);
      applyTheme(); render(); toast('已重置本地数据');
    }
  };

  // ---- Events & Boot ----
  document.querySelectorAll('.tab-btn').forEach(btn => btn.addEventListener('click', () => go(btn.dataset.tab)));
  document.getElementById('btn-back').addEventListener('click', () => go('more'));
  document.getElementById('btn-refresh').addEventListener('click', () => fetchData(true));
  document.getElementById('btn-theme').addEventListener('click', toggleTheme);
  document.getElementById('sheet-backdrop').addEventListener('click', (e) => { if (e.target.id === 'sheet-backdrop') closeSheet(); });
  window.addEventListener('hashchange', () => go(location.hash.replace(/^#/, '') || 'overview'));
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; render(); });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  applyTheme();
  route = TITLES[location.hash.replace(/^#/, '')] ? location.hash.replace(/^#/, '') : 'overview';
  fetchData(false);
})();
