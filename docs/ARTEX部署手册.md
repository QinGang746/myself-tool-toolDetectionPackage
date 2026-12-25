# ARTEX v0.3.15 环境检查与部署手册（Linux / Windows）

> 适用对象：准备在一台**新服务器 / 新电脑**上部署 ARTEX v0.3.15 的运维或测试人员。
> 配套自动化检查脚本：
> - Linux：`docs/deploy/env-check-linux.sh`
> - Windows：`docs/deploy/env-check-windows.ps1`
>
> 如需 **图形化勾选检查 / 一键安装工具（Web 模式）**，使用 `myself-tool-toolDetectionPackage/` 下的 EnvKit 环境工具箱（需 Node.js >= 20：Windows 双击 `myself-tool-toolDetectionPackage/start.bat`；Linux 运行 `myself-tool-toolDetectionPackage/start.sh`，浏览器访问 `http://127.0.0.1:5190`），说明见 `myself-tool-toolDetectionPackage/README.md`；旧版 PowerShell/bash 脚本保留在 `myself-tool-toolDetectionPackage/legacy/`。
>
> 合规提醒：ARTEX 采用 AGPL-3.0 协议，仅供个人学习、代码研究与**本地隔离环境**技术验证，禁止对线上系统或第三方系统发起扫描/攻击。部署到服务器时请限制访问来源，不要暴露到公网。

---

## 目录

