# EnvKit 环境工具箱

> **本地离线、免安装、零 npm 依赖**的开发环境自动化工具箱：浏览器打开即用，一站式完成「环境检查 → 项目分析 → 缺失安装 → 离线安装包下载」。

---

## 工具介绍

### 它是什么

EnvKit 是一个面向开发、测试、运维人员的本地 Web 工具箱。它不需要安装客户端、不依赖数据库、不依赖外网 CDN，只需要本机有 Node.js >= 20，双击 `start.bat` 即可启动一个仅监听 `127.0.0.1` 的本地服务，通过左侧目录 / 右侧内容的界面完成日常工作。

工具内置了跨平台（Windows / Linux）的软件检查与安装逻辑，并支持对任意项目目录做静态环境分析，适用于新机器初始化、项目换机部署、离线机器环境准备等场景。

### 解决哪些问题

| 常见痛点 | EnvKit 的做法 |
|---|---|
| 到了新机器才发现缺 Go / Node / PostgreSQL 等环境 | 一键检查全部工具，按 OK / WARN / FAIL 汇总，必需项缺失直接标红 |
| 逐个查版本、逐个装软件，过程繁琐 | 自动读取版本并按阈值校验（如 Go >= 1.26.3、Node >= 20），支持勾选分批检查、一键安装缺失 |
| 拿到一个新项目，不清楚要装什么环境 | 输入或选择项目目录，静态分析 `go.mod`、`package.json`、`requirements.txt`、`docker-compose.yml` 等清单，自动列出环境需求 |
| 内网 / 离线机器无法在线安装 | 在联网机器上批量下载离线安装包到自选目录，拷贝到离线机器直接安装 |
| 装完不知道装没装成功 | 安装后自动复查对应工具并刷新状态；日志、进度、失败原因全部可见 |

### 核心能力

- **环境体检**：检查 Go、Node.js + npm、PostgreSQL、Git、Python、ripgrep、jq、curl、nmap、playwright-cli、Docker 等本机工具，展示版本、路径与检查结果。
- **项目分析**：识别 Go / Node.js / Python / Docker Compose 等技术栈与主流框架，解析数据库与依赖服务（PostgreSQL、MySQL、Redis、MongoDB 等），并给出每项需求的识别依据与版本要求。
- **一键安装**：Windows 通过 `winget`（强制官方源）静默安装；Linux 自动适配 `apt / dnf / yum`，支持任务取消、超时保护与安装后复查。
- **离线安装包**：内置 Windows 安装包直链清单，支持选择保存目录、全选/单项/缺失下载、断点清理与大小校验；页面同时用绿色/红色标签提示每个工具**本地是否已安装**、安装包**本地是否已下载**。
- **执行日志**：检查、安装、下载日志实时滚动，支持复制与清空；后台任务运行时有进度条与取消按钮，切换页面后仍会显示红点提醒。
- **离线运行**：页面资源全部本地化，检查本地工具可完全离线进行；安装与下载仅访问对应的软件源或安装包直链。

### 适用对象

- 需要在新电脑 / 新服务器上快速准备开发环境的开发者、测试人员
- 需要为不同项目切换、核对运行环境的运维人员
- 需要在隔离网络 / 离线机器上准备安装包的交付与实施人员

---

## 离线 / 免安装说明

- **Node.js >= 20 是唯一运行前提**（仅用于启动本地 HTTP 服务）。
- **零 npm 依赖**：不需要 `npm install`，拷贝整个文件夹到任意机器即可直接运行。
- 页面 HTML / CSS / JS 全部为本地文件，**不依赖 CDN、在线字体或数据库**，界面打开本身完全离线。
- 检查本地工具可完全离线执行；「安装」与「下载」需要访问对应软件包源或直链，离线机器可先在联网机器上下载安装包到 `downloads/` 后整体拷贝。
- 仅监听 `127.0.0.1`，API 使用启动时随机生成的 `X-App-Token` + 同源校验，防跨站调用。

---

## 快速启动

### Windows

双击根目录 `start.bat`（检查 Node 后启动并自动打开浏览器）。

