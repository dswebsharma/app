#!/bin/bash
set -euo pipefail

APP_NAME="nodejspromocampaign"
APP_PORT="3000"          # Match proxy_pass port in Nginx conf
ENTRY_FILE="index.js"    # Change to server.js / app.js / dist/main.js if needed

USER_HOME="/home/nodejspromocampaign"
STAGE_DIR="/tmp/codedeploy-nodejspromocampaign"
RELEASE_DIR="${USER_HOME}/releases/${DEPLOYMENT_ID}"
CURRENT_LINK="${USER_HOME}/current"

# Load user-specific NVM and local PM2 environment
export NVM_DIR="${USER_HOME}/.nvm"
[ -s "${NVM_DIR}/nvm.sh" ] && source "${NVM_DIR}/nvm.sh"
export PM2_HOME="/var/tmp/pm2-${USER}"

mkdir -p "${USER_HOME}/releases"

# Use flock so only the first ASG server unpacks & runs npm install on shared EFS
(
  flock -x 200
  if [ ! -d "$RELEASE_DIR" ]; then
    mkdir -p "$RELEASE_DIR"
    cp -a "${STAGE_DIR}/." "$RELEASE_DIR/"
    cd "$RELEASE_DIR"

    if [ -f "package-lock.json" ]; then
      npm ci --omit=dev
    elif [ -f "package.json" ]; then
      npm install --omit=dev
    fi

    # Run build step if your package.json defines a build script (e.g., Next.js/TypeScript)
    if grep -q '"build"' package.json 2>/dev/null; then
      npm run build
    fi

    ln -sfn "$RELEASE_DIR" "$CURRENT_LINK"

    # Keep only the 3 most recent releases on EFS
    ls -1dt "${USER_HOME}/releases/"* 2>/dev/null | tail -n +4 | xargs -r rm -rf
  fi
) 200>"${USER_HOME}/.deploy.lock"

# Start or zero-downtime reload the app locally on this ASG instance
cd "$CURRENT_LINK"
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  PORT="$APP_PORT" NODE_ENV=production pm2 reload "$APP_NAME" --update-env
else
  PORT="$APP_PORT" NODE_ENV=production pm2 start "$ENTRY_FILE" --name "$APP_NAME"
fi
pm2 save
