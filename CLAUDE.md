# CLAUDE.md — TokenQuota 项目协作说明

> 本文件是 TokenQuota 项目的工程级约束，供 Claude Code 在本仓库工作时优先阅读。
> 用户全局 `CLAUDE.md` 同时生效；若与本文件冲突，以用户当前明确指令为准。
> 所有回答、文档、注释默认使用简体中文。

> **0.3.0 桌面壳迁移说明（2026-12-20）**：桌面壳为 **Tauri 2 + Rust + 系统 WebView2**，源码位于 `desktop/src-tauri/`；业务前端 `frontend/src/` 由 Tauri 加载（`frontend/src/js/tauri-bridge.js` 提供 `window.tqDesktop`）。Electron 0.2.0 回滚壳、Electron 依赖、Electron E2E 与旧集成测试已在收尾阶段移除；下文旧条目中涉及 Electron 主进程/preload/electron-builder 的职责，当前实现对应为 Rust 模块 `desktop/src-tauri/src/{main,state,sidecar,api,floating,native_floating,windows,tray,system,system_events,notifications,logging}.rs`、桥接 `frontend/src/js/tauri-bridge.js`、打包 `scripts/package.ps1`（仅 Tauri）/`scripts/package-tauri.ps1`、配置 `desktop/src-tauri/tauri.conf.json`、安装模板 `desktop/src-tauri/nsis/`、打包冒烟 `test/integration/tauri_packaged_smoke.js`。所有数据、安全、接口、数据库与业务约束保持不变。

---

## 1. 项目概览

**TokenQuota** 是一款 Windows 桌面端大模型账户余额管理工具，V1 核心能力：

