#!/bin/bash
set -euo pipefail

APP_PORT="3000"
if [ -f "/home/nodejspromocampaign/.env" ]; then
  ENV_PORT=$(grep -E '^PORT=' /home/nodejspromocampaign/.env | cut -d'=' -f2 | tr -d '"' | tr -d "'")
  [ -n "$ENV_PORT" ] && APP_PORT="$ENV_PORT"
fi

for i in {1..10}; do
  if curl -s -o /dev/null "http://127.0.0.1:${APP_PORT}/"; then
    echo "Service responded on port ${APP_PORT}"
    exit 0
  fi
  sleep 2
done

echo "Error: Application failed to respond on port ${APP_PORT}"
exit 1
