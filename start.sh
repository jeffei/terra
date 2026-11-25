#!/bin/sh
# Terra Scope 完整启动脚本
# 启动主服务 (port 8754) + PaddleRS 微服务 (port 8755)
set -eu
cd "$(dirname "$0")"

export OMP_NUM_THREADS="${OMP_NUM_THREADS:-4}"
export MKL_NUM_THREADS="${MKL_NUM_THREADS:-4}"
export OPENBLAS_NUM_THREADS="${OPENBLAS_NUM_THREADS:-4}"
export VECLIB_MAXIMUM_THREADS="${VECLIB_MAXIMUM_THREADS:-4}"
export CPU_NUM="${CPU_NUM:-4}"

# ── 启动 PaddleRS 微服务（后台）────────────────────────────
if [ -f paddlers_env/bin/python ]; then
    echo "Starting PaddleRS microservice on port 8755 …"
    paddlers_env/bin/python -m uvicorn paddlers_svc:app \
        --host 127.0.0.1 --port 8755 --log-level warning &
    PADDLERS_PID=$!
    echo "PaddleRS PID: $PADDLERS_PID"
    sleep 2  # give it a moment to start
else
    echo "paddlers_env not found — PaddleRS models will be unavailable"
fi

# ── 启动主 FastAPI 服务（前台）────────────────────────────
echo "Starting main service on port 8754 …"
exec .venv/bin/python -m uvicorn server:app \
    --host 127.0.0.1 --port 8754 --log-level info