或命令行：

```powershell
cd E:\qgTest_ClaudeCode\myself-tool-toolDetectionPackage
npm start
# 或 node app/server.mjs --open
```

### Linux / macOS

```bash
cd myself-tool-toolDetectionPackage
chmod +x start.sh
./start.sh
# 或 npm start / node app/server.mjs --open
```

默认访问 `http://127.0.0.1:5190`，端口被占用时自动顺延 20 个端口。可选参数：`--port 5200`、`--open`。

---

## 页面布局与功能

左侧为功能目录（可折叠，移动端自动收起为抽屉；右侧分隔线可左右拖拽调整宽度，双击恢复默认 236px，宽度保存在浏览器本地），右侧为当前功能内容。左侧底部提供 **界面配色**：三套主题（澄空工作台 / 芹菜翠绿 / 晴空海蓝）一键切换，点「编辑」可自定义各主题的色板（修改即时预览、支持恢复默认），读写项目配置文件 `config/themes.json`：

| 导航项 | 说明 |
|---|---|
| **环境体检** | 汇总卡片（已检查 / 正常 / 警告 / 失败 / 任务状态）+ 操作栏 + 工具清单 |
| **项目分析** | 输入或选择任意项目目录 → 自动识别技术栈、框架、依据文件，并列出环境需求清单 |
| **离线安装包** | 选择保存目录、勾选要下载的安装包，批量或单项下载；支持全选 / 清空 / 下载缺失 |
| **执行日志** | 检查结果、安装/下载输出实时滚动，支持复制 / 清空；有新日志时侧边栏显示红点 |
| **使用说明** | 内置功能概览、快速上手、离线运行说明与运行要求 |

### 界面配色配置（`config/themes.json`）

- 配置文件结构：`{ "theme": "azure", "themes": { "azure": { "--bg": "#F3F7FB", ... }, "celery": {...}, "skyblue": {...} } }`
- 颜色字段为 EnvKit 的 CSS 变量（如 `--bg`、`--surface`、`--brand`、`--topbar-bg`、`--meta-pill-bg` 等 22 项），颜色使用六位 HEX `#RRGGBB`
- 可手动编辑该文件；服务端每次读取/保存都会规范化并补齐缺失字段。文件损坏或缺失时自动回退到默认三套主题
- 接口（均需 `X-App-Token`）：
  - `POST /api/state`：返回 `theme`、`themes`、`themeConfigPath`
  - `POST /api/settings/theme`：`{ "theme": "celery" }` 切换当前主题并写回配置
  - `POST /api/settings/theme-colors`：`{ "theme": "celery", "colors": { "--bg": "#112233" } }` 校验并保存指定主题色板
- 可用环境变量 `ENVKIT_THEMES_CONFIG=/path/to/themes.json` 指定配置文件位置

### 环境体检流程

1. 点击 **一键检查全部** → 各项显示 `OK / WARN / FAIL` 与汇总。
2. 点击 **仅选未安装** → 自动勾选未通过项（若尚未检查会先自动执行全量检查）。
3. 点击 **一键安装缺失** → 确认弹窗中点「确认安装」。
4. 安装完成后自动复查涉及的工具并刷新状态。
5. 也可手动勾选任意工具，使用 **检查选中 / 安装选中** 分批操作。

### 项目分析规则（`app/analyze.mjs`，只读清单，不执行项目代码）