1. [部署前必读：架构与依赖总览](#1-部署前必读架构与依赖总览)
2. [环境检查（自动脚本 + 手工清单）](#2-环境检查自动脚本--手工清单)
3. [Linux 部署](#3-linux-部署)
4. [Windows 部署](#4-windows-部署)
5. [首次启动与 LLM 配置](#5-首次启动与-llm-配置)
6. [部署后验收清单](#6-部署后验收清单)
7. [反向代理与 HTTPS（可选）](#7-反向代理与-https可选)
8. [数据备份、恢复与升级](#8-数据备份恢复与升级)
9. [常见问题排查](#9-常见问题排查)
10. [附录：配置项与默认值速查](#10-附录配置项与默认值速查)

---

## 1. 部署前必读：架构与依赖总览

### 1.1 运行架构

```
浏览器（Next.js 静态前端，go:embed 内嵌）
        │ HTTP / SSE  :8787
        ▼
artex 单二进制（Go 后端 + 内嵌前端 + 流量录制代理 :8788）
        │ pgx
        ▼
PostgreSQL 16  ◄── 数据目录 data/（SQLite 流量索引、证据库、jwt.key、任务文件）
```

- 前端静态导出后被 `go:embed` 打进 `artex` / `artex.exe`，**只需运行一个进程**。
- 数据库强依赖 **PostgreSQL**（默认 5432），首次启动会幂等执行 `db/schema.sql` 自动建表/迁移。
- `data/` 目录默认位于可执行文件同级（`go run` 时使用当前工作目录），保存流量索引 SQLite、证据 blob、任务工作目录、jwt.key 等，**必须可写且需备份**。
- 流量录制代理默认只监听 `127.0.0.1:8788`，用于 Agent 的 HTTP 流量录制。

### 1.2 软件依赖

| 类别 | 组件 | 版本/说明 | 是否必需 |
|---|---|---|---|
| 运行时 | PostgreSQL | 16（官方 compose 使用 `postgres:16-alpine`，本项目在 16.16 上验证） | **必需** |
| 构建 | Go | **1.26.3 及以上**（`go.mod` 要求；本项目在 Go 1.27.5 上验证） | 源码构建必需 |
| 构建 | Node.js + npm | **Node 20+**（Next.js 16 要求） | 构建前端必需 |
| 构建 | rsync | `./build.sh` 同步前端产物时使用 | 使用 `build.sh` 时必需 |
| 运行 | 浏览器 | 新版 Chrome / Edge | 管理界面需要 |
| 运行（Agent 工具链，建议） | curl / wget / git / jq / ripgrep / dig / ping / nc / whois / nmap / python3 | Docker 镜像已预装一批 recon 工具 | 建议 |
| 运行（浏览器技能，可选） | `@playwright/mcp` / `@playwright/cli` / `playwright` + Chromium | 使用 playwright-cli 技能时需要 | 可选 |
| 运行（LLM） | Anthropic / OpenAI API Key 或任何 OpenAI/Anthropic 兼容端点 | 找不到 LLM 时引擎会 idle，无法运行任务 | 业务必需 |
| 可选 | Docker + Docker Compose | 走容器部署或 Docker 起 PostgreSQL | 可选 |

### 1.3 硬件建议

| 项 | 最低 | 推荐 |
|---|---|---|
| CPU | 2 核 | 4 核及以上 |
| 内存 | 4 GB | 8 GB 及以上 |
| 磁盘 | 10 GB 可用 | 20 GB+（流量/证据/任务文件会持续增长） |
| 操作系统 | Linux x86_64/arm64、Windows 10/11 64 位、Windows Server 2019+ | Ubuntu 22.04/24.04 LTS、Debian 12、Windows 11 |

### 1.4 三种部署方式选择

| 方式 | 适用场景 | 需要 Go/Node？ | 说明 |
|---|---|---|---|
| **A. Docker Compose**（Linux 推荐） | 新服务器快速上线 | 否 | `docker compose up -d`；镜像已含常用工具链；数据卷、skills 绑定挂载 |
| **B. 预编译 Release 二进制** | 不想装 Go/Node | 否 | 下载对应平台 zip，解压后只需 PostgreSQL + `config.json` |
| **C. 源码编译** | 需要改代码/最新源码 | 是 | Linux 用 `./install.sh` / `./build.sh`；Windows 手工构建（见第 4 节） |

---

## 2. 环境检查（自动脚本 + 手工清单）

### 2.1 自动检查脚本

#### Linux

```bash
# 在 project 根目录执行（脚本可放在任意位置）
bash /path/to/myself-tool-toolDetectionPackage/docs/deploy/env-check-linux.sh /opt/artex
```

脚本会检查并输出 `[ OK ] / [WARN] / [FAIL]` 汇总（有 FAIL 时退出码为 1）：

- 系统/架构/内存/磁盘；
- Go（>=1.26.3）、Node.js（>=20）、npm；
- psql、PostgreSQL 5432 可达性、systemd 服务状态；
- 运行工具（git/curl/wget/jq/rg/python3/dig/ping/nc/whois/nmap/tar/rsync、playwright-cli）；
- Docker 与 compose（可选）；
- `config.json` / `ARTEX_PG_DSN`、`skills/`、`artex` 二进制、`data/` 可写性；
- 端口 8787 / 8788 是否被占用；
- LLM 相关环境变量是否已设置（只检查是否存在，不打印值）。

> 若走 Docker/Release 方式，可忽略 Go/Node 的 FAIL 提示（脚本会提示替代方案）。

#### Windows

```powershell
cd E:\qgTest_ClaudeCode\myself-tool-toolDetectionPackage
powershell -ExecutionPolicy Bypass -File .\docs\deploy\env-check-windows.ps1 -ProjectDir "E:\path\to\artex"
```

脚本检查内容与 Linux 对应：OS/64 位/内存/磁盘、Go/Node/npm、psql/PostgreSQL 服务/5432、常用工具、Docker（可选）、项目文件与配置、`data/` 可写性、端口占用、LLM 环境变量；输出 PASS/WARN/FAIL 汇总（退出码 1 表示存在 FAIL）。

> 如果刚装完 Go/PostgreSQL，**需要重新打开终端**让 PATH 生效；脚本也会在默认安装目录兜底查找 `go.exe` / `psql.exe` 并给出 PATH 提示。

### 2.2 手工检查清单

| 检查项 | Linux 命令 | Windows 命令 |
|---|---|---|
| Go 版本 | `go version` | `go version` |
| Node/npm | `node -v && npm -v` | `node -v; npm -v` |
| psql | `psql --version` | `psql --version` |
| PostgreSQL 服务 | `systemctl status postgresql` / `pg_isready -h 127.0.0.1 -p 5432` | `Get-Service *postgres*` |
| 端口 8787/8788/5432 | `ss -ltnp \| grep -E ':(8787\|8788\|5432)'` | `Get-NetTCPConnection -State Listen \| ? LocalPort -in 8787,8788,5432` |
| 磁盘 | `df -h` | `Get-PSDrive` |
| 内存 | `free -h` | `Get-CimInstance Win32_OperatingSystem \| select TotalVisibleMemorySize` |
| 网络（拉依赖） | `curl -I https://go.dev` / `curl -I https://registry.npmjs.org` | `Invoke-WebRequest https://go.dev -Method Head` |
| Docker（可选） | `docker --version && docker compose version` | `docker --version; docker compose version` |

### 2.3 数据库连通性验证

```bash
# Linux（安装并创建用户/库后）
PGPASSWORD='ArtexPwd_2026' psql -h 127.0.0.1 -p 5432 -U artex -d artex -c "select current_user, current_database();"
```

```powershell
# Windows
$env:PGPASSWORD='ArtexPwd_2026'
& 'C:\Program Files\PostgreSQL\16\bin\psql.exe' -h 127.0.0.1 -p 5432 -U artex -d artex -c "select current_user, current_database();"
```

---

## 3. Linux 部署

以下以 **Ubuntu 22.04/24.04（Debian 系）** 为例；RHEL/Rocky/CentOS 使用 `dnf` 替换对应包名即可。

### 3.1 安装系统基础工具与构建依赖

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  ca-certificates curl wget git jq unzip rsync ripgrep \
  dnsutils iputils-ping netcat-openbsd inetutils-telnet whois nmap \
  python3 python3-pip
```

### 3.2 安装 PostgreSQL 16 并初始化库

```bash
sudo apt-get install -y postgresql postgresql-contrib
sudo systemctl enable --now postgresql
pg_isready -h 127.0.0.1 -p 5432

sudo -u postgres psql <<'SQL'
CREATE ROLE artex LOGIN PASSWORD 'ArtexPwd_2026' CREATEDB;
CREATE DATABASE artex OWNER artex;
SQL

# 验证 TCP 连接
PGPASSWORD='ArtexPwd_2026' psql -h 127.0.0.1 -U artex -d artex -c 'select 1;'
```

> 如使用云数据库或独立 PostgreSQL：跳过安装，记录 host/port/user/password/dbname，并确保应用服务器可访问、`pg_hba.conf` 允许该来源。

### 3.3 安装 Go（>= 1.26.3）

```bash
# x86_64 示例（当前最新稳定版为 1.27.5；arm64 请替换为 linux-arm64.tar.gz）
curl -fSLO https://go.dev/dl/go1.27.5.linux-amd64.tar.gz
sudo rm -rf /usr/local/go
sudo tar -C /usr/local -xzf go1.27.5.linux-amd64.tar.gz
echo 'export PATH=/usr/local/go/bin:$PATH' | sudo tee /etc/profile.d/go.sh
source /etc/profile.d/go.sh
go version   # 应 >= go1.26.3
```

### 3.4 安装 Node.js 20+ 与 npm

```bash
# 使用 NodeSource 20.x（与项目 Dockerfile 一致）
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v   # >= v20
npm -v
```

> 也可用 nvm 安装 Node 20/22；关键是 `node -v` 主版本 >= 20。

### 3.5 方式 A：Docker Compose 一键部署（推荐新服务器）

1. 安装 Docker 与 Compose 插件（如未装）：

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"   # 重新登录生效
docker --version && docker compose version
```

2. 准备配置并启动：

```bash
cd /opt/artex   # 放入项目源码目录（含 docker-compose.yml、.env.example、skills/）
cp .env.example .env
# 编辑 .env：至少设置 POSTGRES_PASSWORD=强密码；LLM Key 可在 UI 配置，不填也可
vi .env
docker compose pull artex
docker compose up -d
docker compose ps
```

说明：
- `docker compose.yml` 会启动 `postgres`（`postgres:16-alpine`）和 `artex`（`autumn27/artex:latest`）。
- 数据持久化：`./data:/app/data`、`./skills:/app/skills`、PostgreSQL 数据卷 `pgdata`。
- 映射端口：`8787:8787`（Web/API）、`127.0.0.1:8788:8788`（流量代理仅本机回环）。
- 镜像已预装 `ripgrep/curl/vim/jq/git/nmap/python3/node20/playwright` 等常用工具。
- 查看日志：`docker compose logs -f artex`。
- 访问 `http://<服务器IP>:8787`。

### 3.6 方式 B：源码编译部署

```bash
# 1) 获取代码（或拷贝整个项目目录到 /opt/artex）
sudo mkdir -p /opt/artex && sudo chown "$USER":"$USER" /opt/artex
cd /opt/artex

# 2) 生成数据库配置
cat > config.json <<'JSON'
{
  "database": {
    "host": "127.0.0.1",
    "port": 5432,
    "user": "artex",
    "password": "ArtexPwd_2026",
    "dbname": "artex",
    "sslmode": "disable"
  }
}
JSON
chmod 600 config.json

# 3) 构建前端静态资源
cd web
npm ci
npm run build:static        # 等价于 NEXT_EXPORT=1 next build，输出 web/out
cd ..
rm -rf server/webui/dist
cp -r web/out server/webui/dist

# 4) 编译内嵌前端的单二进制（纯 Go，CGO_ENABLED=0）
CGO_ENABLED=0 go build -tags embedui -trimpath -o artex ./cmd/artex
chmod +x artex start.sh
```

也可使用仓库脚本：
- `./install.sh`：交互式安装（① 全部 Docker ② 本地编译运行，自动写 `config.json`/构建/编译）。
- `./build.sh`：单二进制构建脚本（依赖 Go、npm、rsync）；`./build.sh --release` 交叉编译并打包各平台 zip（默认 `ARTEX_TARGETS=linux/amd64,linux/arm64,darwin/amd64,darwin/arm64,windows/amd64`，产物在 `dist/`）。

### 3.7 启动与进程守护

前台运行（调试）：

```bash
./start.sh                      # 默认 :8787，流量代理 127.0.0.1:8788
./start.sh -addr :9000 -proxy 127.0.0.1:9001   # 自定义端口
```

后台常驻：

```bash
nohup ./start.sh >artex.log 2>&1 &
```

**推荐使用 systemd 托管**（`/etc/systemd/system/artex.service`）：

```ini
[Unit]
Description=ARTEX (AI autonomous pentest system)
After=network.target postgresql.service
Wants=postgresql.service

[Service]
Type=simple
User=artex
Group=artex
WorkingDirectory=/opt/artex
ExecStart=/opt/artex/start.sh -addr :8787 -proxy 127.0.0.1:8788
Restart=on-failure
RestartSec=3
# start.sh 会转发 SIGTERM 给 artex，确保优雅退出
KillSignal=SIGTERM
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd -r -m -s /bin/bash artex   # 如尚无运行账号
sudo chown -R artex:artex /opt/artex
sudo systemctl daemon-reload
sudo systemctl enable --now artex
sudo systemctl status artex --no-pager
sudo journalctl -u artex -f
```

> 注：`start.sh` 是守护脚本，进程非正常退出会退避重启（1→2→4…最多 60s），退出码 75 表示页面一键更新后请求重启换装；请用 `start.sh` 启动，不要直接 `./artex`，否则一键更新后不会被拉起。

### 3.8 Linux 运行工具链（Agent 使用，可选但建议）

容器镜像已包含，源码部署时按需补齐：

```bash
sudo apt-get install -y --no-install-recommends \
  curl wget jq git ripgrep dnsutils iputils-ping netcat-openbsd inetutils-telnet whois nmap python3 python3-pip

# 浏览器自动化技能（playwright-cli / 浏览器 MCP）
sudo npm install -g @playwright/mcp@latest @playwright/cli@latest playwright@latest
sudo playwright install --with-deps chromium
playwright-cli --help
```

python 技能脚本（如 api-recon 的 `harvest_static.py`）可能需要 `requests` 等包：

```bash
python3 -m pip install --user requests beautifulsoup4
```

### 3.9 防火墙

```bash
# 仅开放 Web/API 端口给需要的网段；流量代理 8788 默认只绑定 127.0.0.1，无需对外开放
sudo ufw allow from <你的管理网段> to any port 8787 proto tcp
sudo ufw enable
sudo ufw status
```

> 不要把 8788 暴露到公网；不要把未加认证/HTTPS 的 8787 直接暴露给不可信网络。

---

## 4. Windows 部署

以下以 **Windows 10/11 64 位、Windows Server 2019+** 为例，PowerShell 命令均在**管理员 PowerShell** 中执行体验最佳。

### 4.1 先跑环境检查

```powershell
powershell -ExecutionPolicy Bypass -File "E:\qgTest_ClaudeCode\myself-tool-toolDetectionPackage\docs\deploy\env-check-windows.ps1" -ProjectDir "E:\path\to\artex"
```

### 4.2 安装软件（winget）

```powershell
# Go（提供 1.27.x，>=1.26.3）
winget install --id GoLang.Go --exact --silent --accept-package-agreements --accept-source-agreements

# Node.js LTS（>= 20，含 npm）
winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements

# PostgreSQL 16（无人值守安装示例；会把超级用户密码设为指定值）
winget install --id PostgreSQL.PostgreSQL.16 --exact --silent `
  --accept-package-agreements --accept-source-agreements `
  --override "--mode unattended --unattendedmodeui none --superpassword ArtexPgSuper_2026 --serverport 5432"

# 可选运行工具
winget install --id Git.Git --exact --silent --accept-package-agreements --accept-source-agreements
winget install --id Python.Python.3.12 --exact --silent --accept-package-agreements --accept-source-agreements
winget install --id BurntSushi.ripgrep.MSVC --exact --silent --accept-package-agreements --accept-source-agreements
winget install --id jqlang.jq --exact --silent --accept-package-agreements --accept-source-agreements
winget install --id Insecure.Nmap --exact --silent --accept-package-agreements --accept-source-agreements
```

> 实际经验：Windows 上 MSI/EDB 安装器可能耗时数分钟，且可能弹出 UAC；请等待安装进程结束，**重新打开 PowerShell** 使 PATH 生效。

检查安装结果：

```powershell
& 'C:\Program Files\Go\bin\go.exe' version
node -v
npm -v
& 'C:\Program Files\PostgreSQL\16\bin\psql.exe' --version
Get-Service *postgres*        # 应看到 postgresql-x64-16 Running
```

### 4.3 创建数据库与用户

```powershell
$psql = 'C:\Program Files\PostgreSQL\16\bin\psql.exe'
$env:PGPASSWORD = 'ArtexPgSuper_2026'    # PostgreSQL 安装时设置的 postgres 超级用户密码
& $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "CREATE ROLE artex LOGIN PASSWORD 'ArtexPwd_2026' CREATEDB;"
& $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "CREATE DATABASE artex OWNER artex;"

# 验证 artex 用户可连接
$env:PGPASSWORD = 'ArtexPwd_2026'
& $psql -h 127.0.0.1 -p 5432 -U artex -d artex -c "select current_user, current_database();"
```

如 PostgreSQL 服务未启动：`Start-Service postgresql-x64-16`；并设为自动启动：`Set-Service postgresql-x64-16 -StartupType Automatic`。

### 4.4 编写 config.json

在项目根目录（与 `artex.exe` 同级目录）创建 `config.json`：

```json
{
  "database": {
    "host": "127.0.0.1",
    "port": 5432,
    "user": "artex",
    "password": "ArtexPwd_2026",
    "dbname": "artex",
    "sslmode": "disable"
  }
}
```

> 也可用环境变量 `ARTEX_PG_DSN`（优先级高于 `config.json`）：
> `$env:ARTEX_PG_DSN = 'postgres://artex:ArtexPwd_2026@127.0.0.1:5432/artex?sslmode=disable'`

### 4.5 构建（源码方式）

```powershell
cd E:\path\to\artex

# 1) 构建前端静态资源
cd web
npm ci
$env:NEXT_EXPORT = '1'
npm run build          # 注意：不要用 npm run build:static（其 POSIX 语法在 PowerShell/cmd 下会报 'NEXT_EXPORT' 不是内部或外部命令）
cd ..

# 2) 拷贝静态产物到内嵌目录
if (Test-Path server\webui\dist) { Remove-Item -Recurse -Force server\webui\dist }
New-Item -ItemType Directory -Force -Path server\webui\dist | Out-Null
Copy-Item -Recurse -Force web\out\* server\webui\dist\

# 3) 编译内嵌前端的单二进制
$env:CGO_ENABLED = '0'
go build -tags embedui -trimpath -o artex.exe .\cmd\artex
Get-Item .\artex.exe    # 约 50 MB
```

替代方式：
- 在 **Git Bash** / WSL 中执行 `./build.sh --target windows/amd64`（需要 rsync/Go/npm）。
- 直接下载 GitHub Releases 的 Windows zip：解压得到 `artex.exe + start.bat + skills/ + config.example.json`，只需准备 PostgreSQL 和 `config.json`。

### 4.6 启动与 Windows 常驻

前台调试：

```powershell
cd E:\path\to\artex
.\start.bat
# 或指定端口
.\start.bat -addr :9000 -proxy 127.0.0.1:9001
```

> `start.bat` 是守护脚本：正常退出码 0 结束；退出码 75 会立即重启（页面一键更新/回滚换装）；其他异常退出按 1→2→4…最多 60 秒退避重拉。

**后台常驻方案（任选其一）：**

1. **任务计划程序（推荐，能保留 start.bat 守护/一键更新）**
   - 创建基本任务 → 触发器「计算机启动时」→ 操作「启动程序」：
     - 程序：`cmd.exe`
     - 参数：`/c "cd /d E:\path\to\artex && start.bat >> artex.log 2>&1"`
     - 起始于：`E:\path\to\artex`
   - 勾选「不管用户是否登录都要运行」（按需）和「使用最高权限运行」。
2. **NSSM 注册为服务**（直接托管 `artex.exe`，但绕过 `start.bat`，页面一键更新可能无法完成重启换装）：
   ```powershell
   nssm install ARTEX "E:\path\to\artex\artex.exe" -addr :8787 -proxy 127.0.0.1:8788
   nssm set ARTEX AppDirectory "E:\path\to\artex"
   nssm start ARTEX
   ```
3. **临时后台运行**：
   ```powershell
   Start-Process -FilePath "E:\path\to\artex\start.bat" -WorkingDirectory "E:\path\to\artex" -WindowStyle Hidden
   ```

### 4.7 Windows 防火墙

```powershell
# 允许管理网段访问 8787（示例：仅允许 192.168.1.0/24；按实际网段调整）
New-NetFirewallRule -DisplayName "ARTEX 8787" -Direction Inbound -Protocol TCP `
  -LocalPort 8787 -RemoteAddress 192.168.1.0/24 -Action Allow

# 如确需局域网其他机器访问流量代理 8788，请显式评估风险后再开放；默认建议保持仅本机
```

健康检查：

```powershell
Invoke-WebRequest http://127.0.0.1:8787/api/health -UseBasicParsing
# 期望：{"ok":true,"service":"artex","version":"..."}
```

### 4.8 Windows 特有注意事项（重要）

1. **登录用户名固定为 `ARTEX`**：首次启动访问 `/setup` 设置管理员密码（至少 8 位）；登录页用户名是 `ARTEX`（不是 `admin`）。
2. **`npm run build:static` 在 PowerShell/cmd 会失败**：该脚本是 `NEXT_EXPORT=1 next build` POSIX 写法，请用 `$env:NEXT_EXPORT='1'; npm run build`，或在 Git Bash 中执行。
3. **Agent 工具链差异**：Windows 下 Agent 的 Bash 工具走 PowerShell，`nmap/sqlmap/pwntools 等 Kali 工具通常不可用`；如果业务依赖完整 Linux 工具链，建议部署到 Linux 或使用 Docker 镜像。浏览器技能需额外安装 Playwright 与 Chromium。
4. **证据绑定已知问题（v0.3.15）**：`evidence/store.go` 写完证据 blob 后对目录句柄执行 `d.Sync()`，在 Windows 上会报 `sync ...\data\evidence\blobs\<xx>: Access is denied`，导致「流量关联到漏洞」返回 422。验证/生产如需该功能，建议部署在 Linux；或在 Windows 上修改 `evidence/store.go`（Windows 跳过目录 Sync / 忽略该错误）后重新编译。
5. **目录/权限与杀软**：`data/` 必须可写；Windows Defender 或企业杀软可能拖慢首次解压/编译；MSI 安装可能多分钟，请等待完成。
6. **WSL2 / Docker Desktop**：如走 Docker Compose 需要 Docker Desktop + WSL2，安装成本高且可能需重启；简单场景直接用 Windows 源码/Release + 本机 PostgreSQL。
7. **中文与编码**：`start.bat` 已 `chcp 65001`；若脚本中文乱码，确认终端为 UTF-8；PostgreSQL 客户端在 GBK 终端可能显示乱码，加 `PGCLIENTENCODING=UTF8` 可改善。

---

## 5. 首次启动与 LLM 配置

### 5.1 首次初始化

1. 启动后在浏览器访问 `http://<host>:8787`（本机 `http://localhost:8787`）。
2. 自动跳转 `/setup`：为管理员账户设置密码（至少 8 位）。**用户名固定为 `ARTEX`**。
3. 设置成功会自动登录；之后登录页：用户名 `ARTEX` + 密码；需完整滚动阅读《使用须知》并勾选同意。
4. 登录后左侧导航可见「仪表盘 / 对话 / 任务 / 发现 / 流量 / 资产 / 系统」等。

### 5.2 配置 LLM（UI 方式，推荐）

进入「系统 → LLM」→「新建」：

| 字段 | 说明 |
|---|---|
| 名称 | 自定义，如 `DeepSeek V4 Flash` |
| 格式 | `Anthropic` / `OpenAI` / `OpenAI (Responses API)` |
| 模型 | 模型 ID，如 `deepseek-v4-flash`、`gpt-5` 等 |
| Base URL | Anthropic 格式填域名根（不含 `/v1`，如 `https://api.anthropic.com` / `https://api.deepseek.com/anthropic`）；OpenAI 格式带 `/v1`（如 `https://api.deepseek.com/v1`、`https://api.openai.com/v1`、`https://dashscope.aliyuncs.com/compatible-mode/v1`）；留空用官方默认端点 |
| API Key | 必填；保存后界面只回显掩码，不修改则留空 |
| 每秒/每分钟限速 | 0 = 不限 |
| 上下文窗口(K tokens) | 如 128、200，1M 填 1000（上限 1000） |
| 思考模式 / 思考强度 | 可分别设置「不发送 / 关闭 / 开启」与 `low/medium/high/xhigh/max`；兼容网关不支持时会报 400，此时设为不发送 |
| 轮询/故障转移 | 至少 2 个可用配置时可开启；激活配置恒为第 1 顺位 |

保存后点「设为激活」，并点「测试连接」/ `POST /api/llm/test` 验证返回 `ok:true`。

### 5.3 配置 LLM（环境变量方式）

适用于无需 UI 的快速启动（环境变量只用于启动时回退配置；UI 保存的 `llm_profiles` 优先）：

```bash
export ANTHROPIC_API_KEY=sk-ant-xxx          # 或 OPENAI_API_KEY=sk-xxx
export ARTEX_LLM_PROVIDER=anthropic          # anthropic | openai | openai-responses
export ARTEX_LLM_MODEL=claude-opus-4-8       # 按实际
export ARTEX_LLM_BASE_URL=https://api.anthropic.com   # 可选（自建网关/兼容端点）
export ARTEX_LLM_PROXY=http://127.0.0.1:7890 # 可选：LLM 出站代理
./start.sh
```

### 5.4 常用系统配置

登录后在「系统 → 系统配置」按需开启/调整：

- **流量捕获**（默认关闭）：开启后 Agent 才注入 MITM 记录代理（8788），产生「流量」页记录；
- **并发 work agent 数**（默认 3）；
- **全局代理**、**网络搜索**、**操作约束注入**、**上下文压缩**等；
- 「系统 → 通知推送」可配置钉钉/飞书/企业微信/Webhook/Telegram/邮件推送。

---

## 6. 部署后验收清单

按顺序执行，全部通过可认为部署成功：

| # | 检查 | 方法 | 预期 |
|---|---|---|---|
| 1 | 进程存活 | `curl -s http://127.0.0.1:8787/api/health`（Windows 用 `Invoke-WebRequest`） | `{"ok":true,"service":"artex",...}` |
| 2 | 数据库自动迁移 | `psql -h 127.0.0.1 -U artex -d artex -c "select count(*) from information_schema.tables where table_schema='public';"` | 首次启动后建表约 51 张 |
| 3 | 前端可访问 | 浏览器打开 `http://host:8787` | 跳 `/setup` 或 `/login`；页面资源正常 |
| 4 | 初始化 & 登录 | `/setup` 设置密码 → 登录 | 进入主界面；用户名 `ARTEX` |
| 5 | LLM 可用 | 系统 → LLM 新建配置 → 保存 → 设为激活 → 测试连接 | 返回 `ok:true` 及模型回复；`GET /api/llm` 显示 `configured:true` |
| 6 | 对话调用 | 对话页新建对话 → 发送「回复 OK」 | 收到模型回复，循环轮次/Token 统计出现 |
| 7 | 任务流程（可选） | 新建本地靶场任务（仅测试隔离本地地址） | 任务状态流转，会话/探索链路/发现有数据 |
| 8 | 流量捕获（可选） | 系统配置开启流量捕获 → 产生 HTTP 请求 | 流量页显示录制中与条数；报文可查看 |
| 9 | 数据持久化 | 重启 `artex`（systemd restart / 重新 `start.bat`） | 任务、配置、数据库数据仍在；`data/` 文件保留 |
| 10 | 日志与端口 | `journalctl -u artex -n 50` / 查看 `artex.log`；`ss -ltnp` | 无启动错误；8787 监听，8788 仅 127.0.0.1 监听 |

部署完成后可对照 README 或 `ARTEX使用手册.md` 进行功能验收（S1~S10 场景）。

---

## 7. 反向代理与 HTTPS（可选）

前端与 API/SSE 同源由同一个 `:8787` 提供，反向代理只需转发。**SSE 长连接必须关闭缓冲**，否则活动流会一直转圈。

Nginx 示例：

```nginx
server {
    listen 443 ssl;
    server_name artex.example.internal;

    # ssl_certificate / ssl_certificate_key ...;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;

        # SSE 关键项
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
    }
}
```

说明：
- 实时活动流默认同源，无需构建期 `NEXT_PUBLIC_SSE_BASE`；仅当 SSE 需独立域名时，才在 `next build` 前设置 `NEXT_PUBLIC_SSE_BASE`。
- 建议在反代层增加 IP 白名单 / 认证，勿将管理后台直接暴露公网。
- 流量代理 `:8788` 默认仅监听 `127.0.0.1`，不要通过反代暴露。

---

## 8. 数据备份、恢复与升级

### 8.1 需要备份的内容

| 路径/对象 | 内容 |
|---|---|
| PostgreSQL 数据库 `artex` | 任务、探索图、资产、漏洞、LLM 配置、设置等 |
| `data/` 目录（可执行文件同级） | 流量索引 SQLite、`data/evidence` 证据库、`data/tasks` 任务文件/会话产物、`data-sessions` 等 |
| `skills/` 目录 | 自定义技能与内置技能 |
| `config.json` | 数据库连接配置（含密码，注意权限 600） |
| 项目根 `jwt.key`（如存在） | 登录会话签名密钥（重启/恢复后保持会话有效；与可执行文件同级） |

### 8.2 备份示例

```bash
# PostgreSQL 逻辑备份
pg_dump -h 127.0.0.1 -U artex -d artex -Fc -f artex-$(date +%F).dump

# 文件备份（先停服务或确保任务空闲）
tar czf artex-files-$(date +%F).tar.gz config.json skills data jwt.key
```

恢复：`pg_restore -h 127.0.0.1 -U artex -d artex --clean --if-exists artex-xxxx.dump`，解压文件备份到原位置。

### 8.3 升级方式

- **Docker**：`docker compose pull artex && docker compose up -d artex`（数据库 schema 启动时自动幂等迁移；`docker compose up -d` 重建容器时镜像内工具链才更新）。
- **源码编译**：`git pull` → 前端重新构建 → `go build -tags embedui` → 重启 `start.sh`。
- **Release 二进制**：用新 zip 覆盖 `artex` / `artex.exe` 与 `skills/`，保留 `config.json`、`data/`、数据库，重启。
- **页面一键更新**：系统配置 →「版本与更新」→ 检查并安装；下载并校验 SHA256 → 冒烟测试 → 退出码 75 交给 `start.sh`/`start.bat` 换装；失败自动回滚 `artex.old`。注意：开发版本（`dev`）或 `git describe` 带后缀的构建禁用在线更新；一键更新只换二进制，不更新 Docker 镜像内工具链。

> 升级前始终备份数据库与 `data/`；升级后数据库结构不会回退。

---

## 9. 常见问题排查

| 现象 | 原因与处理 |
|---|---|
| 启动报「未找到数据库配置」 | 根目录缺少 `config.json` 且未设置 `ARTEX_PG_DSN`。参考第 3.5/4.4 节创建配置，确认 host/port/user/password/dbname。 |
| `connection refused` / `password authentication failed` | PostgreSQL 服务未启动、端口错误、密码错或 `pg_hba.conf` 未允许 TCP 来源。`systemctl status postgresql` / `Get-Service *postgres*`；Linux 检查 `/etc/postgresql/16/main/pg_hba.conf`。 |
| 页面提示「前端未内嵌到此二进制」 | 编译时未加 `-tags embedui`，或未把 `web/out` 复制到 `server/webui/dist`。按第 3.6/4.5 节重新构建。 |
| Windows `npm run build:static` 报 `'NEXT_EXPORT' is not recognized` | 脚本是 POSIX 语法；改用 `$env:NEXT_EXPORT='1'; npm run build`，或在 Git Bash 执行。 |
| 端口被占用 | `./artex.exe -addr :9000 -proxy 127.0.0.1:9001` 或 `./start.sh -addr :9000`；排查占用 `ss -ltnp` / `Get-NetTCPConnection`。 |
| 任务启动失败/意图被阻塞 | 检查 LLM 配置（Key/Base URL/代理/模型名/额度）；任务详情「总览 → 被拦/出错意图」可重跑；多配置开启轮询故障转移。 |
| LLM 测试 400（unknown field） | 兼容网关不认 `thinking` / `reasoning_effort`，把「思考模式」「思考强度」都设为「不发送」再试。 |
| Anthropic 端点 404 | Base URL 多写/少写 `/v1/messages`：Anthropic 格式只填域名根（如 `https://api.deepseek.com/anthropic`）；OpenAI 格式填到 `/v1`。 |
| 流量页无数据 | 系统配置→流量捕获默认关闭；开启后 Agent 才会注入代理。确认 8788 未被占用。 |
| 反向代理后活动流一直转圈 | Nginx 未关闭 `proxy_buffering` / `proxy_cache` 或 `proxy_read_timeout` 太短；按第 7 节配置。注意 SSE 默认同源，反代 443 时不要固定指 8787。 |
| Windows 流量绑定漏洞 422 `Access is denied ... blobs` | v0.3.15 `evidence/store.go` Windows 目录 `d.Sync()` 兼容问题；建议 Linux 部署，或修改代码跳过 Windows 目录 Sync 后重编。 |
| Windows Agent 缺 Kali 工具 | Windows 工具链为 PowerShell；完整工具链建议 Linux/Docker 部署，或安装对应 Windows 工具并调整技能。 |
| Docker `docker compose up` 报 `POSTGRES_PASSWORD` 未设置 | `.env` 未配置或为空；参考 `.env.example` 设置强密码。 |
| `docker` 权限被拒 | 把用户加入 docker 组后**重新登录**；或 `sudo docker ...`。 |
| 更新按钮不可用 | `dev` 版本/开发构建禁用自动更新；改用正式 Release 或手动编译升级。 |
| 磁盘持续增长 | 流量/证据/任务产物累积；清理流量页「清空全部」（会忽略筛选，慎用；已绑定证据独立保存），清理归档，定期备份后清理 `data/` 旧数据。 |

---

## 10. 附录：配置项与默认值速查

### 10.1 启动参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `-addr` | `:8787` | Web 前端 + HTTP API 监听地址 |
| `-proxy` | `127.0.0.1:8788` | 流量录制 MITM 代理地址（空字符串可禁用） |
| `-data` | `<可执行文件目录>/data`（`go run` 时 `./data`） | 数据目录（SQLite 流量索引、evidence、任务工作区等） |
| `-h` / `--help` | — | 查看参数 |

### 10.2 关键环境变量

| 变量 | 说明 | 优先级/默认 |
|---|---|---|
| `ARTEX_PG_DSN` | 完整 PostgreSQL DSN，如 `postgres://user:pass@host:5432/artex?sslmode=disable` | 高于 `config.json` |
| `ARTEX_CONFIG` | 指定 `config.json` 路径 | 高于默认查找 |
| `ARTEX_SKILL_DIR` | 指定 skills 根目录 | 高于 `config.json` 的 `skill_dir`；默认 `<可执行文件目录>/skills` |
| `ARTEX_LLM_PROVIDER` | `anthropic` / `openai` / `openai-responses` | 环境变量回退配置；UI 的 `llm_profiles` 优先 |
| `ARTEX_LLM_MODEL` | 模型 ID | 默认按 provider 推导（如 `claude-opus-4-8` / `gpt-4o` / `gpt-5`） |
| `ARTEX_LLM_BASE_URL` | LLM 端点地址 | 留空用官方默认 |
| `ARTEX_LLM_PROXY` | LLM 出站代理（http/https/socks5） | 默认直连/环境变量 `HTTP_PROXY` |
| `ARTEX_LLM_STREAM` | `false/0/off` 关闭流式（默认流式） | 默认开启流式 |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | LLM 凭据 | 环境变量回退配置 |
| `ARTEX_NOTIFY_ALLOW_LOCAL` | 设为 `1` 允许通知推送到环回/链路本地地址（默认拒绝，用于 SSRF 防护） | 默认不设置 |

### 10.3 配置文件 `config.json` 示例

```json
{
  "database": {
    "host": "127.0.0.1",
    "port": 5432,
    "user": "artex",
    "password": "ArtexPwd_2026",
    "dbname": "artex",
    "sslmode": "disable"
  },
  "skill_dir": "/opt/artex/skills"
}
```

- `database` 二选一：`host/port/user/password/dbname/sslmode` 分字段，或单个 `database.dsn`。
- `skill_dir` 可省略，默认 `<可执行文件目录>/skills`。
- 文件权限建议 `chmod 600 config.json`，不要把真实密码提交到版本库。

### 10.4 目录结构（部署后）

```
/opt/artex/                 # 部署目录
├── artex                   # Linux 二进制（Windows 为 artex.exe）
├── start.sh / start.bat    # 守护启动脚本
├── config.json             # 数据库配置
├── jwt.key                 # 登录会话签名密钥（自动生成）
├── data/                   # 运行数据：流量索引、evidence、tasks、sessions...
├── skills/                 # 技能目录（内置 api-recon/playwright-cli/scopesentry + 自定义）
└── web/、server/、db/...   # 源码（源码部署时）
```

---

*本部署手册依据 ARTEX v0.3.15 源码、Dockerfile、build.sh、install.sh、start.sh/start.bat 与 README 整理；Windows 相关耗时与已知问题基于本机实测。*
