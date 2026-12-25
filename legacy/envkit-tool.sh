#!/usr/bin/env bash
# EnvKit Environment Tool (Linux / bash)
# Interactive TUI: one-click check all, check selected, install selected, install missing
# CLI:
#   ./envkit-tool.sh --check-all
#   ./envkit-tool.sh --check "go,node,postgres"
#   ./envkit-tool.sh --install "jq,ripgrep"
#   ./envkit-tool.sh --install-missing
#   ./envkit-tool.sh --list

set -u

# ---------- colors ----------
C_OK=""; C_WARN=""; C_FAIL=""; C_INFO=""; C_OFF=""
if [ -t 1 ]; then
  C_OK="\033[32m"; C_WARN="\033[33m"; C_FAIL="\033[31m"; C_INFO="\033[36m"; C_OFF="\033[0m"
fi

# ---------- tool definitions ----------
IDS=(go node postgres git python rg jq curl wget nmap dig nc whois ping rsync playwright docker)
declare -A T_NAME T_CAT T_REQ T_DESC T_STATUS
T_NAME[go]="Go 语言 (>=1.26.3)";          T_CAT[go]="构建必需"; T_REQ[go]=1; T_DESC[go]="编译 Go 服务端与单二进制程序"
T_NAME[node]="Node.js (>=20) + npm";      T_CAT[node]="构建必需"; T_REQ[node]=1; T_DESC[node]="构建内嵌前端静态资源"
T_NAME[postgres]="PostgreSQL 16 (服务+psql)"; T_CAT[postgres]="运行必需"; T_REQ[postgres]=1; T_DESC[postgres]="本地关系型数据库服务（默认端口 5432）"
T_NAME[git]="Git";                        T_CAT[git]="推荐工具"; T_REQ[git]=0; T_DESC[git]="版本管理 / 技能脚本"
T_NAME[python]="Python 3";                T_CAT[python]="推荐工具"; T_REQ[python]=0; T_DESC[python]="Agent / 技能脚本运行环境"
T_NAME[rg]="ripgrep (rg)";                T_CAT[rg]="推荐工具"; T_REQ[rg]=0; T_DESC[rg]="代码/响应检索"
T_NAME[jq]="jq";                          T_CAT[jq]="推荐工具"; T_REQ[jq]=0; T_DESC[jq]="JSON 处理"
T_NAME[curl]="curl";                      T_CAT[curl]="推荐工具"; T_REQ[curl]=0; T_DESC[curl]="HTTP 请求工具"
T_NAME[wget]="wget";                      T_CAT[wget]="推荐工具"; T_REQ[wget]=0; T_DESC[wget]="下载工具"
T_NAME[nmap]="nmap";                      T_CAT[nmap]="可选工具"; T_REQ[nmap]=0; T_DESC[nmap]="端口/服务探测"
T_NAME[dig]="dig (dnsutils)";             T_CAT[dig]="可选工具"; T_REQ[dig]=0; T_DESC[dig]="DNS 查询"
T_NAME[nc]="nc (netcat)";                 T_CAT[nc]="可选工具"; T_REQ[nc]=0; T_DESC[nc]="网络调试"
T_NAME[whois]="whois";                    T_CAT[whois]="可选工具"; T_REQ[whois]=0; T_DESC[whois]="域名/注册信息查询"
T_NAME[ping]="ping (iputils)";            T_CAT[ping]="可选工具"; T_REQ[ping]=0; T_DESC[ping]="连通性探测"
T_NAME[rsync]="rsync";                    T_CAT[rsync]="构建工具"; T_REQ[rsync]=0; T_DESC[rsync]="build.sh 同步前端产物"
T_NAME[playwright]="playwright-cli + Chromium"; T_CAT[playwright]="可选工具"; T_REQ[playwright]=0; T_DESC[playwright]="浏览器自动化技能"
T_NAME[docker]="Docker + Compose";        T_CAT[docker]="可选工具"; T_REQ[docker]=0; T_DESC[docker]="容器部署 / Docker 数据库"

