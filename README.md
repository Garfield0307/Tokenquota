# TokenQuota

TokenQuota 是一款 Windows 桌面端大模型账户余额与套餐额度管理工具，支持 DeepSeek、月之暗面 Kimi、阶跃星辰、MiniMax 的余额/配额查询、趋势、提醒、桌面悬浮窗与本地数据管理。

> 当前阶段：0.2.0 已完成多平台余额（DeepSeek / 月之暗面 Kimi / 阶跃星辰 / MiniMax 按量钱包）与 MiniMax M Plan 套餐配额（含悬浮窗额度显示、套餐提醒与配额趋势），并通过后端、前端、E2E 与本地打包冒烟；仍为本地自用测试包，未做代码签名与正式发布。阶段 6 Windows 手工验收仍待人工签核；详见 `开发文档/打包与本地测试说明.md`、`开发文档/本地打包记录.md` 与 `需求文档/多平台与套餐额度模块需求.md`。

## 支持的平台与账户类型

| 平台 | 账户类型 | 说明 |
|---|---|---|
| DeepSeek | 钱包余额 | API Key 查询余额 |
| 月之暗面 Kimi | 钱包余额 | API Key 查询可用/赠送/现金余额 |
| 阶跃星辰 | 钱包余额 | API Key 查询账户余额 |
| MiniMax | 按量钱包余额 | 需要 Admin API Key（邀请制 Beta） |
| MiniMax | M Plan 套餐 | 需要 M Plan 订阅 Key；显示窗口剩余百分比、重置时间与历史趋势；支持悬浮窗显示 |

> 生产版仅使用各平台真实接口，不包含手动录入、Cookie 抓取或网页模拟登录。

## 环境要求

