#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-4173}"
MODE="${1:-foreground}"
PID_FILE="$ROOT_DIR/.financeai-server.pid"
LOG_FILE="$ROOT_DIR/.financeai-server.log"

log() {
  printf '\n[%s] %s\n' "$(date '+%H:%M:%S')" "$1"
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

stop_pid_if_running() {
  local pid="$1"

  if [[ -n "${pid}" ]] && kill -0 "${pid}" >/dev/null 2>&1; then
    kill "${pid}" >/dev/null 2>&1 || true
    sleep 1

    if kill -0 "${pid}" >/dev/null 2>&1; then
      kill -9 "${pid}" >/dev/null 2>&1 || true
    fi
  fi
}

stop_port_processes() {
  local port="$1"
  local pids

  pids="$( { lsof -ti "tcp:${port}" 2>/dev/null || true; } | awk '!seen[$0]++' )"

  if [[ -n "${pids}" ]]; then
    log "Stopping existing process(es) on port ${port}: ${pids//$'\n'/, }"
    while IFS= read -r pid; do
      [[ -n "${pid}" ]] && stop_pid_if_running "${pid}"
    done <<< "${pids}"
  else
    log "No running process found on port ${port}"
  fi
}

wait_for_server() {
  local retries=20
  local url="http://${HOST}:${PORT}"

  for ((i = 1; i <= retries; i += 1)); do
    if curl -fsS -o /dev/null "${url}"; then
      return 0
    fi
    sleep 1
  done

  return 1
}

require_cmd node
require_cmd npm
require_cmd lsof
require_cmd curl

cd "${ROOT_DIR}"

log "Installing SNS FinanceAI requirements"
npm install

if [[ -f "${PID_FILE}" ]]; then
  existing_pid="$(cat "${PID_FILE}")"
  log "Stopping previous SNS FinanceAI PID from file: ${existing_pid}"
  stop_pid_if_running "${existing_pid}"
  rm -f "${PID_FILE}"
fi

stop_port_processes "${PORT}"

log "Checking source files"
npm run check

if [[ "${MODE}" == "--background" ]]; then
  log "Starting SNS FinanceAI in background"
  export HOST PORT
  nohup node server.js >"${LOG_FILE}" 2>&1 < /dev/null &
  server_pid=$!
  disown "${server_pid}" 2>/dev/null || true
  echo "${server_pid}" > "${PID_FILE}"

  if wait_for_server; then
    log "SNS FinanceAI is live at http://${HOST}:${PORT}"
    log "Server PID: ${server_pid}"
    log "Log file: ${LOG_FILE}"
    exit 0
  fi

  echo "SNS FinanceAI failed to start. Check ${LOG_FILE}" >&2
  exit 1
fi

log "Starting SNS FinanceAI in foreground at http://${HOST}:${PORT}"
exec env HOST="${HOST}" PORT="${PORT}" node server.js
