#!/bin/bash
set -euo pipefail

APP_NAME="nodejspromocampaign"
ENTRY_FILE="index.js"    # Change to server.js or app.js if your entry file differs
USER_HOME="/home/nodejspromocampaign"

# 1. Restore default shell files & install NVM/Node/PM2 automatically if EFS is empty
[ -f "${USER_HOME}/.bashrc" ] || cp -rn /etc/skel/. "${USER_HOME}/" 2>/dev/null || true

export NVM_DIR="${USER_HOME}/.nvm"
if [ ! -s "${NVM_DIR}/nvm.sh" ]; then
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
fi
source "${NVM_DIR}/nvm.sh"

if ! command -v node >/dev/null 2>&1; then
  nvm install 20
  nvm alias default 20
fi

export PM2_HOME="/var/tmp/pm2-${USER}"
grep -q "PM2_HOME" "${USER_HOME}/.bashrc" || echo 'export PM2_HOME="/var/tmp/pm2-${USER}"' >> "${USER_HOME}/.bashrc"
command -v pm2 >/dev/null 2>&1 || npm install -g pm2

# 2. Install dependencies & build once across shared EFS using flock
cd "$USER_HOME"
(
  flock -x 200
  if [ -f "package-lock.json" ]; then
    npm ci --omit=dev
  elif [ -f "package.json" ]; then
    npm install --omit=dev
  fi

  if grep -q '"build"' package.json 2>/dev/null; then
    npm run build
  fi
) 200>"${USER_HOME}/.deploy.lock"

# 3. Load injected .env DB variables and start/reload PM2 locally on this server
if [ -f "${USER_HOME}/.env" ]; then
  set -a
  source "${USER_HOME}/.env"
  set +a
fi

if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 reload "$APP_NAME" --update-env
else
  pm2 start "$ENTRY_FILE" --name "$APP_NAME"
fi
pm2 save
