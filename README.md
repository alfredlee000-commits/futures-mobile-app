# 期货投研知识库 · 手机 PWA（自动更新版）

这是一个零服务器成本、可安装到 iPhone / Android 主屏幕的手机 PWA 应用，配合 **GitHub Actions + AKShare** 实现每日盘后自动抓取固定合约收盘价并发布到 **GitHub Pages**。

## 九步投研底稿

首页或 `#workflow` 进入。盘后更新和周度回放均通过 scripts/desk.py 从同一批固定合约收盘快照重建底稿，行情截止日、产业观察期、宏观统计期分列。行情仅覆盖四个黑色品种的 01、05、09 固定合约，独立主连观察不进入比值。形态比较排除当天，以前 20 条共同收盘记录为区间。样本不足时不输出概率。

scripts/desk_inputs.py 保留核验过的钢材与地产首批数据。钢材满七天、月度统计期末满 32 天时尝试检查各自公开来源。只接受可核验的新一期，钢材库存变动须有相隔七天的同口径库存。无法识别、跨期或发布日晚于行情日时保留原日期。产业补充来自 data/industry.csv，部分指标仍需人工核验。

每步可展开查看来源与限制。个人复核按行情日和该步内容识别，旧清单勾选不算本期复核。批注按日期保存在本机。第九步支持导出包含当期批注的 Markdown。导出不上传到服务器，分享前请检查私人内容。

## 同花顺金融数据 API 可选接入

