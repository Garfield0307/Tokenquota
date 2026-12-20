# TokenQuota

TokenQuota 是一款 Windows 桌面端大模型账户余额与套餐额度管理工具，支持 DeepSeek、月之暗面 Kimi、阶跃星辰、MiniMax 的余额/配额查询、趋势、提醒、桌面悬浮窗与本地数据管理。

> 当前版本：**0.3.0**。桌面壳已迁移到 **Tauri 2（Rust + 系统 WebView2）**，后端仍为 Python FastAPI sidecar，业务前端 `frontend/src` 保持原生 HTML/CSS/ES Modules；Electron 0.2.0 桌面壳代码与构建已移除。仍为本地自用测试包，未做代码签名与正式发布。已知限制：系统通知首版仅支持应用运行中点击跳转（退出后/通知中心激活暂不支持），混合 DPI 多显示器待真机验收。详见 `开发文档/打包与本地测试说明.md`、`开发文档/本地打包记录.md`、`开发文档/架构设计.md` 与 `需求文档/多平台与套餐额度模块需求.md`。

## 0.3.0 更新亮点：体积与内存优化

本次更新把桌面壳从 Electron 45 替换为 Tauri 2（Rust + 系统 WebView2），并采用原生 Win32 分层窗口实现悬浮窗，带来明显的体积和内存收益。

### 体积

| 指标 | Electron 0.2.0 | Tauri 0.3.0 | 变化 |
|---|---:|---:|---:|
| NSIS 安装包 | 138.9 MiB | **24.71 MiB** | **-82.2%**（约 5.6 倍） |
| 安装目录（含后端与卸载器） | 约 382 MiB | **约 27.7 MiB** | **-92.7%**（约 13.8 倍） |
| 桌面主程序 | 239.2 MiB | **4.3 MiB** | **-98.2%** |
| Python 后端 exe | 23.4 MiB | 23.4 MiB | 不变 |

当前安装目录约 84% 的体积来自 Python 后端；桌面壳本体的体积已从约 239 MiB 降到约 4.3 MiB。

### 内存

同机稳态实测（进程树含全部子进程与 Python 后端，工作集包含 WebView2/Edge 共享页面）：

| 场景 | 进程数 | 工作集（稳态） | 私有内存（稳态） |
|---|---:|---:|---:|
| Electron 0.2.0（主窗口 + WebView 悬浮窗） | 9 | 460.4 MiB | 327.7 MiB |
| Tauri 0.3.0，悬浮窗隐藏 | 10 | 512.3–527.1 MiB | 275.6–292.4 MiB |
| Tauri 0.3.0，悬浮窗显示（原生窗口） | 10 | 513.8–528.7 MiB | 279.0–296.2 MiB |

- **原生悬浮窗替代独立 WebView 悬浮窗**：不再创建第二个 WebView2 渲染进程，悬浮窗显示时相比 WebView 方案节省约 **60 MiB 工作集**、约 **28 MiB 私有内存**。
- **私有内存更低**：整体私有内存比 Electron 0.2.0 低约 **48 MiB**。
- **工作集口径略高**：WebView2/Edge 共享页面计入工作集，比 Electron 0.2.0 高约 60 MiB，属于浏览器内核进程模型差异；如对任务管理器“工作集”数值敏感，可优先考虑后续把 Python 后端改写为 Rust/Go（预计可再去掉约 100 MiB 后端内存）。
- 启动到可用约 2–3 秒，与原型阶段实测一致；详情见 `开发文档/本地打包记录.md` 与 `开发文档/测试报告.md`。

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

