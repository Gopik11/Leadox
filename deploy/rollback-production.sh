#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

BACKUP_DIR="${1:-}"
DB_HELPER="${2:-}"
APP_DIR="${APP_DIR:-/opt/leadox}"
APP_NAME="${PM2_APP_NAME:-leadox}"
HEALTH_URL="${HEALTH_URL:-https://app.leadox.cloud/api/health}"
BACKUP_ROOT="${BACKUP_ROOT:-/root/leadox-backups}"

if [[ -z "$BACKUP_DIR" || ! -d "$BACKUP_DIR" || ! -f "$DB_HELPER" ]]; then
  echo "Usage: rollback-production.sh BACKUP_DIR SQLITE_HELPER" >&2
  exit 2
fi

BACKUP_ROOT="$(realpath "$BACKUP_ROOT")"
BACKUP_DIR="$(realpath "$BACKUP_DIR")"
case "$BACKUP_DIR/" in
  "$BACKUP_ROOT"/*) ;;
  *) echo "Refusing backup outside BACKUP_ROOT: $BACKUP_DIR" >&2; exit 2 ;;
esac

PREVIOUS_COMMIT="$(cat "$BACKUP_DIR/previous-commit")"
DB_PATH="$(cat "$BACKUP_DIR/database-path")"
[[ "$PREVIOUS_COMMIT" =~ ^[0-9a-f]{40}$ ]]
[[ "$DB_PATH" == /* ]]
[[ -f "$BACKUP_DIR/.env" && -f "$BACKUP_DIR/database.sqlite" ]]
[[ -d "$APP_DIR/.git" ]]

APP_DIR="$(cd "$APP_DIR" && pwd -P)"
cd "$APP_DIR"
if pm2 jlist | node -e '
  let data = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => data += chunk);
  process.stdin.on("end", () => {
    try {
      if (!JSON.parse(data).some(item => item.name === process.argv[1])) process.exit(1);
    } catch {
      process.exit(1);
    }
  });
' "$APP_NAME"; then
  if pm2 jlist | node -e '
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => data += chunk);
    process.stdin.on("end", () => {
      try {
        const app = JSON.parse(data).find(item => item.name === process.argv[1]);
        if (!app || app.pm2_env.status !== "online") process.exit(1);
      } catch {
        process.exit(1);
      }
    });
  ' "$APP_NAME"; then
    pm2 stop "$APP_NAME"
  fi
else
  echo "PM2 application '$APP_NAME' is not registered; cannot safely restore." >&2
  exit 1
fi

install -m 600 "$BACKUP_DIR/.env" "$APP_DIR/.env"
git reset --hard "$PREVIOUS_COMMIT"
npm ci
node "$DB_HELPER" check "$APP_DIR" "$BACKUP_DIR/database.sqlite"

mkdir -p "$(dirname "$DB_PATH")"
temp_db="${DB_PATH}.rollback.$$"
install -m 600 "$BACKUP_DIR/database.sqlite" "$temp_db"
rm -f -- "${DB_PATH}-wal" "${DB_PATH}-shm"
mv -f -- "$temp_db" "$DB_PATH"

node "$DB_HELPER" check "$APP_DIR" "$DB_PATH"
pm2 restart "$APP_NAME" --update-env
for attempt in 1 2 3 4 5 6; do
  if pm2 status "$APP_NAME" >/dev/null && pm2 jlist | node -e '
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => data += chunk);
    process.stdin.on("end", () => {
      try {
        const app = JSON.parse(data).find(item => item.name === process.argv[1]);
        if (!app || app.pm2_env.status !== "online") process.exit(1);
      } catch {
        process.exit(1);
      }
    });
  ' "$APP_NAME"; then
    break
  fi
  if [[ "$attempt" -eq 6 ]]; then
    echo "PM2 did not report '$APP_NAME' online after rollback." >&2
    exit 1
  fi
  sleep 5
done
pm2 save

health_ok=0
for attempt in 1 2 3 4 5; do
  echo "Rollback health check attempt $attempt/5: $HEALTH_URL"
  if response="$(curl --fail --silent --show-error --connect-timeout 5 --max-time 30 "$HEALTH_URL")" &&
    printf '%s' "$response" | node -e '
      let body = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", chunk => body += chunk);
      process.stdin.on("end", () => {
        try {
          if (JSON.parse(body).ok !== true) process.exit(1);
        } catch {
          process.exit(1);
        }
      });
    '; then
    health_ok=1
    break
  fi
  sleep 10
done
[[ "$health_ok" -eq 1 ]]
echo "Rollback succeeded: restored $PREVIOUS_COMMIT and $BACKUP_DIR/database.sqlite"
