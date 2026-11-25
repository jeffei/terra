#!/bin/sh
# Terra Scope 服务重启脚本
# 自动停止正在运行的主服务 (8754) 与 PaddleRS 微服务 (8755)，再重新启动
# 用法：
#   ./restart.sh           前台重启（与 start.sh 行为一致）
#   ./restart.sh -d        后台重启，写入日志并等待端口就绪
#   ./restart.sh --stop    仅停止服务，不重启
set -eu

cd "$(dirname "$0")"

PORTS="8754 8755"
MODE="foreground"
LOG_FILE="${TERRA_LOG:-/tmp/terra_restart.log}"

case "${1:-}" in
  -d|--daemon|--bg)
    MODE="daemon"
    ;;
  --stop|stop)
    MODE="stop"
    ;;
  -h|--help)
    echo "用法: $0 [-d|--daemon | --stop]"
    echo "  (默认)       停止旧进程并在前台启动 ./start.sh"
    echo "  -d|--daemon  停止旧进程并在后台启动，日志输出到 $LOG_FILE"
    echo "  --stop       仅停止正在运行的主服务与 PaddleRS 微服务"
    exit 0
    ;;
  "")
    ;;
  *)
    echo "未知参数: $1" >&2
    exit 2
    ;;
esac

pids_on_port() {
  port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true
  fi
}

stop_port() {
  port="$1"
  pids=$(pids_on_port "$port")
  if [ -z "$pids" ]; then
    return 0
  fi

  echo "正在停止端口 $port 上的进程: $pids"
  for pid in $pids; do
    kill -TERM "$pid" 2>/dev/null || true
  done

  tries=0
  while [ "$tries" -lt 20 ]; do
    rem=$(pids_on_port "$port")
    if [ -z "$rem" ]; then
      return 0
    fi
    tries=$((tries + 1))
    sleep 0.25 2>/dev/null || sleep 1
  done

  rem=$(pids_on_port "$port")
  if [ -n "$rem" ]; then
    echo "进程未响应 SIGTERM，强制终止端口 $port 进程: $rem"
    for pid in $rem; do
      kill -KILL "$pid" 2>/dev/null || true
    done
    sleep 1
    rem=$(pids_on_port "$port")
    if [ -n "$rem" ]; then
      echo "错误：无法停止端口 $port 上的进程 ($rem)，请检查权限或手动关闭后重试。" >&2
      exit 1
    fi
  fi
}

for p in $PORTS; do
  stop_port "$p"
done

# 兜底清理尚未完成端口绑定的残余进程
if command -v pkill >/dev/null 2>&1; then
  pkill -TERM -f "uvicorn server:app" 2>/dev/null || true
  pkill -TERM -f "uvicorn paddlers_svc:app" 2>/dev/null || true
fi

if [ "$MODE" = "stop" ]; then
  echo "Terra 服务已停止。"
  exit 0
fi

if [ "$MODE" = "daemon" ]; then
  echo "正在后台启动 Terra 服务，日志: $LOG_FILE"
  nohup ./start.sh >"$LOG_FILE" 2>&1 </dev/null &
  START_PID=$!

  tries=0
  ready=0
  while [ "$tries" -lt 30 ]; do
    if ! kill -0 "$START_PID" 2>/dev/null; then
      echo "启动失败，最近日志如下：" >&2
      tail -n 30 "$LOG_FILE" >&2 || true
      exit 1
    fi
    if [ -n "$(pids_on_port 8754)" ] && { [ ! -f paddlers_env/bin/python ] || [ -n "$(pids_on_port 8755)" ]; }; then
      ready=1
      break
    fi
    tries=$((tries + 1))
    sleep 0.5 2>/dev/null || sleep 1
  done

  if [ "$ready" -eq 1 ]; then
    echo "Terra 服务已启动 (主服务 http://127.0.0.1:8754 · PaddleRS http://127.0.0.1:8755)"
    exit 0
  else
    echo "等待端口就绪超时，请检查日志: $LOG_FILE" >&2
    exit 1
  fi
fi

exec ./start.sh
