#!/usr/bin/env bash
# ARTEX environment check script for Linux
# Usage:  bash env-check-linux.sh [/path/to/artex-project]
# Exit:   0 = no FAIL (WARN allowed), 1 = at least one FAIL

set -u

PROJECT_DIR="${1:-$(pwd)}"
PASS=0; WARN=0; FAIL=0

c_ok=""; c_warn=""; c_fail=""; c_info=""; c_off=""
if [ -t 1 ]; then
  c_ok="\033[32m"; c_warn="\033[33m"; c_fail="\033[31m"; c_info="\033[36m"; c_off="\033[0m"
fi
ok()   { PASS=$((PASS+1)); printf "${c_ok}[ OK ]${c_off} %s\n" "$*"; }
warn() { WARN=$((WARN+1)); printf "${c_warn}[WARN]${c_off} %s\n" "$*"; }
fail() { FAIL=$((FAIL+1)); printf "${c_fail}[FAIL]${c_off} %s\n" "$*"; }
info() { printf "${c_info}[INFO]${c_off} %s\n" "$*"; }

echo "============================================================"
echo " ARTEX environment check (Linux)"
echo " Project dir : $PROJECT_DIR"
echo " Date        : $(date '+%Y-%m-%d %H:%M:%S %z')"
echo "============================================================"

# ---------- OS / hardware ----------
info "---- OS & hardware ----"
os_name="$(uname -s 2>/dev/null || echo unknown)"
arch="$(uname -m 2>/dev/null || echo unknown)"
info "Kernel: $(uname -srm 2>/dev/null || echo unknown)"
if [ -r /etc/os-release ]; then
  . /etc/os-release 2>/dev/null || true
  info "Distro: ${PRETTY_NAME:-unknown}"
fi
case "$os_name" in
  Linux) ok "OS is Linux" ;;
  *) warn "Not Linux ($os_name); this script targets Linux" ;;
esac
case "$arch" in
  x86_64|aarch64|arm64) ok "Architecture $arch (supported by amd64/arm64 builds)" ;;
  *) warn "Architecture $arch may need source build with matching Go/Node" ;;
esac

cores="$(nproc 2>/dev/null || echo 0)"
if [ "${cores:-0}" -ge 2 ] 2>/dev/null; then ok "CPU cores: $cores"; else warn "CPU cores: ${cores:-unknown} (>=2 recommended)"; fi

mem_gb="$(awk '/MemTotal/ {printf "%.1f", $2/1024/1024}' /proc/meminfo 2>/dev/null || echo 0)"
if awk -v m="$mem_gb" 'BEGIN{exit !(m>=4)}' 2>/dev/null; then
  ok "Memory: ${mem_gb} GB (>=4 GB)"
else
  warn "Memory: ${mem_gb} GB (<4 GB; 8 GB+ recommended for LLM/tools)"
fi

if [ -d "$PROJECT_DIR" ]; then
  avail_gb="$(df -Pk "$PROJECT_DIR" 2>/dev/null | awk 'NR==2{printf "%.1f", $4/1024/1024}')"
  if [ -n "${avail_gb:-}" ] && awk -v a="$avail_gb" 'BEGIN{exit !(a>=10)}' 2>/dev/null; then
    ok "Disk free on project volume: ${avail_gb} GB (>=10 GB)"
  else
    warn "Disk free on project volume: ${avail_gb:-unknown} GB (<10 GB recommended)"
  fi
else
  warn "Project dir not found: $PROJECT_DIR"
fi

# ---------- package manager hint ----------
PKG=""; INSTALL_HINT=""
if command -v apt-get >/dev/null 2>&1; then PKG="apt"
elif command -v dnf >/dev/null 2>&1; then PKG="dnf"
elif command -v yum >/dev/null 2>&1; then PKG="yum"
fi
hint_install() {
  case "$PKG" in
    apt) echo "sudo apt-get update && sudo apt-get install -y $1" ;;
    dnf) echo "sudo dnf install -y $1" ;;
    yum) echo "sudo yum install -y $1" ;;
    *) echo "install $1 with your package manager" ;;
  esac
}

