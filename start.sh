#!/bin/zsh
# OTC Auto Reporter 启动脚本
set -e
cd "$(dirname "$0")"

PORT="${PORT:-7788}"
HOST="${HOST:-127.0.0.1}"

echo "启动 OTC Auto Reporter: http://${HOST}:${PORT}/"
PY="python3"
[ -x ".venv/bin/python" ] && PY=".venv/bin/python"
exec "$PY" server.py --host "$HOST" --port "$PORT" "$@"