# ---------- helpers ----------
have() { command -v "$1" >/dev/null 2>&1; }
as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}
detect_pkg() {
  if have apt-get; then echo apt
  elif have dnf; then echo dnf
  elif have yum; then echo yum
  else echo unknown; fi
}
PKG="$(detect_pkg)"
PKG_UPDATED=0
pkg_install() {
  [ "$#" -gt 0 ] || return 0
  case "$PKG" in
    apt)
      if [ "$PKG_UPDATED" -eq 0 ]; then as_root apt-get update -y >/dev/null 2>&1 || true; PKG_UPDATED=1; fi
      as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@" ;;
    dnf) as_root dnf install -y "$@" ;;
    yum) as_root yum install -y "$@" ;;
    *) echo "未识别的包管理器，无法自动安装: $*"; return 1 ;;
  esac
}
ver_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V 2>/dev/null | head -n1)" = "$2" ]; }
port_5432_open() {
  if have ss; then ss -ltn 2>/dev/null | grep -qE '[:.]5432[[:space:]]'; return $?
  elif have netstat; then netstat -ltn 2>/dev/null | grep -qE '[:.]5432[[:space:]]'; return $?
  else return 1; fi
}

# ---------- check one tool: sets LEVEL / DETAIL ----------
LEVEL=""; DETAIL=""
check_one() {
  local id="$1"
  LEVEL="FAIL"; DETAIL=""
  local p v major svc
  case "$id" in
    go)
      if have go; then
        p="$(command -v go)"; v="$(go version 2>/dev/null | awk '{print $3}' | sed 's/^go//')"
        if [ -n "$v" ] && ver_ge "$v" "1.26.3"; then LEVEL="OK"; DETAIL="Go $v ($p)"; else DETAIL="Go ${v:-unknown} 版本过低，需 >= 1.26.3 ($p)"; fi
      else DETAIL="未安装（需要 Go >= 1.26.3）"; fi ;;
    node)
      if have node; then
        p="$(command -v node)"; v="$(node -v 2>/dev/null | sed 's/^v//')"; major="${v%%.*}"
        if [ "${major:-0}" -ge 20 ] 2>/dev/null; then
          if have npm; then LEVEL="OK"; DETAIL="Node.js v$v, npm $(npm -v 2>/dev/null) ($p)"; else DETAIL="Node.js v$v 已有但缺 npm ($p)"; fi
        else DETAIL="Node.js v${v:-unknown} 版本过低，需 >= 20 ($p)"; fi
      else DETAIL="未安装（需要 Node.js >= 20 + npm）"; fi ;;
    postgres)
      if have psql; then
        v="$(psql --version 2>/dev/null)"
        svc=""
        if have systemctl; then svc="$(systemctl list-units --type=service --all --no-legend 2>/dev/null | awk '/postgresql/ {print $1; exit}')"; fi
        if have pg_isready && pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then LEVEL="OK"; DETAIL="$v；127.0.0.1:5432 可达"
        elif port_5432_open; then LEVEL="OK"; DETAIL="$v；5432 监听中"
        else DETAIL="$v 已有，但 127.0.0.1:5432 未监听（服务未启动？）${svc:+ ($svc)}"
        fi
      else DETAIL="未安装（需要 PostgreSQL 16 与 psql）"; fi ;;
    git)      if have git; then LEVEL="OK"; DETAIL="$(git --version 2>/dev/null) ($(command -v git))"; else DETAIL="未安装"; fi ;;
    python)   if have python3; then LEVEL="OK"; DETAIL="$(python3 --version 2>&1) ($(command -v python3))"; elif have python; then LEVEL="OK"; DETAIL="$(python --version 2>&1) ($(command -v python))"; else DETAIL="未安装 Python 3"; fi ;;
    rg)       if have rg; then LEVEL="OK"; DETAIL="$(rg --version 2>/dev/null | head -n1) ($(command -v rg))"; else DETAIL="未安装 ripgrep"; fi ;;
    jq)       if have jq; then LEVEL="OK"; DETAIL="$(jq --version 2>&1) ($(command -v jq))"; else DETAIL="未安装 jq"; fi ;;
    curl)     if have curl; then LEVEL="OK"; DETAIL="$(curl --version 2>/dev/null | head -n1) ($(command -v curl))"; else DETAIL="未安装 curl"; fi ;;
    wget)     if have wget; then LEVEL="OK"; DETAIL="$(wget --version 2>/dev/null | head -n1) ($(command -v wget))"; else DETAIL="未安装 wget"; fi ;;
    nmap)     if have nmap; then LEVEL="OK"; DETAIL="$(nmap --version 2>/dev/null | head -n1) ($(command -v nmap))"; else DETAIL="未安装 nmap"; fi ;;
    dig)      if have dig; then LEVEL="OK"; DETAIL="$(dig -v 2>&1 | head -n1) ($(command -v dig))"; else DETAIL="未安装 dnsutils/dig"; fi ;;
    nc)       if have nc || have ncat; then p="$(command -v nc || command -v ncat)"; LEVEL="OK"; DETAIL="发现 netcat ($p)"; else DETAIL="未安装 netcat"; fi ;;
    whois)    if have whois; then LEVEL="OK"; DETAIL="whois ($(command -v whois))"; else DETAIL="未安装 whois"; fi ;;
    ping)     if have ping; then LEVEL="OK"; DETAIL="ping ($(command -v ping))"; else DETAIL="未安装 iputils-ping"; fi ;;
    rsync)    if have rsync; then LEVEL="OK"; DETAIL="$(rsync --version 2>/dev/null | head -n1) ($(command -v rsync))"; else DETAIL="未安装 rsync"; fi ;;
    playwright)
      if have playwright-cli; then LEVEL="OK"; DETAIL="playwright-cli 可用 ($(command -v playwright-cli))"; else DETAIL="未安装 playwright-cli"; fi ;;
    docker)
      if have docker; then
        v="$(docker --version 2>&1)"
        if docker compose version >/dev/null 2>&1; then LEVEL="OK"; DETAIL="$v；compose 可用"; else LEVEL="OK"; DETAIL="$v；未检测到 docker compose"; fi
      else DETAIL="未安装 Docker（可选）"; fi ;;
    *) DETAIL="未知工具 id: $id"; return 1 ;;
  esac
  if [ "$LEVEL" = "FAIL" ] && [ "${T_REQ[$id]:-0}" -ne 1 ]; then LEVEL="WARN"; fi
  return 0
}