# ---------- version helper ----------
ver_ge() { # ver_ge actual required
  [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V 2>/dev/null | head -n1)" = "$2" ]
}

# ---------- required toolchain ----------
info "---- Build toolchain (required for source build; skip if using Docker/release binary) ----"
if command -v go >/dev/null 2>&1; then
  go_ver="$(go version | awk '{print $3}' | sed 's/^go//')"
  if ver_ge "$go_ver" "1.26.3"; then
    ok "Go $go_ver ($(command -v go))"
  else
    fail "Go $go_ver is too old; require >= 1.26.3 (https://go.dev/dl/)"
  fi
else
  fail "Go not found; require >= 1.26.3 (https://go.dev/dl/ or distro package)"
fi

if command -v node >/dev/null 2>&1; then
  node_ver="$(node -v | sed 's/^v//')"
  node_major="${node_ver%%.*}"
  if [ "${node_major:-0}" -ge 20 ] 2>/dev/null; then
    ok "Node.js v$node_ver ($(command -v node))"
  else
    fail "Node.js v$node_ver is too old; require >= 20 (Next.js 16)"
  fi
else
  fail "Node.js not found; require >= 20"
fi

if command -v npm >/dev/null 2>&1; then
  ok "npm $(npm -v 2>/dev/null) ($(command -v npm))"
else
  fail "npm not found; require Node.js >= 20 with npm"
fi

# ---------- PostgreSQL ----------
info "---- PostgreSQL (required runtime) ----"
if command -v psql >/dev/null 2>&1; then
  ok "psql: $(psql --version 2>/dev/null)"
else
  fail "psql not found; install PostgreSQL 16 client/server ($(hint_install postgresql))"
fi
if command -v pg_isready >/dev/null 2>&1; then
  if pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
    ok "PostgreSQL reachable on 127.0.0.1:5432"
  else
    warn "PostgreSQL not reachable on 127.0.0.1:5432 (may use remote host / different port)"
  fi
elif command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -qE '[:.]5432[[:space:]]'; then
  ok "Port 5432 is listening"
else
  warn "Could not confirm local PostgreSQL on 5432 (pg_isready/ss unavailable or service stopped)"
fi
if command -v systemctl >/dev/null 2>&1; then
  svc="$(systemctl list-units --type=service --all --no-legend 2>/dev/null | awk '/postgresql/ {print $1}' | head -n1)"
  if [ -n "${svc:-}" ]; then
    state="$(systemctl is-active "$svc" 2>/dev/null || true)"
    if [ "$state" = "active" ]; then ok "systemd service $svc: active"; else warn "systemd service $svc: $state"; fi
  fi
fi

# ---------- helpful runtime tools ----------
info "---- Runtime tools (recommended for Agent tools / skills) ----"
for cmd in git curl wget jq rg python3 dig ping nc whois nmap tar rsync; do
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "found: $cmd"
  else
    case "$cmd" in
      rg) pkg_name="ripgrep" ;;
      dig) pkg_name="dnsutils" ;;
      nc) pkg_name="netcat-openbsd" ;;
      python3) pkg_name="python3 python3-pip" ;;
      *) pkg_name="$cmd" ;;
    esac
    warn "missing optional tool: $cmd (install e.g. $(hint_install "$pkg_name"))"
  fi
done
if command -v playwright-cli >/dev/null 2>&1 || command -v npx >/dev/null 2>&1; then
  ok "playwright-cli / npx available (browser skills usable; run playwright install chromium if needed)"
else
  warn "playwright-cli not found; install: npm i -g @playwright/mcp@latest @playwright/cli@latest playwright@latest && playwright install --with-deps chromium"
fi

# ---------- Docker (optional) ----------
info "---- Docker (optional deployment mode) ----"
if command -v docker >/dev/null 2>&1; then
  ok "docker: $(docker --version 2>/dev/null)"
  if docker compose version >/dev/null 2>&1; then ok "docker compose plugin available"; else warn "docker compose plugin not found"; fi
  if docker info >/dev/null 2>&1; then ok "Docker daemon reachable"; else warn "Docker daemon not reachable (start docker / check permissions)"; fi
