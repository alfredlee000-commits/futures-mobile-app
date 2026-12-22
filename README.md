# 期货投研知识库 · 手机 PWA（自动更新版）

这是一个零服务器成本、可安装到 iPhone / Android 主屏幕的手机 PWA 应用，配合 **GitHub Actions + AKShare** 实现每日盘后自动抓取期货结算/收盘数据并发布到 **GitHub Pages**。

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
    └── update-and-deploy.yml   # 周一至周五 北京时间 16:40 定时更新并部署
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

- **更新频率**：周一至周五 `08:40 UTC`（北京时间 `16:40`）自动运行一次，也可随时在 GitHub Actions 手动触发。
- **失败保护**：`scripts/update_data.py` 会先读取原有 `latest.json`；若某个上游接口波动或节假日休市无新数据，不会清空已有历史值，仅记录对应来源状态。
- **本地离线**：个人笔记、底稿复核进度、地产最新月份补录与主题设置均保存在手机本地 `localStorage`；静态页面离线可用，联网时自动拉取最新 `data/latest.json`。

## 本地预览与校验

```bash
python3 scripts/update_data.py --validate-only
python3 -m http.server 8080 --directory public
```

> 提示：本工具仅供投研数据跟踪与测算，不构成投资建议。由于 AKShare 依赖公开财经网页接口，若部分境外 GitHub Actions 节点访问国内接口偶发超时，可按需在脚本中切换数据源或改用国内云函数/本地定时任务运行 `scripts/update_data.py`。