check_and_print() {
  local id="$1"
  check_one "$id"
  T_STATUS[$id]="$LEVEL"
  local color="$C_OK"
  [ "$LEVEL" = "WARN" ] && color="$C_WARN"
  [ "$LEVEL" = "FAIL" ] && color="$C_FAIL"
  printf "${color}[%-4s]${C_OFF} %s: %s\n" "$LEVEL" "${T_NAME[$id]}" "$DETAIL"
  [ "$LEVEL" != "FAIL" ]
}

check_ids() {
  local ids=("$@") pass=0 warn=0 fail=0 id err=0
  for id in "${ids[@]}"; do
    check_one "$id"; T_STATUS[$id]="$LEVEL"
    local color="$C_OK"; [ "$LEVEL" = "WARN" ] && color="$C_WARN"; [ "$LEVEL" = "FAIL" ] && color="$C_FAIL"
    printf "${color}[%-4s]${C_OFF} %s: %s\n" "$LEVEL" "${T_NAME[$id]}" "$DETAIL"
    case "$LEVEL" in OK) pass=$((pass+1));; WARN) warn=$((warn+1));; *) fail=$((fail+1)); err=1;; esac
  done
  echo "SUMMARY: PASS=$pass WARN=$warn FAIL=$fail"
  return $err
}