else
  warn "docker not found (only needed for Docker Compose deployment)"
fi

# ---------- project files & configuration ----------
info "---- Project & config ----"
if [ -f "$PROJECT_DIR/go.mod" ] && [ -d "$PROJECT_DIR/web" ]; then
  ok "ARTEX source tree detected ($PROJECT_DIR)"
else
  warn "ARTEX source tree not detected at $PROJECT_DIR"
fi
if [ -f "$PROJECT_DIR/config.json" ]; then
  ok "config.json exists: $PROJECT_DIR/config.json"
  if command -v python3 >/dev/null 2>&1; then
    if python3 - "$PROJECT_DIR/config.json" <<'PY' >/dev/null 2>&1
import json,sys
c=json.load(open(sys.argv[1]))
d=c.get('database',{})
ok=bool(d.get('dsn')) or all(d.get(k) for k in ('host','user','dbname'))
raise SystemExit(0 if ok else 1)
PY
    then ok "config.json contains database settings"; else warn "config.json exists but database settings look incomplete"; fi
  fi
elif [ -n "${ARTEX_PG_DSN:-}" ]; then
  ok "ARTEX_PG_DSN environment variable is set"
else
  warn "No config.json and ARTEX_PG_DSN is empty; ARTEX needs database config to start"
fi

if [ -d "$PROJECT_DIR/skills" ] && [ -f "$PROJECT_DIR/skills/api-recon/SKILL.md" ]; then
  ok "skills directory present: $PROJECT_DIR/skills"
else
  warn "skills directory not found or incomplete: $PROJECT_DIR/skills"
fi

if [ -f "$PROJECT_DIR/artex" ] || [ -f "$PROJECT_DIR/artex.exe" ]; then
  ok "artex binary found in project dir"
else
  info "artex binary not built yet (build with: CGO_ENABLED=0 go build -tags embedui -o artex ./cmd/artex)"
fi

if [ -d "$PROJECT_DIR/data" ]; then
  if [ -w "$PROJECT_DIR/data" ]; then ok "data/ exists and is writable"; else fail "data/ exists but is NOT writable"; fi
else
  if [ -w "$PROJECT_DIR" ]; then ok "project dir is writable (data/ will be created at runtime)"; else fail "project dir is NOT writable"; fi
fi

# ---------- ports ----------
info "---- Ports ----"
check_port() {
  port="$1"; label="$2"
  if command -v ss >/dev/null 2>&1; then
    if ss -ltn 2>/dev/null | grep -qE "[:.]${port}[[:space:]]"; then
      warn "port $port ($label) is already in use"
    else
      ok "port $port ($label) is free"
    fi
  elif command -v netstat >/dev/null 2>&1; then
    if netstat -ltn 2>/dev/null | grep -qE "[:.]${port}[[:space:]]"; then
      warn "port $port ($label) is already in use"
    else
      ok "port $port ($label) is free"
    fi
  else
    warn "cannot check port $port (ss/netstat unavailable)"
  fi
}
check_port 8787 "ARTEX web/API"
check_port 8788 "traffic MITM proxy"

# ---------- LLM env (existence only) ----------
info "---- LLM configuration ----"
llm_env=""
for v in ANTHROPIC_API_KEY OPENAI_API_KEY ARTEX_LLM_PROVIDER ARTEX_LLM_MODEL ARTEX_LLM_BASE_URL; do
  if [ -n "$(printenv "$v" 2>/dev/null || true)" ]; then llm_env="$llm_env $v"; fi
done
if [ -n "$llm_env" ]; then
  ok "LLM env present:$llm_env (values not printed)"
else
  warn "No LLM env vars set; configure LLM later in UI: 系统 -> LLM"
fi

echo "============================================================"
printf "SUMMARY: PASS=%d WARN=%d FAIL=%d\n" "$PASS" "$WARN" "$FAIL"
if [ "$FAIL" -gt 0 ]; then
  echo "Result: NOT READY — resolve FAIL items above before source-build deployment."
  echo "Tips: use Docker Compose or a prebuilt Release binary if Go/Node are not installed."
  exit 1
fi
echo "Result: READY (review WARN items as needed)."
exit 0