- Windows 10/11
- Python 3.12+ 与 [uv](https://docs.astral.sh/uv/)
- Node.js 20+（当前开发机使用 Node 24）与 npm
- 可选：Windows 桌面环境与 Playwright（`test/e2e` 下安装 `@playwright/test`，用于 Electron E2E；无需下载浏览器）

## 目录结构

```text
backend/            Python + FastAPI 后端（uv 管理）
  app/              应用代码（core / api / schemas / models / repositories / services / adapters / db）
  tests/            pytest 测试
  alembic/          数据库迁移脚本
  packaging/        PyInstaller 配置与 Windows 版本信息
frontend/           Electron + 原生 HTML/CSS/ES Modules 前端（npm 管理）
  electron/         主进程、preload、窗口与系统集成
  src/              渲染端页面、样式与脚本
  build/            应用图标（icon.ico / icon.png）
  tests/            前端测试
test/e2e/           跨系统 E2E 测试
test/integration/   系统联调与打包产物冒烟脚本
scripts/            开发 / 测试 / 打包脚本
需求文档/           需求基线与用户故事
原型图/             UI 规格与高保真原型
开发文档/           架构设计、接口文档、数据库设计、业务术语表、开发任务清单
```

## 快速开始

### 后端

```powershell
cd backend
uv sync

# 独立调试时提供开发用 token 与独立数据目录（不要指向真实用户数据）
$env:TQ_SESSION_TOKEN = "dev-token"
$env:TQ_DATA_DIR = "$env:LOCALAPPDATA\TokenQuota-Dev"
$env:TQ_PORT = "8765"
uv run python -m app.sidecar
```

健康检查（阶段 1 起所有 `/api/*` 都需要 Bearer token）：

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8765/api/health" -Headers @{ Authorization = "Bearer dev-token" }
```

质量检查：

```powershell
cd backend
uv run ruff check .
uv run mypy app
uv run pytest
```

### 前端（Electron 桌面壳与业务界面）

```powershell
cd frontend
npm install
npm run dev      # 启动 Electron 并自动拉起 FastAPI sidecar
npm run lint
npm test
```

> 开发模式优先直接使用 `backend/.venv/Scripts/python.exe -m app.sidecar`，不存在时回退 `uv run python -m app.sidecar`。
> 非 production 模式可用 `TQ_DATA_DIR` 指向临时数据目录进行隔离冒烟，例如：
>
> ```powershell
> $env:TQ_ENV = "development"
> $env:TQ_DATA_DIR = "$env:TEMP\TokenQuota-Dev"
> npm run dev
> ```
>
> 渲染端已实现首次引导、余额总览、账号详情与趋势图、账号管理、设置 7 分区与桌面悬浮窗，仅使用简体中文。

### 系统联调冒烟

联调脚本使用临时数据目录、临时 Electron 用户目录和测试专用 Mock sidecar，不会读写真实用户数据，也不会调用真实 DeepSeek 接口：

```powershell
cd test\integration
node run_all.js          # 账号/刷新/设置/数据/通知三条全链路
node p5_stability.js     # 约 96 秒连续运行稳定性冒烟
```

> Mock sidecar 仅在未打包、`TQ_ENV=test` 且显式设置 `TQ_MOCK_SIDECAR=1` 时由 Electron 开发模式选择；生产构建固定使用真实后端可执行文件。

### Playwright Electron E2E

```powershell
cd test\e2e
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1"
npm install
npx playwright test
```

E2E 同样使用临时数据目录、临时用户目录与 Mock sidecar，覆盖引导/账号、总览/刷新/趋势、设置/悬浮窗/布局、数据清除重启、安全边界与页面刷新恢复。失败截图输出到 `test/e2e/test-results/`（不提交仓库）。

### 本地打包（自用测试，暂不发布）

> 当前只做本地打包，不生成正式发布标签、不上传产物、不做代码签名。安装/便携产物首次运行可能触发 Windows SmartScreen 提示，选择「更多信息 → 仍要运行」即可。

```powershell
# 一键打包：版本检查 → 测试门禁 → 后端 PyInstaller → 前端 electron-builder（NSIS + 便携版）
.\scripts\package.ps1

# 可选参数：跳过测试 / 只打某一类目标（all | installer | portable | dir）
.\scripts\package.ps1 -SkipTests
.\scripts\package.ps1 -Target dir -SkipTests

# 打包产物冒烟（隔离临时 LOCALAPPDATA，不读写真实用户数据）
node test\integration\packaged_smoke.js
node test\integration\packaged_smoke.js --exe frontend\release\TokenQuota-0.2.0-x64-portable.exe
```

产物位置（均在 `.gitignore` 中，不提交仓库）：

| 产物 | 路径 |
|---|---|
| 后端可执行文件 | `backend/dist/tokenquota-backend.exe` |
| 解包可运行目录 | `frontend/release/win-unpacked/TokenQuota.exe` |
| NSIS 安装包（当前用户安装，创建桌面/开始菜单快捷方式，卸载默认保留数据） | `frontend/release/TokenQuota-0.2.0-x64-setup.exe` |
| 便携版单文件 | `frontend/release/TokenQuota-0.2.0-x64-portable.exe` |

说明：

- 生产包固定使用真实 `tokenquota-backend.exe`，固定数据目录 `%LOCALAPPDATA%\TokenQuota\`，忽略 `TQ_ENV` / `TQ_DATA_DIR` / `TQ_MOCK_SIDECAR` 等开发测试变量。
- 版本号统一由 `scripts/version-check.mjs` 校验：`frontend/package.json`、`backend/pyproject.toml`、`backend/app/__init__.py`、`backend/packaging/version_info.txt` 必须一致。
- 打包脚本在未设置镜像环境变量时默认使用 npmmirror 下载 Electron/NSIS 资源；如需官方源可显式设置 `ELECTRON_MIRROR` 与 `ELECTRON_BUILDER_BINARIES_MIRROR`。
- 详细构建步骤、自测清单、升级/卸载数据保留与清理方式见 `开发文档/打包与本地测试说明.md`。

### 脚本

```powershell
.\scripts\dev.ps1       # 启动 Electron 开发模式（检查依赖，缺失时安装前端依赖）
.\scripts\test.ps1      # 执行后端 ruff / mypy / pytest 与前端 lint / npm test；支持 -SkipBackend / -SkipFrontend
.\scripts\package.ps1   # 本地打包（参数见上）
node scripts\version-check.mjs  # 单独检查前后端/版本资源版本一致性
```

## 运行期数据位置

生产环境数据固定存放在：

```text
%LOCALAPPDATA%\TokenQuota\
```

包括 `tokenquota.db`、`logs/`、`backups/` 等。V1 不支持自定义数据路径；所有余额、账号与日志数据仅保存在本机，不上传远程服务。

## 开发约定

- 后端环境变量：`TQ_PORT`、`TQ_SESSION_TOKEN`、`TQ_DATA_DIR`、`TQ_ENV`、`TQ_APP_VERSION`；生产环境由 Electron 主进程传递，禁止写入日志。
- 自动化测试只能使用临时数据目录（`tmp_path` / `TQ_DATA_DIR` 临时目录），禁止使用真实 API Key 或写入真实 `%LOCALAPPDATA%\TokenQuota\`。
- 详细规范见 `CLAUDE.md`。

## 常见问题

- **`uv sync` 返回软件源 403 Forbidden**：当前环境配置的镜像源不可用时，改用官方 PyPI：

  ```powershell
  $env:UV_DEFAULT_INDEX = "https://pypi.org/simple"
  uv sync
  ```

- **Electron 首次运行下载二进制较慢**：`npm install` 或首次 `npm run dev` 会下载 Electron 运行时，请保持网络可用；下载完成后会缓存到本地。国内网络可临时使用镜像：

  ```powershell
  $env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
  $env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
  ```

  `scripts/package.ps1` 默认在未设置时启用以上两个镜像；如果网络可直接访问 GitHub，可在运行前自行设置对应环境变量覆盖。

- **打包后首次启动出现 SmartScreen 提示**：本地自测包未做代码签名，属预期行为；可在提示中选择「更多信息 → 仍要运行」。正式对外发布前再评估代码签名与发布说明。

## 文档索引

| 文档 | 位置 |
|---|---|
| 项目协作说明 | `CLAUDE.md` |
| 用户故事 | `需求文档/user-stories.md` |
| 模块需求 | `需求文档/*模块需求.md` |
| UI 设计规格 | `原型图/TokenQuota 桌面端 UI 设计规格说明书.md` |
| 高保真原型 | `原型图/prototype/index.html` |
| 架构设计 | `开发文档/架构设计.md` |
| 接口文档 | `开发文档/接口文档.md` |
| 数据库设计 | `开发文档/数据库设计.md` |
| 业务术语表 | `开发文档/业务术语表.md` |
| 开发任务清单 | `开发文档/开发任务清单.md` |
| 阶段 3 冒烟与手工验收 | `开发文档/阶段3-桌面壳冒烟与手工验收.md` |
| 阶段 4 冒烟与验收记录 | `开发文档/阶段4-渲染端冒烟与验收记录.md` |
| 阶段 5 联调问题清单与验收记录 | `开发文档/阶段5-联调问题清单与验收记录.md` |
| 测试计划 | `开发文档/测试计划.md` |
| 需求覆盖矩阵 | `开发文档/需求覆盖矩阵.md` |
| 测试报告 | `开发文档/测试报告.md` |
| 阶段 6 Windows 手工验收记录 | `开发文档/阶段6-手工验收记录.md` |
| 多平台与套餐额度模块需求 | `需求文档/多平台与套餐额度模块需求.md` |
| 打包与本地测试说明 | `开发文档/打包与本地测试说明.md` |
| 本地打包记录 | `开发文档/本地打包记录.md` |