# ---------- install ----------
install_tool() {
  local id="$1" p_arch pkg_name
  echo "---- 安装: ${T_NAME[$id]} ----"
  case "$id" in
    go)
      local arch os_arch tmpdir gover="1.27.5"
      os_arch="$(uname -m)"
      case "$os_arch" in x86_64|amd64) p_arch="amd64";; aarch64|arm64) p_arch="arm64";; *) echo "不支持的架构: $os_arch"; return 1;; esac
      if ! have curl && ! have wget; then
        pkg_install curl ca-certificates >/dev/null 2>&1 || true
      fi
      tmpdir="$(mktemp -d)"
      echo "下载 Go ${gover} (${p_arch})..."
      if have curl; then curl -fSL "https://go.dev/dl/go${gover}.linux-${p_arch}.tar.gz" -o "$tmpdir/go.tgz" || { echo "下载失败"; rm -rf "$tmpdir"; return 1; }
      else wget -q "https://go.dev/dl/go${gover}.linux-${p_arch}.tar.gz" -O "$tmpdir/go.tgz" || { echo "下载失败"; rm -rf "$tmpdir"; return 1; }; fi
      as_root rm -rf /usr/local/go && as_root tar -C /usr/local -xzf "$tmpdir/go.tgz" || { rm -rf "$tmpdir"; return 1; }
      rm -rf "$tmpdir"
      echo 'export PATH=/usr/local/go/bin:$PATH' | as_root tee /etc/profile.d/go.sh >/dev/null
      export PATH="/usr/local/go/bin:$PATH"
      ;;
    node)
      if [ "$PKG" = "apt" ]; then
        echo "添加 NodeSource 20.x 源并安装 Node.js..."
        curl -fsSL https://deb.nodesource.com/setup_20.x | as_root -E bash - || return 1
        as_root apt-get install -y nodejs || return 1
      elif [ "$PKG" = "dnf" ] || [ "$PKG" = "yum" ]; then
        curl -fsSL https://rpm.nodesource.com/setup_20.x | as_root -E bash - || return 1
        as_root "$PKG" install -y nodejs || return 1
      else echo "不支持的包管理器"; return 1; fi
      ;;
    postgres)
      case "$PKG" in
        apt) pkg_install postgresql postgresql-contrib || return 1; as_root systemctl enable --now postgresql || true;;
        dnf|yum) pkg_install postgresql-server postgresql-contrib || return 1; as_root postgresql-setup --initdb 2>/dev/null || true; as_root systemctl enable --now postgresql || true;;
        *) echo "不支持的包管理器"; return 1;;
      esac
      echo "提示：安装完成后请创建库与用户，例如："
      echo "  sudo -u postgres psql -c \"CREATE ROLE envkit LOGIN PASSWORD 'EnvKitPwd_2026' CREATEDB;\""
      echo "  sudo -u postgres psql -c \"CREATE DATABASE envkit OWNER envkit;\""
      ;;
    git)      pkg_install git || return 1 ;;
    python)   pkg_install python3 python3-pip || return 1 ;;
    rg)       pkg_install ripgrep || return 1 ;;
    jq)       pkg_install jq || return 1 ;;
    curl)     pkg_install curl || return 1 ;;
    wget)     pkg_install wget || return 1 ;;
    nmap)     pkg_install nmap || return 1 ;;
    dig)      case "$PKG" in apt) pkg_install dnsutils || return 1;; *) pkg_install bind-utils || return 1;; esac ;;
    nc)       case "$PKG" in apt) pkg_install netcat-openbsd || return 1;; *) pkg_install nmap-ncat || return 1;; esac ;;
    whois)    pkg_install whois || return 1 ;;
    ping)     case "$PKG" in apt) pkg_install iputils-ping || return 1;; *) pkg_install iputils || return 1;; esac ;;
    rsync)    pkg_install rsync || return 1 ;;
    docker)
      echo "安装 Docker（官方脚本 get.docker.com）..."
      curl -fsSL https://get.docker.com | as_root sh || return 1
      echo "提示：如需非 root 使用 docker，请执行 sudo usermod -aG docker \$USER 后重新登录。"
      ;;
    playwright)
      if ! have npm; then echo "未找到 npm，请先安装 Node.js >= 20（可勾选 node 安装）"; return 1; fi
      as_root npm install -g @playwright/mcp@latest @playwright/cli@latest playwright@latest || return 1
      if have playwright; then as_root playwright install --with-deps chromium || return 1
      else as_root npx playwright install --with-deps chromium || return 1; fi
      ;;
    *) echo "不支持的安装 id: $id"; return 1 ;;
  esac
  echo "---- 安装结束: ${T_NAME[$id]} ----"
  check_one "$id"; echo "[$LEVEL] ${T_NAME[$id]}: $DETAIL"
  [ "$LEVEL" != "FAIL" ]
}

