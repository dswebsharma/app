#!/bin/bash
set -euo pipefail

APP_PORT="3000"
for i in {1..10}; do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/" >/dev/null 2>&1 || curl -s -o /dev/null "http://127.0.0.1:${APP_PORT}/"; then
    echo "Service responded on port ${APP_PORT}"
    exit 0
  fi
  sleep 2
done

echo "Error: Node.js app failed to respond on port ${APP_PORT}"
exit 1