期货通手机版用于看盘。仓库从[同花顺金融数据 API](https://fuyao.aicubes.cn/docs/api-reference/futures-prices/)取日 K，独立于期货通登录和下方的 iFinD 方案。默认关闭。无需提交手机账号、密码、交易凭据或 Cookie。

1. 先在[同花顺管理页](https://fuyao.aicubes.cn/admin/)确认期货日 K 权限、额度、计费、云端自动调用和结果展示范围。每次实际刷新最多请求 12 个固定合约，含定时、手动、推送和周度更新。该接口无法解决 GitHub 调度延迟。
2. 在 [GitHub Actions Secrets](https://github.com/alfredlee000-commits/futures-mobile-app/settings/secrets/actions) 新建仓库密钥 `HITHINK_FINANCE_API_KEY`。密钥只填在 Secret 中，禁止写入代码、普通变量、日志或聊天。
3. 在 [Actions Variables](https://github.com/alfredlee000-commits/futures-mobile-app/settings/variables/actions) 新增 `HITHINK_MODE` 并设为 `verify`。手动运行 [Daily Futures Update](https://github.com/alfredlee000-commits/futures-mobile-app/actions/workflows/update-and-deploy.yml)，在[数据来源](https://alfredlee000-commits.github.io/futures-mobile-app/#sources)查看 hithink 核验结果。核验模式只公布核验状态、统计及冲突合约，不写入该接口的价格。删除模式变量即可停用。
4. 只有获得公开展示和再分发许可后，才可将模式改成 `fallback` 补缺，价格和衍生结果将写入公开仓库。补缺只取北京时间目标交易日指定合约的日 K 收盘字段 `close_price`，不补量仓或估算相关手数。优先保留新浪，其次为已单独启用补缺的 iFinD。跨源冲突暂停相关信号。接口报错或响应合约、周期不符时放弃该批数据，保留其他来源。

## 同花顺 iFinD 可选接入

默认用 AKShare 新浪固定合约日线。定时任务能否启动与数据商能否提供行情是两项独立检查。首页显示行情日与快照生成时间，返回前台时只在非编辑页面自动检查，缓存回退明确标记。固定日期的历史报告与盘后底稿分开展示。

1. 确认 iFinD 账号具备期货历史行情 HTTP 接口权限、调用额度及运行环境授权。先阅读[接口鉴权](https://quantapi.51ifind.com/gwstatic/static/ds_web/quantapi-web/help-center/deploy.html)及[历史行情文档](https://quantapi.51ifind.com/gwstatic/static/ds_web/quantapi-web/help-center/manual.html)。普通行情客户端和 GitHub 授权不能代替数据授权。
2. 在仓库 Settings → Secrets and variables → Actions 的 Secrets 中新增 `IFIND_REFRESH_TOKEN`。禁止把凭据放在前端、代码、普通变量、日志或聊天中。仅运行更新脚本的步骤读取它，调用 get_access_token 获取短期令牌，不主动重置现有令牌。
3. 在同一设置页的 Variables 中设置 `IFIND_MODE` 为 `verify`，在 Actions 手动运行 Daily Futures Update & Deploy Pages。进入 #sources 检查同花顺返回数量和跨源差异。共查询 12 个当日固定合约，J、JM、I 使用 .DCE，RB 使用 .SHF。按同日同合约的 close 比对，禁用复权与昨值填充。缺凭据、网络错误、返回为空时维持默认源。令牌可能有 IP 数限制，云运行节点的出口地址可能变化。
4. 仅在具备公开展示和再分发许可后才可将模式改成 `fallback`。该模式会把新浪缺失的当日固定合约收盘及计算结果写入公开仓库与 Pages。没有成交量、持仓时不参加风险手数测算。出现冲突保留新浪报价，暂停相关当期信号。清空模式即停用接口。

## 比值数据口径

- J/JM、RB/JM、RB/J、RB/I、J/I 一律使用同交易日、同交割年月的两个固定合约收盘价。原始字段只接受 close、收盘价或收盘，禁止使用结算价、主连和前值填补。主连仅供行情与螺纹利润观察。
- 行情来源为 AKShare 新浪日线。北京时间 15 点前排除当日未完成日线。01、05、09 面板在交割月首日切换到下一年同月合约，159 窗口保留原有提前 15 日切换规则。每一组保存年月、交易日、两腿收盘及最多 61 日历史。交易日以可取得的最新日线为准，未接交易所节假日日历。
- 计算器和分月页共用报价。缺腿或日期错位显示待核验。全部组合失败则任务报错并保留上次发布版本，请核对数据日期。未核实收盘口径的旧报告只作存档。
- 运行 python -m unittest discover -s tests 进行离线验证。运行 python scripts/update_data.py --dry-run 可在线试算，不写文件。

## 研究页面与口径

- `#ratios/q10y` 按距交割月首日 0–30、31–60、61–90、91–120、121–180、181–270 个自然日分组。样本截至首日前一日，按交易日等权。仅取前 10 个同月交割年且双腿各成交至少 100 手。至少 3 个交割年且 30 日才给分位，报告 P1 至 P99、经验分布、不含当前合约的对数 Z 值。成交量、持仓不足时暂停当前信号。以下各阈值均为研究假设。
- `#ratios/paths` 对历史合约逐年滚动定阈值，每档每侧首触 P10/P90 后，下一收盘仍未回归才入样。中位与对数标准差冻结。逐日收盘监测触及中位、先逆行一倍标准差、最差浮动表现、最长 60 个交易日或月末退出。遇到缺腿或量不足即截断，未完成路径不计回归率。每个固定期限另计完整样本。多空各配置一半名义敞口，毛收益为有方向的两腿简单收益之差的一半，扣除可调往返成本，默认 4 bp。重复交割年、跨档重叠、有限历史均影响推断。路径文件 public/data/paths.csv 可复算。
- `#ratios/industry` 展示 data/industry.csv 中的公开数据。发布日期须早于信号，利润、开工、焦炭、炼焦煤、铁水及钢厂盈利须同期且在 10 天内。仅在独立交割年充足时展示条件频数。每周尝试补录日期、样本和单位均明确的公开焦企调查。其余周度数值、口岸报价与进口成本需额外核验。现货减同日固定合约收盘仅作参考基差。未经交割折算。
- `#ratios/risk` 使用近 21/61 条共同有成交的收盘计算 20/60 日对数收益样本波动、相关和协方差。观察交易日从归档日期并集取得。对冲组合按两腿名义金额和协方差计算单日标准差，枚举正整数手数。任一窗口、任一腿单独及组合风险均不超过输入预算，每腿最多 250 手。预算和成本仅在页面内存中处理。无保证金核验、自动下单或收益承诺。
- `#ratios/audit` 检查时效、缺失、恒等式、样本及对照差异。data/closes 按交割年归档，sources.json 列来源，+SINA_OI 仅补持仓。日常更新使用最新固定合约日线，历史冲突以交易所为先。完整交叉核对由 Backfill fixed contract closes 触发，差异见 differences.csv。2026 年以前也可能有缺日或部分窗口，不以连续合约替代。
- 行情日以日期标签为准。周五收盘后的产业披露不会进入当日信号。节假日和网络失败时需核对日期与工作流状态。旧报告中未核实的历史比值一律隔离。

## 独立的四个月窗口与 G3 周回测

- 周六北京时间 10:00 及相关代码推送后，运行 scripts/fetch_and_backtest_gen3.py。按 2016 年起交割的 01、05、09 固定合约取 J、JM、RB、I 共同有收盘的日期。兼容原下载地址，j_jm_daily_2022_2026.csv 实际范围看 date 和 contractYm 字段。已交割的完整窗口复用收盘缓存，缺失窗口重试。
- 取交割月前四个月首日至交割月首日前七个自然日。同月分位使用截至上月最近十个交割年中可取得的样本，双腿各成交至少 100 手。不足十年时列出可用样本。G3 从 2022 年起按单个交割月独立回放，不应用分位表的量能门槛。信号前 60 条同合约收盘记录计算对数比中位及标准差，观察期 20 条，退出后第 10 条重新扫描，绝不跨交割月平仓。4 bp 是假设成本，回放仅作研究。
- 旧报告固定的 12 个事件和周度补录结果与新回放隔离，不参与滚动统计。基差样本为独立历史资料。
- 验收命令为 node tests/ratios.cjs < public/data/latest.json 。

## 目录结构

```text
futures-mobile-app/
├── public/                     # 直接部署到 GitHub Pages 的静态目录
│   ├── index.html              # 手机端 PWA 外壳（5 Tab 底部导航 + 安全区适配）
│   ├── manifest.json           # PWA 清单（名称、图标、全屏模式、快捷入口）
│   ├── sw.js                   # Service Worker（静态离线缓存 + 数据网络优先）
│   ├── styles.css              # 明暗自适应移动端样式
│   ├── app.js                  # 前端应用逻辑、SVG 图表、计算器、本地笔记
│   ├── icons/                  # 192 / 512 / Apple Touch PNG 图标
│   └── data/latest.json        # 每日盘后自动更新的数据文件
├── scripts/
│   ├── requirements.txt        # Python 依赖（akshare / pandas / requests）
│   └── update_data.py          # 自动更新 8 品种行情、5 组比值、159 循环与螺纹利润
└── .github/workflows/
    └── update-and-deploy.yml   # 盘后多次检查并部署
```

## 3 步上线（完全免费）

1. **推送到 GitHub 新仓库**
   ```bash
   cd futures-mobile-app
   git init -b main
   git add .
   git commit -m "feat: initial futures mobile PWA with auto-update"
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```

2. **开启 GitHub Pages 与 Actions 权限**
   - 进入仓库 **Settings → Pages → Source**，选择 **GitHub Actions**。
   - 进入仓库 **Settings → Actions → General → Workflow permissions**，勾选 **Read and write permissions**（用于自动提交 `public/data/latest.json`）。

3. **首次手动触发 & 手机安装**
   - 在 **Actions** 页点击 `Daily Futures Update & Deploy Pages` → **Run workflow**。
   - 部署完成后会得到 `https://<你的用户名>.github.io/<仓库名>/`。
   - **iPhone (Safari)**：打开网址 → 底部「分享」→「添加到主屏幕」。
   - **Android (Chrome/Edge)**：打开网址 → 右上角 `⋮` →「安装应用」或「添加到主屏幕」。

## 数据更新与容错说明

- **更新频率**：北京时间工作日 15:27、16:40、19:17、22:47 计划触发，GitHub 可能延迟或丢弃任务。每次按运行时的北京时间确定最近已过收盘的工作日。当天完整时跳过重复取数，继续检查发布。也可在 Actions 手动触发。
- **失败保护**：`scripts/update_data.py` 会先读取原有 `latest.json`；单项缺价时清空该项本次报价，禁止把旧值标成当日。
- **本地离线**：个人笔记、底稿复核进度、地产最新月份补录与主题设置均保存在手机本地 `localStorage`；静态页面离线可用，联网时自动拉取最新 `data/latest.json`。

## 本地预览与校验

```bash
python3 scripts/update_data.py --validate-only
python3 -m http.server 8080 --directory public
```

> 提示：本工具仅供投研数据跟踪与测算，不构成投资建议。由于 AKShare 依赖公开财经网页接口，若部分境外 GitHub Actions 节点访问国内接口偶发超时，可按需在脚本中切换数据源或改用国内云函数/本地定时任务运行 `scripts/update_data.py`。