- Windows 10/11（Tauri 需要系统 WebView2 Runtime；Windows 11 自带，Windows 10 可通过安装器引导安装）
- Python 3.12+ 与 [uv](https://docs.astral.sh/uv/)
- Node.js 20+（当前开发机使用 Node 24）与 npm
- Rust stable（`x86_64-pc-windows-msvc`）与 Visual Studio Build Tools 2022 C++ 桌面工作负载 + Windows SDK（Tauri 构建与原生悬浮窗需要）

## 目录结构

```text
backend/            Python + FastAPI 后端（uv 管理）
  app/              应用代码（core / api / schemas / models / repositories / services / adapters / db）
  tests/            pytest 测试
  alembic/          数据库迁移脚本
  packaging/        PyInstaller 配置与 Windows 版本信息
desktop/            Tauri 2 桌面壳
  package.json      @tauri-apps/cli 与构建脚本
  src-tauri/        Rust 模块（sidecar/API/SSE/窗口/原生悬浮窗/托盘/通知/日志/系统事件）、tauri.conf.json、图标、NSIS 模板与 hooks
frontend/           业务前端（原生 HTML/CSS/ES Modules，由 Tauri 加载）
  src/              渲染端页面、样式与脚本（含 js/tauri-bridge.js）
  build/            应用图标（icon.ico / icon.png）
  tests/            前端单元测试（含 Tauri 桥接测试）
release/            Tauri 打包产物（setup.exe / portable.zip；已加入 .gitignore）
test/integration/   打包产物冒烟脚本（仅保留 Tauri 版本）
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

健康检查（所有 `/api/*` 都需要 Bearer token）：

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

### 桌面壳与前端界面

Tauri 2 桌面壳：

```powershell
cd desktop
npm install
npm run dev      # 启动 Tauri 开发模式（debug 自动拉起后端，debug 端口 9222）
```

> Tauri debug 模式默认使用 `backend/.venv/Scripts/python.exe -m app.sidecar`，`TQ_ENV=test` 且 `TQ_MOCK_SIDECAR=1` 时使用 Mock sidecar；非 production 可用 `TQ_DATA_DIR` 指向临时数据目录（默认仓库 `.devdata`）。release 构建固定数据目录 `%LOCALAPPDATA%\TokenQuota`、固定真实后端 exe，忽略 `TQ_DATA_DIR`/`TQ_ENV`/`TQ_MOCK_SIDECAR`。

前端检查（共用渲染端）：

```powershell
cd frontend
npm install
npm run lint
npm test
```

> 渲染端已实现首次引导、余额总览、账号详情与趋势图、账号管理、设置 7 分区与原生桌面悬浮窗，仅使用简体中文。

### 本地打包（自用测试，暂不发布）

> 当前只做本地打包，不生成正式发布标签、不上传产物、不做代码签名。安装/便携产物首次运行可能触发 Windows SmartScreen 提示，选择「更多信息 → 仍要运行」即可。

```powershell
# 版本检查 → 后端 ruff/mypy/pytest → PyInstaller → 前端 lint/test → Tauri NSIS + 便携 ZIP
.\scripts\package.ps1
.\scripts\package.ps1 -SkipTests
```

产物位置（均在 `.gitignore` 中，不提交仓库）：

| 产物 | 路径 |
|---|---|
| 后端可执行文件（0.3.0 版本资源） | `backend/dist/tokenquota-backend.exe` |
| Tauri NSIS 安装包（当前用户安装，默认目录 `%LOCALAPPDATA%\Programs\TokenQuota`，含旧 Electron 升级清理） | `release/TokenQuota-0.3.0-x64-setup.exe` |
| Tauri 便携 ZIP（解压后 `TokenQuota\tokenquota.exe` + `TokenQuota\backend\tokenquota-backend.exe`） | `release/TokenQuota-0.3.0-x64-portable.zip` |

打包产物冒烟（仅测试构建启用 `smoke-cdp` feature，隔离临时 `LOCALAPPDATA`）：

```powershell
cd desktop
npm run build:smoke
cd ..
node test\integration\tauri_packaged_smoke.js --exe desktop\src-tauri\target\release\tokenquota.exe
# 冒烟后重新生成不含调试能力的正式构建
.\scripts\package-tauri.ps1 -SkipBackend -SkipTests
```

说明：

- Tauri 生产包固定使用真实 `tokenquota-backend.exe`，固定数据目录 `%LOCALAPPDATA%\TokenQuota\`，忽略 `TQ_ENV` / `TQ_DATA_DIR` / `TQ_MOCK_SIDECAR` 等开发测试变量；配置/日志进入后端 `logs/`，不再写数据根目录 `desktop.log`。
- 版本号统一由 `scripts/version-check.mjs` 校验：`frontend/package.json`、`backend/pyproject.toml`、`backend/app/__init__.py`、`backend/packaging/version_info.txt`、`desktop/package.json`、`desktop/src-tauri/tauri.conf.json`、`desktop/src-tauri/Cargo.toml` 必须一致。
- Tauri 构建需要 Rust/MSVC/Windows SDK，NSIS 首次下载失败可设置 `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR=https://gh-proxy.com/https://github.com`。
- 安装器保留旧 Electron 布局清理逻辑：检测到旧 Electron 文件时关闭旧进程、清理旧文件/旧卸载注册表键与自启值，不触碰 `%LOCALAPPDATA%\TokenQuota` 数据目录。
- 详细构建步骤、自测清单、升级/卸载数据保留与清理方式见 `开发文档/打包与本地测试说明.md`。

### 脚本

```powershell
.\scripts\dev.ps1            # Tauri 2 开发模式（自动检查 desktop 依赖）
cd desktop && npm run dev    # 等价手动命令
.\scripts\test.ps1            # 后端 ruff / mypy / pytest 与前端 lint / npm test
.\scripts\package.ps1         # Tauri 打包（NSIS + 便携 ZIP）
node scripts\version-check.mjs # 检查前端/后端/desktop 版本一致性
```

## 运行期数据位置

生产环境数据固定存放在：

```text
%LOCALAPPDATA%\TokenQuota\
```

包括 `tokenquota.db`、`logs/`、`backups/`、`webview2/` 等。V1 不支持自定义数据路径；所有余额、账号与日志数据仅保存在本机，不上传远程服务。

## 开发约定

- 后端环境变量：`TQ_PORT`、`TQ_SESSION_TOKEN`、`TQ_DATA_DIR`、`TQ_ENV`、`TQ_APP_VERSION`；生产环境由 Tauri 桌面壳传递，禁止写入日志。
- 自动化测试只能使用临时数据目录（`tmp_path` / `TQ_DATA_DIR` 临时目录），禁止使用真实 API Key 或写入真实 `%LOCALAPPDATA%\TokenQuota\`。
- 详细规范见 `CLAUDE.md`。

## 常见问题

- **`uv sync` 返回软件源 403 Forbidden**：当前环境配置的镜像源不可用时，改用官方 PyPI：

  ```powershell
  $env:UV_DEFAULT_INDEX = "https://pypi.org/simple"
  uv sync
  ```

- **Tauri 首次构建慢或失败**：需要 Rust stable + MSVC Build Tools + Windows SDK；crates 拉取慢可在 `desktop/src-tauri/.cargo/config.toml` 使用镜像；NSIS 首次下载失败可设置 `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR=https://gh-proxy.com/https://github.com` 后重试。运行需要系统 WebView2 Runtime（Windows 11 自带）。
- **打包后首次启动出现 SmartScreen 提示**：本地自测包未做代码签名，属预期行为；可在提示中选择「更多信息 → 仍要运行」。正式对外发布前再评估代码签名与发布说明。
- **MiniMax 余额账户提示无权限或请求过于频繁**：MiniMax 按量钱包余额接口需要 **Admin API Key**（邀请制 Beta），普通推理 Key 或 M Plan 订阅 Key 不能调用；请在应用内确认选择的是正确账户类型。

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
