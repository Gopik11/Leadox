#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

COMMIT_SHA="${1:-}"
ROLLBACK_SCRIPT="${2:-}"
DB_HELPER="${3:-}"
APP_DIR="${APP_DIR:-/opt/leadox}"
APP_NAME="${PM2_APP_NAME:-leadox}"
HEALTH_URL="${HEALTH_URL:-https://app.leadox.cloud/api/health}"
BACKUP_ROOT="${BACKUP_ROOT:-/root/leadox-backups}"
DEPLOYMENT_ID="${DEPLOYMENT_ID:-manual-$(date -u +%Y%m%dT%H%M%SZ)}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR=""
PREVIOUS_COMMIT=""
DB_PATH=""
REPORT_DIR="$BACKUP_ROOT/reports"
REPORT_FILE="$REPORT_DIR/$DEPLOYMENT_ID.json"
LOG_FILE="$REPORT_DIR/$DEPLOYMENT_ID.log"
TEST_RESULT="NOT_RUN"
AUDIT_RESULT="NOT_RUN"
DATABASE_RESULT="NOT_RUN"
PM2_RESULT="NOT_RUN"
HEALTH_RESULT="NOT_RUN"
ROLLBACK_RESULT="NOT_NEEDED"
FINAL_STATUS="IN_PROGRESS"
FAILURE=""
APP_STOPPED=0
BACKUP_READY=0