parse_ids() {
  local text="$1" part out=()
  IFS=',; ' read -r -a parts <<< "$text"
  for part in "${parts[@]}"; do
    part="$(echo "$part" | tr '[:upper:]' '[:lower:]')"
    case "$part" in
      nodejs|npm) part=node;;
      postgresql|psql) part=postgres;;
      python3) part=python;;
      ripgrep) part=rg;;
      dnsutils) part=dig;;
      netcat) part=nc;;
      chromium|pw) part=playwright;;
    esac
    local found=0 i
    for i in "${IDS[@]}"; do [ "$i" = "$part" ] && found=1; done
    if [ "$found" -eq 1 ]; then out+=("$part"); else echo "忽略未知工具: $part" >&2; fi
  done
  printf '%s\n' "${out[@]}"
}

# ---------- CLI ----------
MODE="interactive"; ARG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --check-all) MODE="check-all";;
    --check) MODE="check"; ARG="${2:-}"; shift;;
    --install) MODE="install"; ARG="${2:-}"; shift;;
    --install-missing) MODE="install-missing";;
    --list) MODE="list";;
    -h|--help)
      sed -n '2,12p' "$0"; exit 0;;
    *) echo "未知参数: $1"; exit 2;;
  esac
  shift
done

if [ "$MODE" = "list" ]; then
  i=1
  for id in "${IDS[@]}"; do
    tag="${T_CAT[$id]}"; [ "${T_REQ[$id]}" -eq 1 ] && tag="$tag *必需"
    printf "%2d. %-10s [%s] %s — %s\n" "$i" "$id" "$tag" "${T_NAME[$id]}" "${T_DESC[$id]}"
    i=$((i+1))
  done
  exit 0
fi
if [ "$MODE" = "check-all" ]; then
  mapfile -t _ids < <(printf '%s\n' "${IDS[@]}")
  check_ids "${_ids[@]}"; exit $?
fi
if [ "$MODE" = "check" ]; then
  mapfile -t _ids < <(parse_ids "$ARG")
  [ "${#_ids[@]}" -gt 0 ] || { echo "没有有效工具 id"; exit 1; }
  check_ids "${_ids[@]}"; exit $?
fi
if [ "$MODE" = "install" ]; then
  mapfile -t _ids < <(parse_ids "$ARG")
  [ "${#_ids[@]}" -gt 0 ] || { echo "没有有效工具 id"; exit 1; }
  fail=0; for id in "${_ids[@]}"; do install_tool "$id" || fail=$((fail+1)); done
  echo "INSTALL SUMMARY: failed=$fail"; [ "$fail" -eq 0 ]
  exit $?
fi
if [ "$MODE" = "install-missing" ]; then
  missing=()
  for id in "${IDS[@]}"; do check_one "$id"; [ "$LEVEL" = "FAIL" ] && missing+=("$id"); done
  [ "${#missing[@]}" -eq 0 ] && { echo "所有必需工具均已就绪"; exit 0; }
  echo "将安装缺失/必需项: ${missing[*]}"
  fail=0; for id in "${missing[@]}"; do install_tool "$id" || fail=$((fail+1)); done
  echo "INSTALL-MISSING SUMMARY: failed=$fail"; exit $?
fi

# ---------- Interactive TUI ----------
declare -A SELECTED
for id in "${IDS[@]}"; do SELECTED[$id]=0; done