- `go.mod` → Go（版本取 `go X.Y.Z`）
- `package.json` / `web/package.json` 等 → Node.js + npm（版本取 `engines.node`、`.nvmrc`、`.node-version`，未声明默认 `>=20`）；框架识别 Next.js / React / Vue / Vite / Express / NestJS / TypeScript 等
- `pnpm-lock.yaml` / `yarn.lock` / `packageManager` → 额外提示 pnpm / Yarn
- `requirements.txt` / `pyproject.toml` / `Pipfile` / `manage.py` / `.python-version` → Python 3；框架识别 Django / Flask / FastAPI 等
- `docker-compose.yml` → Docker + Compose，并解析服务/镜像识别 PostgreSQL、MySQL、Redis、MongoDB、RabbitMQ、Kafka、Elasticsearch、OpenSearch、MinIO、ClickHouse
- `Dockerfile` → Docker（可选）
- `.env.example` / `config.example.json` / `prisma/schema.prisma` → 数据库连接配置推断
- `pom.xml` / `build.gradle` → Java JDK + Maven/Gradle；`Cargo.toml` → Rust；`Gemfile` → Ruby；`composer.json` → PHP；`*.csproj` / `global.json` → .NET
- `.tool-versions` → asdf 版本提示；`README` 仅在未发现数据库清单时参考数据库关键词
- 本工具没有对应安装器的环境（如 MySQL、Redis、Java 等）会标记为「本工具不支持自动安装」并给出提示，不阻塞其它工具

分析结果支持：**勾选所需工具**、**勾选并检查所需环境**（按项目版本要求覆盖默认检查阈值）、**下载所需安装包**。

### 离线安装包下载（Windows）

- 在「离线安装包」页或确认弹窗中可选择保存目录：Windows 点「选择目录…」调用系统文件夹选择框，也可输入绝对路径（如 `D:\installers`）或工具目录内相对路径（如 `installers`）；「默认目录」恢复为 `myself-tool-toolDetectionPackage/downloads/`
- 列表会实时显示每个安装包的状态标签：**本地已安装/本地未安装**（对应工具是否已安装）与 **本地已下载/本地未下载/文件不完整**（当前保存目录中是否存在完整安装包文件，接口 `POST /api/download-files`）
- 目录选择保存在浏览器 localStorage，下次自动沿用
- 后台逐项下载，日志显示进度；支持取消（清理 `.part` 临时文件）与 30 分钟单文件超时；已存在且大小匹配的安装包自动跳过
- 直链清单（`app/tools.mjs` 的 `WIN_DOWNLOADS`）：`go`、`node`、`postgres`、`git`、`python`、`rg`、`jq`、`nmap`、`docker`
- `curl` 为 Windows 系统内置，`playwright` 通过 npm 安装，无单一离线安装包；Linux 环境请直接用系统包管理器

| 工具 ID | 文件 | 大小 | 下载地址 |
|---|---|---|---|
| `go` | go1.27.5.windows-amd64.msi | ~63 MB | `https://go.dev/dl/go1.27.5.windows-amd64.msi` |
| `node` | node-v22.20.0-x64.msi | ~30 MB | `https://nodejs.org/dist/v22.20.0/node-v22.20.0-x64.msi` |
| `postgres` | postgresql-16.16-4-windows-x64.exe | ~390 MB | `https://get.enterprisedb.com/postgresql/postgresql-16.16-4-windows-x64.exe` |
| `git` | Git-2.56.1-64-bit.exe | ~64 MB | `https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1/Git-2.56.1-64-bit.exe` |
| `python` | python-3.12.10-amd64.exe | ~26 MB | `https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe` |
| `rg` | ripgrep-16.0.0-x64.zip | ~1.7 MB | GitHub Releases |
| `jq` | jq-windows-amd64.exe | ~1 MB | GitHub Releases |
| `nmap` | nmap-7.80-setup.exe | ~26 MB | `https://nmap.org/dist/nmap-7.80-setup.exe` |
| `docker` | Docker Desktop Installer.exe | ~591 MB | `https://desktop.docker.com/win/main/amd64/249122/Docker%20Desktop%20Installer.exe` |

---

## 工具清单与检查规则

| 平台 | 工具 ID |
|---|---|
| 公共（Windows + Linux） | `go`、`node`、`postgres`、`git`、`python`、`rg`、`jq`、`curl`、`nmap`、`playwright`、`docker` |
| Linux 额外 | `wget`、`rsync`、`dig`、`nc`、`whois`、`ping` |