- 查询 DeepSeek 账户余额（余额、赠送余额、充值余额、可用状态）；
- 账号与 API Key 管理（DPAPI 加密、脱敏展示、多账号）；
- 自动/手动刷新与历史余额趋势（7/30/90 天）；
- 低余额、余额不足、查询失败、凭证异常提醒；
- 极简桌面悬浮窗（仅显示余额，96px 宽）；
- 系统托盘、开机自启、单实例、窗口记忆、设置页、日志与诊断包；
- 本地 SQLite 存储，数据固定存放在 `%LOCALAPPDATA%\TokenQuota\`。

**术语约定：**

- 产品名统一为 **TokenQuota**（历史输入中的 TokenQuata 为笔误）。
- 「轨迹追踪」等同于 **余额趋势**（M5 的趋势图，US-12–US-14），不是独立的 Token 用量/调用轨迹功能。
- 「一个账号」= 一个平台 + 一个 API Key + 一个备注名。
- 余额快照 = 一次成功查询产生的结构化余额记录。

**需求基线（按优先级）：**

1. `需求文档/user-stories.md`（US-REQ-001，45 条产品级用户故事）；
2. `需求文档/*模块需求.md`（M1–M9，REQ-M1-001 至 REQ-M9-001）；
3. `原型图/TokenQuota 桌面端 UI 设计规格说明书.md`（当前 V1.3）；
4. `原型图/prototype/`（可点击高保真原型，作为前端视觉与交互参考）；
5. `开发文档/`（接口文档、数据库设计、架构设计等，后续补充）。

> `需求文档/需求文档审核报告-2026-12-13.md` 是历史审核过程记录，仅用于追溯，不作为当前实现依据。
> `原型图/` 下的原型与规格是设计参考，**不要把原型直接当作生产代码修改**；生产前端在 `frontend/`。

---

## 2. 架构决策与对初始技术栈的调整

| 项 | 初始提议 | 架构决策 | 说明 |
|---|---|---|---|
| 桌面壳 | 未指定 | **Tauri 2 + Rust + 系统 WebView2**（0.3.0 起；Electron 0.2.0 已移除） | 体积大幅降低，原生悬浮窗（Win32+GDI+，96px，不占任务栏/Alt+Tab）、托盘、通知、单实例、自启、日志/系统事件由 Rust 实现；依赖系统 WebView2。 |
| 前端 | 基于原型开发 | **HTML5 + CSS + 原生 ES2022 模块**，基于 `原型图/prototype` 拆分完善；V1 不引入前端框架和打包器 | 原型为原生 HTML/CSS/JS，直接演进成本最低；`frontend/src` 由 Tauri 加载，通过 `tauri-bridge.js` 暴露 `window.tqDesktop`。 |
| 后端 | Python + FastAPI | **Python 3.12+ + FastAPI + Uvicorn + Pydantic v2** | 后端作为桌面壳启动的本地 sidecar 进程，仅监听 `127.0.0.1` 随机端口；生产固定 `tokenquota-backend.exe`。 |
| 数据访问 | SQLite | **SQLite + SQLAlchemy 2.0 + Alembic** | SQLAlchemy 负责模型/会话，Alembic 负责结构版本与迁移；SQLite 特定 PRAGMA、在线备份、WAL 检查等用原生连接处理。 |
| 依赖管理 | uv | **后端用 uv；桌面壳 Tauri CLI/前端用 npm** | `uv` 管理 Python（`backend/pyproject.toml` + `uv.lock`）；`desktop/package.json` 管理 `@tauri-apps/cli`，`frontend/package.json` 仅保留 ESLint 与前端测试脚本。 |
| 桌面框架 | 未指定 | **Tauri 2.13.x（Rust）+ WebView2 Evergreen** | 锁定 Tauri/Cargo.lock 与 npm lock；升级需重跑 DPI/通知/安装升级验收。 |
| 接口格式 | `{code, message, data}` | **保留统一包裹，同时保留语义化 HTTP 状态码**；补充 `request_id` 可选字段 | 不要一律返回 HTTP 200 再用业务码表示失败；失败用对应 4xx/5xx，`code` 为业务码。 |
| 代码风格 | Python snake_case / JS camelCase / CSS BEM | 采纳并细化 | 见第 11 节；前端 API 边界做 snake_case ↔ camelCase 映射；Rust 模块/函数使用 snake_case。 |
| 目录结构 | 6 个文件夹 | 补充 `backend/app/`、`desktop/`（Tauri 2 桌面壳）、`frontend/src/`、`scripts/`、`test/integration/` 等 | 见第 4 节；不改变已有 `需求文档/`、`原型图/`、`开发文档/` 的顶层位置。 |

**架构总览：**

```
Tauri 2 桌面壳 (desktop/src-tauri)
  ├─ 主窗口（WebView2）/ 原生悬浮窗（Win32+GDI+）/ 托盘 / 通知 / 单实例 / 开机自启 / 系统事件
  ├─ 启动并守护 FastAPI sidecar（127.0.0.1 随机端口 + 会话 token）
  ├─ 桥接 frontend/src/js/tauri-bridge.js ↔ window.tqDesktop / Tauri commands
  └─ 消费后端 SSE 事件 → 转发给渲染进程、触发系统通知、记录脱敏日志

FastAPI 后端 (backend/app)
  ├─ API 路由（/api/v1/*）
  ├─ 业务服务：账号、刷新调度、通知评估、设置、诊断、备份
  ├─ 平台适配器：deepseek（M1）
  ├─ 调度器：并发 3、单账号串行、30s 间隔、自动重试、休眠补刷
  ├─ SQLite（WAL、外键、Alembic、在线备份）
  └─ DPAPI、日志、诊断包、系统代理

渲染端 (frontend/src)
  ├─ 主界面：总览 / 详情 / 账号管理 / 设置
  ├─ 悬浮窗：由 Rust 原生 Win32 分层窗口绘制，不再使用 Web 悬浮窗页面
  └─ 只通过 window.tqDesktop 桥接访问后端，不直接访问文件系统/数据库
```

---

## 3. 技术栈明细

### 3.1 前端 / Tauri 桌面壳

- 桌面壳：Tauri 2.13.x（Rust stable + MSVC Build Tools + Windows SDK + 系统 WebView2 Evergreen）
- 业务前端：原生 HTML5 + CSS3 + ES2022 Modules；无 React/Vue，无 Vite/Webpack
- 桥接：`frontend/src/js/tauri-bridge.js` 在 Tauri 环境注册 `window.tqDesktop`（仅在 `window.__TAURI__` 存在且未定义时生效）
- 图表使用原生 SVG/Canvas 自绘，复用原型中的趋势图实现
- 开发：`cd desktop && npm run dev`（debug）；构建：`scripts/package.ps1`（Tauri，输出 NSIS + 便携 ZIP）
- 应用 ID：`com.tokenquota.desktop`；产品名：`TokenQuota`

### 3.2 后端

| 依赖 | 用途 |
|---|---|
| fastapi | HTTP API、SSE、依赖注入、异常处理 |
| uvicorn | ASGI 服务，仅绑定 `127.0.0.1` |
| pydantic / pydantic-settings | 请求响应模型、配置 |
| sqlalchemy | ORM / 查询 |
| alembic | 数据库迁移 |
| httpx | 调用 DeepSeek 余额接口、系统代理 |
| 标准库 sqlite3 / zipfile / logging / ctypes | 在线备份、诊断包、日志、DPAPI |
| pytest / pytest-asyncio / respx | 单元与接口测试 |
| ruff / mypy | 格式、静态检查、类型检查 |

DPAPI 使用 Windows `CryptProtectData` / `CryptUnprotectData`（`ctypes` 调用 `crypt32.dll`），作用域为当前 Windows 用户，不引入额外第三方加密库。

### 3.3 数据库

- 引擎：SQLite 3，文件：`%LOCALAPPDATA%\TokenQuota\tokenquota.db`
- WAL 模式；`PRAGMA foreign_keys = ON`；`busy_timeout` 合理配置
- 单实例运行；后端为唯一写入方；事务尽量短
- 具体表结构以 `开发文档/数据库设计.md` 为准，逻辑实体来自 M4：账号、查询状态、余额快照、余额明细、应用设置、通知状态、数据库版本

---

## 4. 目录结构

```text
D:\tokenquota\
├─ CLAUDE.md                      # 本文件
├─ .gitignore                     # 忽略 .venv、node_modules、dist、数据库、日志、密钥等
├─ README.md                      # 项目简介、更新亮点与快速开始
├─ scripts\                       # 开发/构建/打包脚本（PowerShell 或 .sh）
│  ├─ dev.ps1
│  ├─ test.ps1
│  ├─ package.ps1                 # Tauri 打包入口
│  ├─ package-tauri.ps1           # Tauri 构建：后端 + 前端测试 + NSIS + 便携 ZIP
│  └─ version-check.mjs
├─ desktop\                       # Tauri 2 桌面壳
│  ├─ package.json / package-lock.json
│  └─ src-tauri\
│     ├─ Cargo.toml / Cargo.lock / build.rs / tauri.conf.json
│     ├─ capabilities\default.json
│     ├─ icons\                   # 应用图标（由 frontend/build 图标生成）
│     ├─ nsis\installer.nsi / installer-hooks.nsh  # 可移植安装模板与旧 Electron 残留清理
│     └─ src\                     # main/state/sidecar/api/floating/native_floating/windows/tray/system/system_events/notifications/logging
├─ backend\                       # Python 后端，uv 管理
│  ├─ pyproject.toml
│  ├─ uv.lock
│  ├─ alembic.ini
│  ├─ alembic\versions\           # 迁移脚本
│  ├─ app\
│  │  ├─ main.py                  # FastAPI 应用工厂与路由挂载
│  │  ├─ sidecar.py               # 桌面壳启动入口（解析参数/环境变量、启动 uvicorn）
│  │  ├─ core\                    # 配置、异常、DPAPI、代理、日志、安全、时钟
│  │  ├─ api\v1\                  # 路由：accounts / balances / refresh / settings / system / diagnostics / events
│  │  ├─ schemas\                 # Pydantic 请求/响应模型
│  │  ├─ models\                  # SQLAlchemy 模型
│  │  ├─ repositories\            # 数据访问
│  │  ├─ services\                # 业务逻辑：accounts / refresh / scheduler / notifications / settings / diagnostics / backup
│  │  ├─ adapters\                # base.py / deepseek.py（M1）等平台适配器
│  │  └─ db\                      # 引擎、会话、PRAGMA、初始化、迁移辅助
│  └─ tests\                      # 后端单测/接口测试
├─ frontend\                      # 业务前端（由 Tauri 加载），npm 管理检查工具
│  ├─ package.json
│  ├─ package-lock.json
│  ├─ src\
│  │  ├─ index.html               # 主窗口
│  │  ├─ styles\                  # tokens.css / base.css / components\ / pages\（BEM）
│  │  ├─ js\
│  │  │  ├─ main.js
│  │  │  ├─ tauri-bridge.js       # Tauri command ↔ window.tqDesktop 桥接
│  │  │  ├─ api.js                # 唯一后端调用边界（桥接 → REST）
│  │  │  ├─ store.js              # 简单状态存储/订阅
│  │  │  ├─ views\                # dashboard / detail / accounts / settings
│  │  │  ├─ components\           # card / modal / tag / toast / chart 等
│  │  │  └─ utils\
│  │  └─ assets\
│  └─ tests\                      # 前端单元测试（含 Tauri 桥接测试）
├─ 需求文档\                      # 需求基线（user-stories.md + M1–M9 模块需求）
├─ 开发文档\                      # 接口文档.md、数据库设计.md、架构设计.md 等
├─ 原型图\                        # UI 规格说明书 + prototype\（设计参考，勿当生产代码）
└─ test\                          # 测试
   └─ integration\                # Tauri 打包产物冒烟脚本与共享 seed/CDP 工具
```

**目录约定：**

- `原型图/` 是设计参考；功能开发只在 `frontend/` 进行。若设计需要调整，先改原型/规格，再同步前端。
- `开发文档/` 与代码同步更新：新增/修改接口、表结构、错误码时，必须同步更新对应文档。
- 测试临时数据库必须放在 `tmp_path`，不得写入真实 `%LOCALAPPDATA%\TokenQuota\`。
- 不在仓库提交：`.venv/`、`node_modules/`、`dist/`、`build/`、`*.db`、`*-wal`、`*-shm`、`logs/`、`backups/`、真实 API Key、导出的诊断包。

---

## 5. 运行时架构与进程模型

> 桌面壳为 Tauri 2：`main.rs` 初始化插件（single-instance/notification/dialog）、启动 `system_events` 隐式顶层窗口（接收电源/显示器/设置广播）与 `windows::startup`；`sidecar.rs` 负责启动/健康检查/优雅退出后端，`api.rs` 代理 API 并消费 SSE，`logging.rs` 将桌面/渲染日志脱敏后批量转发 `/api/v1/internal/logs`，`native_floating.rs` 以 Win32 分层窗口绘制原生悬浮窗（DPI/运行中切换/小工作区适配），`windows.rs` 负责主窗口/关闭/主题/显示器/单实例/自启/对话框与 shell。渲染端仅通过 `window.tqDesktop` 访问（Tauri command 白名单；CSP `connect-src ipc: http://ipc.localhost`）。

### 5.1 Tauri 桌面壳职责

- 单实例：`tauri-plugin-single-instance`；第二次启动聚焦并显示已有主窗口。
- 启动后端 sidecar：
  - 随机选择 `127.0.0.1` 空闲端口与 32 字节随机会话 token；
  - 通过环境变量传递 `TQ_PORT`、`TQ_SESSION_TOKEN`、`TQ_DATA_DIR`、`TQ_ENV`；
  - debug：`backend/.venv` 的 Python `-m app.sidecar`（可用 Mock）；release：固定资源目录的 `tokenquota-backend.exe`；
  - 等待 `/api/health` 返回成功（超时约 10 秒），失败时显示错误并退出，不让窗口空转。
- 主窗口：默认 1280×800；按当前显示器工作区动态计算最小尺寸（不小于设计约束），无边框自定义标题栏；记忆大小/位置/最大化状态；启动/恢复/DPI 变化时校验边界。
- 悬浮窗：原生 Win32 分层窗口（`WS_POPUP`、`TOOLWINDOW|TOPMOST|LAYERED`，GDI+ 绘制），固定宽度 96px、高度随币种/配额行数自适应、始终置顶、不占任务栏、不进 Alt+Tab；DPI 取 `MonitorFromWindow + GetDpiForMonitor`，处理 `WM_DPICHANGED`/`WM_SETTINGCHANGE`/`WM_DISPLAYCHANGE`；通过 `/api/v1/floating` 获取数据，位置/显示状态持久化。
- 托盘：`tray.rs` 5 项菜单（显示主界面、立即刷新、显示/隐藏悬浮窗、设置、退出）与双击显示主窗口；退出前通过渲染进程确认。
- 通知：消费后端 SSE `notification` 事件，经 `tauri-plugin-notification` 展示 Windows Toast；点击后聚焦并跳转到对应账号详情；首版仅支持应用运行中点击 Toast。
- 系统集成：开机自启（`HKCU\...\Run` 值 `TokenQuota`，仅当前用户，带 `--autostart`）、休眠/唤醒（`system_events.rs` 接收 `WM_POWERBROADCAST` 调 `/api/v1/system/wake`）、系统主题（`ThemeChanged` + `WM_SETTINGCHANGE`）、显示器变化重算、关闭到托盘。
- 退出流程：刷新日志队列 → 停止 SSE → 通知后端优雅退出（≤3 秒）→ 关闭窗口 → 清理托盘 → 退出；超时再强制结束后端进程；重启通过新进程自身 `--restart-wait <ms>` 延迟启动。

### 5.2 渲染进程与 Tauri 桥接

- 安全配置：仅加载本地打包资源；拒绝外部导航与新窗口；生产构建不启用 CDP 调试端口（`smoke-cdp` feature 默认关闭）；CSP `connect-src ipc: http://ipc.localhost`，禁止渲染进程直连网络。
- 渲染进程**不直接 fetch 后端**，只通过 `tauri-bridge.js` 在 Tauri 环境注册的 `window.tqDesktop`：
  - `api.get/post/patch/put/delete(path, body?)`：调用 `api_request`，由 Rust 携带 Bearer token 转发到 FastAPI，返回统一 `{code, message, data}`；
  - `events.on(name, handler)` / `events.off(name, handler)`：Rust 消费 SSE 后发 `tq:event`/`tq:resync` 事件；
  - 窗口控制：`window.minimize()`、`window.toggleMaximize()`、`window.close()`；
  - 悬浮窗：位置/右键菜单/双击打开主界面等由 Rust 原生窗口处理；
  - 系统：`app.quitConfirmed()`、`app.restart()`、`dialog.chooseSavePath()`、`shell.showItemInFolder()`；
  - 主题：`theme.apply()`、`theme.onSystemChange()`。
- Rust command 维护窗口身份与参数/路径/方法白名单；会话 token 只存在于 Rust 进程，不暴露给渲染进程。
- 前端 `src/js/api.js` 是唯一 API 边界：负责将后端 snake_case 字段映射为前端 camelCase 对象，并将非 0 `code` 转为统一 `ApiError`。

### 5.3 后端职责

- REST API + SSE 事件；仅监听 `127.0.0.1`，所有 `/api/*` 校验 `Authorization: Bearer <session_token>`。
- 调度器（M3）：
  - 默认 30 分钟刷新（1–60 分钟可配）；全局并发 3；单账号串行；同账号最小间隔 30 秒；
  - 启动 3 秒后首刷；休眠唤醒由桌面壳接收系统电源广播后调用 `/api/v1/system/wake` 触发补刷；
  - 仅网络异常与 5xx 重试 1 次（间隔 ≥30 秒）；401/403/429 及其他 4xx 不重试；
  - 失败保留上次成功数据；连续失败只统计自动刷新轮次；不自动禁用；
  - 每次成功写入快照；失败不写快照；刷新轮次 ID / 结束事件通过 SSE 推送。
- 通知（M6）：根据自动刷新结果与凭证状态事件评估；CNY 默认阈值 10、USD 默认 0；24 小时冷却；每轮最多 3 条，超出合并；手动刷新不发通知；通知内容不含 Key/账号名外的敏感数据；账号重名用账号 ID 后 4 位区分。
- 存储（M4）：WAL、外键、事务、Alembic 迁移、迁移前在线备份（保留 3 份）、90 天保留（每账号保留最新 1 条）、启动完整性检查。
- 安全：DPAPI 加解密、API Key 摘要去重、日志脱敏、诊断包排除敏感数据。
- 系统代理：后端通过读取 Windows 系统代理（`urllib.request.getproxies()` 或等效实现）配置 `httpx`；不提供应用内自定义代理；系统代理变更在下次请求生效。

### 5.4 模块与需求映射

| 需求模块 | 后端位置 | 前端 / 桌面壳位置 |
|---|---|---|
| M1 平台适配 | `backend/app/adapters/` | 错误文案展示（`components/`、`views/`） |
| M2 账户与凭证 | `services/accounts`、`core/dpapi.py` | `views/accounts`、账号弹窗 |
| M3 余额采集与调度 | `services/scheduler`、`services/refresh` | 刷新交互、进度/结果展示 |
| M4 数据存储 | `db/`、`repositories/`、`services/backup` | 数据目录/恢复默认/清除数据入口 |
| M5 余额展示与统计 | 余额/趋势查询 API | `views/dashboard`、`views/detail`、`components/chart` |
| M6 提醒通知 | `services/notifications` | `desktop/src-tauri/src/notifications.rs` + 设置页通知分区 |
| M7 设置与系统集成 | `services/settings`、`api/v1/system` | `views/settings` + `desktop/src-tauri/src/{windows,tray,system}.rs` |
| M8 日志与诊断 | `core/logging.py`、`services/diagnostics` | 设置页诊断分区 + `desktop/src-tauri/src/logging.rs` 日志转发 |
| M9 桌面悬浮窗 | `/api/v1/floating` | `desktop/src-tauri/src/native_floating.rs` + 设置页悬浮窗分区 |

---

## 6. 命令与开发流程

### 6.1 环境要求

- Windows 10/11（Tauri 依赖系统 WebView2 Runtime）
- Python 3.12+ 与 `uv`
- Node.js 20 LTS（含 npm）
- Rust stable + MSVC Build Tools 2022 C++ 桌面工作负载 + Windows SDK（Tauri 构建）

### 6.2 后端

```bash
cd backend
uv sync
uv run pytest
uv run ruff check .
uv run ruff format .
uv run mypy app
# 单独调试 API（桌面壳未启动时）
uv run uvicorn app.main:app --host 127.0.0.1 --port 8765
```

桌面壳（Tauri debug）会自动启动后端 sidecar；后端也可以独立运行用于测试/接口调试，但需提供 `TQ_SESSION_TOKEN`、`TQ_DATA_DIR` 等环境变量。

### 6.3 桌面壳与前端

```bash
# Tauri 2 桌面壳
cd desktop && npm install && npm run dev

# 前端检查（渲染端）
cd frontend && npm install && npm run lint && npm test
```

### 6.4 测试

```bash
# 后端
cd backend && uv run pytest

# Rust
cd desktop/src-tauri && cargo test && cargo clippy --all-targets

# Tauri 打包产物冒烟（先 build:smoke，再运行脚本）
cd desktop && npm run build:smoke
node test/integration/tauri_packaged_smoke.js --exe desktop/src-tauri/target/release/tokenquota.exe
```

### 6.5 打包

- 后端：PyInstaller 打包为 `tokenquota-backend.exe`（版本资源由 `backend/packaging/version_info.txt` 控制）；
- 桌面壳：`scripts/package.ps1` 调用 Tauri（`scripts/package-tauri.ps1`）生成 NSIS 安装包（`release/TokenQuota-<ver>-x64-setup.exe`）与便携 ZIP（`release/TokenQuota-<ver>-x64-portable.zip`）；
- Tauri 安装包使用自定义可移植 `desktop/src-tauri/nsis/installer.nsi`（默认安装目录 `%LOCALAPPDATA%\Programs\TokenQuota`）与 `installer-hooks.nsh`（清理旧 Electron 文件/注册表残留）；生产构建固定真实后端与 `%LOCALAPPDATA%\TokenQuota`，忽略测试环境变量；
- 冒烟：`cd desktop && npm run build:smoke` 后运行 `node test/integration/tauri_packaged_smoke.js --exe desktop/src-tauri/target/release/tokenquota.exe`（`smoke-cdp` 仅测试构建启用，生产构建不含调试端口）；冒烟后重新执行 `scripts/package-tauri.ps1 -SkipBackend -SkipTests` 生成正式构建；
- 打包前必须跑通全部测试与 `npm run lint` / `uv run ruff check` / `uv run mypy` / `cargo test`。

---

## 7. 接口规范

### 7.1 基础约定

- 基础路径：`/api/v1`；健康检查：`GET /api/health`（同样要求 Bearer token）。
- 仅监听 `127.0.0.1`；不暴露到局域网。
- 所有请求需携带：`Authorization: Bearer <session_token>`；token 由桌面壳每次启动随机生成，不落盘、不写日志。
- 请求/响应 JSON 字段统一 **snake_case**；前端在 `api.js` 映射为 camelCase。
- 时间统一 UTC ISO 8601（如 `2026-12-15T02:30:00Z`）；展示层转本地时区。
- 金额统一为十进制字符串（如 `"110.00"`），禁止二进制浮点参与传输/计算。
- 列表响应：`data: { "items": [...], "total": N }`；无分页需求时也保持结构一致。
- 不在响应中返回完整 API Key、密文、Authorization 头或 DeepSeek 原始响应体。

### 7.2 统一响应包裹

成功：

```json
{ "code": 0, "message": "ok", "data": { } }
```

失败：

```json
{ "code": 11001, "message": "API Key 无效或已失效", "data": null }
```

规则：

1. **同时保留语义化 HTTP 状态码**：成功 200/201；参数错误 400/422；认证失败 401；不存在 404；冲突 409；限流 429；内部错误 500。
2. `code = 0` 表示成功；非 0 为业务错误码，`message` 为面向用户的中文提示，不包含 Key、原始响应或内部堆栈。
3. 可选字段 `request_id` 可用于日志关联，但默认包裹保持 `{code, message, data}`。
4. `data` 可为对象、数组、`null`；校验错误可在 `data` 中返回字段详情，例如 `{"fields": [{"field":"api_key","message":"不能为空"}]}`。
5. FastAPI 通过统一异常处理器把 `DomainError`、`RequestValidationError`、`HTTPException`、未捕获异常转换为上述格式；路由中不手写错误 JSON。

**错误码分段（完整表维护在 `开发文档/接口文档.md`）：**

| 段 | 范围 | 示例 |
|---|---|---|
| 通用/校验 | 10000–10999 | 10001 参数校验失败；10002 资源不存在；10003 状态冲突 |
| 账号/凭证 | 11000–11999 | 11001 API Key 无效；11002 重复 Key；11003 账号不存在；11004 凭证无法解密 |
| 平台/查询/刷新 | 12000–12999 | 12001 平台查询失败；12002 权限或限流；12003 刷新进行中 |
| 存储/迁移/备份 | 13000–13999 | 13001 数据库错误；13002 备份失败；13003 数据目录不可写 |
| 设置 | 14000–14999 | 14001 配置项非法 |
| 通知 | 15000–15999 | 15001 通知发送失败（仅日志，不作为 API 失败） |
| 系统/数据/诊断 | 16000–16999 | 16001 路径无效；16002 导出失败；16003 清除数据失败 |
| 内部错误 | 50000–59999 | 50000 未预期异常 |

### 7.3 主要接口目录（详细契约见 `开发文档/接口文档.md`）

| 分组 | 方法与路径 | 说明 |
|---|---|---|
| 健康检查 | `GET /api/health` | sidecar 就绪检查 |
| 账号 | `GET /api/v1/accounts` | 账号列表（含状态、脱敏 Key） |
| 账号 | `POST /api/v1/accounts` | 新增账号（先经 M1 连通性校验） |
| 账号 | `GET /api/v1/accounts/{id}` | 账号详情 |
| 账号 | `PATCH /api/v1/accounts/{id}` | 修改备注名、启用/禁用 |
| 账号 | `PUT /api/v1/accounts/{id}/key` | 更新 API Key（校验失败保留原 Key） |
| 账号 | `DELETE /api/v1/accounts/{id}` | 删除账号并级联清理 |
| 余额 | `GET /api/v1/summary` | 顶部按币种汇总与统计 |
| 余额 | `GET /api/v1/accounts/{id}/snapshots/latest` | 最新快照 |
| 余额 | `GET /api/v1/accounts/{id}/snapshots?currency=CNY&range=7d` | 趋势序列（后端按 7/30/90 天与粒度聚合） |
| 刷新 | `POST /api/v1/refresh` | 全局刷新（可带 `account_ids` 或单账号） |
| 刷新 | `GET /api/v1/refresh/status` | 当前刷新进度/汇总 |
| 刷新 | `GET /api/v1/refresh/last-result` | 最近一次刷新结果 |
| 悬浮窗 | `GET /api/v1/floating` | 悬浮窗显示账户与余额（自动/指定规则） |
| 设置 | `GET /api/v1/settings` | 读取全部设置 |
| 设置 | `PATCH /api/v1/settings` | 修改设置（校验并即时生效） |
| 设置 | `POST /api/v1/settings/reset` | 恢复默认设置（不动账号与历史） |
| 系统 | `GET /api/v1/system/paths` | 数据目录、日志目录、备份目录；打开目录由桌面壳 `shell` 命令完成 |
| 数据 | `POST /api/v1/data/clear` | 清除本地数据（两步确认由前端完成；后端清理并返回需重启） |
| 诊断 | `POST /api/v1/diagnostics/export` | 导出诊断包到指定路径 |
| 诊断 | `POST /api/v1/internal/logs` | 桌面壳转发关键日志（内部） |
| 事件 | `GET /api/v1/events` | SSE：刷新进度、刷新结果、账号状态、通知等 |

> 端点命名与字段以接口文档定稿为准；修改接口时必须同步 `开发文档/接口文档.md` 和前端 `api.js`。
> 「打开数据目录 / 打开日志目录 / 选择诊断包保存路径」由桌面壳负责（后端只返回路径），不通过后端执行文件管理器操作。

### 7.4 SSE 事件

- `GET /api/v1/events`，`Content-Type: text/event-stream`；经 `Authorization: Bearer` 认证。
- 事件数据格式：`{ "event": "refresh_progress", "data": { ... }, "ts": "ISO-8601" }`。
- 至少包含：`refresh_progress`、`refresh_result`、`account_updated`、`notification`、`settings_updated`。
- 渲染进程不直接创建 `EventSource`；由 Rust 桌面壳消费后通过 `tq:event` 事件转发（避免 token 暴露、便于通知）。
- SSE 断线重连由桌面壳负责（指数退避）；重连后调用状态接口补齐。

---

## 8. 数据库与存储规范

### 8.1 连接与 PRAGMA

- 使用 SQLAlchemy 引擎 + 原生 `sqlite3` 连接执行 PRAGMA：
  - `journal_mode=WAL`
  - `foreign_keys=ON`
  - `busy_timeout=5000`（毫秒，可按需调整）
  - `synchronous=NORMAL`（在可靠性与性能间平衡）
- 数据库文件、WAL/SHM 均位于 `%LOCALAPPDATA%\TokenQuota\`。
- 后端为唯一写入方；写事务保持短小；长任务（备份、迁移、清理）不得阻塞 API 事件循环。

### 8.2 表与命名

- 表名/列名 `snake_case`，表名使用复数（`accounts`、`balance_snapshots`、`balance_details`、`app_settings`、`notification_states`）。
- 主键：账号使用 `TEXT` 业务 ID（如 `acc_xxx`）；快照/明细可使用 `INTEGER PRIMARY KEY AUTOINCREMENT`。
- 外键：`account_id` 引用 `accounts.id`，`ON DELETE CASCADE`；快照明细引用快照并级联。
- 金额：`TEXT` 十进制字符串或等价的十进制定点存储，**禁止 REAL/浮点**；Python 中使用 `Decimal`。
- 时间：`TEXT` ISO 8601 UTC 字符串（接口与库内保持一致），展示层转本地时区。
- 唯一约束：`accounts(platform, api_key_hash)`；`notification_states(account_id, type, currency)`。
- 索引：`balance_snapshots(account_id, fetched_at DESC)`、`balance_snapshots(fetched_at)`、`balance_details(snapshot_id)`、`app_settings(key)`。
- 逻辑实体与字段以 `需求文档/数据存储模块需求.md` 与 `开发文档/数据库设计.md` 为准。

### 8.3 事务与完整性

- 快照写入 + 查询状态更新必须在同一事务；快照写入失败时不得单独把查询状态标记为成功。
- 新增账号时账号记录与初始查询状态在同一事务。
- 删除账号在同一事务中级联删除查询状态、快照、明细、通知状态。
- 应用异常退出后数据库应恢复到最近一次成功提交，不出现半写记录。
- 启动时执行快速完整性检查（`quick_check` 或等效）；损坏时保留原文件并尝试从最近有效备份恢复，不自动删除原文件。

### 8.4 迁移与备份

- Alembic 管理结构版本；迁移必须在事务内，失败回滚。
- 迁移前自动备份：使用 SQLite Online Backup API 或 `VACUUM INTO`；若采用 checkpoint + 复制，复制期间必须停止写入或加锁；**禁止在并发写入时直接复制主库文件**。
- 备份保留最近 3 份，存放 `backups/`；备份后做完整性检查。
- 迁移或备份前检查磁盘空间；空间不足中止并提示。

### 8.5 保留与清理

- 快照保留 **90 天**（按 UTC `fetched_at`）；每个账号保留最近 1 条快照（即使超过 90 天）。
- 启动后执行一次清理，运行期间每 24 小时一次；分批删除。
- 清理不自动 `VACUUM`；释放页空间由后续写入复用。
- 清除本地数据：停止调度与通知 → 通知日志模块停止写入/清空队列 → 关闭数据库 → 删除数据库、WAL/SHM、备份目录、设置 → 删除日志目录 → 重启应用进入初始引导。两步确认由前端完成，后端一次执行并返回 `{restart_required: true}`。

---

## 9. 前端规范

### 9.1 结构与状态

- `frontend/src/index.html` 是主窗口入口；悬浮窗由 Rust 原生 Win32 窗口绘制（不再有 `floating.html`）。
- 原生 ES 模块按职责拆分：`api.js`（唯一后端边界）、`store.js`（状态 + 订阅）、`views/`、`components/`、`utils/`。
- 视图渲染函数保持纯函数倾向：输入状态 → 输出 DOM；事件委托绑定在根容器，避免重复绑定。
- 状态变化后按需局部更新；刷新进度/结果通过 `window.tqDesktop.events` 增量更新，不整页刷新。
- 不把业务规则写死在 DOM 处理函数中；复用后端返回的状态/错误提示/汇总数据。
- 原型中的 mock 数据与演示控制（「演示」面板、localStorage 持久化）**不得进入生产前端**；生产数据全部来自后端 API。

### 9.2 Tauri / 渲染端安全

- 仅加载本地打包资源；拒绝外部导航与新窗口；不加载远程页面。
- 渲染进程无 Node/文件系统权限、无直接网络访问；CSP 至少：
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src ipc: http://ipc.localhost`
- Tauri capability 仅开放 `main` 窗口的 `core:default`；command 白名单与参数/路径校验；不把 token、任意文件/命令执行能力暴露给渲染进程。
- 生产构建不启用 CDP 调试端口（`smoke-cdp` feature 默认关闭）。

### 9.3 CSS / BEM

- 采用 **BEM**：`block__element--modifier`，例如 `.account-card__title`、`.status-tag--warning`；状态类可用 `is-*`（如 `.is-active`、`.is-loading`）作为辅助。
- 所有颜色、字号、间距、圆角、阴影来自 `styles/tokens.css` 的 CSS 自定义属性；主题通过 `[data-theme="dark"]` / `[data-theme="light"]` 切换。
- 不写内联颜色/魔法数；动态定位（图表、tooltip、悬浮窗拖拽）可使用 CSS 变量或 JS 设置 `style`。
- 每个组件/页面一个样式文件；避免 ID 选择器作为样式钩子；避免 `!important`（除非极少数工具类）。
- 遵循设计规格的 8px 栅格、最小窗口 1024×700、默认 1280×800、卡片最小 280px、圆角/阴影 token。
- 保持可访问性：状态不能只靠颜色；按钮/输入框有可读标签；焦点可见；对比度满足基本可读性。

### 9.4 图表与悬浮窗

- 趋势图使用原生 SVG（复用原型实现），支持 7/30/90 天、币种切换、悬停 tooltip、缺口断线；数据由后端按粒度返回，前端不做全量降采样。
- 悬浮窗：
  - 固定宽度 96px，高度随币种行数自适应；
  - 只显示币种符号 + 金额，不显示账号名/状态/时间/按钮；
  - 无霓虹发光；内容垂直居中；大额金额按长度自动缩小字号，完整显示不换行、不省略；
  - 始终置顶、无边框、不在任务栏与 Alt+Tab；位置记忆、越界回退主屏右下角；
  - 双击打开主窗口；右键原生菜单「打开主界面 / 隐藏悬浮窗」；
  - 显示账户自动规则：优先创建时间最早的「可用且有最新快照」账号；都无快照取最早可用账号显示「--」；指定账号不可用回退自动；
  - 查询失败保留最后一次成功余额；无快照显示「--」。

### 9.5 主题

- 主题设置：`system` / `dark` / `light`，默认 `system`；渲染层通过 `data-theme` 与 CSS 变量切换；跟随系统时由桌面壳监听系统主题变化并通知渲染层与原生悬浮窗。
- 主题设置持久化在后端设置中；切换立即生效，主界面、图表、悬浮窗同步。

---

## 10. 后端规范

### 10.1 分层

- `api/`：仅做参数解析、鉴权、调用 service、返回统一响应；不写业务逻辑，不直接访问数据库。
- `services/`：业务规则、事务编排、调度、通知评估、诊断导出；通过 repository 访问数据。
- `repositories/`：SQLAlchemy 查询/写入；不含业务判断（除必要的约束）。
- `adapters/`：平台适配器接口与 DeepSeek 实现；统一返回 M1 统一余额模型与错误类型。
- `schemas/`：Pydantic 请求/响应模型；与接口文档一致。
- `core/`：配置、异常、日志、DPAPI、代理、时钟、安全。
- 依赖注入使用 FastAPI `Depends`；配置从环境变量/CLI 读取，不在代码中硬编码路径或密钥。

### 10.2 错误处理

- 领域错误继承 `DomainError`（带 `code`、`message`、`http_status`、`data`），由统一异常处理器转成包裹。
- 适配器只返回归一化错误（M1 的 4 类技术错误 + `BALANCE_UNAVAILABLE` 业务状态）；不把 DeepSeek 原始响应写入数据库/日志/接口。
- `AUTH_INVALID`（401）连通性校验失败；`BALANCE_UNAVAILABLE`（`200 + is_available=false` 或 402）不影响连通性通过，但查询结果按失败/业务状态处理。
- 不吞异常；预期内失败返回结构化错误，未预期异常记录 ERROR 日志并返回 50000，不泄露堆栈到响应。

### 10.3 平台适配（M1）

- `PlatformAdapter` 契约：`platform_id`、`fetch_balance(account)`、`validate_credentials(account)`。
- V1 仅实现 `deepseek`：`GET https://api.deepseek.com/user/balance`，Bearer 鉴权，超时 10 秒；只访问官方 HTTPS 域名，不跟随非官方重定向。
- 字段映射：`is_available`、`balance_infos[].currency/total_balance/granted_balance/topped_up_balance` 原样映射为字符串；未知币种保留；空 `balance_infos` 或缺字段 → `RESPONSE_ERROR`。
- 错误归一：401 `AUTH_INVALID`；403/429 `PERMISSION_OR_RATE_LIMITED`；超时/DNS/连接 `NETWORK_ERROR`；5xx/其他 4xx/解析/字段异常 `RESPONSE_ERROR`；`200 + is_available=false` 为成功查询 + 余额不足业务状态。
- 重试只在调度层：仅 `NETWORK_ERROR` 与 5xx `RESPONSE_ERROR` 重试 1 次，间隔 ≥30 秒；401/403/429/其他 4xx/解析类错误不重试。
- 不自动重试；不做本地缓存；不记录原始响应体、Authorization、Key。

### 10.4 调度（M3）

- 默认 30 分钟（1–60 分钟整数）；全局并发 3；单账号同时 1 个请求（single-flight）；同账号两次请求开始时间间隔 ≥30 秒。
- 启动 3 秒后首刷；休眠唤醒后超期账号补刷；禁用/凭证异常账号跳过；全局刷新统计只计候选内「未满 30 秒」跳过。
- 每次查询结束（成功/失败）按结束时间 + 间隔计算下一轮；自动刷新轮次（定时/启动/唤醒）发布轮次 ID 与结束事件；连续失败只统计自动刷新轮次，手动失败不计。
- 定时任务遇 30 秒限制：延迟到满足后执行；延迟超过一个刷新间隔则跳过本轮。手动刷新在 30 秒内直接提示跳过。
- 调度器需可注入时钟/适配器用于测试；所有时间使用 UTC。

### 10.5 通知（M6）

- 4 类：低余额、余额不足、查询失败、凭证异常；不做恢复通知。
- 阈值：CNY 默认 10，USD 默认 0（关闭）；只判断快照中实际出现的币种；0/空 = 关闭；未知币种不提醒。
- 触发：低余额跌破阈值；余额不足状态切换；401 首次立即提醒，网络/5xx/其他 4xx/权限限流连续 3 次自动刷新失败后提醒；凭证异常检测到即提醒。
- 冷却：同账号同类型 24 小时；低余额按账号+币种；状态/冷却持久化；重启不重置。
- 每轮最多 3 条；超过合并为 1 条汇总；同账号多类型按优先级「凭证异常 > 余额不足 > 查询失败 > 低余额」只发一条。
- 手动刷新不发系统通知；应用未运行不发；通知正文不含完整/部分 API Key、Authorization、原始响应、原始错误码。
- 后端通过 SSE 发 `notification` 事件；Tauri 桌面壳负责展示 Windows Toast 与点击跳转。

### 10.6 安全与日志（M8）

- 日志：`%LOCALAPPDATA%\TokenQuota\logs\`；级别 ERROR/WARN/INFO/DEBUG；默认 INFO；设置中「详细日志」开启 DEBUG；单文件 10MB 滚动；保留 14 天；总容量约 50MB。
- 禁止写入日志：API Key、Authorization、请求/响应体、账号备注名、余额金额、凭证密文/末 4 位/摘要、环境变量、命令行参数、完整用户目录路径。账号用内部 ID。
- 崩溃日志：未捕获异常写入；异常退出由下次启动检测；不弹窗。
- 诊断包：包含日志 + 应用版本、Windows 版本与架构、数据库结构版本、语言/缩放、导出时间；不含账号、余额、Key、数据库文件、环境变量。
- 清除本地数据时停止日志写入、清空队列并删除日志目录。
- 日志异步写入，不阻塞主流程；写入失败静默降级，不影响业务。

---

## 11. 代码风格

### 11.1 Python

- 变量/函数/模块/包：`snake_case`；类：`PascalCase`；常量：`UPPER_SNAKE_CASE`。
- 目标 Python 3.12+；使用类型注解；公共函数/类写简短中文 docstring。
- 金额用 `Decimal`，不用 `float`；时间用 UTC 时区感知 `datetime`。
- 使用 `async` 处理 I/O；不在 async 函数中执行阻塞文件/数据库长操作（必要时 `run_in_threadpool` / `asyncio.to_thread`）。
- 使用 `logging`，禁止 `print`；禁止裸 `except:`；捕获异常需记录上下文（脱敏）。
- 路由不要返回裸 dict 错误；使用 schema 与统一异常处理器。
- 工具：`ruff check`、`ruff format`、`mypy app`；行宽 100；导入排序由 ruff 处理。

### 11.2 JavaScript

- ES2022 Modules；默认 `const`，需要时 `let`，不用 `var`。
- 变量/函数：`camelCase`；类/构造函数：`PascalCase`；常量：`UPPER_SNAKE_CASE`。
- 2 空格缩进；单引号；分号；多行对象/数组尾逗号；模板字符串用于文本拼接，但插入用户数据前必须转义。
- 优先 `textContent` / DOM API；`innerHTML` 仅用于受控静态模板，禁止拼接未转义的用户输入/接口文本。
- 事件委托 + `data-*` 属性；避免内联 `onclick`。
- 所有后端访问集中在 `src/js/api.js`；所有桌面桥接访问集中在 `src/js/tauri-bridge.js` 与 `src/js/desktop.js` / `api.js`。
- 不把业务错误码硬编码在多个视图；统一从 `errorCodes.js` 或后端 `message` 处理。
- 工具：ESLint（`npm run lint`）；格式保持与现有代码一致。

### 11.3 CSS / HTML

- CSS BEM：`.block`、`.block__element`、`.block__element--modifier`；辅助状态类 `is-*`。
- 类名小写 kebab-case；禁止拼音缩写；颜色/间距/圆角/阴影使用 tokens。
- HTML 语义化；`<button type="button">`；表单控件有 label/aria-label；标题层级合理。
- 不写内联事件处理器；动态内容转义；保持 `lang="zh-CN"`。

### 11.4 接口字段命名

- 后端 JSON/数据库/API：`snake_case`。
- 前端领域对象：`camelCase`；转换只在 `api.js` 边界完成，组件内不混用两种风格。

---

## 12. 安全与隐私

1. **API Key**
   - 仅以 DPAPI 密文存储；数据库中只存密文、末 4 位、不可逆摘要；不存明文。
   - 明文 Key 仅在内存中用于校验/查询，用完即弃；不写入日志、错误信息、URL、埋点、诊断包。
   - 界面只显示脱敏 Key（前 3 位 + `****` + 末 4 位）；不提供查看完整 Key 入口。
   - 重复检测使用不可逆摘要；不记录 Key 明文。
2. **本地服务**
   - 后端只绑定 `127.0.0.1`；每次启动随机端口 + 随机会话 token；token 仅通过环境变量传递，不落盘、不进渲染进程。
   - 不使用 CORS 通配；渲染进程通过 IPC 访问后端，不直接联网。
3. **桌面壳**
   - Tauri capability 最小化；拒绝远程导航与新窗口；生产关闭 CDP 调试端口。
   - command 白名单、参数校验；不暴露任意文件/命令执行能力。
4. **数据**
   - 数据只保存在本机 `%LOCALAPPDATA%\TokenQuota\`；不上传、不遥测。
   - 诊断包不含账号、余额、Key、数据库文件；导出前可脱敏用户目录路径。
   - 清除数据需前端两次确认；后端完成后重启应用。
5. **仓库**
   - 不提交真实 Key、数据库、日志、备份、诊断包、`.env`；`frontend/package-lock.json` 与 `backend/uv.lock` 应提交以保证可复现构建。

---

## 13. 测试与验收

### 13.1 测试分层

| 层 | 位置 | 工具 | 重点 |
|---|---|---|---|
| 后端单测 | `backend/tests/` | pytest | 适配器映射/错误归一、调度、通知规则、DPAPI 抽象、保留清理、迁移/备份 |
| 后端接口测试 | `backend/tests/api/` | pytest + httpx/TestClient | 统一包裹、HTTP 状态、认证、CRUD、设置、刷新、清除数据 |
| 前端单元 | `frontend/tests/` | node:test | 桥接、API、存储、路由、金额/配额/时间工具 |
| Rust 单元 | `desktop/src-tauri/src/` | cargo test | 窗口/悬浮窗边界、格式化、日志脱敏与缓冲 |
| 打包产物冒烟 | `test/integration/tauri_packaged_smoke.js` | Node + WebView2 CDP | 生产包桥接/安全/数据隔离/日志/诊断/主流程 |
| 手工验收 | — | — | Windows 托盘/通知/开机自启/多显示器/休眠唤醒/真实平台 Key（可选） |

### 13.2 测试要求

- 所有测试使用临时数据目录（`tmp_path`）和假时钟；**禁止**写入真实 `%LOCALAPPDATA%\TokenQuota\`，禁止使用真实 API Key。
- DeepSeek 接口使用 `respx`/Mock，不依赖外网；DPAPI 在非 Windows 环境用 Fake 实现，Windows 下保留真实集成测试（可标记 skip）。
- 覆盖需求验收标准的关键场景：
  - 账号：401 不保存；402 / `is_available=false` 可保存；重复 Key；20 个上限；更新 Key 失败保留原 Key；删除级联；凭证异常状态持久化。
  - 调度：30 秒间隔；并发 3；single-flight；重试 1 次且仅网络/5xx；全局刷新跳过口径；启动/唤醒补刷；90 天清理保留最新 1 条。
  - 通知：4 类触发、冷却、合并、3 条上限、手动刷新不通知、未知币种不提醒。
  - 存储：WAL 安全备份、迁移失败恢复、完整性检查、事务原子性。
  - 日志/诊断：敏感信息不出现、诊断包排除数据库/Key/账号/余额、14 天/50MB/10MB 规则。
  - 悬浮窗：自动选择规则、指定失效回退、占位、96px 大额金额、双击/右键/位置记忆。
- 测试必须可重复、离线可跑（除标记的手工/真实外部测试）。

### 13.3 验收基线

- 以 `需求文档/user-stories.md` 的 45 条故事与 M1–M9 的验收标准（AC）为准；
- 每条实现至少能对应到一个 US/AC；新增行为需补充测试与文档。
- 交付前运行：`uv run ruff check .`、`uv run mypy app`、`uv run pytest`、前端 `npm run lint`/`npm test`、`cargo test`/`cargo clippy --all-targets`、Tauri 打包冒烟。

---

## 14. V1 关键业务约束速查

| 主题 | 约束 |
|---|---|
| 平台 | V1 仅 DeepSeek；不支持其他平台与第三方中转 Key |
| 余额模型 | `is_available` + 按币种 `total/granted/topped_up`；金额字符串；未知币种保留；不折算 |
| 402 | 查询结果按 `RESPONSE_ERROR` 失败处理；连通性测试中视为 Key 有效但余额不足 |
| 账号 | 最多 20 个；DPAPI 加密；摘要去重；删除级联；禁用不参与查询；凭证异常可重新录入 |
| 刷新 | 默认 30 分钟（1–60）；并发 3；单账号串行；30 秒最小间隔；启动 3 秒首刷；唤醒补刷；正常网络且重试账号 ≤3 时最坏 ≤180 秒；手动刷新不发通知 |
| 重试 | 仅网络异常与 5xx 重试 1 次（≥30 秒）；401/403/429/其他 4xx/解析错误不重试；连续失败自动轮次计数 |
| 失败显示 | 保留上次成功数据 +「更新失败」+ 最后成功时间；从未成功不展示虚构余额；余额不足仍展示数据并警示 |
| 存储 | `%LOCALAPPDATA%\TokenQuota\`；SQLite WAL；外键 ON；迁移前在线备份保留 3 份；快照保留 90 天且每账号保留最新 1 条 |
| 通知 | 4 类；CNY 10 / USD 0；只判断实际币种；24h 冷却；每轮 ≤3 条，超出汇总；401 立即，其余连续 3 次 |
| 趋势 | 7/30/90 天；7 天原始 ≤2000 点，超过按小时 ≤168；8–30 天按小时 ≤720；31–90 天按天 ≤90；缺口断线不插值 |
| 悬浮窗 | 96px 宽；仅余额；无发光；垂直居中；大额自动缩小字号；始终置顶；不在任务栏/Alt+Tab；自动/指定账户规则 |
| 日志 | 10MB 滚动；14 天；50MB；详细日志默认关；不含 Key/账号名/余额/响应体；诊断包不含数据库 |
| 设置 | 7 分区（常规/通知/外观/悬浮窗/数据/诊断/关于）；即时生效；默认主题跟随系统；仅简体中文；跟随系统代理 |
| 系统集成 | 单实例；关闭到托盘；首次提示；退出确认；开机自启仅当前用户；窗口大小/位置/最大化记忆；最小 1024×700 |

---

## 15. 文档与变更管理

1. **需求文档**是实现依据；用户故事与模块需求冲突时，以模块需求的实现细节为准（用户故事文档已注明）。
2. **开发文档**（`开发文档/`）与代码同步维护：
   - `接口文档.md`：端点、请求/响应字段、错误码、SSE 事件；
   - `数据库设计.md`：表、字段、索引、迁移；
   - `架构设计.md`：进程模型、IPC 通道、数据流；
   - 任何接口/表/错误码变更必须同一次改动更新文档。
3. **原型图**是设计参考；UI 行为变更先更新规格/原型，再改 `frontend/`。
4. **审核报告**是历史过程记录，不驱动实现；不要根据其中的旧版结论反向修改当前需求。
5. 文档版本使用 `v1.x` 并在修订记录中注明日期与变更；所有文档中文编写。
6. 不擅自修改 `需求文档/`、`原型图/`、`CLAUDE.md`，除非用户明确要求；发现需求/设计问题时先指出并确认。

---

## 16. 常见任务指引

### 16.1 新增 / 修改接口

1. 在 `backend/app/schemas/` 定义请求/响应模型；
2. 在 `services/` 实现业务逻辑（不写在 router）；
3. 在 `api/v1/` 挂载路由，使用统一异常处理；
4. 更新 `开发文档/接口文档.md`；
5. 在 `frontend/src/js/api.js` 增加调用与字段映射；
6. 补充后端接口测试与必要 E2E。

### 16.2 新增设置项

1. 后端 `app_settings` 增加键与默认值/校验；
2. `settings` schema/service 支持读取与 PATCH；
3. 设置页对应分区增加控件，使用 BEM 组件；
4. 若涉及桌面行为（托盘/窗口/自启/主题/悬浮窗/关闭），在 `desktop/src-tauri/src/`（`windows.rs`/`native_floating.rs`/`system.rs` 等）监听变更并应用；
5. 更新需求/接口文档中设置说明（如需要）。

### 16.3 新增数据库迁移

1. 修改 SQLAlchemy 模型；
2. 生成/编写 Alembic 迁移；
3. 确保迁移前在线备份、事务回滚、恢复逻辑覆盖；
4. 更新 `开发文档/数据库设计.md`；
5. 写迁移/备份/恢复测试。

### 16.4 新增平台适配器（V1 不做，预留）

1. 在 `backend/app/adapters/` 实现 `PlatformAdapter`；
2. 注册平台标识、字段映射、错误归一；
3. 评估账号表单、展示、通知阈值等上层差异（不要假设零改动）；
4. 更新需求/接口文档并补测试。

### 16.5 排查问题

- 后端/桌面日志：先看 `%LOCALAPPDATA%\TokenQuota\logs\`（Tauri 桌面日志经 `/api/v1/internal/logs` 进入后端日志；panic 兜底 `logs/desktop-panic.log`）；再检查 `/api/health`、数据库完整性/迁移日志；
- 前端：Tauri 使用 WebView2 DevTools（debug 构建 9222）；检查桥接 `window.tqDesktop`、IPC 错误与后端 envelope 的 `code/message`；
- 通知不显示/点击无效：检查 Windows 通知权限、勿扰模式、安装版开始菜单快捷方式 AUMID（`com.tokenquota.desktop`）；Tauri 首版仅应用运行中点击 Toast 可跳转；
- 悬浮窗异常：检查显示账户规则（可用+有快照+创建时间）、位置越界回退、`GetDpiForMonitor` 缩放与运行中 DPI 切换/关闭行为；
- 升级/安装：旧 Electron 0.2.0 安装包由 Tauri 安装器的 `installer-hooks.nsh` 清理旧文件与旧 GUID 注册表键；卸载默认保留 `%LOCALAPPDATA%\TokenQuota`；
- 代理问题：确认 Windows 系统代理配置；后端不提供应用内自定义代理。

---

## 17. 完成定义（DoD）

一项改动完成需同时满足：

1. 对应 US/AC 已实现，行为与最新需求/接口/数据库文档一致；
2. 后端新增/修改逻辑有单元或接口测试；前端/E2E 关键流程有验证；
3. `uv run ruff check .`、`uv run mypy app`、`uv run pytest`、前端 lint（若配置）通过；
4. 无敏感信息进入日志、数据库、诊断包、仓库；
5. 接口/数据库/设置变更已同步更新 `开发文档/`；
6. 手工冒烟通过：启动、主界面、详情、账号管理、设置、刷新、悬浮窗、托盘、退出/关闭到托盘；
7. 不破坏已有 45 条用户故事与 M1–M9 验收标准。

---

## 18. 禁止事项

- 禁止把 API Key、Authorization、原始响应、账号备注名、余额金额写入日志/诊断包/错误信息。
- 禁止使用二进制浮点存储/计算金额；禁止在前端绕过 API 边界直接访问文件/数据库。
- 禁止后端监听 `0.0.0.0` 或暴露到局域网；禁止把 session token 写入日志、持久化或渲染进程。
- 禁止在 `innerHTML` 中拼接未转义的用户输入/接口文本。
- 禁止在桌面壳中加载远程页面、放宽 capability/command 白名单或向生产构建启用 CDP 调试端口。
- 禁止在 WAL 并发写入时直接复制 SQLite 主库作为备份。
- 禁止在测试中使用真实 API Key 或写入真实用户数据目录。
- 禁止提交 `.venv/`、`node_modules/`、数据库、日志、备份、诊断包、真实密钥。
- 禁止擅自修改需求基线、原型/规格、`CLAUDE.md`；需先提出并获用户确认。
- 禁止引入遥测、远程日志上传或应用内自定义代理（V1 范围外）。

---

## 19. 快速参考

```text
数据目录:      %LOCALAPPDATA%\TokenQuota\
数据库:        %LOCALAPPDATA%\TokenQuota\tokenquota.db
备份:          %LOCALAPPDATA%\TokenQuota\backups\
日志:          %LOCALAPPDATA%\TokenQuota\logs\
后端开发:      cd backend && uv sync && uv run pytest
后端单独运行:  cd backend && uv run uvicorn app.main:app --host 127.0.0.1 --port 8765
桌面壳开发:    cd desktop && npm install && npm run dev   # Tauri 2
前端测试:      cd frontend && npm run lint && npm test
Rust 测试:     cd desktop/src-tauri && cargo test && cargo clippy --all-targets
打包:          .\scripts\package.ps1   # Tauri（NSIS + 便携 ZIP）
打包冒烟:      cd desktop && npm run build:smoke，再运行 test/integration/tauri_packaged_smoke.js
需求基线:      需求文档/user-stories.md + 需求文档/M1–M9 模块需求
UI 规格:       原型图/TokenQuota 桌面端 UI 设计规格说明书.md (V1.3)
原型参考:      原型图/prototype/
接口/数据库:   开发文档/接口文档.md、开发文档/数据库设计.md（待编写/维护）
```