show_menu() {
  echo
  echo "================ EnvKit 环境工具 (Linux) ================"
  echo "包管理器: $PKG  |  当前权限: $([ "$(id -u)" -eq 0 ] && echo root || echo 普通用户需 sudo)"
  local i=1 id mark tag st
  for id in "${IDS[@]}"; do
    mark=" "; [ "${SELECTED[$id]}" -eq 1 ] && mark="x"
    tag="${T_CAT[$id]}"; [ "${T_REQ[$id]}" -eq 1 ] && tag="$tag *必需"
    st=""; [ -n "${T_STATUS[$id]:-}" ] && st=" [$([ "${T_STATUS[$id]}" = "OK" ] && echo "✓" || echo "${T_STATUS[$id]}")]"
    printf "  %2d. [%s] %-11s %-28s %s%s\n" "$i" "$mark" "$id" "${T_NAME[$id]}" "$tag" "$st"
    i=$((i+1))
  done
  echo "--------------------------------------------------------"
  echo "  输入编号(空格分隔)切换勾选 / 输入 id 名称也可切换"
  echo "  a=全选  n=清空  c=检查选中  C=检查全部  i=安装选中  m=检查并安装缺失  q=退出"
}

while true; do
  show_menu
  read -r -p "请选择操作: " op || exit 0
  case "$op" in
    q|Q) exit 0;;
    a|A) for id in "${IDS[@]}"; do SELECTED[$id]=1; done;;
    n|N) for id in "${IDS[@]}"; do SELECTED[$id]=0; done;;
    c)
      sel=(); for id in "${IDS[@]}"; do [ "${SELECTED[$id]}" -eq 1 ] && sel+=("$id"); done
      [ "${#sel[@]}" -eq 0 ] && { echo "没有勾选任何工具"; continue; }
      echo "======== 检查选中 (${#sel[@]} 项) ========"; check_ids "${sel[@]}";;
    C)
      echo "======== 一键检查全部 ========"; check_ids "${IDS[@]}";;
    i|I)
      sel=(); for id in "${IDS[@]}"; do [ "${SELECTED[$id]}" -eq 1 ] && sel+=("$id"); done
      [ "${#sel[@]}" -eq 0 ] && { echo "没有勾选任何工具"; continue; }
      echo "将安装: ${sel[*]}"
      read -r -p "确认安装？(y/N): " yn
      if [ "$yn" = "y" ] || [ "$yn" = "Y" ]; then
        for id in "${sel[@]}"; do install_tool "$id"; done
      else echo "已取消"; fi;;
    m|M)
      echo "======== 检查全部并找出缺失 ========"
      missing=()
      for id in "${IDS[@]}"; do check_one "$id"; T_STATUS[$id]="$LEVEL"; [ "$LEVEL" = "FAIL" ] && missing+=("$id"); done
      if [ "${#missing[@]}" -eq 0 ]; then echo "所有必需项均已就绪"; continue; fi
      echo "缺失/必需项: ${missing[*]}"
      read -r -p "确认安装以上全部？(y/N): " yn
      if [ "$yn" = "y" ] || [ "$yn" = "Y" ]; then
        for id in "${missing[@]}"; do install_tool "$id"; done
      else echo "已取消"; fi;;
    *)
      toggled=0
      for tok in $op; do
        if [[ "$tok" =~ ^[0-9]+$ ]]; then
          if [ "$tok" -ge 1 ] && [ "$tok" -le "${#IDS[@]}" ]; then
            id="${IDS[$((tok-1))]}"; [ "${SELECTED[$id]}" -eq 1 ] && SELECTED[$id]=0 || SELECTED[$id]=1; toggled=1
          fi
        else
          for id in "${IDS[@]}"; do
            if [ "$tok" = "$id" ]; then [ "${SELECTED[$id]}" -eq 1 ] && SELECTED[$id]=0 || SELECTED[$id]=1; toggled=1; fi
          done
        fi
      done
      [ "$toggled" -eq 0 ] && echo "未识别输入: $op"
      ;;
  esac
done