- `go`：默认 >= 1.26.3（Windows 兜底 `C:\Program Files\Go\bin`，Linux 兜底 `/usr/local/go/bin`）
- `node`：Node >= 20 且存在 npm
- `postgres`：存在 `psql` 且 `127.0.0.1:5432` 监听
- `playwright`：检查 `playwright-cli`；`docker`：检查 `docker` 与 `docker compose`
- 必需项（Go / Node / PostgreSQL）缺失为 `FAIL`，其余为 `WARN`；检查阈值可按项目分析结果覆盖

## 安装行为

### Windows（winget）

- `winget install --id <pkg> --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity`（强制官方源）
- 包映射：Go→`GoLang.Go`；Node→`OpenJS.NodeJS.LTS`；PostgreSQL→`PostgreSQL.PostgreSQL.16`；Git→`Git.Git`；Python→`Python.Python.3.12`；rg→`BurntSushi.ripgrep.MSVC`；jq→`jqlang.jq`；nmap→`Insecure.Nmap`；Docker→`Docker.DockerDesktop`
- PostgreSQL 无人值守参数：`--mode unattended --unattendedmodeui none --superpassword EnvKitPg_2026 --serverport 5432`（安装后 `postgres` 密码为 `EnvKitPg_2026`，请及时修改）
- Playwright 通过 Node 执行 `npm-cli.js` 安装并下载 Chromium
- 单项超时保护：nmap 180s、playwright 20 分钟、Docker 25 分钟等

### Linux（apt / dnf / yum）

- 自动识别包管理器；非 root 时检测免密 `sudo -n`
- Go：官方 `go1.27.5.linux-{amd64|arm64}.tar.gz` 解压 `/usr/local/go` 并写 `/etc/profile.d/go.sh`
- Node：NodeSource 20.x；PostgreSQL：系统包并启用服务；Docker：`get.docker.com`
- 其余工具映射到发行版包；安装完成后打印建库建用户提示

---

## 目录结构

```
myself-tool-toolDetectionPackage/
├── package.json
├── start.bat / start.sh        # 双击 / 命令行启动（自动打开浏览器）
├── app/
│   ├── server.mjs              # HTTP 服务 + 令牌鉴权 + 任务管理 + 静态资源
│   ├── tools.mjs               # 工具定义、检查逻辑、跨平台安装逻辑、安装包直链
│   ├── analyze.mjs             # 项目静态清单分析
│   ├── theme-config.mjs        # 主题配置读取/校验/保存（config/themes.json）
│   └── public/
│       ├── index.html          # 左侧目录 + 右侧视图
│       ├── app.css
│       └── app.js
├── config/themes.json          # 界面配色配置（三套主题色板 + 当前主题）
├── tests/                      # 冒烟测试（dry-run）
├── downloads/                  # 默认离线安装包目录
├── docs/                       # 部署检查脚本与示例手册文档
├── legacy/                     # 旧版 PowerShell GUI / bash TUI 脚本
└── README.md
```

## 测试与 dry-run

```bash
npm test
```

冒烟测试使用 `ENVKIT_DRY_RUN=1`（模拟安装/下载，不执行真实命令），覆盖静态资源与导航布局检查、令牌/来源校验、工具清单、主题配置读写接口与 themes.json 持久化、检查接口（含项目版本阈值覆盖）、安装任务/并发锁/轮询游标/取消、下载任务与绝对目录、项目分析。共 59 项。

```bash
ENVKIT_DRY_RUN=1 node app/server.mjs --port 5190   # Linux
$env:ENVKIT_DRY_RUN='1'; node app/server.mjs --port 5190   # PowerShell
```

## 已知限制

- `nmap` 直链下载速度可能很慢（约 20 KB/s），网络受限时可能超时；`nmap` winget 安装已设 180s 超时保护。
- Docker Desktop 体积大且需要 WSL2，安装后可能需要重启，建议按需单独安装。
- Node.js 是本工具的运行前提；若新机器完全没有 Node，可先安装 Node 或使用旧版 `legacy/` 中的纯脚本工具。
- `docs/` 中保留了原 ARTEX 项目的手册/部署手册与检查脚本作为示例文档，与 EnvKit 工具本体解耦。
