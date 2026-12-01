#!/bin/sh
set -e

node dist/worker.js &
WORKER_PID=$!

cleanup() {
  kill "$WORKER_PID" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

node dist/main.js