if [[ ! "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected a full 40-character commit SHA." >&2
  exit 2
fi
if [[ ! "$DEPLOYMENT_ID" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Deployment ID contains unsupported characters." >&2
  exit 2
fi
if [[ ! -f "$ROLLBACK_SCRIPT" || ! -f "$DB_HELPER" ]]; then
  echo "Rollback script or SQLite helper is missing." >&2
  exit 2
fi

mkdir -p "$REPORT_DIR"
chmod 700 "$BACKUP_ROOT" "$REPORT_DIR"
exec > >(tee -a "$LOG_FILE") 2>&1

write_report() {
  DEPLOYMENT_REPORT_PATH="$REPORT_FILE" node - "$DEPLOYMENT_ID" "$COMMIT_SHA" \
    "$PREVIOUS_COMMIT" "$STAMP" "$BACKUP_DIR" "$AUDIT_RESULT" "$TEST_RESULT" \
    "$DATABASE_RESULT" "$PM2_RESULT" "$HEALTH_RESULT" "$ROLLBACK_RESULT" \
    "$FINAL_STATUS" "$FAILURE" <<'NODE'
const fs = require("node:fs");
const args = process.argv.slice(2);
const report = {
  deployment_id: args[0],
  commit_sha: args[1],
  previous_commit: args[2] || null,
  deployment_time_utc: args[3],
  backup_path: args[4] || null,
  dependency_audit_result: args[5],
  test_result: args[6],
  database_check_result: args[7],
  pm2_result: args[8],
  health_result: args[9],
  rollback_result: args[10],
  final_status: args[11],
  failure: args[12] || null
};
fs.writeFileSync(process.env.DEPLOYMENT_REPORT_PATH, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
NODE
}

check_pm2_status() {
  local expected="$1"
  pm2 status "$APP_NAME" >/dev/null
  pm2 jlist | node -e '
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => data += chunk);
    process.stdin.on("end", () => {
      try {
        const app = JSON.parse(data).find(item => item.name === process.argv[1]);
        if (!app || app.pm2_env.status !== process.argv[2]) process.exit(1);
      } catch {
        process.exit(1);
      }
    });
  ' "$APP_NAME" "$expected"
}

wait_for_pm2_online() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    if check_pm2_status online; then
      return 0
    fi
    sleep 5
  done
  return 1
}

health_check() {
  local attempt response
  for attempt in 1 2 3 4 5; do
    echo "Health check attempt $attempt/5: $HEALTH_URL"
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
      return 0
    fi
    sleep 10
  done
  return 1
}

recover_before_backup() {
  echo "Verified backup was not completed; restoring the already-running release."
  if pm2 restart "$APP_NAME" --update-env && check_pm2_status online && health_check; then
    APP_STOPPED=0
    ROLLBACK_RESULT="PREVIOUS_RELEASE_RESTARTED"
    HEALTH_RESULT="PASS"
  else
    ROLLBACK_RESULT="PREVIOUS_RELEASE_RESTART_FAILED"
    HEALTH_RESULT="FAIL"
    return 1
  fi
}

on_error() {
  local exit_code="$1"
  local line="$2"
  trap - ERR
  set +e
  FAILURE="Command failed at line $line (exit $exit_code)"
  FINAL_STATUS="FAIL"
  echo "Deployment failed: $FAILURE"

  if [[ "$APP_STOPPED" -eq 1 ]]; then
    if [[ "$BACKUP_READY" -eq 1 && -f "$ROLLBACK_SCRIPT" ]]; then
      echo "Starting automatic rollback from $BACKUP_DIR"
      if APP_DIR="$APP_DIR" PM2_APP_NAME="$APP_NAME" HEALTH_URL="$HEALTH_URL" \
        BACKUP_ROOT="$BACKUP_ROOT" bash "$ROLLBACK_SCRIPT" "$BACKUP_DIR" "$DB_HELPER"; then
        ROLLBACK_RESULT="PASS"
        PM2_RESULT="ROLLED_BACK"
        HEALTH_RESULT="PASS"
      else
        ROLLBACK_RESULT="FAIL"
        PM2_RESULT="ROLLBACK_FAILED"
        HEALTH_RESULT="FAIL"
        FAILURE="$FAILURE; automatic rollback failed"
      fi
    else
      if recover_before_backup; then
        PM2_RESULT="PREVIOUS_RELEASE_RESTARTED"
      else
        FAILURE="$FAILURE; previous release could not be restarted"
      fi
    fi
  fi

  write_report
  cat "$REPORT_FILE"
  exit "$exit_code"
}
trap 'on_error "$?" "$LINENO"' ERR

for command in git node npm pm2 curl flock realpath; do
  command -v "$command" >/dev/null
done
[[ -d "$APP_DIR/.git" ]]
[[ -f "$APP_DIR/.env" ]]
[[ -d "$(dirname "$DB_HELPER")" ]]
APP_DIR="$(cd "$APP_DIR" && pwd -P)"
ROLLBACK_SCRIPT="$(realpath "$ROLLBACK_SCRIPT")"
DB_HELPER="$(realpath "$DB_HELPER")"
exec 9>"$BACKUP_ROOT/.deploy.lock"
flock -n 9

cd "$APP_DIR"
[[ "$(git branch --show-current)" == "main" ]]
[[ -z "$(git status --porcelain)" ]]
origin="$(git remote get-url origin)"
case "$origin" in
  https://github.com/Gopik11/Leadox.git|https://github.com/Gopik11/Leadox|git@github.com:Gopik11/Leadox.git|git@github.com:Gopik11/Leadox) ;;
  *) echo "Unexpected origin remote: $origin" >&2; exit 1 ;;
esac
PREVIOUS_COMMIT="$(git rev-parse HEAD)"
git fetch --all --prune
[[ "$(git rev-parse origin/main)" == "$COMMIT_SHA" ]]

DB_PATH="$(cd "$APP_DIR" && node --env-file=.env -e \
  'const path = require("node:path"); process.stdout.write(path.resolve(process.cwd(), process.env.DB_PATH || "data/leads.db"));')"
[[ -f "$DB_PATH" ]]
check_pm2_status online

BACKUP_DIR="$BACKUP_ROOT/$STAMP-$DEPLOYMENT_ID"
mkdir -m 700 "$BACKUP_DIR"
APP_STOPPED=1
pm2 stop "$APP_NAME"

install -m 600 "$APP_DIR/.env" "$BACKUP_DIR/.env"
printf '%s\n' "$PREVIOUS_COMMIT" > "$BACKUP_DIR/previous-commit"
printf '%s\n' "$COMMIT_SHA" > "$BACKUP_DIR/deploy-commit"
printf '%s\n' "$DB_PATH" > "$BACKUP_DIR/database-path"
if node "$DB_HELPER" backup "$APP_DIR" "$DB_PATH" "$BACKUP_DIR/database.sqlite"; then
  BACKUP_READY=1
  DATABASE_RESULT="BACKUP_VERIFIED"
else
  DATABASE_RESULT="FAIL"
  false
fi
echo "Verified backup created: $BACKUP_DIR"

git reset --hard origin/main
[[ "$(git rev-parse HEAD)" == "$COMMIT_SHA" ]]
[[ -z "$(git status --porcelain)" ]]

npm ci
if npm audit --audit-level=critical; then
  AUDIT_RESULT="PASS"
else
  AUDIT_RESULT="FAIL"
  false
fi
if npm test; then
  TEST_RESULT="PASS"
else
  TEST_RESULT="FAIL"
  false
fi
if node "$DB_HELPER" check "$APP_DIR" "$DB_PATH"; then
  DATABASE_RESULT="PASS"
else
  DATABASE_RESULT="FAIL"
  false
fi

if pm2 restart "$APP_NAME" --update-env && wait_for_pm2_online; then
  PM2_RESULT="ONLINE"
else
  PM2_RESULT="FAIL"
  false
fi
pm2 save

if health_check; then
  HEALTH_RESULT="PASS"
else
  HEALTH_RESULT="FAIL"
  false
fi

APP_STOPPED=0
ROLLBACK_RESULT="NOT_NEEDED"
FINAL_STATUS="SUCCESS"
write_report
cat "$REPORT_FILE"
echo "Production deployment succeeded for $COMMIT_SHA"
