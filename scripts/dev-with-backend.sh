#!/usr/bin/env bash
# 缠论选股系统 · 本地/沙箱一体化启动脚本（可选便利脚本）
# 由根目录 package.json 的 `dev:all` 脚本调用：同时拉起
#   1) Django 后端 chanlun-server（端口 3001，日志 backend.log）
#   2) Next.js 前端（端口 3000，日志 dev.log）
# 标准用法是分别启动：cd backend && python manage.py runserver，
# cd frontend && npm run dev。若 3001 已有健康后端则跳过，避免重复启动。
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKEND_DIR="$ROOT/backend"
FRONTEND_DIR="$ROOT/frontend"
BACKEND_LOG="$BACKEND_DIR/backend.log"

# 选择 Python 解释器：优先后端自带 .venv，其次系统 python3
PY=""
for cand in "$BACKEND_DIR/.venv/bin/python" "python3"; do
  if command -v "$cand" >/dev/null 2>&1 && "$cand" -c "import django" >/dev/null 2>&1; then
    PY="$cand"; break
  fi
done

if curl -s --max-time 2 http://127.0.0.1:3001/api/health >/dev/null 2>&1; then
  echo "[dev] Django 后端已在 3001 运行，跳过启动"
elif [ -z "$PY" ]; then
  echo "[dev] 警告：未找到可用的 Python/Django 环境，后端不会启动！" | tee -a "$BACKEND_LOG"
  echo "[dev] 请先安装依赖：pip install -r backend/requirements.txt"
else
  echo "[dev] 启动 Django 后端：$PY manage.py runserver 0.0.0.0:3001 --noreload"
  ( cd "$BACKEND_DIR" && nohup "$PY" manage.py runserver 0.0.0.0:3001 --noreload > "$BACKEND_LOG" 2>&1 & )
  # 等待健康检查通过（最多 20 秒）
  for _ in $(seq 1 40); do
    if curl -s --max-time 2 http://127.0.0.1:3001/api/health >/dev/null 2>&1; then
      echo "[dev] Django 后端已就绪 → http://127.0.0.1:3001/api/health"
      break
    fi
    sleep 0.5
  done
fi

echo "[dev] 启动 Next.js 前端（3000）…"
# 解析 next 二进制：优先 frontend/node_modules/.bin（兼容 bun run dev 与直接 bash 调用）
if [ -x "$FRONTEND_DIR/node_modules/.bin/next" ]; then
  cd "$FRONTEND_DIR" && "$FRONTEND_DIR/node_modules/.bin/next" dev -p 3000 2>&1 | tee dev.log
elif command -v next >/dev/null 2>&1; then
  cd "$FRONTEND_DIR" && next dev -p 3000 2>&1 | tee dev.log
else
  cd "$FRONTEND_DIR" && npx next dev -p 3000 2>&1 | tee dev.log
fi
