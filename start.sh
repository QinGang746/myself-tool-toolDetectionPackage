#!/usr/bin/env sh
# EnvKit 环境工具箱（本地离线 Web 模式）— Linux / macOS 启动脚本
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ is required. Install it from https://nodejs.org and try again." >&2
  exit 1
fi
exec node app/server.mjs --open "$@"
