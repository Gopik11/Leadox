"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");
const { createReminderService } = require("./reminders");
const { KINDS: ASSISTANT_KINDS, generateDraft } = require("./sales-assistant");
const { createCoachingService, METRICS: COACHING_METRICS, PERIODS: COACHING_PERIODS } = require("./coaching");
const Database = require("better-sqlite3");
const ExcelJS = require("exceljs");

function envNumber(name, fallback, predicate, requirement) {
  const raw = process.env[name];
  const normalized = raw === undefined ? "" : raw.trim();
  const value = normalized === "" ? fallback : Number(normalized);
  if (!Number.isFinite(value) || !predicate(value)) {
    throw new Error(name + " must be " + requirement);
  }
  return value;
}

const PORT = envNumber("PORT", 3000, function (n) { return Number.isInteger(n) && n > 0 && n <= 65535; }, "an integer from 1 to 65535");
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "leads.db");
const MAX_DISCOUNT = envNumber("MAX_DISCOUNT", 0.15, function (n) { return n >= 0 && n <= 1; }, "a number from 0 to 1");
const CURRENCY = process.env.CURRENCY_SYMBOL || "$";
const secureCookieSetting = (process.env.COOKIE_SECURE || "false").trim().toLowerCase();
if (secureCookieSetting !== "true" && secureCookieSetting !== "false") {
  throw new Error("COOKIE_SECURE must be true or false");
}
const COOKIE_SECURE = secureCookieSetting === "true";
if (process.env.NODE_ENV === "production" && !COOKIE_SECURE) {
  throw new Error("COOKIE_SECURE=true is required when NODE_ENV=production");
}
const territorySetting = (process.env.TERRITORY_MANAGEMENT_ENABLED || "true").trim().toLowerCase();
if (territorySetting !== "true" && territorySetting !== "false") {
  throw new Error("TERRITORY_MANAGEMENT_ENABLED must be true or false");
}
const TERRITORY_MANAGEMENT_ENABLED = territorySetting === "true";
const smtpSetting = (process.env.SMTP_ENABLED || "false").trim().toLowerCase();
if (!["true", "false"].includes(smtpSetting)) throw new Error("SMTP_ENABLED must be true or false");
let smtpTransport = null;
let smtpFrom = null;
if (smtpSetting === "true") {
  const host = (process.env.SMTP_HOST || "").trim();
  const port = envNumber("SMTP_PORT", 587, function (n) { return Number.isInteger(n) && n > 0 && n <= 65535; }, "a valid TCP port");
  const user = process.env.SMTP_USER || "";
  const pass = process.env.SMTP_PASSWORD || "";
  smtpFrom = (process.env.SMTP_FROM || "").trim();
  if (!host || /[\s\r\n]/.test(host) || !user || !pass || !/^[^@\s<>]+@[^@\s<>]+$/.test(smtpFrom)) {
    throw new Error("SMTP_ENABLED requires SMTP_HOST, SMTP_USER, SMTP_PASSWORD and a valid SMTP_FROM");
  }
  smtpTransport = nodemailer.createTransport({
    host: host, port: port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: user, pass: pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000
  });
}
if (CURRENCY.trim().length === 0 || CURRENCY.length > 8) {
  throw new Error("CURRENCY_SYMBOL must contain between 1 and 8 characters");
}
const placeholderBootstrapPasswords = [];
["ADMIN_PASSWORD", "SUPERADMIN_PASSWORD"].forEach(function (name) {
  const value = (process.env[name] || "").trim();
  if (/^replace-with-/i.test(value)) {
    console.warn("[configuration] " + name + " is still set to a placeholder password.");
    placeholderBootstrapPasswords.push(name);
  }
});
if (placeholderBootstrapPasswords.length && process.env.NODE_ENV === "production") {
  throw new Error("Replace placeholder bootstrap passwords before production startup");
}
const SESSION_HOURS = 12;
const STAGES = ["New", "Contacted", "Qualified", "Proposal", "Negotiation", "Won", "Lost"];
const OPEN_STAGES = ["New", "Contacted", "Qualified", "Proposal", "Negotiation"];
const OPEN_STAGE_SQL = OPEN_STAGES.map(function (stage) { return "'" + stage + "'"; }).join(",");
const STAGE_PROBABILITIES = { New: 10, Contacted: 20, Qualified: 40, Proposal: 60, Negotiation: 80 };
const ACTIVITY_TYPES = ["call", "email", "meeting", "note", "task"];
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.function("phone_digits", { deterministic: true }, function (value) { return String(value || "").replace(/\D/g, ""); });
db.pragma("journal_mode = WAL");
db.pragma("secure_delete = ON");
db.pragma("foreign_keys = OFF");

db.exec([
  "CREATE TABLE IF NOT EXISTS tenants (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,",
  "  name TEXT NOT NULL,",
  "  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS tenant_onboarding (",
  "  tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id),",
  "  status TEXT NOT NULL CHECK (status IN ('started','in_progress','completed')),",
  "  started_at TEXT NOT NULL,",
  "  pipeline_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (pipeline_confirmed IN (0,1)),",
  "  completed_at TEXT,",
  "  report_json TEXT",
  ");",
  "CREATE TABLE IF NOT EXISTS platform_audit_log (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  occurred_at TEXT NOT NULL,",
  "  actor_id INTEGER,",
  "  actor_email TEXT NOT NULL,",
  "  actor_role TEXT NOT NULL DEFAULT 'superadmin' CHECK (actor_role IN ('superadmin','system')),",
  "  tenant_id INTEGER NOT NULL,",
  "  tenant_name TEXT NOT NULL,",
  "  tenant_slug TEXT NOT NULL,",
  "  action TEXT NOT NULL CHECK (action IN ('tenant_created','tenant_suspended','tenant_reactivated','feature_enabled','feature_disabled','subscription_created','subscription_changed')),",
  "  feature_code TEXT,",
  "  previous_override INTEGER CHECK (previous_override IN (0,1)),",
  "  new_override INTEGER CHECK (new_override IN (0,1)),",
  "  previous_enabled INTEGER CHECK (previous_enabled IN (0,1)),",
  "  new_enabled INTEGER CHECK (new_enabled IN (0,1)),",
  "  subscription_id INTEGER,",
  "  subscription_before TEXT,",
  "  subscription_after TEXT",
  ");",
  "CREATE TRIGGER IF NOT EXISTS platform_audit_no_update BEFORE UPDATE ON platform_audit_log",
  "BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS platform_audit_no_delete BEFORE DELETE ON platform_audit_log",
  "BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;",
  "CREATE TABLE IF NOT EXISTS platform_activity (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_type TEXT NOT NULL,",
  "  workspace_id INTEGER,",
  "  workspace_slug TEXT,",
  "  performed_by INTEGER,",
  "  performed_by_role TEXT NOT NULL,",
  "  description TEXT NOT NULL,",
  "  metadata_json TEXT NOT NULL,",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_platform_activity_time ON platform_activity(created_at DESC, id DESC);",
  "CREATE INDEX IF NOT EXISTS idx_platform_activity_workspace ON platform_activity(workspace_id, created_at DESC, id DESC);",
  "CREATE INDEX IF NOT EXISTS idx_platform_activity_event ON platform_activity(event_type, created_at DESC, id DESC);",
  "CREATE TABLE IF NOT EXISTS feature_flags (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  code TEXT NOT NULL UNIQUE,",
  "  name TEXT NOT NULL,",
  "  description TEXT NOT NULL,",
  "  category TEXT NOT NULL,",
  "  default_enabled INTEGER NOT NULL CHECK (default_enabled IN (0,1)),",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS tenant_features (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  workspace_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  feature_flag_id INTEGER NOT NULL REFERENCES feature_flags(id),",
  "  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),",
  "  enabled_by INTEGER NOT NULL REFERENCES users(id),",
  "  enabled_at TEXT NOT NULL,",
  "  UNIQUE (workspace_id, feature_flag_id)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_tenant_features_flag ON tenant_features(feature_flag_id, workspace_id);",
  "CREATE TABLE IF NOT EXISTS plans (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  code TEXT NOT NULL UNIQUE,",
  "  name TEXT NOT NULL,",
  "  description TEXT NOT NULL,",
  "  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS subscriptions (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  workspace_id INTEGER NOT NULL UNIQUE REFERENCES tenants(id),",
  "  plan_id INTEGER NOT NULL REFERENCES plans(id),",
  "  status TEXT NOT NULL CHECK (status IN ('trial','active','suspended','expired')),",
  "  start_date TEXT NOT NULL,",
  "  renewal_date TEXT CHECK (renewal_date IS NULL OR renewal_date >= start_date),",
  "  created_at TEXT NOT NULL,",
  "  updated_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_subscriptions_renewal ON subscriptions(renewal_date);",
  "CREATE TABLE IF NOT EXISTS subscription_requests (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  company TEXT NOT NULL, contact_name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE,",
  "  plan_id INTEGER NOT NULL REFERENCES plans(id),",
  "  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),",
  "  created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by INTEGER REFERENCES users(id),",
  "  workspace_id INTEGER REFERENCES tenants(id)",
  ");",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_requests_pending_email ON subscription_requests(email) WHERE status = 'pending';",
  "CREATE INDEX IF NOT EXISTS idx_subscription_requests_status ON subscription_requests(status, id);",
  "CREATE TABLE IF NOT EXISTS territories (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  name TEXT NOT NULL COLLATE NOCASE,",
  "  country TEXT NOT NULL DEFAULT '',",
  "  region TEXT NOT NULL DEFAULT '',",
  "  city TEXT NOT NULL DEFAULT '',",
  "  postal_code TEXT NOT NULL DEFAULT '',",
  "  active INTEGER NOT NULL DEFAULT 1,",
  "  allocation_weight REAL NOT NULL DEFAULT 1,",
  "  created_at TEXT NOT NULL,",
  "  updated_at TEXT NOT NULL,",
  "  UNIQUE (tenant_id, name COLLATE NOCASE)",
  ");",
  "CREATE TABLE IF NOT EXISTS users (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  name TEXT NOT NULL,",
  "  email TEXT NOT NULL UNIQUE COLLATE NOCASE,",
  "  password_hash TEXT NOT NULL,",
  "  role TEXT NOT NULL CHECK (role IN ('superadmin','admin','manager','sales','viewer')),",
  "  active INTEGER NOT NULL DEFAULT 1,",
  "  created_at TEXT NOT NULL,",
  "  tenant_id INTEGER REFERENCES tenants(id),",
  "  must_change_password INTEGER NOT NULL DEFAULT 0,",
  "  manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,",
  "  territory_id INTEGER REFERENCES territories(id) ON DELETE SET NULL,",
  "  target_weight REAL NOT NULL DEFAULT 1,",
  "  team_target_weight REAL NOT NULL DEFAULT 1,",
  "  CHECK ((role = 'superadmin' AND tenant_id IS NULL) OR (role <> 'superadmin' AND tenant_id IS NOT NULL))",
  ");",
  "CREATE TABLE IF NOT EXISTS customer_records (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  manager_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
  "  company TEXT NOT NULL,",
  "  contact TEXT NOT NULL DEFAULT '',",
  "  email TEXT NOT NULL DEFAULT '',",
  "  phone TEXT NOT NULL DEFAULT '',",
  "  industry TEXT NOT NULL DEFAULT '',",
  "  website TEXT NOT NULL DEFAULT '',",
  "  estimated_value REAL CHECK (estimated_value IS NULL OR estimated_value >= 0),",
  "  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,",
  "  record_type TEXT NOT NULL DEFAULT 'Suspect' CHECK (record_type IN ('Suspect','Customer')),",
  "  country TEXT NOT NULL DEFAULT '',",
  "  region TEXT NOT NULL DEFAULT '',",
  "  city TEXT NOT NULL DEFAULT '',",
  "  postal_code TEXT NOT NULL DEFAULT '',",
  "  notes TEXT NOT NULL DEFAULT '',",
  "  active INTEGER NOT NULL DEFAULT 1,",
  "  created_at TEXT NOT NULL,",
  "  updated_at TEXT NOT NULL,",
  "  updated_by INTEGER REFERENCES users(id)",
  ");",
  "CREATE TABLE IF NOT EXISTS sessions (",
  "  token_hash TEXT PRIMARY KEY,",
  "  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
  "  expires_at INTEGER NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS user_invitations (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  token_hash TEXT NOT NULL UNIQUE,",
  "  name TEXT NOT NULL,",
  "  email TEXT NOT NULL COLLATE NOCASE,",
  "  role TEXT NOT NULL CHECK (role IN ('admin','manager','sales','viewer')),",
  "  manager_id INTEGER REFERENCES users(id),",
  "  created_by INTEGER NOT NULL REFERENCES users(id),",
  "  created_at TEXT NOT NULL,",
  "  expires_at TEXT NOT NULL,",
  "  accepted_at TEXT,",
  "  revoked_at TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_user_invitations_tenant_email ON user_invitations(tenant_id, email);",
  "CREATE TABLE IF NOT EXISTS products (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  code TEXT NOT NULL COLLATE NOCASE,",
  "  name TEXT NOT NULL,",
  "  category TEXT NOT NULL DEFAULT '',",
  "  unit TEXT NOT NULL DEFAULT 'unit',",
  "  price REAL NOT NULL,",
  "  active INTEGER NOT NULL DEFAULT 1,",
  "  UNIQUE (tenant_id, code COLLATE NOCASE)",
  ");",
  "CREATE TABLE IF NOT EXISTS leads (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  company TEXT NOT NULL,",
  "  contact TEXT NOT NULL DEFAULT '',",
  "  email TEXT NOT NULL DEFAULT '',",
  "  phone TEXT NOT NULL DEFAULT '',",
  "  industry TEXT NOT NULL DEFAULT '',",
  "  website TEXT NOT NULL DEFAULT '',",
  "  source TEXT NOT NULL DEFAULT '',",
  "  stage TEXT NOT NULL DEFAULT 'New',",
  "  owner_id INTEGER NOT NULL REFERENCES users(id),",
  "  country TEXT NOT NULL DEFAULT '',",
  "  region TEXT NOT NULL DEFAULT '',",
  "  city TEXT NOT NULL DEFAULT '',",
  "  postal_code TEXT NOT NULL DEFAULT '',",
  "  territory_id INTEGER REFERENCES territories(id) ON DELETE SET NULL,",
  "  customer_record_id INTEGER REFERENCES customer_records(id) ON DELETE SET NULL,",
  "  next_followup TEXT,",
  "  expected_close_date TEXT,",
  "  note TEXT NOT NULL DEFAULT '',",
  "  lost_reason TEXT NOT NULL DEFAULT '',",
  "  created_at TEXT NOT NULL,",
  "  updated_at TEXT NOT NULL,",
  "  closed_at TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads(owner_id);",
  "CREATE INDEX IF NOT EXISTS idx_leads_owner_updated ON leads(owner_id, updated_at DESC);",
  "CREATE INDEX IF NOT EXISTS idx_leads_updated_at ON leads(updated_at DESC, id DESC);",
  "CREATE INDEX IF NOT EXISTS idx_leads_stage_followup ON leads(stage, next_followup);",
  "CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at);",
  "CREATE TABLE IF NOT EXISTS lead_lines (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  product_id INTEGER NOT NULL REFERENCES products(id),",
  "  qty REAL NOT NULL,",
  "  unit_price REAL NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_lead_lines_lead ON lead_lines(lead_id);",
  "CREATE INDEX IF NOT EXISTS idx_lead_lines_product ON lead_lines(product_id);",
  "CREATE TABLE IF NOT EXISTS activities (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  user_id INTEGER REFERENCES users(id),",
  "  type TEXT NOT NULL,",
  "  note TEXT NOT NULL,",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_activities_lead_type_created ON activities(lead_id, type, created_at);",
  "CREATE INDEX IF NOT EXISTS idx_activities_actor_created ON activities(user_id, created_at, lead_id);",
  "CREATE TABLE IF NOT EXISTS collaboration_comments (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  lead_id INTEGER, customer_record_id INTEGER, reply_to INTEGER REFERENCES collaboration_comments(id),",
  "  company_snapshot TEXT NOT NULL, author_id INTEGER NOT NULL REFERENCES users(id),",
  "  kind TEXT NOT NULL CHECK (kind IN ('comment','instruction')), body TEXT NOT NULL, created_at TEXT NOT NULL,",
  "  CHECK ((lead_id IS NOT NULL AND customer_record_id IS NULL) OR (lead_id IS NULL AND customer_record_id IS NOT NULL))",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_collaboration_comments_tenant_lead ON collaboration_comments(tenant_id, lead_id, id DESC);",
  "CREATE TRIGGER IF NOT EXISTS collaboration_comments_no_update BEFORE UPDATE ON collaboration_comments BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS collaboration_comments_no_delete BEFORE DELETE ON collaboration_comments BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TABLE IF NOT EXISTS collaboration_mentions (",
  "  comment_id INTEGER NOT NULL REFERENCES collaboration_comments(id), user_id INTEGER NOT NULL REFERENCES users(id),",
  "  PRIMARY KEY (comment_id, user_id)",
  ");",
  "CREATE TRIGGER IF NOT EXISTS collaboration_mentions_no_update BEFORE UPDATE ON collaboration_mentions BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS collaboration_mentions_no_delete BEFORE DELETE ON collaboration_mentions BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TABLE IF NOT EXISTS collaboration_notifications (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  user_id INTEGER NOT NULL REFERENCES users(id), comment_id INTEGER NOT NULL REFERENCES collaboration_comments(id),",
  "  kind TEXT NOT NULL CHECK (kind IN ('mention','instruction')), created_at TEXT NOT NULL, read_at TEXT,",
  "  UNIQUE (user_id, comment_id)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_collaboration_notifications_user ON collaboration_notifications(tenant_id, user_id, read_at, id DESC);",
  "CREATE TABLE IF NOT EXISTS collaboration_threads (",
  " id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id), lead_id INTEGER NOT NULL,",
  " kind TEXT NOT NULL CHECK(kind IN ('direct','channel','broadcast','war_room')), title TEXT NOT NULL,",
  " created_by INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS collaboration_thread_members (",
  " id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL REFERENCES collaboration_threads(id),",
  " user_id INTEGER NOT NULL REFERENCES users(id), added_by INTEGER NOT NULL REFERENCES users(id), joined_at TEXT NOT NULL,",
  " joined_after INTEGER NOT NULL, left_at TEXT, left_after INTEGER, removed_by INTEGER REFERENCES users(id)",
  ");",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_collab_active_member ON collaboration_thread_members(thread_id,user_id) WHERE left_at IS NULL;",
  "CREATE INDEX IF NOT EXISTS idx_collab_member_user ON collaboration_thread_members(user_id,thread_id,left_at);",
  "CREATE TABLE IF NOT EXISTS collaboration_thread_messages (",
  " id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL REFERENCES collaboration_threads(id),",
  " author_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK(kind IN ('text','voice')),",
  " body TEXT NOT NULL, created_at TEXT NOT NULL, audio_type TEXT, audio_size INTEGER, audio_sha256 TEXT, audio_expires_at TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_collab_thread_messages ON collaboration_thread_messages(thread_id,id DESC);",
  "CREATE TRIGGER IF NOT EXISTS collab_thread_message_no_update BEFORE UPDATE ON collaboration_thread_messages BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_thread_message_no_delete BEFORE DELETE ON collaboration_thread_messages BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TABLE IF NOT EXISTS collaboration_voice_blobs (message_id INTEGER PRIMARY KEY REFERENCES collaboration_thread_messages(id), data BLOB NOT NULL, expires_at TEXT NOT NULL);",
  "CREATE INDEX IF NOT EXISTS idx_collab_voice_expiry ON collaboration_voice_blobs(expires_at);",
  "CREATE TABLE IF NOT EXISTS collaboration_thread_notifications (",
  " id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),",
  " message_id INTEGER NOT NULL REFERENCES collaboration_thread_messages(id), created_at TEXT NOT NULL, read_at TEXT, UNIQUE(user_id,message_id)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_collab_thread_notifications ON collaboration_thread_notifications(user_id,read_at,id DESC);",
  "CREATE TABLE IF NOT EXISTS collaboration_message_actions (",
  " message_id INTEGER PRIMARY KEY REFERENCES collaboration_thread_messages(id),",
  " category TEXT NOT NULL CHECK(category IN ('information','action_required','approval_required','follow_up_required','escalation')),",
  " priority TEXT NOT NULL CHECK(priority IN ('urgent','high','normal','information')),",
  " assignee_id INTEGER REFERENCES users(id), due_at TEXT, reminder_at TEXT,",
  " status TEXT NOT NULL CHECK(status IN ('information','pending','in_progress','waiting','escalated','completed','approved','rejected')),",
  " resolved_at TEXT, resolved_by INTEGER REFERENCES users(id), updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,",
  " CHECK ((category='information' AND assignee_id IS NULL AND due_at IS NULL AND status='information') OR",
  " (category<>'information' AND assignee_id IS NOT NULL AND status<>'information'))",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_collab_message_actions_assignee ON collaboration_message_actions(assignee_id,status,due_at);",
  "CREATE TRIGGER IF NOT EXISTS collab_thread_no_update BEFORE UPDATE ON collaboration_threads BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_thread_no_delete BEFORE DELETE ON collaboration_threads BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_member_no_delete BEFORE DELETE ON collaboration_thread_members BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_member_guard BEFORE UPDATE ON collaboration_thread_members WHEN",
  " OLD.left_at IS NOT NULL OR NEW.left_at IS NULL OR NEW.left_after IS NULL OR NEW.removed_by IS NULL OR",
  " NEW.thread_id IS NOT OLD.thread_id OR NEW.user_id IS NOT OLD.user_id OR NEW.added_by IS NOT OLD.added_by OR",
  " NEW.joined_at IS NOT OLD.joined_at OR NEW.joined_after IS NOT OLD.joined_after",
  " BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
  "CREATE TABLE IF NOT EXISTS market_items (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  kind TEXT NOT NULL CHECK (kind IN ('news','event','conference','exhibition','tender','procurement')),",
  "  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL,",
  "  industry TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', territory TEXT NOT NULL DEFAULT '',",
  "  product_category TEXT NOT NULL DEFAULT '', event_date TEXT,",
  "  origin TEXT NOT NULL DEFAULT 'manual', external_id TEXT,",
  "  created_by INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_market_items_tenant_created ON market_items(tenant_id, created_at DESC, id DESC);",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_market_items_external ON market_items(tenant_id, origin, external_id) WHERE external_id IS NOT NULL;",
  "CREATE TABLE IF NOT EXISTS market_bookmarks (",
  "  item_id INTEGER NOT NULL REFERENCES market_items(id) ON DELETE CASCADE,",
  "  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL, PRIMARY KEY (item_id,user_id)",
  ");",
  "CREATE TABLE IF NOT EXISTS market_followups (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES market_items(id) ON DELETE CASCADE,",
  "  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, due_date TEXT NOT NULL,",
  "  note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, completed_at TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_market_followups_user_due ON market_followups(user_id, completed_at, due_date);",
  "CREATE TABLE IF NOT EXISTS market_item_leads (",
  "  item_id INTEGER NOT NULL REFERENCES market_items(id), lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  created_by INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, PRIMARY KEY (item_id,lead_id)",
  ");",
  "CREATE TABLE IF NOT EXISTS coaching_goals (",
  "  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
  "  period TEXT NOT NULL CHECK (period IN ('day','week','month')),",
  "  metric TEXT NOT NULL CHECK (metric IN ('calls','meetings','followups','tasks','pipeline')),",
  "  target INTEGER NOT NULL CHECK (typeof(target) = 'integer' AND target BETWEEN 1 AND 10000),",
  "  PRIMARY KEY (user_id, period, metric)",
  ");",
  "CREATE TABLE IF NOT EXISTS sales_assistant_usage (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  activity_id INTEGER NOT NULL UNIQUE REFERENCES activities(id) ON DELETE CASCADE,",
  "  kind TEXT NOT NULL, provider TEXT NOT NULL, created_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_sales_assistant_usage_tenant_lead ON sales_assistant_usage(tenant_id, lead_id, created_at);",
  "CREATE TABLE IF NOT EXISTS copilot_history (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, prompt TEXT NOT NULL,",
  "  intent TEXT NOT NULL, outcome TEXT NOT NULL, recommendation TEXT NOT NULL DEFAULT '',",
  "  feedback TEXT CHECK (feedback IS NULL OR feedback IN ('helpful','not_helpful')), created_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_copilot_history_user ON copilot_history(tenant_id, user_id, id DESC);",
  "CREATE TABLE IF NOT EXISTS lead_stage_history (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  from_stage TEXT, to_stage TEXT NOT NULL, actor_id INTEGER REFERENCES users(id),",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_lead_stage_history_lead ON lead_stage_history(lead_id, id);",
  "CREATE INDEX IF NOT EXISTS idx_lead_stage_history_stage ON lead_stage_history(lead_id, to_stage, id);",
  "CREATE TABLE IF NOT EXISTS followup_completions (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  due_date TEXT NOT NULL, completed_at TEXT NOT NULL,",
  "  completed_by INTEGER REFERENCES users(id)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_followup_completions_lead ON followup_completions(lead_id, completed_at);",
  "CREATE INDEX IF NOT EXISTS idx_followup_completions_actor_created ON followup_completions(completed_by, completed_at, lead_id);",
  "CREATE TABLE IF NOT EXISTS my_day_events (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  assigned_to INTEGER NOT NULL REFERENCES users(id),",
  "  kind TEXT NOT NULL CHECK (kind IN ('call','meeting','demo','proposal','assignment','meeting_review','stage_review','instruction_review')),",
  "  due_at TEXT NOT NULL, source_date TEXT, source_ref TEXT, created_at TEXT NOT NULL, created_by INTEGER NOT NULL REFERENCES users(id),",
  "  completed_at TEXT, completed_by INTEGER REFERENCES users(id), cancelled_at TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_my_day_events_assignee ON my_day_events(assigned_to, completed_at, due_at);",
  "CREATE TABLE IF NOT EXISTS my_day_reminders (",
  "  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK (kind IN ('closing','inactivity')),",
  "  source TEXT NOT NULL, due_at TEXT, completed_at TEXT,",
  "  PRIMARY KEY (lead_id, user_id, kind, source)",
  ");",
  "CREATE TABLE IF NOT EXISTS notification_preferences (",
  "  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,",
  "  email_enabled INTEGER NOT NULL DEFAULT 0 CHECK (email_enabled IN (0,1))",
  ");",
  "CREATE TABLE IF NOT EXISTS reminder_notifications (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
  "  kind TEXT NOT NULL, occurrence TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT, resolved_at TEXT,",
  "  email_status TEXT NOT NULL CHECK (email_status IN ('off','pending','sending','sent','failed')),",
  "  email_attempts INTEGER NOT NULL DEFAULT 0, email_next_attempt TEXT, email_lease_until TEXT, email_lease_token TEXT,",
  "  UNIQUE (user_id, kind, occurrence)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_reminder_notifications_user ON reminder_notifications(user_id, resolved_at, created_at DESC);",
  "CREATE INDEX IF NOT EXISTS idx_reminder_notifications_delivery ON reminder_notifications(email_status, email_next_attempt, email_lease_until);",
  "CREATE TABLE IF NOT EXISTS manager_forecast_snapshots (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  manager_id INTEGER NOT NULL REFERENCES users(id), period TEXT NOT NULL CHECK (period IN ('month','quarter')),",
  "  period_from TEXT NOT NULL, period_to TEXT NOT NULL, captured_at TEXT NOT NULL,",
  "  won_value REAL NOT NULL, weighted_value REAL NOT NULL, pipeline_value REAL NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_manager_forecast_snapshots ON manager_forecast_snapshots(tenant_id, manager_id, captured_at DESC);",
  "CREATE TABLE IF NOT EXISTS dashboard_tracking (id INTEGER PRIMARY KEY CHECK (id = 1), started_at TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS annual_targets (",
  "  tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
  "  year INTEGER NOT NULL,",
  "  amount REAL NOT NULL CHECK (amount >= 0),",
  "  month_weights TEXT NOT NULL,",
  "  weight_source TEXT NOT NULL DEFAULT 'historical',",
  "  updated_at TEXT NOT NULL,",
  "  updated_by INTEGER REFERENCES users(id),",
  "  PRIMARY KEY (tenant_id, year)",
  ");"
].join("\n"));

db.prepare(
  "INSERT OR IGNORE INTO tenants (id, slug, name, status, created_at) VALUES (1, 'default', 'Default Workspace', 'active', ?)"
).run(new Date().toISOString());
db.prepare("INSERT OR IGNORE INTO dashboard_tracking (id, started_at) VALUES (1, ?)").run(new Date().toISOString());

function tableColumns(table) {
  return db.pragma("table_info(" + table + ")").map(function (column) { return column.name; });
}
function addColumn(table, columns, name, definition) {
  if (columns.indexOf(name) < 0) {
    db.exec("ALTER TABLE " + table + " ADD COLUMN " + name + " " + definition);
    columns.push(name);
  }
}
function hasUniqueIndex(table, expectedColumns) {
  return db.pragma("index_list(" + table + ")").some(function (index) {
    if (!index.unique) return false;
    const columns = db.pragma("index_info(" + index.name + ")").map(function (column) { return column.name; });
    return columns.join(",") === expectedColumns.join(",");
  });
}
function tableSql(table) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  return row ? row.sql : "";
}

const migration = db.transaction(function () {
  addColumn("sessions", tableColumns("sessions"), "previous_login_at", "TEXT");
  addColumn("activities", tableColumns("activities"), "collaboration_message_id", "INTEGER REFERENCES collaboration_thread_messages(id)");
  addColumn("reminder_notifications", tableColumns("reminder_notifications"), "collaboration_message_id", "INTEGER REFERENCES collaboration_thread_messages(id)");
  if (!tableColumns("collaboration_message_actions").includes("version")) {
    db.exec([
      "DROP TRIGGER IF EXISTS collab_action_tenant_insert;",
      "DROP TRIGGER IF EXISTS collab_action_guard;",
      "DROP TRIGGER IF EXISTS collab_action_no_delete;",
      "CREATE TABLE collaboration_message_actions_new (",
      "message_id INTEGER PRIMARY KEY REFERENCES collaboration_thread_messages(id),",
      "category TEXT NOT NULL CHECK(category IN ('information','action_required','approval_required','follow_up_required','escalation')),",
      "priority TEXT NOT NULL CHECK(priority IN ('urgent','high','normal','information')),",
      "assignee_id INTEGER REFERENCES users(id),due_at TEXT,reminder_at TEXT,",
      "status TEXT NOT NULL CHECK(status IN ('information','pending','in_progress','waiting','escalated','completed','approved','rejected')),",
      "resolved_at TEXT,resolved_by INTEGER REFERENCES users(id),updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,",
      "CHECK ((category='information' AND assignee_id IS NULL AND due_at IS NULL AND status='information') OR",
      "(category<>'information' AND assignee_id IS NOT NULL AND status<>'information')));",
      "INSERT INTO collaboration_message_actions_new(message_id,category,priority,assignee_id,due_at,status,resolved_at,resolved_by,updated_at)",
      "SELECT a.message_id,a.category,a.priority,a.assignee_id,a.due_at,a.status,a.resolved_at,a.resolved_by,COALESCE(a.resolved_at,x.created_at)",
      "FROM collaboration_message_actions a JOIN collaboration_thread_messages x ON x.id=a.message_id;",
      "DROP TABLE collaboration_message_actions;",
      "ALTER TABLE collaboration_message_actions_new RENAME TO collaboration_message_actions;",
      "CREATE INDEX idx_collab_message_actions_assignee ON collaboration_message_actions(assignee_id,status,due_at);"
    ].join("\n"));
  }
  ["reminder_notifications", "collaboration_notifications", "collaboration_thread_notifications"].forEach(function (table) {
    const columns = tableColumns(table);
    addColumn(table, columns, "dismissed_at", "TEXT");
    addColumn(table, columns, "pinned_at", "TEXT");
  });
  if (!tableColumns("collaboration_comments").includes("customer_record_id")) {
    db.exec([
      "CREATE TABLE collaboration_comments_new (",
      "id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
      "lead_id INTEGER, customer_record_id INTEGER, reply_to INTEGER REFERENCES collaboration_comments(id),",
      "company_snapshot TEXT NOT NULL, author_id INTEGER NOT NULL REFERENCES users(id),",
      "kind TEXT NOT NULL CHECK (kind IN ('comment','instruction')), body TEXT NOT NULL, created_at TEXT NOT NULL,",
      "CHECK ((lead_id IS NOT NULL AND customer_record_id IS NULL) OR (lead_id IS NULL AND customer_record_id IS NOT NULL)));",
      "INSERT INTO collaboration_comments_new (id,tenant_id,lead_id,company_snapshot,author_id,kind,body,created_at)",
      "SELECT id,tenant_id,lead_id,company_snapshot,author_id,kind,body,created_at FROM collaboration_comments;",
      "DROP TRIGGER IF EXISTS collaboration_mentions_tenant_insert;",
      "DROP TRIGGER IF EXISTS collaboration_notifications_tenant_insert;",
      "DROP TABLE collaboration_comments;",
      "ALTER TABLE collaboration_comments_new RENAME TO collaboration_comments;",
      "CREATE INDEX idx_collaboration_comments_tenant_lead ON collaboration_comments(tenant_id,lead_id,id DESC);",
      "CREATE TRIGGER collaboration_comments_no_update BEFORE UPDATE ON collaboration_comments BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;",
      "CREATE TRIGGER collaboration_comments_no_delete BEFORE DELETE ON collaboration_comments BEGIN SELECT RAISE(ABORT, 'collaboration history is append-only'); END;"
    ].join("\n"));
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_collaboration_comments_tenant_customer ON collaboration_comments(tenant_id,customer_record_id,id DESC)");
  if (tableSql("my_day_events").indexOf("'instruction_review'") < 0) {
    const hasEventSourceRef = tableColumns("my_day_events").includes("source_ref");
    db.exec([
      "CREATE TABLE my_day_events_new (",
      "id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,",
      "assigned_to INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK (kind IN ('call','meeting','demo','proposal','assignment','meeting_review','stage_review','instruction_review')),",
      "due_at TEXT NOT NULL, source_date TEXT, source_ref TEXT, created_at TEXT NOT NULL, created_by INTEGER NOT NULL REFERENCES users(id),",
      "completed_at TEXT, completed_by INTEGER REFERENCES users(id), cancelled_at TEXT);",
      "INSERT INTO my_day_events_new (id, lead_id, assigned_to, kind, due_at, source_date, source_ref, created_at, created_by, completed_at, completed_by, cancelled_at)",
      "SELECT id, lead_id, assigned_to, kind, due_at, source_date, " + (hasEventSourceRef ? "source_ref" : "NULL") + ", created_at, created_by, completed_at, completed_by, cancelled_at FROM my_day_events;",
      "DROP TABLE my_day_events;",
      "ALTER TABLE my_day_events_new RENAME TO my_day_events;",
      "CREATE INDEX idx_my_day_events_assignee ON my_day_events(assigned_to, completed_at, due_at);"
    ].join("\n"));
  }
  if (tableSql("platform_audit_log").indexOf("'subscription_created'") < 0) {
    const auditColumns = tableColumns("platform_audit_log");
    const oldColumn = function (column, fallback) { return auditColumns.indexOf(column) >= 0 ? column : fallback; };
    db.exec([
      "CREATE TABLE platform_audit_log_new (",
      "  id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_at TEXT NOT NULL, actor_id INTEGER,",
      "  actor_email TEXT NOT NULL, actor_role TEXT NOT NULL DEFAULT 'superadmin' CHECK (actor_role IN ('superadmin','system')),",
      "  tenant_id INTEGER NOT NULL, tenant_name TEXT NOT NULL, tenant_slug TEXT NOT NULL,",
      "  action TEXT NOT NULL CHECK (action IN ('tenant_created','tenant_suspended','tenant_reactivated','feature_enabled','feature_disabled','subscription_created','subscription_changed')),",
      "  feature_code TEXT, previous_override INTEGER CHECK (previous_override IN (0,1)),",
      "  new_override INTEGER CHECK (new_override IN (0,1)), previous_enabled INTEGER CHECK (previous_enabled IN (0,1)),",
      "  new_enabled INTEGER CHECK (new_enabled IN (0,1)),",
      "  subscription_id INTEGER, subscription_before TEXT, subscription_after TEXT",
      ");",
      "INSERT INTO platform_audit_log_new (id, occurred_at, actor_id, actor_email, actor_role, tenant_id, tenant_name, tenant_slug, action, feature_code, previous_override, new_override, previous_enabled, new_enabled, subscription_id, subscription_before, subscription_after)",
      "SELECT id, occurred_at, actor_id, actor_email, " + oldColumn("actor_role", "'superadmin'") + ", tenant_id, tenant_name, tenant_slug, action, " +
        ["feature_code", "previous_override", "new_override", "previous_enabled", "new_enabled", "subscription_id", "subscription_before", "subscription_after"]
          .map(function (column) { return oldColumn(column, "NULL"); }).join(", ") + " FROM platform_audit_log;",
      "DROP TABLE platform_audit_log;",
      "ALTER TABLE platform_audit_log_new RENAME TO platform_audit_log;",
      "CREATE TRIGGER platform_audit_no_update BEFORE UPDATE ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;",
      "CREATE TRIGGER platform_audit_no_delete BEFORE DELETE ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;"
    ].join("\n"));
  }
  let leadColumns = tableColumns("leads");
  addColumn("leads", leadColumns, "country", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "region", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "city", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "postal_code", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "territory_id", "INTEGER REFERENCES territories(id) ON DELETE SET NULL");
  addColumn("leads", leadColumns, "customer_record_id", "INTEGER REFERENCES customer_records(id) ON DELETE SET NULL");
  addColumn("leads", leadColumns, "industry", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "website", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "expected_close_date", "TEXT");
  addColumn("leads", leadColumns, "followup_defer_reason", "TEXT NOT NULL DEFAULT ''");
  addColumn("leads", leadColumns, "tenant_id", "INTEGER NOT NULL DEFAULT 1 REFERENCES tenants(id)");

  let userColumns = tableColumns("users");
  addColumn("users", userColumns, "manager_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  addColumn("users", userColumns, "territory_id", "INTEGER REFERENCES territories(id) ON DELETE SET NULL");
  addColumn("users", userColumns, "target_weight", "REAL NOT NULL DEFAULT 1");
  addColumn("users", userColumns, "team_target_weight", "REAL NOT NULL DEFAULT 1");
  addColumn("users", userColumns, "tenant_id", "INTEGER NOT NULL DEFAULT 1 REFERENCES tenants(id)");
  addColumn("users", userColumns, "must_change_password", "INTEGER NOT NULL DEFAULT 0");

  let territoryColumns = tableColumns("territories");
  addColumn("territories", territoryColumns, "tenant_id", "INTEGER NOT NULL DEFAULT 1 REFERENCES tenants(id)");
  let productColumns = tableColumns("products");
  addColumn("products", productColumns, "tenant_id", "INTEGER NOT NULL DEFAULT 1 REFERENCES tenants(id)");
  let customerColumns = tableColumns("customer_records");
  addColumn("customer_records", customerColumns, "tenant_id", "INTEGER NOT NULL DEFAULT 1 REFERENCES tenants(id)");
  addColumn("customer_records", customerColumns, "industry", "TEXT NOT NULL DEFAULT ''");
  addColumn("customer_records", customerColumns, "website", "TEXT NOT NULL DEFAULT ''");
  addColumn("customer_records", customerColumns, "estimated_value", "REAL");
  addColumn("customer_records", customerColumns, "assigned_to", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  let targetColumns = tableColumns("annual_targets");
  addColumn("annual_targets", targetColumns, "weight_source", "TEXT NOT NULL DEFAULT 'historical'");
  addColumn("annual_targets", targetColumns, "tenant_id", "INTEGER NOT NULL DEFAULT 1 REFERENCES tenants(id)");

  if (tableSql("users").indexOf("'viewer'") < 0) {
    const lastLoginColumn = tableColumns("users").includes("last_login_at") ? "last_login_at" : "NULL";
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL").all();
    triggers.forEach(function (trigger) { db.exec('DROP TRIGGER "' + trigger.name.replace(/"/g, '""') + '"'); });
    db.exec("DROP TABLE IF EXISTS users_new");
    db.exec([
      "CREATE TABLE users_new (",
      "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
      "  name TEXT NOT NULL,",
      "  email TEXT NOT NULL UNIQUE COLLATE NOCASE,",
      "  password_hash TEXT NOT NULL,",
      "  role TEXT NOT NULL CHECK (role IN ('superadmin','admin','manager','sales','viewer')),",
      "  active INTEGER NOT NULL DEFAULT 1,",
      "  created_at TEXT NOT NULL,",
      "  tenant_id INTEGER REFERENCES tenants(id),",
      "  must_change_password INTEGER NOT NULL DEFAULT 0,",
      "  manager_id INTEGER REFERENCES users_new(id) ON DELETE SET NULL,",
      "  territory_id INTEGER REFERENCES territories(id) ON DELETE SET NULL,",
      "  target_weight REAL NOT NULL DEFAULT 1,",
      "  team_target_weight REAL NOT NULL DEFAULT 1,",
      "  last_login_at TEXT,",
      "  CHECK ((role = 'superadmin' AND tenant_id IS NULL) OR (role <> 'superadmin' AND tenant_id IS NOT NULL))",
      ");",
      "INSERT INTO users_new (id, name, email, password_hash, role, active, created_at, tenant_id, must_change_password, manager_id, territory_id, target_weight, team_target_weight,last_login_at) ",
      "SELECT id, name, email, password_hash, role, active, created_at, CASE WHEN role = 'superadmin' THEN NULL ELSE COALESCE(tenant_id, 1) END, COALESCE(must_change_password, 0), manager_id, territory_id, target_weight, team_target_weight," + lastLoginColumn + " FROM users;",
      "DROP TABLE users;",
      "ALTER TABLE users_new RENAME TO users;"
    ].join("\n"));
    triggers.forEach(function (trigger) { db.exec(trigger.sql); });
  }
  addColumn("users", tableColumns("users"), "last_login_at", "TEXT");

  if (!hasUniqueIndex("territories", ["tenant_id", "name"])) {
    db.exec([
      "CREATE TABLE territories_new (",
      "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
      "  name TEXT NOT NULL COLLATE NOCASE, country TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT '',",
      "  city TEXT NOT NULL DEFAULT '', postal_code TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,",
      "  allocation_weight REAL NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,",
      "  UNIQUE (tenant_id, name COLLATE NOCASE)",
      ");",
      "INSERT INTO territories_new (id, tenant_id, name, country, region, city, postal_code, active, allocation_weight, created_at, updated_at) ",
      "SELECT id, tenant_id, name, country, region, city, postal_code, active, allocation_weight, created_at, updated_at FROM territories;",
      "DROP TABLE territories;",
      "ALTER TABLE territories_new RENAME TO territories;"
    ].join("\n"));
  }
  if (!hasUniqueIndex("products", ["tenant_id", "code"])) {
    db.exec([
      "CREATE TABLE products_new (",
      "  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),",
      "  code TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '',",
      "  unit TEXT NOT NULL DEFAULT 'unit', price REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1,",
      "  UNIQUE (tenant_id, code COLLATE NOCASE)",
      ");",
      "INSERT INTO products_new (id, tenant_id, code, name, category, unit, price, active) ",
      "SELECT id, tenant_id, code, name, category, unit, price, active FROM products;",
      "DROP TABLE products;",
      "ALTER TABLE products_new RENAME TO products;"
    ].join("\n"));
  }
  const targetPrimaryKey = db.pragma("table_info(annual_targets)")
    .filter(function (column) { return column.pk > 0; })
    .sort(function (a, b) { return a.pk - b.pk; })
    .map(function (column) { return column.name; });
  if (targetPrimaryKey.join(",") !== "tenant_id,year") {
    db.exec([
      "CREATE TABLE annual_targets_new (",
      "  tenant_id INTEGER NOT NULL REFERENCES tenants(id), year INTEGER NOT NULL,",
      "  amount REAL NOT NULL CHECK (amount >= 0), month_weights TEXT NOT NULL,",
      "  weight_source TEXT NOT NULL DEFAULT 'historical', updated_at TEXT NOT NULL,",
      "  updated_by INTEGER REFERENCES users(id), PRIMARY KEY (tenant_id, year)",
      ");",
      "INSERT INTO annual_targets_new (tenant_id, year, amount, month_weights, weight_source, updated_at, updated_by) ",
      "SELECT tenant_id, year, amount, month_weights, weight_source, updated_at, updated_by FROM annual_targets;",
      "DROP TABLE annual_targets;",
      "ALTER TABLE annual_targets_new RENAME TO annual_targets;"
    ].join("\n"));
  }
  const tenantColumns = tableColumns("tenants");
  addColumn("tenants", tenantColumns, "website", "TEXT NOT NULL DEFAULT ''");
  addColumn("tenants", tenantColumns, "industry", "TEXT NOT NULL DEFAULT ''");
  addColumn("tenants", tenantColumns, "country", "TEXT NOT NULL DEFAULT ''");
  addColumn("tenants", tenantColumns, "timezone", "TEXT NOT NULL DEFAULT 'UTC'");
  addColumn("tenants", tenantColumns, "currency", "TEXT NOT NULL DEFAULT ''");
  addColumn("tenants", tenantColumns, "logo", "BLOB");
  addColumn("tenants", tenantColumns, "logo_type", "TEXT");
  productColumns = tableColumns("products");
  addColumn("products", productColumns, "benefits", "TEXT NOT NULL DEFAULT ''");
});
migration();
db.pragma("foreign_keys = ON");
const foreignKeyErrors = db.pragma("foreign_key_check");
if (foreignKeyErrors.length) throw new Error("Database migration left foreign-key violations");
db.exec("CREATE INDEX IF NOT EXISTS idx_platform_audit_feature ON platform_audit_log(tenant_id, feature_code, id DESC)");
db.exec("CREATE INDEX IF NOT EXISTS idx_platform_audit_subscription ON platform_audit_log(subscription_id, id DESC)");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_collaboration_message ON activities(collaboration_message_id) WHERE collaboration_message_id IS NOT NULL");
db.exec([
  "CREATE INDEX IF NOT EXISTS idx_users_manager ON users(manager_id);",
  "CREATE TRIGGER IF NOT EXISTS collab_thread_tenant_insert BEFORE INSERT ON collaboration_threads WHEN",
  " NOT EXISTS (SELECT 1 FROM leads l WHERE l.id=NEW.lead_id AND l.tenant_id=NEW.tenant_id) OR",
  " NOT EXISTS (SELECT 1 FROM users u WHERE u.id=NEW.created_by AND u.tenant_id=NEW.tenant_id)",
  " BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_member_tenant_insert BEFORE INSERT ON collaboration_thread_members WHEN",
  " NOT EXISTS (SELECT 1 FROM collaboration_threads t JOIN users u ON u.tenant_id=t.tenant_id",
  " JOIN users a ON a.tenant_id=t.tenant_id WHERE t.id=NEW.thread_id AND u.id=NEW.user_id AND a.id=NEW.added_by)",
  " BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_message_tenant_insert BEFORE INSERT ON collaboration_thread_messages WHEN",
  " NOT EXISTS (SELECT 1 FROM collaboration_threads t JOIN users u ON u.tenant_id=t.tenant_id",
  " WHERE t.id=NEW.thread_id AND u.id=NEW.author_id)",
  " BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_notification_tenant_insert BEFORE INSERT ON collaboration_thread_notifications WHEN",
  " NOT EXISTS (SELECT 1 FROM collaboration_thread_messages x JOIN collaboration_threads t ON t.id=x.thread_id",
  " JOIN users u ON u.tenant_id=t.tenant_id WHERE x.id=NEW.message_id AND u.id=NEW.user_id)",
  " BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_action_tenant_insert BEFORE INSERT ON collaboration_message_actions WHEN",
  " NEW.assignee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM collaboration_thread_messages x",
  " JOIN collaboration_threads t ON t.id=x.thread_id JOIN users u ON u.tenant_id=t.tenant_id",
  " WHERE x.id=NEW.message_id AND u.id=NEW.assignee_id)",
  " BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_action_guard BEFORE UPDATE ON collaboration_message_actions WHEN",
  " NEW.message_id IS NOT OLD.message_id OR NEW.category IS NOT OLD.category OR NEW.assignee_id IS NOT OLD.assignee_id OR",
  " NEW.version<>OLD.version+1 OR OLD.status IN ('information','completed','approved','rejected') OR",
  " (NEW.status IN ('pending','in_progress','waiting','escalated') AND (NEW.resolved_at IS NOT NULL OR NEW.resolved_by IS NOT NULL)) OR",
  " (NEW.status IN ('completed','approved','rejected') AND (NEW.resolved_at IS NULL OR NEW.resolved_by IS NOT OLD.assignee_id)) OR",
  " (OLD.category='approval_required' AND NEW.status='completed') OR",
  " (OLD.category<>'approval_required' AND NEW.status='approved')",
  " BEGIN SELECT RAISE(ABORT, 'invalid collaboration action transition'); END;",
  "CREATE TRIGGER IF NOT EXISTS collab_action_no_delete BEFORE DELETE ON collaboration_message_actions",
  " BEGIN SELECT RAISE(ABORT, 'collaboration actions are retained'); END;",
  "CREATE INDEX IF NOT EXISTS idx_users_territory ON users(territory_id);",
  "CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users(tenant_id, role, active);",
  "CREATE INDEX IF NOT EXISTS idx_leads_territory ON leads(territory_id);",
  "CREATE INDEX IF NOT EXISTS idx_leads_tenant_updated ON leads(tenant_id, updated_at DESC, id DESC);",
  "CREATE INDEX IF NOT EXISTS idx_products_tenant_active ON products(tenant_id, active, name);",
  "CREATE INDEX IF NOT EXISTS idx_territories_tenant_active ON territories(tenant_id, active, name);",
  "CREATE INDEX IF NOT EXISTS idx_targets_tenant_year ON annual_targets(tenant_id, year);",
  "CREATE INDEX IF NOT EXISTS idx_customer_records_manager ON customer_records(manager_id, active, company);",
  "CREATE INDEX IF NOT EXISTS idx_customer_records_tenant_manager ON customer_records(tenant_id, manager_id, active, company);",
  "CREATE INDEX IF NOT EXISTS idx_customer_records_recommendations ON customer_records(tenant_id, manager_id, active, record_type, estimated_value);",
  "CREATE INDEX IF NOT EXISTS idx_leads_customer_record ON leads(customer_record_id);",
  "CREATE INDEX IF NOT EXISTS idx_leads_tenant_company_lookup ON leads(tenant_id, company COLLATE NOCASE);",
  "CREATE INDEX IF NOT EXISTS idx_leads_tenant_email_lookup ON leads(tenant_id, email COLLATE NOCASE);"
].join("\n"));
db.exec([
  "CREATE TRIGGER IF NOT EXISTS collaboration_comments_tenant_insert BEFORE INSERT ON collaboration_comments",
  "WHEN NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.author_id AND u.tenant_id = NEW.tenant_id) OR",
  "(NEW.lead_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id)) OR",
  "(NEW.customer_record_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_records c WHERE c.id = NEW.customer_record_id AND c.tenant_id = NEW.tenant_id)) OR",
  "(NEW.reply_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM collaboration_comments p WHERE p.id = NEW.reply_to AND p.tenant_id = NEW.tenant_id",
  "AND p.lead_id IS NEW.lead_id AND p.customer_record_id IS NEW.customer_record_id))",
  "BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS collaboration_mentions_tenant_insert BEFORE INSERT ON collaboration_mentions",
  "WHEN NOT EXISTS (SELECT 1 FROM collaboration_comments c JOIN users u ON u.id = NEW.user_id AND u.tenant_id = c.tenant_id WHERE c.id = NEW.comment_id)",
  "BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS collaboration_notifications_tenant_insert BEFORE INSERT ON collaboration_notifications",
  "WHEN NOT EXISTS (SELECT 1 FROM collaboration_comments c JOIN users u ON u.id = NEW.user_id AND u.tenant_id = c.tenant_id WHERE c.id = NEW.comment_id AND c.tenant_id = NEW.tenant_id)",
  "BEGIN SELECT RAISE(ABORT, 'collaboration tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_users_boundary_insert BEFORE INSERT ON users",
  "WHEN (NEW.role = 'superadmin' AND NEW.tenant_id IS NOT NULL) OR",
  "  (NEW.role <> 'superadmin' AND (NEW.tenant_id IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = NEW.tenant_id))) OR",
  "  (NEW.manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.manager_id AND tenant_id = NEW.tenant_id AND role = 'manager')) OR",
  "  (NEW.territory_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM territories WHERE id = NEW.territory_id AND tenant_id = NEW.tenant_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_users_boundary_update BEFORE UPDATE OF tenant_id, role, manager_id, territory_id ON users",
  "WHEN (NEW.role = 'superadmin' AND NEW.tenant_id IS NOT NULL) OR",
  "  (NEW.role <> 'superadmin' AND (NEW.tenant_id IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = NEW.tenant_id))) OR",
  "  (NEW.manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.manager_id AND tenant_id = NEW.tenant_id AND role = 'manager')) OR",
  "  (NEW.territory_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM territories WHERE id = NEW.territory_id AND tenant_id = NEW.tenant_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_customer_records_boundary_insert BEFORE INSERT ON customer_records",
  "WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.manager_id AND tenant_id = NEW.tenant_id AND role = 'manager') OR",
  "  (NEW.updated_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.updated_by AND tenant_id = NEW.tenant_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_customer_records_boundary_update BEFORE UPDATE OF tenant_id, manager_id, updated_by ON customer_records",
  "WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.manager_id AND tenant_id = NEW.tenant_id AND role = 'manager') OR",
  "  (NEW.updated_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.updated_by AND tenant_id = NEW.tenant_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_leads_boundary_insert BEFORE INSERT ON leads",
  "WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_id AND tenant_id = NEW.tenant_id) OR",
  "  (NEW.territory_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM territories WHERE id = NEW.territory_id AND tenant_id = NEW.tenant_id)) OR",
  "  (NEW.customer_record_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_records WHERE id = NEW.customer_record_id AND tenant_id = NEW.tenant_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_leads_boundary_update BEFORE UPDATE OF tenant_id, owner_id, territory_id, customer_record_id ON leads",
  "WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_id AND tenant_id = NEW.tenant_id) OR",
  "  (NEW.territory_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM territories WHERE id = NEW.territory_id AND tenant_id = NEW.tenant_id)) OR",
  "  (NEW.customer_record_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_records WHERE id = NEW.customer_record_id AND tenant_id = NEW.tenant_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_lead_lines_boundary_insert BEFORE INSERT ON lead_lines",
  "WHEN NOT EXISTS (SELECT 1 FROM leads l JOIN products p ON p.tenant_id = l.tenant_id WHERE l.id = NEW.lead_id AND p.id = NEW.product_id)",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_lead_lines_boundary_update BEFORE UPDATE OF lead_id, product_id ON lead_lines",
  "WHEN NOT EXISTS (SELECT 1 FROM leads l JOIN products p ON p.tenant_id = l.tenant_id WHERE l.id = NEW.lead_id AND p.id = NEW.product_id)",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_activities_boundary_insert BEFORE INSERT ON activities",
  "WHEN NOT EXISTS (SELECT 1 FROM leads WHERE id = NEW.lead_id) OR",
  "  (NEW.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leads l JOIN users u ON u.tenant_id = l.tenant_id WHERE l.id = NEW.lead_id AND u.id = NEW.user_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_activities_boundary_update BEFORE UPDATE OF lead_id, user_id ON activities",
  "WHEN NOT EXISTS (SELECT 1 FROM leads WHERE id = NEW.lead_id) OR",
  "  (NEW.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leads l JOIN users u ON u.tenant_id = l.tenant_id WHERE l.id = NEW.lead_id AND u.id = NEW.user_id))",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_targets_boundary_insert BEFORE INSERT ON annual_targets",
  "WHEN NEW.updated_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.updated_by AND tenant_id = NEW.tenant_id)",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;",
  "CREATE TRIGGER IF NOT EXISTS tenant_targets_boundary_update BEFORE UPDATE OF tenant_id, updated_by ON annual_targets",
  "WHEN NEW.updated_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.updated_by AND tenant_id = NEW.tenant_id)",
  "BEGIN SELECT RAISE(ABORT, 'tenant boundary violation'); END;"
].join("\n"));

function now() { return new Date().toISOString(); }
const reminders = createReminderService(db, {
  openStages: OPEN_STAGES, transport: smtpTransport, from: smtpFrom,
  actionReminders: function (user, timestamp) {
    if (!featureEnabled(user.tenant_id, "COLLABORATION")) return [];
    const scoped = collaborationActionScope(user, null);
    return db.prepare("SELECT x.id AS message_id,l.id AS lead_id,a.reminder_at" + scoped.from +
      " AND a.status IN (" + ACTIVE_ACTION_SQL + ") AND a.reminder_at IS NOT NULL AND a.reminder_at<=?")
      .all(...scoped.params, timestamp);
  }
});
const coaching = createCoachingService(db, userScope);

const FEATURE_CATALOG = Object.freeze([
  { code: "COLLABORATION", name: "Collaboration Hub", description: "Record-linked comments, mentions and instructions.", category: "Sales", defaultEnabled: 1 },
  { code: "AI_COPILOT", name: "AI Copilot", description: "Future AI assistant capabilities.", category: "AI", defaultEnabled: 0 },
  { code: "AI_INSIGHTS", name: "AI Insights", description: "Future AI-generated insights.", category: "AI", defaultEnabled: 0 },
  { code: "FORECASTING", name: "Forecasting", description: "Revenue forecasting and weighted target projections.", category: "Sales", defaultEnabled: 1 },
  { code: "WHATSAPP", name: "WhatsApp Integration", description: "Future WhatsApp integration.", category: "Integrations", defaultEnabled: 0 },
  { code: "LINKEDIN_SYNC", name: "LinkedIn Integration", description: "Future LinkedIn integration.", category: "Integrations", defaultEnabled: 0 },
  { code: "EMAIL_AUTOMATION", name: "Email Automation", description: "Future automated email capabilities.", category: "Integrations", defaultEnabled: 0 },
  { code: "ADVANCED_ANALYTICS", name: "Advanced Analytics", description: "Future advanced analytics capabilities.", category: "Analytics", defaultEnabled: 0 },
  { code: "API_ACCESS", name: "API Access", description: "Future external API access, not the existing application API.", category: "Platform", defaultEnabled: 0 }
]);
const PLAN_CATALOG = Object.freeze([
  { code: "STARTER", name: "Starter", description: "Starter plan." },
  { code: "PROFESSIONAL", name: "Professional", description: "Professional plan." },
  { code: "ENTERPRISE", name: "Enterprise", description: "Enterprise plan." }
]);
const SUBSCRIPTION_STATUSES = ["trial", "active", "suspended", "expired"];
db.transaction(function () {
  const insert = db.prepare("INSERT OR IGNORE INTO feature_flags (code, name, description, category, default_enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const timestamp = now();
  FEATURE_CATALOG.forEach(function (feature) {
    insert.run(feature.code, feature.name, feature.description, feature.category, feature.defaultEnabled, timestamp);
  });
  const insertPlan = db.prepare("INSERT OR IGNORE INTO plans (code, name, description, is_active, created_at) VALUES (?, ?, ?, 1, ?)");
  PLAN_CATALOG.forEach(function (plan) { insertPlan.run(plan.code, plan.name, plan.description, timestamp); });
})();

const PLATFORM_EVENTS = Object.freeze({
  WORKSPACE_CREATED: { description: "Workspace created", status: "success", roles: ["superadmin"] },
  WORKSPACE_SUSPENDED: { description: "Workspace suspended", status: "success", roles: ["superadmin"] },
  WORKSPACE_REACTIVATED: { description: "Workspace reactivated", status: "success", roles: ["superadmin"] },
  TENANT_ADMIN_CREATED: { description: "Tenant admin created", status: "success", roles: ["superadmin", "admin"] },
  TENANT_ADMIN_LOGIN: { description: "Tenant admin logged in", status: "success", roles: ["admin"] },
  FEATURE_ENABLED: { description: "Feature enabled", status: "success", roles: ["superadmin"],
    metadata: { feature_code: FEATURE_CATALOG.map(function (feature) { return feature.code; }), previous_override: ["default", "enabled", "disabled"], new_override: ["default", "enabled", "disabled"] },
    requiredMetadata: ["feature_code", "previous_override", "new_override"] },
  FEATURE_DISABLED: { description: "Feature disabled", status: "success", roles: ["superadmin"],
    metadata: { feature_code: FEATURE_CATALOG.map(function (feature) { return feature.code; }), previous_override: ["default", "enabled", "disabled"], new_override: ["default", "enabled", "disabled"] },
    requiredMetadata: ["feature_code", "previous_override", "new_override"] },
  SUBSCRIPTION_CREATED: { description: "Subscription created", status: "success", roles: ["superadmin", "system"],
    metadata: { plan_code: PLAN_CATALOG.map(function (plan) { return plan.code; }), subscription_status: SUBSCRIPTION_STATUSES },
    requiredMetadata: ["plan_code", "subscription_status"] },
  SUBSCRIPTION_CHANGED: { description: "Subscription changed", status: "success", roles: ["superadmin"],
    metadata: { plan_code: PLAN_CATALOG.map(function (plan) { return plan.code; }), subscription_status: SUBSCRIPTION_STATUSES },
    requiredMetadata: ["plan_code", "subscription_status"] },
  SUBSCRIPTION_RENEWED: { description: "Subscription renewed", status: "success", roles: ["superadmin"],
    metadata: { plan_code: PLAN_CATALOG.map(function (plan) { return plan.code; }), subscription_status: SUBSCRIPTION_STATUSES },
    requiredMetadata: ["plan_code", "subscription_status"] },
  SUBSCRIPTION_SUSPENDED: { description: "Subscription suspended", status: "success", roles: ["superadmin"],
    metadata: { plan_code: PLAN_CATALOG.map(function (plan) { return plan.code; }), subscription_status: SUBSCRIPTION_STATUSES },
    requiredMetadata: ["plan_code", "subscription_status"] }
});

function publishPlatformActivity(eventType, actor, workspace, createdAt, metadata) {
  const definition = Object.prototype.hasOwnProperty.call(PLATFORM_EVENTS, eventType) && PLATFORM_EVENTS[eventType];
  const platformScope = definition && definition.scope === "platform";
  const values = metadata === undefined ? {} : metadata;
  const allowedMetadata = definition && definition.metadata ? definition.metadata : {};
  if (!db.inTransaction || !definition || !actor || definition.roles.indexOf(actor.role) < 0 ||
      ["superadmin", "admin", "manager", "sales", "system"].indexOf(actor.role) < 0 ||
      (actor.role === "system" ? actor.id !== null : !Number.isSafeInteger(actor.id) || actor.id < 1) ||
      (platformScope ? workspace !== null : !workspace || !Number.isSafeInteger(workspace.id) || workspace.id < 1 || typeof workspace.slug !== "string" || !workspace.slug) ||
      (["admin", "manager", "sales"].indexOf(actor.role) >= 0 && (!workspace || actor.tenant_id !== workspace.id)) ||
      ((actor.role === "superadmin" || actor.role === "system") && actor.tenant_id !== null) ||
      ["success", "failure", "pending"].indexOf(definition.status) < 0 ||
      !values || typeof values !== "object" || Array.isArray(values) ||
      (definition.requiredMetadata || []).some(function (key) { return !Object.prototype.hasOwnProperty.call(values, key); }) ||
      Object.keys(values).some(function (key) {
        return key === "status" || !Object.prototype.hasOwnProperty.call(allowedMetadata, key) ||
          ["string", "number", "boolean"].indexOf(typeof values[key]) < 0 ||
          (typeof values[key] === "number" && !Number.isFinite(values[key])) ||
          !Array.isArray(allowedMetadata[key]) || allowedMetadata[key].indexOf(values[key]) < 0;
      })) {
    throw new Error("Invalid platform activity context");
  }
  const metadataJson = JSON.stringify(Object.assign({}, values, { status: definition.status }));
  try {
    db.prepare(
      "INSERT INTO platform_activity (event_type, workspace_id, workspace_slug, performed_by, performed_by_role, description, metadata_json, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(eventType, workspace ? workspace.id : null, workspace ? workspace.slug : null, actor.id, actor.role,
      definition.description, metadataJson, createdAt);
  } catch (error) {
    throw new Error("Unable to record platform activity", { cause: error });
  }
}

function featureEnabled(workspaceId, code) {
  const row = db.prepare(
    "SELECT COALESCE(tf.enabled, f.default_enabled) AS enabled FROM feature_flags f " +
    "LEFT JOIN tenant_features tf ON tf.feature_flag_id = f.id AND tf.workspace_id = ? WHERE f.code = ?"
  ).get(workspaceId, code);
  if (!row) throw new Error("Unknown feature flag: " + code);
  return Boolean(row.enabled);
}

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || {};
  }
}

function str(v, max) {
  if (v === undefined) return "";
  if (typeof v !== "string") throw new HttpError(400, "Text fields must be strings");
  return String(v).trim().slice(0, max);
}

function dateOrNull(v) {
  if (v !== undefined && typeof v !== "string") throw new HttpError(400, "Dates must be strings");
  const s = v === undefined ? "" : v.trim();
  if (s === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s)) || new Date(s + "T00:00:00.000Z").toISOString().slice(0, 10) !== s) {
    throw new HttpError(400, "Dates must be valid and look like 2026-12-31");
  }
  return s;
}

function bodyObject(req) {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    throw new HttpError(400, "A JSON object is required");
  }
  return req.body;
}

function finiteNumber(value, label, min) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && value.trim() === "")) {
    throw new HttpError(400, label);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min) throw new HttpError(400, label);
  return number;
}

function idParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, "Not found");
  return id;
}

function h(fn) {
  return function (req, res, next) {
    try { fn(req, res); } catch (e) { next(e); }
  };
}

// ---------- Initial tenant and Superadmin ----------
const defaultTenant = db.prepare("SELECT id FROM tenants WHERE slug = 'default'").get();
if (!defaultTenant) throw new Error("The default tenant was not created");
if (db.prepare("SELECT COUNT(*) AS c FROM users WHERE tenant_id = ? AND role = 'admin'").get(defaultTenant.id).c === 0) {
  const email = (process.env.ADMIN_EMAIL || "").trim();
  const pw = process.env.ADMIN_PASSWORD || "";
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || pw.length < 10) {
    console.error("The default tenant has no admin. Set a valid ADMIN_EMAIL and an ADMIN_PASSWORD (at least 10 characters) in .env, then start again.");
    process.exit(1);
  }
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
    throw new Error("ADMIN_EMAIL is already assigned to another user; choose a unique login email");
  }
  db.prepare("INSERT INTO users (name, email, password_hash, role, active, created_at, tenant_id) VALUES (?, ?, ?, 'admin', 1, ?, ?)")
    .run("Administrator", email, bcrypt.hashSync(pw, 12), new Date().toISOString(), defaultTenant.id);
  console.log("Created the default tenant admin: " + email);
}
if (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'superadmin'").get().c === 0) {
  const email = (process.env.SUPERADMIN_EMAIL || "").trim().toLowerCase();
  const pw = process.env.SUPERADMIN_PASSWORD || "";
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || pw.length < 16) {
    console.error("No Superadmin exists. Set a valid SUPERADMIN_EMAIL and a SUPERADMIN_PASSWORD (at least 16 characters) in .env, then start again.");
    process.exit(1);
  }
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
    throw new Error("SUPERADMIN_EMAIL is already assigned to another user; choose a unique login email");
  }
  db.prepare("INSERT INTO users (name, email, password_hash, role, active, created_at, tenant_id) VALUES (?, ?, ?, 'superadmin', 1, ?, NULL)")
    .run("LeadOx Superadmin", email, bcrypt.hashSync(pw, 12), new Date().toISOString());
  console.log("Created the LeadOx Superadmin: " + email);
}
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

// ---------- App and security ----------
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: { useDefaults: true, directives: { "upgrade-insecure-requests": COOKIE_SECURE ? [] : null } },
  strictTransportSecurity: COOKIE_SECURE
}));
app.use(function (req, res, next) {
  const hostname = String(req.headers.host || "").split(":")[0].toLowerCase();
  const marketingHost = hostname === "www.leadox.cloud" || hostname === "leadox.cloud";
  if (marketingHost) {
    if (req.path === "/" || req.path.indexOf("/marketing/") === 0 ||
        req.path === "/api/public/plans" || req.path === "/api/subscription-requests") return next();
    return res.status(404).send("Not found");
  }
  if (process.env.NODE_ENV === "production" && hostname !== "app.leadox.cloud") {
    return res.status(404).send("Not found");
  }
  next();
});
const defaultJson = express.json({ limit: "200kb" });
app.use(function (req, res, next) {
  if (req.method === "POST" && /^\/api\/collaboration\/threads\/\d+\/voice$/.test(req.path)) return next();
  return defaultJson(req, res, next);
});
app.use("/api", function (req, res, next) {
  if (req.method !== "GET" && req.method !== "HEAD" && req.headers["x-requested-with"] !== "fetch") {
    return res.status(403).json({ error: "Blocked request" });
  }
  res.set("Cache-Control", "no-store");
  next();
});
app.get("/", function (req, res) {
  const hostname = String(req.headers.host || "").split(":")[0].toLowerCase();
  const page = hostname === "www.leadox.cloud" || hostname === "leadox.cloud"
    ? path.join(__dirname, "public", "marketing", "index.html")
    : path.join(__dirname, "public", "index.html");
  res.sendFile(page);
});
app.use(express.static(path.join(__dirname, "public"), { index: false }));

// ---------- Sessions ----------
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach(function (part) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function sha(t) { return crypto.createHash("sha256").update(t).digest("hex"); }

function startSession(res, user) {
  const token = crypto.randomBytes(32).toString("hex");
  db.transaction(function () {
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
    const previous = db.prepare("SELECT last_login_at FROM users WHERE id=?").get(user.id).last_login_at;
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, previous_login_at) VALUES (?, ?, ?, ?)")
      .run(sha(token), user.id, Date.now() + SESSION_HOURS * 3600 * 1000, previous);
    db.prepare("UPDATE users SET last_login_at=? WHERE id=?").run(now(), user.id);
    if (user.role === "admin") {
      publishPlatformActivity("TENANT_ADMIN_LOGIN", user, { id: user.tenant_id, slug: user.tenant_slug }, now());
    }
  })();
  res.setHeader("Set-Cookie", "sid=" + token + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + (SESSION_HOURS * 3600) + (COOKIE_SECURE ? "; Secure" : ""));
}

function auth(req, res, next) {
  const token = parseCookies(req).sid;
  if (!token) return res.status(401).json({ error: "Please sign in" });
  const user = db.prepare(
    "SELECT u.*, s.previous_login_at AS session_previous_login_at, t.status AS tenant_status, t.slug AS tenant_slug, t.name AS tenant_name " +
    "FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN tenants t ON t.id = u.tenant_id " +
    "WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1"
  ).get(sha(token), Date.now());
  if (!user) return res.status(401).json({ error: "Please sign in" });
  const permittedWhileRestricted = req.path === "/api/me" || req.path === "/api/logout" || req.path === "/api/password";
  const superadminRoute = req.path === "/api/superadmin" || req.path.indexOf("/api/superadmin/") === 0;
  if (user.role === "superadmin" && !superadminRoute && !permittedWhileRestricted) {
    return res.status(403).json({ error: "Superadmins must use tenant management" });
  }
  if (user.role !== "superadmin" && (!user.tenant_id || user.tenant_status !== "active")) {
    return res.status(403).json({ error: "This workspace is suspended or unavailable" });
  }
  if (user.must_change_password && !permittedWhileRestricted) {
    return res.status(403).json({ error: "Change your temporary password before continuing" });
  }
  if (user.role === "viewer" && req.method !== "GET" && req.method !== "HEAD" &&
      !(req.method === "PATCH" && /^\/api\/collaboration\/notifications\/\d+\/read$/.test(req.path)) &&
      !(req.method === "PATCH" && /^\/api\/collaboration\/thread-notifications\/\d+\/read$/.test(req.path)) &&
      !(req.method === "PATCH" && /^\/api\/collaboration\/threads\/\d+\/read$/.test(req.path)) &&
      !(req.method === "POST" && /^\/api\/collaboration\/threads\/\d+\/leave$/.test(req.path)) &&
      req.path !== "/api/logout" && req.path !== "/api/password") {
    return res.status(403).json({ error: "This account has read-only access" });
  }
  req.user = user;
  req.tokenHash = sha(token);
  if (user.role !== "superadmin") {
    res.setHeader("X-LeadOx-Forecasting", featureEnabled(user.tenant_id, "FORECASTING") ? "enabled" : "disabled");
    res.setHeader("X-LeadOx-AI-Copilot", featureEnabled(user.tenant_id, "AI_COPILOT") ? "enabled" : "disabled");
    res.setHeader("X-LeadOx-Collaboration", featureEnabled(user.tenant_id, "COLLABORATION") ? "enabled" : "disabled");
  }
  next();
}
function adminOnly(req, res, next) {
  if (req.user.role !== "admin" || !req.user.tenant_id) return res.status(403).json({ error: "Tenant admins only" });
  next();
}
function managerOrAdmin(req, res, next) {
  if (!req.user.tenant_id || (req.user.role !== "admin" && req.user.role !== "manager" && !(req.user.role === "viewer" && req.method === "GET"))) return res.status(403).json({ error: "Managers or admins only" });
  next();
}
function superadminOnly(req, res, next) {
  if (req.user.role !== "superadmin" || req.user.tenant_id) return res.status(403).json({ error: "Superadmins only" });
  next();
}
function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, manager_id: u.manager_id,
    tenant_id: u.tenant_id, tenant_name: u.tenant_name || null, tenant_slug: u.tenant_slug || null,
    must_change_password: Boolean(u.must_change_password)
  };
}
function sessionInfo(u) {
  const tenant = u.tenant_id ? db.prepare("SELECT currency FROM tenants WHERE id = ?").get(u.tenant_id) : null;
  return {
    user: publicUser(u),
    config: {
      currency: tenant && tenant.currency ? tenant.currency + " " : CURRENCY,
      max_discount: MAX_DISCOUNT,
      territory_management_enabled: TERRITORY_MANAGEMENT_ENABLED,
      features: u.role === "superadmin" ? {} : { FORECASTING: featureEnabled(u.tenant_id, "FORECASTING"), AI_COPILOT: featureEnabled(u.tenant_id, "AI_COPILOT"), COLLABORATION: featureEnabled(u.tenant_id, "COLLABORATION") }
    }
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in 15 minutes." }
});
const customerImportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many customer-list imports. Try again in 15 minutes." }
});
const invitationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many invitations. Try again in 15 minutes." }
});
const subscriptionRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Try again in 15 minutes." }
});

app.get("/api/health", function (req, res) { res.json({ ok: true }); });

app.get("/api/public/plans", h(function (req, res) {
  res.json(db.prepare("SELECT code, name FROM plans WHERE is_active = 1 ORDER BY id").all()
    .filter(function (plan) { return PLAN_CATALOG.some(function (item) { return item.code === plan.code; }); }));
}));

app.post("/api/subscription-requests", subscriptionRequestLimiter, h(function (req, res) {
  const body = bodyObject(req);
  if (Object.keys(body).some(function (key) { return !["company", "contact_name", "email", "plan"].includes(key); })) {
    throw new HttpError(400, "Invalid request fields");
  }
  for (const [key, max] of [["company", 120], ["contact_name", 100], ["email", 200], ["plan", 40]]) {
    if (typeof body[key] !== "string" || !body[key].trim() || body[key].trim().length > max) {
      throw new HttpError(400, "Complete all fields using the allowed lengths");
    }
  }
  const email = body.email.trim().toLowerCase();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(email)) throw new HttpError(400, "Enter a valid email address");
  const plan = db.prepare("SELECT id FROM plans WHERE code = ? AND is_active = 1").get(body.plan);
  if (!plan || !PLAN_CATALOG.some(function (item) { return item.code === body.plan; })) throw new HttpError(400, "Select an available plan");
  if (db.prepare("SELECT 1 FROM subscription_requests WHERE email = ? AND status = 'pending'").get(email)) {
    throw new HttpError(409, "A request for this email is already pending review");
  }
  db.prepare("INSERT INTO subscription_requests (company, contact_name, email, plan_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(body.company.trim(), body.contact_name.trim(), email, plan.id, now());
  res.status(201).json({ ok: true });
}));

app.get("/api/superadmin/subscription-requests", auth, superadminOnly, h(function (req, res) {
  const page = positiveInt(req.query.page, 1, "Page");
  const pageSize = 25;
  const total = db.prepare("SELECT COUNT(*) AS count FROM subscription_requests WHERE status = 'pending'").get().count;
  const items = db.prepare("SELECT r.id, r.company, r.contact_name, r.email, p.code AS plan_code, p.name AS plan_name, r.created_at " +
    "FROM subscription_requests r JOIN plans p ON p.id = r.plan_id WHERE r.status = 'pending' ORDER BY r.id LIMIT ? OFFSET ?")
    .all(pageSize, (page - 1) * pageSize);
  res.json({ items: items, total: total, page: page, pages: Math.ceil(total / pageSize) });
}));

app.patch("/api/superadmin/subscription-requests/:id", auth, superadminOnly, h(function (req, res) {
  const body = bodyObject(req);
  if (Object.keys(body).length !== 1 || body.status !== "declined") throw new HttpError(400, "Only declining a request is supported");
  const updated = db.prepare("UPDATE subscription_requests SET status = 'declined', reviewed_at = ?, reviewed_by = ? WHERE id = ? AND status = 'pending'")
    .run(now(), req.user.id, idParam(req));
  if (!updated.changes) throw new HttpError(409, "Request is no longer pending");
  res.json({ ok: true });
}));

app.post("/api/login", loginLimiter, h(function (req, res) {
  const b = bodyObject(req);
  const email = str(b.email, 200);
  const password = String(b.password || "");
  const user = db.prepare(
    "SELECT u.*, t.status AS tenant_status, t.slug AS tenant_slug, t.name AS tenant_name " +
    "FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id WHERE u.email = ? AND u.active = 1"
  ).get(email);
  const ok = bcrypt.compareSync(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, "Wrong email or password");
  if (user.role !== "superadmin" && user.tenant_status !== "active") throw new HttpError(403, "This workspace is suspended");
  startSession(res, user);
  res.json(sessionInfo(user));
}));

app.post("/api/logout", auth, h(function (req, res) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(req.tokenHash);
  res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ ok: true });
}));

app.get("/api/me", auth, h(function (req, res) { res.json(sessionInfo(req.user)); }));

app.get("/api/superadmin/tenants", auth, superadminOnly, h(function (req, res) {
  res.json(db.prepare(
    "SELECT t.id, t.slug, t.name, t.status, t.created_at, " +
    "(SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) AS user_count, " +
    "(SELECT COUNT(*) FROM leads l WHERE l.tenant_id = t.id) AS lead_count, " +
    "s.id AS subscription_id, s.status AS subscription_status, s.renewal_date, p.name AS plan_name " +
    "FROM tenants t LEFT JOIN subscriptions s ON s.workspace_id = t.id LEFT JOIN plans p ON p.id = s.plan_id " +
    "ORDER BY t.created_at, t.id"
  ).all());
}));

app.get("/api/superadmin/audit-log", auth, superadminOnly, h(function (req, res) {
  const page = positiveInt(req.query.page, 1, "Page", Math.floor(Number.MAX_SAFE_INTEGER / 100));
  const pageSize = positiveInt(req.query.page_size, 25, "Page size", 100);
  const total = db.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count;
  const items = db.prepare(
    "SELECT id, occurred_at, actor_id, actor_email, actor_role, tenant_id, tenant_name, tenant_slug, action, " +
    "feature_code, previous_override, new_override, previous_enabled, new_enabled " +
    "FROM platform_audit_log ORDER BY id DESC LIMIT ? OFFSET ?"
  ).all(pageSize, (page - 1) * pageSize);
  res.json({ items: items, total: total, page: page, page_size: pageSize, pages: Math.ceil(total / pageSize) });
}));

app.get("/api/superadmin/activity", auth, superadminOnly, h(function (req, res) {
  const page = positiveInt(req.query.page, 1, "Page", Math.floor(Number.MAX_SAFE_INTEGER / 100));
  const pageSize = positiveInt(req.query.page_size, 10, "Page size", 100);
  const from = dateOrNull(req.query.from);
  const to = dateOrNull(req.query.to);
  if (from && to && from > to) throw new HttpError(400, "From date must not be after to date");
  const workspaceId = req.query.workspace_id === undefined || req.query.workspace_id === ""
    ? null : positiveInt(req.query.workspace_id, null, "Workspace", Number.MAX_SAFE_INTEGER);
  const eventType = req.query.event_type === undefined ? "" : req.query.event_type;
  if (typeof eventType !== "string" || (eventType && !/^[A-Z][A-Z0-9_]{0,79}$/.test(eventType))) {
    throw new HttpError(400, "Event type must contain uppercase letters, digits, or underscores");
  }
  const conditions = [];
  const params = [];
  if (from) { conditions.push("a.created_at >= ?"); params.push(from + "T00:00:00.000Z"); }
  if (to) { conditions.push("a.created_at <= ?"); params.push(to + "T23:59:59.999Z"); }
  if (workspaceId !== null) { conditions.push("a.workspace_id = ?"); params.push(workspaceId); }
  if (eventType) { conditions.push("a.event_type = ?"); params.push(eventType); }
  const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const total = db.prepare("SELECT COUNT(*) AS count FROM platform_activity a" + where).get(...params).count;
  const items = db.prepare(
    "SELECT a.id, a.event_type, a.workspace_id, a.workspace_slug, t.name AS workspace_name, " +
    "a.performed_by, a.performed_by_role, a.description, a.metadata_json, a.created_at " +
    "FROM platform_activity a LEFT JOIN tenants t ON t.id = a.workspace_id" + where +
    " ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?"
  ).all(...params, pageSize, (page - 1) * pageSize).map(function (item) {
    const metadata = JSON.parse(item.metadata_json);
    return Object.assign(item, { status: metadata.status, feature_code: metadata.feature_code || null });
  });
  res.json({ items: items, total: total, page: page, page_size: pageSize, pages: Math.ceil(total / pageSize) });
}));

function logPlatformAction(actor, tenant, action, occurredAt, feature, subscription) {
  try {
    db.prepare(
      "INSERT INTO platform_audit_log (occurred_at, actor_id, actor_email, actor_role, tenant_id, tenant_name, tenant_slug, action, " +
      "feature_code, previous_override, new_override, previous_enabled, new_enabled, subscription_id, subscription_before, subscription_after) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(occurredAt, actor.id, actor.email, actor.role, tenant.id, tenant.name, tenant.slug, action,
      feature ? feature.code : null, feature ? feature.previousOverride : null, feature ? feature.newOverride : null,
      feature ? feature.previousEnabled : null, feature ? feature.newEnabled : null,
      subscription ? subscription.id : null, subscription && subscription.before ? JSON.stringify(subscription.before) : null,
      subscription ? JSON.stringify(subscription.after) : null);
  } catch (error) {
    throw new Error("Unable to record platform audit event", { cause: error });
  }
}

function subscriptionById(id) {
  return db.prepare(
    "SELECT s.id, s.workspace_id, t.name AS workspace_name, t.slug AS workspace_slug, " +
    "s.plan_id, p.code AS plan_code, p.name AS plan_name, s.status, s.start_date, s.renewal_date, s.created_at, s.updated_at " +
    "FROM subscriptions s JOIN tenants t ON t.id = s.workspace_id JOIN plans p ON p.id = s.plan_id WHERE s.id = ?"
  ).get(id);
}

function subscriptionSnapshot(subscription) {
  return { plan_id: subscription.plan_id, plan_code: subscription.plan_code, status: subscription.status,
    start_date: subscription.start_date, renewal_date: subscription.renewal_date };
}

function createSubscription(tenant, actor, timestamp) {
  if (!db.inTransaction || !actor || ["superadmin", "system"].indexOf(actor.role) < 0 || actor.tenant_id !== null) {
    throw new Error("Subscription creation requires a platform transaction");
  }
  const plan = db.prepare("SELECT id FROM plans WHERE code = 'PROFESSIONAL' AND is_active = 1").get();
  if (!plan) throw new Error("The active Professional plan is required to create subscriptions");
  const result = db.prepare(
    "INSERT INTO subscriptions (workspace_id, plan_id, status, start_date, renewal_date, created_at, updated_at) VALUES (?, ?, 'active', ?, NULL, ?, ?)"
  ).run(tenant.id, plan.id, timestamp.slice(0, 10), timestamp, timestamp);
  const subscription = subscriptionById(Number(result.lastInsertRowid));
  logPlatformAction(actor, tenant, "subscription_created", timestamp, null,
    { id: subscription.id, before: null, after: subscriptionSnapshot(subscription) });
  publishPlatformActivity("SUBSCRIPTION_CREATED", actor, tenant, timestamp,
    { plan_code: subscription.plan_code, subscription_status: subscription.status });
  return subscription;
}

db.transaction(function () {
  const missing = db.prepare(
    "SELECT t.id, t.name, t.slug FROM tenants t LEFT JOIN subscriptions s ON s.workspace_id = t.id WHERE s.id IS NULL ORDER BY t.id"
  ).all();
  const actor = { id: null, email: "System", role: "system", tenant_id: null };
  missing.forEach(function (tenant) { createSubscription(tenant, actor, now()); });
})();

function updateSubscription(id, actor, body) {
  if (!actor || actor.role !== "superadmin" || actor.tenant_id !== null) throw new Error("Subscription updates require a Superadmin");
  const fields = ["plan_id", "status", "start_date", "renewal_date"];
  const keys = Object.keys(body);
  if (!keys.length || keys.some(function (key) { return fields.indexOf(key) < 0; })) throw new HttpError(400, "Provide valid subscription fields");
  return db.transaction(function () {
    const current = subscriptionById(id);
    if (!current) throw new HttpError(404, "Subscription not found");
    const planId = Object.prototype.hasOwnProperty.call(body, "plan_id") ? body.plan_id : current.plan_id;
    if (!Number.isSafeInteger(planId) || planId < 1) throw new HttpError(400, "Plan must be a valid ID");
    const plan = db.prepare("SELECT id, code FROM plans WHERE id = ? AND is_active = 1").get(planId);
    if (!plan || !PLAN_CATALOG.some(function (item) { return item.code === plan.code; })) throw new HttpError(400, "Plan must be an active registered plan");
    const status = Object.prototype.hasOwnProperty.call(body, "status") ? body.status : current.status;
    if (SUBSCRIPTION_STATUSES.indexOf(status) < 0) throw new HttpError(400, "Invalid subscription status");
    const startDate = Object.prototype.hasOwnProperty.call(body, "start_date") ? dateOrNull(body.start_date) : current.start_date;
    const renewalDate = Object.prototype.hasOwnProperty.call(body, "renewal_date") && body.renewal_date !== null
      ? dateOrNull(body.renewal_date) : Object.prototype.hasOwnProperty.call(body, "renewal_date") ? null : current.renewal_date;
    if (!startDate) throw new HttpError(400, "Start date is required");
    if (renewalDate && renewalDate < startDate) throw new HttpError(400, "Renewal date must not precede start date");
    if (planId === current.plan_id && status === current.status && startDate === current.start_date && renewalDate === current.renewal_date) {
      return { updated: false, subscription: current };
    }
    const timestamp = now();
    db.prepare("UPDATE subscriptions SET plan_id = ?, status = ?, start_date = ?, renewal_date = ?, updated_at = ? WHERE id = ?")
      .run(planId, status, startDate, renewalDate, timestamp, id);
    const updated = subscriptionById(id);
    const tenant = { id: current.workspace_id, name: current.workspace_name, slug: current.workspace_slug };
    logPlatformAction(actor, tenant, "subscription_changed", timestamp, null,
      { id: id, before: subscriptionSnapshot(current), after: subscriptionSnapshot(updated) });
    const metadata = { plan_code: updated.plan_code, subscription_status: updated.status };
    publishPlatformActivity("SUBSCRIPTION_CHANGED", actor, tenant, timestamp, metadata);
    if (current.renewal_date && renewalDate && renewalDate > current.renewal_date) {
      publishPlatformActivity("SUBSCRIPTION_RENEWED", actor, tenant, timestamp, metadata);
    }
    if (status === "suspended" && current.status !== "suspended") {
      publishPlatformActivity("SUBSCRIPTION_SUSPENDED", actor, tenant, timestamp, metadata);
    }
    return { updated: true, subscription: updated };
  })();
}

app.get("/api/superadmin/plans", auth, superadminOnly, h(function (req, res) {
  res.json(db.prepare("SELECT id, code, name, description, is_active, created_at FROM plans ORDER BY id").all()
    .map(function (plan) { plan.is_active = Boolean(plan.is_active); return plan; }));
}));

app.get("/api/superadmin/subscriptions", auth, superadminOnly, h(function (req, res) {
  const page = positiveInt(req.query.page, 1, "Page", Math.floor(Number.MAX_SAFE_INTEGER / 100));
  const pageSize = positiveInt(req.query.page_size, 25, "Page size", 100);
  const today = now().slice(0, 10);
  const end = new Date(Date.parse(today + "T00:00:00.000Z") + 30 * 86400000).toISOString().slice(0, 10);
  const summary = db.prepare(
    "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'trial'), 0) AS trial, COALESCE(SUM(status = 'active'), 0) AS active, " +
    "COALESCE(SUM(status = 'suspended'), 0) AS suspended, COALESCE(SUM(status = 'expired'), 0) AS expired, " +
    "COALESCE(SUM(renewal_date >= ? AND renewal_date <= ?), 0) AS upcoming_renewals FROM subscriptions"
  ).get(today, end);
  const items = db.prepare(
    "SELECT s.id, s.workspace_id, t.name AS workspace_name, t.slug AS workspace_slug, s.plan_id, p.code AS plan_code, " +
    "p.name AS plan_name, s.status, s.start_date, s.renewal_date, s.created_at, s.updated_at " +
    "FROM subscriptions s JOIN tenants t ON t.id = s.workspace_id JOIN plans p ON p.id = s.plan_id ORDER BY s.id LIMIT ? OFFSET ?"
  ).all(pageSize, (page - 1) * pageSize);
  res.json({ items: items, total: summary.total, page: page, page_size: pageSize, pages: Math.ceil(summary.total / pageSize),
    summary: summary, renewal_window: { from: today, to: end } });
}));

app.get("/api/superadmin/subscriptions/:id", auth, superadminOnly, h(function (req, res) {
  const subscription = subscriptionById(idParam(req));
  if (!subscription) throw new HttpError(404, "Subscription not found");
  const page = positiveInt(req.query.history_page, 1, "History page", Math.floor(Number.MAX_SAFE_INTEGER / 100));
  const pageSize = positiveInt(req.query.history_page_size, 10, "History page size", 100);
  const total = db.prepare("SELECT COUNT(*) AS count FROM platform_audit_log WHERE subscription_id = ?").get(subscription.id).count;
  const items = db.prepare(
    "SELECT id, occurred_at, actor_id, actor_email, actor_role, action, subscription_before, subscription_after " +
    "FROM platform_audit_log WHERE subscription_id = ? ORDER BY id DESC LIMIT ? OFFSET ?"
  ).all(subscription.id, pageSize, (page - 1) * pageSize).map(function (item) {
    item.before = item.subscription_before === null ? null : JSON.parse(item.subscription_before);
    item.after = JSON.parse(item.subscription_after);
    delete item.subscription_before; delete item.subscription_after;
    return item;
  });
  res.json({ subscription: subscription, history: { items: items, total: total, page: page, page_size: pageSize, pages: Math.ceil(total / pageSize) } });
}));

app.patch("/api/superadmin/subscriptions/:id", auth, superadminOnly, h(function (req, res) {
  res.json(updateSubscription(idParam(req), req.user, bodyObject(req)));
}));

function workspaceForFeatureManagement(id) {
  const tenant = db.prepare("SELECT id, name, slug, status FROM tenants WHERE id = ?").get(id);
  if (!tenant) throw new HttpError(404, "Workspace not found");
  return tenant;
}

function listTenantFeatures(tenant, page, pageSize) {
  const features = db.prepare(
    "SELECT f.id, f.code, f.name, f.description, f.category, f.default_enabled, " +
    "tf.enabled AS override_enabled, COALESCE(tf.enabled, f.default_enabled) AS enabled, " +
    "tf.enabled_by, tf.enabled_at FROM feature_flags f " +
    "LEFT JOIN tenant_features tf ON tf.feature_flag_id = f.id AND tf.workspace_id = ? ORDER BY f.name, f.id"
  ).all(tenant.id).map(function (item) {
    item.default_enabled = Boolean(item.default_enabled);
    item.enabled = Boolean(item.enabled);
    item.override_enabled = item.override_enabled === null ? null : Boolean(item.override_enabled);
    item.source = item.override_enabled === null ? "default" : "override";
    return item;
  });
  const total = db.prepare("SELECT COUNT(*) AS count FROM platform_audit_log WHERE tenant_id = ? AND feature_code IS NOT NULL").get(tenant.id).count;
  const items = db.prepare(
    "SELECT id, occurred_at, actor_id, actor_email, action, feature_code, previous_override, new_override, previous_enabled, new_enabled " +
    "FROM platform_audit_log WHERE tenant_id = ? AND feature_code IS NOT NULL ORDER BY id DESC LIMIT ? OFFSET ?"
  ).all(tenant.id, pageSize, (page - 1) * pageSize);
  return { workspace: tenant, features: features, history: { items: items, total: total, page: page, page_size: pageSize, pages: Math.ceil(total / pageSize) } };
}

function overrideLabel(value) {
  return value === null ? "default" : value ? "enabled" : "disabled";
}

function updateTenantFeatures(tenant, actor, changes) {
  if (!actor || actor.role !== "superadmin" || actor.tenant_id !== null) {
    throw new Error("Feature updates require a Superadmin");
  }
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 100) {
    throw new HttpError(400, "Provide between 1 and 100 feature changes");
  }
  const seen = new Set();
  const prepared = changes.map(function (change) {
    if (!change || typeof change !== "object" || Array.isArray(change) ||
        typeof change.code !== "string" || !Object.prototype.hasOwnProperty.call(change, "enabled") ||
        (change.enabled !== null && typeof change.enabled !== "boolean")) {
      throw new HttpError(400, "Each change requires a feature code and boolean or null enabled value");
    }
    if (seen.has(change.code)) throw new HttpError(400, "Feature codes must be unique in a bulk update");
    seen.add(change.code);
    if (!FEATURE_CATALOG.some(function (feature) { return feature.code === change.code; })) {
      throw new HttpError(400, "Unknown feature code");
    }
    const feature = db.prepare("SELECT id, code, default_enabled FROM feature_flags WHERE code = ?").get(change.code);
    if (!feature) throw new Error("Registered feature flag is missing: " + change.code);
    return { feature: feature, enabled: change.enabled === null ? null : Number(change.enabled) };
  });
  return db.transaction(function () {
    let updated = 0;
    prepared.forEach(function (change) {
      const current = db.prepare("SELECT enabled FROM tenant_features WHERE workspace_id = ? AND feature_flag_id = ?").get(tenant.id, change.feature.id);
      const previousOverride = current ? current.enabled : null;
      if (previousOverride === change.enabled) return;
      const previousEnabled = previousOverride === null ? change.feature.default_enabled : previousOverride;
      const newEnabled = change.enabled === null ? change.feature.default_enabled : change.enabled;
      const timestamp = now();
      if (change.enabled === null) {
        db.prepare("DELETE FROM tenant_features WHERE workspace_id = ? AND feature_flag_id = ?").run(tenant.id, change.feature.id);
      } else {
        db.prepare(
          "INSERT INTO tenant_features (workspace_id, feature_flag_id, enabled, enabled_by, enabled_at) VALUES (?, ?, ?, ?, ?) " +
          "ON CONFLICT(workspace_id, feature_flag_id) DO UPDATE SET enabled = excluded.enabled, enabled_by = excluded.enabled_by, enabled_at = excluded.enabled_at"
        ).run(tenant.id, change.feature.id, change.enabled, actor.id, timestamp);
      }
      logPlatformAction(actor, tenant, newEnabled ? "feature_enabled" : "feature_disabled", timestamp, {
        code: change.feature.code, previousOverride: previousOverride, newOverride: change.enabled,
        previousEnabled: previousEnabled, newEnabled: newEnabled
      });
      publishPlatformActivity(newEnabled ? "FEATURE_ENABLED" : "FEATURE_DISABLED", actor, tenant, timestamp, {
        feature_code: change.feature.code, previous_override: overrideLabel(previousOverride), new_override: overrideLabel(change.enabled)
      });
      updated++;
    });
    return updated;
  })();
}

app.get("/api/superadmin/features", auth, superadminOnly, h(function (req, res) {
  const rows = db.prepare(
    "SELECT f.id, f.code, f.name, f.description, f.category, f.default_enabled, f.created_at, " +
    "(SELECT COUNT(*) FROM tenants t LEFT JOIN tenant_features tf ON tf.workspace_id = t.id AND tf.feature_flag_id = f.id " +
    "WHERE COALESCE(tf.enabled, f.default_enabled) = 1) AS enabled_tenants, " +
    "(SELECT COUNT(*) FROM tenants t LEFT JOIN tenant_features tf ON tf.workspace_id = t.id AND tf.feature_flag_id = f.id " +
    "WHERE COALESCE(tf.enabled, f.default_enabled) = 0) AS disabled_tenants FROM feature_flags f ORDER BY f.name, f.id"
  ).all().map(function (item) { item.default_enabled = Boolean(item.default_enabled); return item; });
  res.json(rows);
}));

app.get("/api/superadmin/tenants/:id/features", auth, superadminOnly, h(function (req, res) {
  const tenant = workspaceForFeatureManagement(idParam(req));
  const page = positiveInt(req.query.history_page, 1, "History page", Math.floor(Number.MAX_SAFE_INTEGER / 100));
  const pageSize = positiveInt(req.query.history_page_size, 10, "History page size", 100);
  res.json(listTenantFeatures(tenant, page, pageSize));
}));

app.patch("/api/superadmin/tenants/:id/features", auth, superadminOnly, h(function (req, res) {
  const tenant = workspaceForFeatureManagement(idParam(req));
  const updated = updateTenantFeatures(tenant, req.user, bodyObject(req).features);
  res.json({ updated: updated });
}));

app.post("/api/superadmin/tenants", auth, superadminOnly, h(function (req, res) {
  const body = bodyObject(req);
  const name = str(body.name, 120);
  const slug = str(body.slug, 40).toLowerCase();
  const adminName = str(body.admin_name, 100);
  const adminEmail = str(body.admin_email, 200).toLowerCase();
  const requestId = body.subscription_request_id;
  if (requestId !== undefined && (!Number.isInteger(requestId) || requestId <= 0)) throw new HttpError(400, "Invalid subscription request");
  if (!name || !adminName) throw new HttpError(400, "Workspace and tenant admin names are required");
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(slug) || ["default", "www", "app", "api", "admin"].indexOf(slug) >= 0) {
    throw new HttpError(400, "Use a 3–40 character lowercase workspace slug with letters, numbers, or hyphens");
  }
  if (!/^[^@\s]+@[^@\s]+$/.test(adminEmail)) throw new HttpError(400, "Enter a valid tenant admin email");
  const temporaryPassword = crypto.randomBytes(24).toString("hex");
  const created = db.transaction(function () {
    const timestamp = now();
    const request = requestId === undefined ? null : db.prepare("SELECT * FROM subscription_requests WHERE id = ? AND status = 'pending'").get(requestId);
    if (requestId !== undefined && !request) throw new HttpError(409, "Request is no longer pending");
    if (request && request.email !== adminEmail) throw new HttpError(400, "Tenant admin email must match the request");
    if (request && !db.prepare("SELECT 1 FROM plans WHERE id = ? AND is_active = 1").get(request.plan_id)) {
      throw new HttpError(409, "The requested plan is no longer available");
    }
    const tenantInfo = db.prepare(
      "INSERT INTO tenants (slug, name, status, created_at) VALUES (?, ?, 'active', ?)"
    ).run(slug, name, timestamp);
    const tenantId = Number(tenantInfo.lastInsertRowid);
    db.prepare(
      "INSERT INTO users (name, email, password_hash, role, active, created_at, tenant_id, must_change_password) " +
      "VALUES (?, ?, ?, 'admin', 1, ?, ?, 1)"
    ).run(adminName, adminEmail, bcrypt.hashSync(temporaryPassword, 12), timestamp, tenantId);
    const tenant = db.prepare("SELECT id, slug, name, status, created_at FROM tenants WHERE id = ?").get(tenantId);
    logPlatformAction(req.user, tenant, "tenant_created", timestamp);
    publishPlatformActivity("WORKSPACE_CREATED", req.user, tenant, timestamp);
    publishPlatformActivity("TENANT_ADMIN_CREATED", req.user, tenant, timestamp);
    const subscription = createSubscription(tenant, req.user, timestamp);
    if (request) {
      if (subscription.plan_id !== request.plan_id) updateSubscription(subscription.id, req.user, { plan_id: request.plan_id });
      db.prepare("UPDATE subscription_requests SET status = 'approved', reviewed_at = ?, reviewed_by = ?, workspace_id = ? WHERE id = ?")
        .run(timestamp, req.user.id, tenantId, request.id);
    }
    db.prepare("INSERT INTO tenant_onboarding (tenant_id, status, started_at) VALUES (?, 'started', ?)").run(tenantId, timestamp);
    return tenant;
  })();
  res.status(201).json({ tenant: created, admin_email: adminEmail, temporary_password: temporaryPassword });
}));

app.patch("/api/superadmin/tenants/:id", auth, superadminOnly, h(function (req, res) {
  const id = idParam(req);
  const body = bodyObject(req);
  if (body.status !== "active" && body.status !== "suspended") {
    throw new HttpError(400, "Status must be active or suspended");
  }
  const tenant = db.transaction(function () {
    const current = db.prepare("SELECT id, slug, name, status, created_at FROM tenants WHERE id = ?").get(id);
    if (!current) throw new HttpError(404, "Workspace not found");
    if (current.status !== body.status) {
      db.prepare("UPDATE tenants SET status = ? WHERE id = ?").run(body.status, id);
      const timestamp = now();
      logPlatformAction(req.user, current, body.status === "suspended" ? "tenant_suspended" : "tenant_reactivated", timestamp);
      publishPlatformActivity(body.status === "suspended" ? "WORKSPACE_SUSPENDED" : "WORKSPACE_REACTIVATED", req.user, current, timestamp);
      current.status = body.status;
    }
    return current;
  })();
  res.json(tenant);
}));

app.post("/api/password", auth, h(function (req, res) {
  const b = bodyObject(req);
  const cur = String(b.current || "");
  const next = String(b.next || "");
  if (!bcrypt.compareSync(cur, req.user.password_hash)) throw new HttpError(400, "Your current password is wrong");
  if (next.length < 10) throw new HttpError(400, "Use at least 10 characters");
  db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(bcrypt.hashSync(next, 12), req.user.id);
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").run(req.user.id, req.tokenHash);
  res.json({ ok: true });
}));

// ---------- Workspace profile ----------
app.get("/api/company", auth, adminOnly, h(function (req, res) {
  const company = db.prepare("SELECT name, website, industry, country, timezone, currency, logo_type FROM tenants WHERE id = ?")
    .get(req.user.tenant_id);
  res.json({ name: company.name, website: company.website, industry: company.industry, country: company.country,
    timezone: company.timezone, currency: company.currency, has_logo: Boolean(company.logo_type) });
}));

app.get("/api/company/logo", auth, h(function (req, res) {
  const company = db.prepare("SELECT logo, logo_type FROM tenants WHERE id = ?").get(req.user.tenant_id);
  if (!company || !company.logo || !company.logo_type) throw new HttpError(404, "Company logo not found");
  res.type(company.logo_type).send(company.logo);
}));

app.patch("/api/company", auth, adminOnly, h(function (req, res) {
  const body = bodyObject(req);
  const current = db.prepare("SELECT name, website, industry, country, timezone, currency, logo, logo_type FROM tenants WHERE id = ?")
    .get(req.user.tenant_id);
  const allowed = ["name", "website", "industry", "country", "timezone", "currency", "logo"];
  if (!Object.keys(body).length || Object.keys(body).some(function (key) { return !allowed.includes(key); })) {
    throw new HttpError(400, "Provide valid company profile fields");
  }
  const name = body.name === undefined ? current.name : str(body.name, 120);
  const website = body.website === undefined ? current.website : str(body.website, 300);
  const industry = body.industry === undefined ? current.industry : str(body.industry, 200);
  const country = body.country === undefined ? current.country : str(body.country, 100);
  const timezone = body.timezone === undefined ? current.timezone : str(body.timezone, 100);
  const currency = body.currency === undefined ? current.currency : str(body.currency, 100).toUpperCase();
  if (!name) throw new HttpError(400, "Company name is required");
  if (website) {
    let url;
    try { url = new URL(website); } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new HttpError(400, "Website must be a valid HTTPS URL");
    }
    if (url.protocol !== "https:" || url.username || url.password) throw new HttpError(400, "Website must be a valid HTTPS URL");
  }
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new HttpError(400, "Select a valid IANA timezone");
  }
  if (currency && (!/^[A-Z]{3}$/.test(currency) || !Intl.supportedValuesOf("currency").includes(currency))) {
    throw new HttpError(400, "Select a valid ISO currency code");
  }
  let logo = current.logo;
  let logoType = current.logo_type;
  if (body.logo === null) { logo = null; logoType = null; }
  else if (body.logo !== undefined) {
    if (typeof body.logo !== "string" || body.logo.length > 140000) throw new HttpError(400, "Logo must be a PNG or JPEG under 100 KB");
    const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.logo);
    if (!match) throw new HttpError(400, "Logo must be a PNG or JPEG under 100 KB");
    logo = Buffer.from(match[2], "base64");
    const png = logo.length >= 45 && logo.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
      logo.toString("ascii", 12, 16) === "IHDR" && logo.toString("ascii", logo.length - 8, logo.length - 4) === "IEND";
    const jpeg = logo.length >= 4 && logo.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) &&
      logo.subarray(logo.length - 2).equals(Buffer.from("ffd9", "hex"));
    if (logo.length > 100 * 1024 || logo.toString("base64") !== match[2] || (match[1] === "image/png" ? !png : !jpeg)) {
      throw new HttpError(400, "Logo must be a PNG or JPEG under 100 KB");
    }
    logoType = match[1];
  }
  db.prepare("UPDATE tenants SET name = ?, website = ?, industry = ?, country = ?, timezone = ?, currency = ?, logo = ?, logo_type = ? WHERE id = ?")
    .run(name, website, industry, country, timezone, currency, logo, logoType, req.user.tenant_id);
  res.json({ name: name, website: website, industry: industry, country: country, timezone: timezone,
    currency: currency, has_logo: Boolean(logoType) });
}));

function onboardingSummary(tenantId) {
  const tenant = db.prepare("SELECT name, industry, country, timezone, currency FROM tenants WHERE id = ?").get(tenantId);
  const onboarding = db.prepare("SELECT * FROM tenant_onboarding WHERE tenant_id = ?").get(tenantId);
  const subscription = db.prepare("SELECT p.name FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.workspace_id = ?").get(tenantId);
  const products = db.prepare("SELECT COUNT(*) AS count FROM products WHERE tenant_id = ? AND active = 1").get(tenantId).count;
  const team = db.prepare("SELECT COUNT(*) AS count FROM users WHERE tenant_id = ? AND active = 1").get(tenantId).count;
  const invitations = db.prepare("SELECT COUNT(*) AS count FROM user_invitations WHERE tenant_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?")
    .get(tenantId, now()).count;
  const prospects = db.prepare("SELECT COUNT(*) AS count FROM customer_records WHERE tenant_id = ? AND record_type = 'Suspect' AND active = 1").get(tenantId).count;
  const territories = db.prepare("SELECT COUNT(*) AS count FROM territories WHERE tenant_id = ? AND active = 1").get(tenantId).count;
  const year = Number(now().slice(0, 4));
  const target = Boolean(db.prepare("SELECT 1 FROM annual_targets WHERE tenant_id = ? AND year = ?").get(tenantId, year));
  const steps = [
    { key: "company", label: "Company profile", complete: Boolean(tenant.name && tenant.industry && tenant.country && tenant.timezone && tenant.currency) },
    { key: "products", label: "Active product", complete: products > 0 },
    { key: "team", label: "Team member or pending invitation", complete: team > 1 || invitations > 0 },
    { key: "prospects", label: "Imported prospect", complete: prospects > 0 },
    { key: "pipeline", label: "Confirm default pipeline", complete: Boolean(onboarding && onboarding.pipeline_confirmed) },
    { key: "territories", label: "Active territory", complete: territories > 0, required: TERRITORY_MANAGEMENT_ENABLED },
    { key: "target", label: "Annual target for " + year, complete: target }
  ];
  const required = steps.filter(function (step) { return step.required !== false; });
  const percent = Math.round(required.filter(function (step) { return step.complete; }).length / required.length * 100);
  return { workspace_name: tenant.name, plan: subscription ? subscription.name : null,
    status: onboarding ? onboarding.status : "not_started", started_at: onboarding ? onboarding.started_at : null,
    completed_at: onboarding ? onboarding.completed_at : null, steps: steps, progress_percent: percent, setup_score: percent,
    report: onboarding && onboarding.report_json ? JSON.parse(onboarding.report_json) : null };
}

app.get("/api/onboarding", auth, adminOnly, h(function (req, res) {
  res.json(onboardingSummary(req.user.tenant_id));
}));

app.post("/api/onboarding/start", auth, adminOnly, h(function (req, res) {
  db.prepare("INSERT OR IGNORE INTO tenant_onboarding (tenant_id, status, started_at) VALUES (?, 'started', ?)")
    .run(req.user.tenant_id, now());
  res.json(onboardingSummary(req.user.tenant_id));
}));

app.patch("/api/onboarding", auth, adminOnly, h(function (req, res) {
  const body = bodyObject(req);
  if (Object.keys(body).some(function (key) { return key !== "pipeline_confirmed"; }) ||
      (body.pipeline_confirmed !== undefined && body.pipeline_confirmed !== true)) {
    throw new HttpError(400, "Invalid onboarding update");
  }
  const current = db.prepare("SELECT status FROM tenant_onboarding WHERE tenant_id = ?").get(req.user.tenant_id);
  if (!current) throw new HttpError(409, "Start onboarding first");
  if (current.status === "completed") throw new HttpError(409, "Onboarding is already completed");
  db.prepare("UPDATE tenant_onboarding SET status = 'in_progress', pipeline_confirmed = CASE WHEN ? THEN 1 ELSE pipeline_confirmed END WHERE tenant_id = ?")
    .run(body.pipeline_confirmed === true ? 1 : 0, req.user.tenant_id);
  res.json(onboardingSummary(req.user.tenant_id));
}));

app.post("/api/onboarding/complete", auth, adminOnly, h(function (req, res) {
  const summary = db.transaction(function () {
    const current = onboardingSummary(req.user.tenant_id);
    if (current.status === "not_started") throw new HttpError(409, "Start onboarding first");
    if (current.status === "completed") return current;
    if (current.progress_percent !== 100) throw new HttpError(409, "Complete all required readiness items first", { steps: current.steps });
    const completedAt = now();
    const report = { workspace_name: current.workspace_name, plan: current.plan, started_at: current.started_at,
      completed_at: completedAt, setup_score: current.setup_score, steps: current.steps };
    db.prepare("UPDATE tenant_onboarding SET status = 'completed', completed_at = ?, report_json = ? WHERE tenant_id = ?")
      .run(completedAt, JSON.stringify(report), req.user.tenant_id);
    return onboardingSummary(req.user.tenant_id);
  })();
  res.json(summary);
}));

// ---------- Users and teams ----------
app.get("/api/users", auth, adminOnly, h(function (req, res) {
  res.json(db.prepare(
    "SELECT u.id, u.name, u.email, u.role, u.active, u.created_at, u.manager_id, m.name AS manager_name, " +
    "u.territory_id, t.name AS territory_name, u.target_weight, u.team_target_weight " +
    "FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.tenant_id = u.tenant_id " +
    "LEFT JOIN territories t ON t.id = u.territory_id AND t.tenant_id = u.tenant_id " +
    "WHERE u.tenant_id = ? AND u.role <> 'superadmin' ORDER BY u.name"
  ).all(req.user.tenant_id));
}));

app.get("/api/team", auth, h(function (req, res) {
  let whereSql = "";
  let params = [req.user.tenant_id];
  if (req.user.role === "manager") {
    whereSql = " AND (u.id = ? OR u.manager_id = ?)";
    params.push(req.user.id, req.user.id);
  } else if (req.user.role === "sales") {
    whereSql = " AND u.id = ?";
    params.push(req.user.id);
  }
  res.json(db.prepare(
    "SELECT u.id, u.name, u.email, u.role, u.active, u.manager_id, m.name AS manager_name, " +
    "u.territory_id, t.name AS territory_name, u.target_weight, u.team_target_weight, m.team_target_weight AS manager_team_weight, " +
    "(SELECT COUNT(*) FROM leads l WHERE l.owner_id = u.id AND l.tenant_id = u.tenant_id) AS lead_count " +
    "FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.tenant_id = u.tenant_id " +
    "LEFT JOIN territories t ON t.id = u.territory_id AND t.tenant_id = u.tenant_id " +
    "WHERE u.tenant_id = ? AND u.role <> 'superadmin'" + whereSql + " ORDER BY u.name"
  ).all(...params));
}));

app.post("/api/users", auth, adminOnly, h(function (req, res) {
  const b = bodyObject(req);
  const name = str(b.name, 100);
  const email = str(b.email, 200).toLowerCase();
  const role = b.role === undefined ? "sales" : b.role;
  const password = String(b.password || "");
  if (!name) throw new HttpError(400, "Name is required");
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new HttpError(400, "Enter a valid email");
  if (!["admin", "manager", "sales", "viewer"].includes(role)) throw new HttpError(400, "Role must be admin, manager, sales, or viewer");
  if (password.length < 10) throw new HttpError(400, "Password needs at least 10 characters");
  const managerId = managerIdFor(role, b.manager_id, undefined, req.user.tenant_id);
  const territoryId = territoryIdFor(role, b.territory_id, undefined, req.user.tenant_id);
  const targetWeight = targetWeightFor(b.target_weight === undefined ? 1 : b.target_weight);
  const teamTargetWeight = targetWeightFor(b.team_target_weight === undefined ? 1 : b.team_target_weight);
  const info = db.transaction(function () {
    const timestamp = now();
    const result = db.prepare("INSERT INTO users (name, email, password_hash, role, active, created_at, tenant_id, manager_id, territory_id, target_weight, team_target_weight) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)")
      .run(name, email, bcrypt.hashSync(password, 12), role, timestamp, req.user.tenant_id, managerId, territoryId, targetWeight, teamTargetWeight);
    if (role === "admin") {
      publishPlatformActivity("TENANT_ADMIN_CREATED", req.user, { id: req.user.tenant_id, slug: req.user.tenant_slug }, timestamp);
    }
    return result;
  })();
  res.status(201).json(db.prepare(
    "SELECT u.id, u.name, u.email, u.role, u.active, u.created_at, u.manager_id, m.name AS manager_name, " +
    "u.territory_id, t.name AS territory_name, u.target_weight, u.team_target_weight " +
    "FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.tenant_id = u.tenant_id " +
    "LEFT JOIN territories t ON t.id = u.territory_id AND t.tenant_id = u.tenant_id WHERE u.id = ? AND u.tenant_id = ?"
  ).get(info.lastInsertRowid, req.user.tenant_id));
}));

app.post("/api/invitations", auth, adminOnly, invitationLimiter, async function (req, res, next) {
  try {
    const body = bodyObject(req);
    const name = str(body.name, 100);
    const email = str(body.email, 200).toLowerCase();
    const role = body.role;
    if (!name || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new HttpError(400, "A name and valid email are required");
    if (!["admin", "manager", "sales", "viewer"].includes(role)) throw new HttpError(400, "Select a valid role");
    const managerId = managerIdFor(role, body.manager_id, undefined, req.user.tenant_id);
    const token = crypto.randomBytes(32).toString("hex");
    const createdAt = now();
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    db.transaction(function () {
      if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw new HttpError(409, "That email is already in use");
      db.prepare("UPDATE user_invitations SET revoked_at = ? WHERE tenant_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL")
        .run(createdAt, req.user.tenant_id, email);
      db.prepare("INSERT INTO user_invitations (tenant_id, token_hash, name, email, role, manager_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(req.user.tenant_id, sha(token), name, email, role, managerId, req.user.id, createdAt, expiresAt);
    })();
    const origin = process.env.NODE_ENV === "production" || COOKIE_SECURE ? "https://app.leadox.cloud" : "http://127.0.0.1:" + PORT;
    const link = origin + "/#invite=" + token;
    let delivery = "not_configured";
    if (smtpTransport) {
      try {
        const result = await smtpTransport.sendMail({
          from: smtpFrom, to: email, subject: "Your LeadOx invitation",
          text: "You have been invited to a LeadOx workspace. Open this one-time link within 48 hours:\n\n" + link
        });
        delivery = result.accepted && result.accepted.length ? "sent" : "failed";
      } catch (error) {
        console.error("[invitations] Email delivery failed");
        delivery = "failed";
      }
    }
    res.status(201).json({ link: link, expires_at: expiresAt, email_delivery: delivery });
  } catch (error) { next(error); }
});

app.post("/api/invitations/accept", loginLimiter, h(function (req, res) {
  const body = bodyObject(req);
  if (typeof body.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token)) throw new HttpError(400, "Invalid or expired invitation");
  if (typeof body.password !== "string" || body.password.length < 10 || body.password.length > 200) {
    throw new HttpError(400, "Password must contain 10 to 200 characters");
  }
  const tokenHash = sha(body.token);
  const invitation = db.prepare("SELECT * FROM user_invitations WHERE token_hash = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?")
    .get(tokenHash, now());
  if (!invitation) throw new HttpError(400, "Invalid or expired invitation");
  const passwordHash = bcrypt.hashSync(body.password, 12);
  db.transaction(function () {
    const active = db.prepare("SELECT id, slug FROM tenants WHERE id = ? AND status = 'active'").get(invitation.tenant_id);
    if (!active) throw new HttpError(403, "This workspace is suspended or unavailable");
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(invitation.email)) throw new HttpError(409, "That email is already in use");
    const managerId = managerIdFor(invitation.role, invitation.manager_id, undefined, invitation.tenant_id);
    const timestamp = now();
    const result = db.prepare("UPDATE user_invitations SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?")
      .run(timestamp, invitation.id, timestamp);
    if (result.changes !== 1) throw new HttpError(400, "Invalid or expired invitation");
    const user = db.prepare("INSERT INTO users (name, email, password_hash, role, active, created_at, tenant_id, manager_id) VALUES (?, ?, ?, ?, 1, ?, ?, ?)")
      .run(invitation.name, invitation.email, passwordHash, invitation.role, timestamp, invitation.tenant_id, managerId);
    if (invitation.role === "admin") {
      publishPlatformActivity("TENANT_ADMIN_CREATED", { id: Number(user.lastInsertRowid), role: "admin", tenant_id: invitation.tenant_id }, active, timestamp);
    }
  })();
  res.json({ ok: true });
}));

app.patch("/api/users/:id", auth, adminOnly, h(function (req, res) {
  const id = idParam(req);
  const cur = db.prepare("SELECT * FROM users WHERE id = ? AND tenant_id = ? AND role <> 'superadmin'").get(id, req.user.tenant_id);
  if (!cur) throw new HttpError(404, "User not found");
  const b = bodyObject(req);
  const name = b.name !== undefined ? str(b.name, 100) : cur.name;
  const email = b.email !== undefined ? str(b.email, 200).toLowerCase() : cur.email;
  const role = b.role !== undefined ? b.role : cur.role;
  if (!["admin", "manager", "sales", "viewer"].includes(role)) throw new HttpError(400, "Role must be admin, manager, sales, or viewer");
  if (b.active !== undefined && typeof b.active !== "boolean") throw new HttpError(400, "Active must be true or false");
  const active = b.active !== undefined ? (b.active ? 1 : 0) : cur.active;
  if (!name) throw new HttpError(400, "Name is required");
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new HttpError(400, "Enter a valid email");
  if (id === req.user.id && (role !== "admin" || !active)) throw new HttpError(400, "You cannot remove your own admin access");
  if (cur.role === "admin" && cur.active && (role !== "admin" || !active)) {
    const activeAdmins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE tenant_id = ? AND role = 'admin' AND active = 1").get(req.user.tenant_id).count;
    if (activeAdmins <= 1) throw new HttpError(400, "At least one active administrator must remain");
  }
  if (cur.role === "manager" && (role !== "manager" || !active)) {
    const reports = db.prepare("SELECT COUNT(*) AS count FROM users WHERE tenant_id = ? AND manager_id = ?").get(req.user.tenant_id, id).count;
    if (reports) throw new HttpError(400, "Reassign this manager's users before changing their role or status");
  }
  if (role === "viewer" && cur.role !== "viewer" &&
      db.prepare("SELECT 1 FROM leads WHERE tenant_id = ? AND owner_id = ? LIMIT 1").get(req.user.tenant_id, id)) {
    throw new HttpError(400, "Reassign this user's leads before changing them to read-only");
  }
  const managerId = managerIdFor(role, b.manager_id, cur.manager_id, req.user.tenant_id);
  const territoryId = territoryIdFor(role, b.territory_id, cur.territory_id, req.user.tenant_id);
  const targetWeight = b.target_weight === undefined ? cur.target_weight : targetWeightFor(b.target_weight);
  const teamTargetWeight = b.team_target_weight === undefined ? cur.team_target_weight : targetWeightFor(b.team_target_weight);
  let hash = cur.password_hash;
  if (b.password) {
    if (String(b.password).length < 10) throw new HttpError(400, "Password needs at least 10 characters");
    hash = bcrypt.hashSync(String(b.password), 12);
  }
  db.prepare("UPDATE users SET name = ?, email = ?, role = ?, active = ?, password_hash = ?, manager_id = ?, territory_id = ?, target_weight = ?, team_target_weight = ? WHERE id = ? AND tenant_id = ?")
    .run(name, email, role, active, hash, managerId, territoryId, targetWeight, teamTargetWeight, id, req.user.tenant_id);
  if (b.password || !active) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  res.json(db.prepare(
    "SELECT u.id, u.name, u.email, u.role, u.active, u.created_at, u.manager_id, m.name AS manager_name, " +
    "u.territory_id, t.name AS territory_name, u.target_weight, u.team_target_weight " +
    "FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.tenant_id = u.tenant_id " +
    "LEFT JOIN territories t ON t.id = u.territory_id AND t.tenant_id = u.tenant_id WHERE u.id = ? AND u.tenant_id = ?"
  ).get(id, req.user.tenant_id));
}));

// ---------- Suspect and customer registry ----------
app.get("/api/customer-records", auth, h(function (req, res) {
  const conditions = [];
  const params = [req.user.tenant_id];
  conditions.push("c.tenant_id = ?");
  if (req.user.role === "admin" || req.user.role === "viewer") {
    if (req.query.manager_id !== undefined) {
      conditions.push("c.manager_id = ?");
      params.push(customerManagerIdFor(req.user, req.query.manager_id, true));
    }
  } else {
    const managerId = req.user.role === "manager" ? req.user.id : req.user.manager_id;
    if (!managerId) return res.json({ items: [], total: 0, page: 1, page_size: 100, pages: 0 });
    conditions.push("c.manager_id = ?");
    params.push(managerId);
  }
  const q = str(req.query.q, 200);
  if (q) {
    const pattern = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
    conditions.push("(c.company LIKE ? ESCAPE '\\' OR c.contact LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.notes LIKE ? ESCAPE '\\' OR c.city LIKE ? ESCAPE '\\' OR c.industry LIKE ? ESCAPE '\\' OR c.country LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }
  const activeOnly = req.query.active_only === undefined ? true : req.query.active_only === "true";
  if (req.query.active_only !== undefined && req.query.active_only !== "true" && req.query.active_only !== "false") {
    throw new HttpError(400, "active_only must be true or false");
  }
  if (activeOnly) conditions.push("c.active = 1");
  const page = positiveInt(req.query.page, 1, "Page", 1000000);
  const pageSize = positiveInt(req.query.page_size, 100, "Page size", 100);
  let linkedLeadScope = " AND l.tenant_id = c.tenant_id";
  const linkedLeadParams = [];
  if (req.user.role === "sales") {
    linkedLeadScope += " AND l.owner_id = ?";
    linkedLeadParams.push(req.user.id);
  } else if (req.user.role === "manager") {
    linkedLeadScope += " AND (l.owner_id = ? OR l.owner_id IN (SELECT id FROM users WHERE tenant_id = c.tenant_id AND manager_id = ?))";
    linkedLeadParams.push(req.user.id, req.user.id);
  }
  const recommendation = req.query.recommendation;
  if (recommendation !== undefined && !["recent", "value", "unassigned"].includes(recommendation)) throw new HttpError(400, "Invalid recommendation");
  if (recommendation) conditions.push("c.record_type = 'Suspect'");
  if (recommendation === "value") conditions.push("c.estimated_value IS NOT NULL");
  if (recommendation === "unassigned") conditions.push("NOT EXISTS (SELECT 1 FROM users assignee WHERE assignee.id = c.assigned_to " +
    "AND assignee.tenant_id = c.tenant_id AND assignee.manager_id = c.manager_id AND assignee.role = 'sales' AND assignee.active = 1)");
  if (recommendation === "recent") {
    conditions.push("EXISTS (SELECT 1 FROM leads l JOIN activities a ON a.lead_id = l.id AND a.type IN ('call','email','meeting') WHERE l.customer_record_id = c.id" + linkedLeadScope + ")");
    params.push(...linkedLeadParams);
  }
  const whereSql = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const order = recommendation === "recent" ? "last_contact DESC, c.id DESC" :
    recommendation === "value" ? "c.estimated_value DESC, c.id DESC" : "c.active DESC, c.company COLLATE NOCASE, c.id";
  const total = db.prepare("SELECT COUNT(*) AS count FROM customer_records c" + whereSql).get(...params).count;
  const items = db.prepare(
    "SELECT c.id, c.manager_id, c.company, c.contact, c.email, c.phone, c.record_type, c.country, c.region, c.city, " +
    "c.postal_code, c.notes, c.active, c.created_at, c.updated_at, c.industry, c.website, c.estimated_value, c.assigned_to, m.name AS manager_name, " +
    "(SELECT COUNT(*) FROM leads l WHERE l.customer_record_id = c.id" + linkedLeadScope + ") AS linked_leads, " +
    "(SELECT MAX(a.created_at) FROM leads l JOIN activities a ON a.lead_id = l.id AND a.type IN ('call','email','meeting') WHERE l.customer_record_id = c.id" + linkedLeadScope + ") AS last_contact " +
    "FROM customer_records c JOIN users m ON m.id = c.manager_id AND m.tenant_id = c.tenant_id" + whereSql +
    " ORDER BY " + order + " LIMIT ? OFFSET ?"
  ).all(...linkedLeadParams, ...linkedLeadParams, ...params, pageSize, (page - 1) * pageSize);
  res.json({ items: items, total: total, page: page, page_size: pageSize, pages: Math.ceil(total / pageSize) });
}));

app.get("/api/customer-records/template.xlsx", auth, managerOrAdmin, async function (req, res, next) {
  try {
    const managerId = customerManagerIdFor(req.user, req.query.manager_id, true);
    const buffer = await customerWorkbook(managerId, req.user.tenant_id);
    res.set("Content-Type", XLSX_MIME);
    res.set("Content-Disposition", 'attachment; filename="customer-registry-manager-' + managerId + '.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (error) { next(error); }
});

app.post("/api/customer-records/import.xlsx", auth, managerOrAdmin, customerImportLimiter,
  express.raw({ type: XLSX_MIME, limit: "5mb" }),
  async function (req, res, next) {
    try {
      const managerId = customerManagerIdFor(req.user, req.query.manager_id, true);
      if (!Buffer.isBuffer(req.body) || req.body.length < 4) throw new HttpError(400, "Upload an .xlsx workbook");
      validateXlsxArchive(req.body);
      const workbook = new ExcelJS.Workbook();
      try { await workbook.xlsx.load(req.body); }
      catch (error) { throw new HttpError(400, "The uploaded workbook could not be read"); }
      const worksheet = workbook.getWorksheet("Customers");
      if (!worksheet) throw new HttpError(400, "The workbook must contain a Customers worksheet");
      if (worksheet.rowCount > 5001) throw new HttpError(400, "The Customers worksheet cannot exceed 5,000 data rows");

      const headerRow = worksheet.getRow(1);
      const headerIndexes = new Map();
      headerRow.eachCell({ includeEmpty: false }, function (cell, columnNumber) {
        const name = customerImportCell(headerRow, columnNumber, 1).toLocaleLowerCase("en-US");
        if (headerIndexes.has(name)) throw new HttpError(400, "The Customers worksheet contains duplicate column headers");
        headerIndexes.set(name, columnNumber);
      });
      const requiredHeaders = CUSTOMER_HEADERS.slice(0, 12).map(function (header) { return header.toLocaleLowerCase("en-US"); });
      if (requiredHeaders.some(function (header) { return !headerIndexes.has(header); })) {
        throw new HttpError(400, "The Customers worksheet headers do not match the downloaded template");
      }

      const result = { manager_id: managerId, created: 0, updated: 0, skipped: 0, errors: [] };
      const seenIds = new Set();
      const seenIdentities = new Set();
      const insert = db.prepare(
        "INSERT INTO customer_records (tenant_id, manager_id, company, contact, email, phone, record_type, country, region, city, postal_code, notes, active, industry, website, estimated_value, assigned_to, created_at, updated_at, updated_by) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      const update = db.prepare(
        "UPDATE customer_records SET company = ?, contact = ?, email = ?, phone = ?, record_type = ?, country = ?, region = ?, city = ?, postal_code = ?, notes = ?, active = ?, industry = ?, website = ?, estimated_value = ?, assigned_to = ?, updated_at = ?, updated_by = ? " +
        "WHERE id = ? AND manager_id = ? AND tenant_id = ?"
      );
      for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
        const row = worksheet.getRow(rowNumber);
        try {
          const values = {};
          CUSTOMER_HEADERS.forEach(function (header) {
            const column = headerIndexes.get(header.toLocaleLowerCase("en-US"));
            values[header] = column ? customerImportCell(row, column, rowNumber) : "";
          });
          if (CUSTOMER_HEADERS.every(function (header) { return values[header] === ""; })) continue;
          const idText = values["Customer ID"];
          let recordId = null;
          if (idText) {
            recordId = Number(idText);
            if (!Number.isSafeInteger(recordId) || recordId <= 0) throw new Error("Customer ID must be a positive whole number or blank");
            if (seenIds.has(recordId)) throw new Error("Customer ID appears more than once in this workbook");
            seenIds.add(recordId);
          }
          const record = customerFieldsFromRow({
            company: values.Company, contact: values.Contact, email: values.Email, phone: values.Phone,
            record_type: values["Record Type"], country: values.Country, region: values.Region,
            city: values.City, postal_code: values["Postal Code"], notes: values.Notes, active: values.Active
          });
          const identity = customerIdentity(record);
          if (!recordId && seenIdentities.has(identity)) throw new Error("This customer appears more than once in the workbook");
          if (!recordId) seenIdentities.add(identity);
          record.id = recordId;
          const current = existingCustomerRecord(req.user.tenant_id, managerId, record);
          if (recordId && !current) throw new Error("Customer ID was not found in this manager's list");
          const has = function (header) { return headerIndexes.has(header.toLocaleLowerCase("en-US")); };
          const industry = has("Industry") ? str(values.Industry, 200) : (current ? current.industry : "");
          const website = has("Website") ? str(values.Website, 300) : (current ? current.website : "");
          let estimated = current ? current.estimated_value : null;
          if (has("Estimated Value")) {
            estimated = values["Estimated Value"] === "" ? null : Number(values["Estimated Value"]);
            if (estimated !== null && (!Number.isFinite(estimated) || estimated < 0)) throw new Error("Estimated Value must be a non-negative number or blank");
          }
          let assigned = current ? current.assigned_to : null;
          if (has("Assigned Sales User ID")) {
            assigned = values["Assigned Sales User ID"] === "" ? null : Number(values["Assigned Sales User ID"]);
            if (assigned !== null && (!Number.isSafeInteger(assigned) || !db.prepare(
              "SELECT id FROM users WHERE id = ? AND tenant_id = ? AND manager_id = ? AND role = 'sales' AND active = 1"
            ).get(assigned, req.user.tenant_id, managerId))) throw new Error("Assigned Sales User ID must be an active Sales Executive in this manager's team");
          }
          const stamp = now();
          if (current) {
            update.run(record.company, record.contact, record.email, record.phone, record.record_type, record.country,
              record.region, record.city, record.postal_code, record.notes, record.active, industry, website, estimated, assigned, stamp, req.user.id,
              current.id, managerId, req.user.tenant_id);
            result.updated += 1;
          } else {
            insert.run(req.user.tenant_id, managerId, record.company, record.contact, record.email, record.phone, record.record_type, record.country,
              record.region, record.city, record.postal_code, record.notes, record.active, industry, website, estimated, assigned, stamp, stamp, req.user.id);
            result.created += 1;
          }
        } catch (error) {
          result.skipped += 1;
          if (result.errors.length < 100) result.errors.push({ row: rowNumber, message: error.message });
        }
      }
      result.total_rows = result.created + result.updated + result.skipped;
      res.json(result);
    } catch (error) { next(error); }
  });

const PROSPECT_IMPORT_FIELDS = ["company", "contact", "email", "phone", "industry", "website", "country", "region", "city", "postal_code", "notes"];

async function prospectImportSheet(buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(400, "Upload an Excel or CSV file");
  const workbook = new ExcelJS.Workbook();
  let sheet;
  if (contentType === XLSX_MIME) {
    validateXlsxArchive(buffer);
    try { await workbook.xlsx.load(buffer); } catch (error) { throw new HttpError(400, "The uploaded workbook could not be read"); }
    sheet = workbook.getWorksheet("Customers") || workbook.worksheets[0];
  } else if (contentType === "text/csv") {
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new HttpError(400, "CSV must use UTF-8 encoding");
    }
    if ((text.match(/\n/g) || []).length > 5001) throw new HttpError(400, "CSV cannot exceed 5,000 data rows");
    try { sheet = await workbook.csv.read(Readable.from([text]), { map: function (value) { return value; } }); }
    catch (error) { throw new HttpError(400, "The uploaded CSV could not be read"); }
  } else throw new HttpError(400, "Upload an Excel or CSV file");
  if (!sheet || sheet.rowCount < 1) throw new HttpError(400, "The file must contain column headers");
  if (sheet.rowCount > 5001 || sheet.columnCount > 100) throw new HttpError(400, "File exceeds the 5,000-row or 100-column limit");
  const headers = [];
  const names = new Set();
  const header = sheet.getRow(1);
  for (let column = 1; column <= sheet.columnCount; column++) {
    let name;
    try { name = customerImportCell(header, column, 1).replace(/^\uFEFF/, ""); }
    catch (error) {
      if (!/^Row 1: cells must contain plain text or numbers/.test(error.message)) throw error;
      throw new HttpError(400, error.message);
    }
    if (!name) continue;
    if (name.length > 100 || names.has(name.toLocaleLowerCase("en-US"))) throw new HttpError(400, "Column headers must be unique and at most 100 characters");
    names.add(name.toLocaleLowerCase("en-US"));
    headers.push({ name: name, column: column });
  }
  if (!headers.length) throw new HttpError(400, "The file must contain column headers");
  return { sheet: sheet, headers: headers };
}

function prospectImportMapping(raw, headers) {
  let mapping;
  try { mapping = JSON.parse(decodeURIComponent(raw || "")); } catch (error) {
    if (!(error instanceof SyntaxError) && !(error instanceof URIError)) throw error;
    throw new HttpError(400, "Provide valid field mapping");
  }
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping) ||
      Object.keys(mapping).some(function (key) { return !PROSPECT_IMPORT_FIELDS.includes(key); })) {
    throw new HttpError(400, "Provide valid field mapping");
  }
  const columns = {};
  const used = new Set();
  PROSPECT_IMPORT_FIELDS.forEach(function (field) {
    const name = mapping[field];
    if (name === undefined || name === "") return;
    if (typeof name !== "string") throw new HttpError(400, "Invalid mapped column");
    const header = headers.find(function (item) { return item.name === name; });
    if (!header || used.has(header.column)) throw new HttpError(400, "Mapped columns must exist and be unique");
    columns[field] = header.column;
    used.add(header.column);
  });
  if (!columns.company) throw new HttpError(400, "Map the company column");
  return columns;
}

function analyzeProspectImport(parsed, columns, tenantId, managerId) {
  const rows = [];
  const seenCompanies = new Set(), seenEmails = new Set(), seenPhones = new Set();
  const findMatch = db.prepare("SELECT id FROM customer_records WHERE tenant_id = ? AND manager_id = ? AND active = 1 AND " +
    "(company = ? COLLATE NOCASE OR (? <> '' AND email = ? COLLATE NOCASE) OR (? <> '' AND phone_digits(phone) = ?)) LIMIT 1");
  for (let rowNumber = 2; rowNumber <= parsed.sheet.rowCount; rowNumber++) {
    const row = parsed.sheet.getRow(rowNumber);
    const values = {};
    try {
      PROSPECT_IMPORT_FIELDS.forEach(function (field) {
        values[field] = columns[field] ? customerImportCell(row, columns[field], rowNumber) : "";
      });
      if (Object.values(values).every(function (value) { return value === ""; })) continue;
      const record = customerFieldsFromRow(Object.assign({}, values, { record_type: "Suspect", active: "Yes" }));
      record.industry = str(values.industry, 200);
      record.website = str(values.website, 300);
      const company = record.company.toLocaleLowerCase("en-US");
      const email = record.email.toLocaleLowerCase("en-US");
      const phone = record.phone.replace(/\D/g, "");
      if (seenCompanies.has(company) || (email && seenEmails.has(email)) || (phone && seenPhones.has(phone))) {
        rows.push({ row: rowNumber, record: record, status: "duplicate", reason: "Duplicate in file" });
        continue;
      }
      seenCompanies.add(company);
      if (email) seenEmails.add(email);
      if (phone) seenPhones.add(phone);
      const existing = existingCustomerRecord(tenantId, managerId, record) ||
        findMatch.get(tenantId, managerId, record.company, email, email, phone, phone);
      rows.push({ row: rowNumber, record: record, status: existing ? "duplicate" : "ready",
        reason: existing ? "Matches the selected manager's registry" : "", existing_id: existing ? existing.id : null });
    } catch (error) {
      const expected = error instanceof HttpError || /^Row \d+: cells must contain plain text or numbers/.test(error.message) ||
        ["Company is required", "Email is invalid", "This row matches multiple existing records; download the list and use a Customer ID."].includes(error.message);
      if (!expected) throw error;
      rows.push({ row: rowNumber, record: { company: values.company || "" }, status: "error", reason: error.message });
    }
  }
  return rows;
}

app.post("/api/customer-records/guided-import", auth, managerOrAdmin, customerImportLimiter,
  express.raw({ type: [XLSX_MIME, "text/csv"], limit: "5mb" }), async function (req, res, next) {
    try {
      const managerId = customerManagerIdFor(req.user, req.query.manager_id, true);
      const action = req.query.action;
      if (!["columns", "preview", "commit"].includes(action)) throw new HttpError(400, "Select a valid import action");
      const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const parsed = await prospectImportSheet(req.body, contentType);
      if (action === "columns") return res.json({ headers: parsed.headers.map(function (item) { return item.name; }), fields: PROSPECT_IMPORT_FIELDS });
      const columns = prospectImportMapping(req.headers["x-import-mapping"], parsed.headers);
      const analyze = function () {
        const rows = analyzeProspectImport(parsed, columns, req.user.tenant_id, managerId);
        const fingerprint = sha(JSON.stringify({ tenant_id: req.user.tenant_id, manager_id: managerId, rows: rows }));
        return { rows: rows, fingerprint: fingerprint };
      };
      if (action === "preview") {
        const preview = analyze();
        return res.json({ rows: preview.rows, fingerprint: preview.fingerprint });
      }
      const expected = req.headers["x-import-preview"];
      if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) throw new HttpError(400, "Preview the import before committing");
      const result = db.transaction(function () {
        const preview = analyze();
        if (preview.fingerprint !== expected) throw new HttpError(409, "The file or registry changed. Preview the import again.");
        const insert = db.prepare(
          "INSERT INTO customer_records (tenant_id, manager_id, company, contact, email, phone, record_type, country, region, city, postal_code, notes, active, industry, website, created_at, updated_at, updated_by) " +
          "VALUES (?, ?, ?, ?, ?, ?, 'Suspect', ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)"
        );
        const timestamp = now();
        let created = 0;
        preview.rows.forEach(function (item) {
          if (item.status !== "ready") return;
          const record = item.record;
          insert.run(req.user.tenant_id, managerId, record.company, record.contact, record.email, record.phone, record.country,
            record.region, record.city, record.postal_code, record.notes, record.industry, record.website, timestamp, timestamp, req.user.id);
          created++;
        });
        return { created: created, duplicates: preview.rows.filter(function (row) { return row.status === "duplicate"; }).length,
          errors: preview.rows.filter(function (row) { return row.status === "error"; }).length };
      })();
      res.json(result);
    } catch (error) { next(error); }
  });

app.get("/api/customer-records/:id/history", auth, h(function (req, res) {
  const record = db.prepare("SELECT * FROM customer_records WHERE id = ? AND tenant_id = ?").get(idParam(req), req.user.tenant_id);
  if (!record || !customerRecordVisible(record, req.user)) throw new HttpError(404, "Customer record not found");
  const scope = userScope(req.user, "l");
  const leads = db.prepare("SELECT l.id, l.company, l.stage, l.created_at, u.name AS owner_name FROM leads l " +
    "JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id WHERE l.customer_record_id = ? AND " + scope.sql +
    " ORDER BY l.id DESC LIMIT 20").all(record.id, ...scope.params);
  const activities = db.prepare("SELECT a.id, a.lead_id, a.type, a.note, a.created_at FROM activities a JOIN leads l ON l.id = a.lead_id " +
    "WHERE l.customer_record_id = ? AND " + scope.sql + " ORDER BY a.created_at DESC, a.id DESC LIMIT 20")
    .all(record.id, ...scope.params);
  res.json({ leads: leads, activities: activities });
}));

app.get("/api/customer-records/:id", auth, h(function (req, res) {
  const record = db.prepare("SELECT * FROM customer_records WHERE id = ? AND tenant_id = ?").get(idParam(req), req.user.tenant_id);
  if (!record || !customerRecordVisible(record, req.user)) throw new HttpError(404, "Customer record not found");
  res.json(record);
}));

// ---------- Product master ----------
app.get("/api/products", auth, h(function (req, res) {
  res.json(db.prepare("SELECT id, code, name, category, unit, price, active, benefits FROM products WHERE tenant_id = ? ORDER BY active DESC, name").all(req.user.tenant_id));
}));

app.get("/api/products/template.xlsx", auth, adminOnly, async function (req, res, next) {
  try {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Products");
    sheet.columns = ["Code", "Name", "Category", "Unit", "Price", "Benefits"].map(function (name) {
      return { header: name, key: name, width: name === "Benefits" ? 50 : 25 };
    });
    const data = await workbook.xlsx.writeBuffer();
    res.type(XLSX_MIME).set("Content-Disposition", 'attachment; filename="product-template.xlsx"').send(Buffer.from(data));
  } catch (error) { next(error); }
});

app.post("/api/products/import.xlsx", auth, adminOnly, customerImportLimiter,
  express.raw({ type: XLSX_MIME, limit: "5mb" }), async function (req, res, next) {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length < 4) throw new HttpError(400, "Upload an .xlsx workbook");
      validateXlsxArchive(req.body);
      const workbook = new ExcelJS.Workbook();
      try { await workbook.xlsx.load(req.body); } catch (error) { throw new HttpError(400, "The uploaded workbook could not be read"); }
      const sheet = workbook.getWorksheet("Products");
      if (!sheet) throw new HttpError(400, "The workbook must contain a Products worksheet");
      if (sheet.rowCount > 5001) throw new HttpError(400, "The Products worksheet cannot exceed 5,000 data rows");
      const headers = new Map();
      sheet.getRow(1).eachCell({ includeEmpty: false }, function (cell, column) {
        const name = customerImportCell(sheet.getRow(1), column, 1).toLowerCase();
        if (headers.has(name)) throw new HttpError(400, "The Products worksheet contains duplicate column headers");
        headers.set(name, column);
      });
      if (!headers.has("code") || !headers.has("name")) throw new HttpError(400, "Code and Name columns are required");
      const result = { created: 0, skipped: 0, errors: [] };
      const seen = new Set();
      const insert = db.prepare("INSERT INTO products (tenant_id, code, name, category, unit, price, active, benefits) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      const existingCode = db.prepare("SELECT 1 FROM products WHERE tenant_id = ? AND code = ? COLLATE NOCASE");
      db.transaction(function () {
        for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
          const row = sheet.getRow(rowNumber);
          const values = {};
          try {
            ["code", "name", "category", "unit", "price", "benefits"].forEach(function (name) {
              const column = headers.get(name);
              values[name] = column ? customerImportCell(row, column, rowNumber) : "";
            });
            if (Object.values(values).every(function (value) { return value === ""; })) continue;
            const product = readProduct({
              code: values.code, name: values.name, category: values.category, unit: values.unit,
              price: values.price === "" ? 0 : values.price, benefits: values.benefits
            }, { code: "", name: "", category: "", unit: "unit", price: 0, active: 1, benefits: "" });
            const key = product.code.toLocaleLowerCase("en-US");
            if (seen.has(key) || existingCode.get(req.user.tenant_id, product.code)) {
              throw new HttpError(409, "Product code already exists");
            }
            seen.add(key);
            insert.run(req.user.tenant_id, product.code, product.name, product.category, product.unit, product.price, 1, product.benefits);
            result.created++;
          } catch (error) {
            if (!(error instanceof HttpError) && !/^Row \d+: cells must contain plain text or numbers/.test(error.message)) throw error;
            result.skipped++;
            if (result.errors.length < 100) result.errors.push({ row: rowNumber, message: error.message });
          }
        }
      })();
      res.json(result);
    } catch (error) { next(error); }
  });

function readProduct(b, cur) {
  if (b.active !== undefined && typeof b.active !== "boolean") throw new HttpError(400, "Active must be true or false");
  const p = {
    code: b.code !== undefined ? str(b.code, 40) : cur.code,
    name: b.name !== undefined ? str(b.name, 200) : cur.name,
    category: b.category !== undefined ? str(b.category, 80) : cur.category,
    benefits: b.benefits !== undefined ? str(b.benefits, 2000) : cur.benefits,
    unit: b.unit !== undefined ? str(b.unit, 40) : cur.unit,
    price: b.price !== undefined ? finiteNumber(b.price, "Price must be a finite number zero or more", 0) : cur.price,
    active: b.active !== undefined ? (b.active ? 1 : 0) : cur.active
  };
  if (!p.code || !p.name) throw new HttpError(400, "Code and name are required");
  if (!p.unit) p.unit = "unit";
  return p;
}

app.post("/api/products", auth, adminOnly, h(function (req, res) {
  const p = readProduct(bodyObject(req), { code: "", name: "", category: "", benefits: "", unit: "unit", price: 0, active: 1 });
  const info = db.prepare("INSERT INTO products (tenant_id, code, name, category, unit, price, active, benefits) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(req.user.tenant_id, p.code, p.name, p.category, p.unit, p.price, p.active, p.benefits);
  res.status(201).json(db.prepare("SELECT * FROM products WHERE id = ? AND tenant_id = ?").get(info.lastInsertRowid, req.user.tenant_id));
}));

app.patch("/api/products/:id", auth, adminOnly, h(function (req, res) {
  const id = idParam(req);
  const cur = db.prepare("SELECT * FROM products WHERE id = ? AND tenant_id = ?").get(id, req.user.tenant_id);
  if (!cur) throw new HttpError(404, "Product not found");
  const p = readProduct(bodyObject(req), cur);
  db.prepare("UPDATE products SET code = ?, name = ?, category = ?, unit = ?, price = ?, active = ?, benefits = ? WHERE id = ? AND tenant_id = ?")
    .run(p.code, p.name, p.category, p.unit, p.price, p.active, p.benefits, id, req.user.tenant_id);
  res.json(db.prepare("SELECT * FROM products WHERE id = ? AND tenant_id = ?").get(id, req.user.tenant_id));
}));

// ---------- Leads ----------
function userScope(user, alias) {
  const tenantSql = alias + ".tenant_id = ?";
  if (user.role === "admin" || user.role === "viewer") return { sql: tenantSql, params: [user.tenant_id] };
  if (user.role === "manager") {
    return {
      sql: tenantSql + " AND (" + alias + ".owner_id = ? OR " + alias + ".owner_id IN (SELECT id FROM users WHERE tenant_id = ? AND manager_id = ?))",
      params: [user.tenant_id, user.id, user.tenant_id, user.id]
    };
  }
  return { sql: tenantSql + " AND " + alias + ".owner_id = ?", params: [user.tenant_id, user.id] };
}

function canAccessLead(user, ownerId) {
  if ((user.role === "admin" || user.role === "viewer") && user.tenant_id || user.id === ownerId) return true;
  if (user.role !== "manager") return false;
  return Boolean(db.prepare("SELECT 1 FROM users WHERE id = ? AND tenant_id = ? AND role = 'sales' AND manager_id = ?").get(ownerId, user.tenant_id, user.id));
}

function fetchLeads(user, onlyId) {
  const where = [];
  const params = [];
  const scope = userScope(user, "l");
  if (scope.sql) { where.push(scope.sql); params.push(...scope.params); }
  if (onlyId) { where.push("l.id = ?"); params.push(onlyId); }
  const whereSql = where.length ? " WHERE " + where.join(" AND ") : "";
  const leads = db.prepare(
    "SELECT l.*, u.name AS owner_name, t.name AS territory_name, cr.company AS customer_record_company, " +
    "cr.record_type AS customer_record_type FROM leads l " +
    "JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
    "LEFT JOIN territories t ON t.id = l.territory_id AND t.tenant_id = l.tenant_id " +
    "LEFT JOIN customer_records cr ON cr.id = l.customer_record_id AND cr.tenant_id = l.tenant_id" +
    whereSql + " ORDER BY l.id DESC"
  ).all(...params);
  if (leads.length === 0) return leads;
  const byId = {};
  leads.forEach(function (l) { l.lines = []; l.value = 0; byId[l.id] = l; });
  const lines = db.prepare(
    "SELECT ll.id, ll.lead_id, ll.product_id, ll.qty, ll.unit_price, p.code, p.name AS product_name " +
    "FROM lead_lines ll JOIN leads l ON l.id = ll.lead_id JOIN products p ON p.id = ll.product_id AND p.tenant_id = l.tenant_id" + whereSql + " ORDER BY ll.id"
  ).all(...params);
  lines.forEach(function (ln) {
    const l = byId[ln.lead_id];
    if (l) { l.lines.push(ln); l.value += ln.qty * ln.unit_price; }
  });
  return leads;
}

function positiveInt(value, fallback, label, max) {
  if (value === undefined || value === "") return fallback;
  if (typeof value !== "string") throw new HttpError(400, label + " must be an integer from 1 to " + max);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new HttpError(400, label + " must be an integer from 1 to " + max);
  }
  return parsed;
}

function listLeads(user, query) {
  const conditions = [];
  const params = [];
  const scope = userScope(user, "l");
  if (scope.sql) { conditions.push(scope.sql); params.push(...scope.params); }
  const q = str(query.q, 200);
  if (q) {
    conditions.push("(l.company LIKE ? OR l.contact LIKE ? OR l.email LIKE ? OR l.phone LIKE ? OR l.note LIKE ? OR l.source LIKE ? " +
      "OR l.country LIKE ? OR l.region LIKE ? OR l.city LIKE ? OR l.postal_code LIKE ?)");
    const pattern = "%" + q + "%";
    params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }
  if (query.stage) {
    if (STAGES.indexOf(query.stage) < 0) throw new HttpError(400, "Unknown stage");
    conditions.push("l.stage = ?");
    params.push(query.stage);
  }
  if (query.product) {
    const productId = positiveInt(query.product, null, "Product", Number.MAX_SAFE_INTEGER);
    conditions.push("EXISTS (SELECT 1 FROM lead_lines filter_ll WHERE filter_ll.lead_id = l.id AND filter_ll.product_id = ?)");
    params.push(productId);
  }
  if (query.owner) {
    if (user.role === "sales") throw new HttpError(403, "Only managers and admins can filter by owner");
    const ownerId = positiveInt(query.owner, null, "Owner", Number.MAX_SAFE_INTEGER);
    conditions.push("l.owner_id = ?");
    params.push(ownerId);
  }
  if (query.open_only !== undefined) {
    if (query.open_only !== "true" && query.open_only !== "false") throw new HttpError(400, "open_only must be true or false");
    if (query.open_only === "true") conditions.push("l.stage IN (" + OPEN_STAGE_SQL + ")");
  }
  const insight = query.insight;
  if (insight !== undefined) {
    if (!["overdue", "closing_month", "high_value", "inactive"].includes(insight)) throw new HttpError(400, "Unknown lead insight");
    const today = now().slice(0, 10);
    conditions.push("l.stage IN (" + OPEN_STAGE_SQL + ")");
    if (insight === "overdue") { conditions.push("l.next_followup < ?"); params.push(today); }
    if (insight === "closing_month") {
      const monthStart = today.slice(0, 7) + "-01";
      const nextMonth = new Date(Date.parse(monthStart + "T00:00:00Z"));
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
      conditions.push("l.expected_close_date >= ? AND l.expected_close_date < ?");
      params.push(monthStart, nextMonth.toISOString().slice(0, 10));
    }
    if (insight === "high_value") conditions.push("EXISTS (SELECT 1 FROM lead_lines v WHERE v.lead_id = l.id AND v.qty * v.unit_price > 0)");
    if (insight === "inactive") {
      conditions.push("l.updated_at < ?");
      params.push(new Date(Date.now() - 14 * 86400000).toISOString());
    }
  }

  const page = positiveInt(query.page, 1, "Page", 1000000);
  const pageSize = positiveInt(query.page_size, 25, "Page size", 100);
  if (query.sort !== undefined && query.sort !== "updated" && query.sort !== "followup") {
    throw new HttpError(400, "Sort must be updated or followup");
  }
  const whereSql = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const total = db.prepare("SELECT COUNT(*) AS count FROM leads l" + whereSql).get(...params).count;
  const orderSql = insight === "high_value" ? " ORDER BY value DESC, l.id DESC" : query.sort === "followup"
    ? " ORDER BY CASE WHEN l.next_followup IS NULL THEN 1 ELSE 0 END, l.next_followup, l.id DESC"
    : " ORDER BY l.updated_at DESC, l.id DESC";
  const leads = db.prepare(
    "SELECT l.*, u.name AS owner_name, t.name AS territory_name, cr.company AS customer_record_company, " +
    "cr.record_type AS customer_record_type, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
    "LEFT JOIN territories t ON t.id = l.territory_id AND t.tenant_id = l.tenant_id " +
    "LEFT JOIN customer_records cr ON cr.id = l.customer_record_id AND cr.tenant_id = l.tenant_id " +
    "LEFT JOIN lead_lines ll ON ll.lead_id = l.id" +
    whereSql + " GROUP BY l.id" + orderSql + " LIMIT ? OFFSET ?"
  ).all(...params, pageSize, (page - 1) * pageSize);

  if (leads.length) {
    const byId = Object.create(null);
    leads.forEach(function (l) { l.lines = []; byId[l.id] = l; });
    const ids = leads.map(function (l) { return l.id; });
    const placeholders = ids.map(function () { return "?"; }).join(",");
    db.prepare(
      "SELECT ll.id, ll.lead_id, ll.product_id, ll.qty, ll.unit_price, p.code, p.name AS product_name " +
      "FROM lead_lines ll JOIN leads l ON l.id = ll.lead_id JOIN products p ON p.id = ll.product_id AND p.tenant_id = l.tenant_id " +
      "WHERE ll.lead_id IN (" + placeholders + ") ORDER BY ll.id"
    ).all(...ids).forEach(function (line) { byId[line.lead_id].lines.push(line); });
  }
  attachOpportunityHealth(user, leads);
  return { items: leads, total: total, page: page, page_size: pageSize, pages: Math.ceil(total / pageSize) };
}

function overview(user) {
  const visibility = userScope(user, "l");
  const scope = visibility.sql ? " WHERE " + visibility.sql : "";
  const params = visibility.params;
  const stageRows = db.prepare(
    "SELECT l.stage, COUNT(DISTINCT l.id) AS count, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id" + scope + " GROUP BY l.stage"
  ).all(...params);
  const sourceRows = db.prepare(
    "SELECT COALESCE(NULLIF(l.source, ''), 'Not set') AS source, COUNT(*) AS count " +
    "FROM leads l" + scope + " GROUP BY COALESCE(NULLIF(l.source, ''), 'Not set') ORDER BY source"
  ).all(...params);
  const overdue = db.prepare(
    "SELECT COUNT(*) AS count FROM leads l WHERE l.stage IN (" + OPEN_STAGE_SQL + ") " +
    "AND l.next_followup < ?" + (visibility.sql ? " AND " + visibility.sql : "")
  ).get(...([new Date().toISOString().slice(0, 10)].concat(visibility.params))).count;
  const productStats = db.prepare(
    "SELECT p.id AS product_id, COUNT(DISTINCT l.id) AS leads, " +
    "COALESCE(SUM(CASE WHEN l.stage IN (" + OPEN_STAGE_SQL + ") THEN ll.qty * ll.unit_price ELSE 0 END), 0) AS open_value " +
    "FROM products p LEFT JOIN lead_lines ll ON ll.product_id = p.id LEFT JOIN leads l ON l.id = ll.lead_id AND l.tenant_id = p.tenant_id" +
    (visibility.sql ? " AND " + visibility.sql : "") +
    " WHERE p.tenant_id = ? GROUP BY p.id"
  ).all(...params, user.tenant_id);
  const ownerCounts = db.prepare(
    "SELECT l.owner_id, COUNT(*) AS count FROM leads l" + scope + " GROUP BY l.owner_id"
  ).all(...params);
  const kpis = db.prepare(
    "SELECT " +
    "AVG(CASE WHEN stage = 'Won' THEN value END) AS avg_deal_value, " +
    "AVG(CASE WHEN stage = 'Won' AND closed_at IS NOT NULL THEN julianday(closed_at) - julianday(created_at) END) AS avg_sales_cycle_days, " +
    "COALESCE(SUM(CASE WHEN stage IN (" + OPEN_STAGE_SQL + ") AND next_followup IS NULL THEN 1 ELSE 0 END), 0) AS missing_followup_count, " +
    "COALESCE(SUM(CASE WHEN stage IN (" + OPEN_STAGE_SQL + ") AND julianday(updated_at) < julianday('now', '-14 days') THEN 1 ELSE 0 END), 0) AS stale_open_count " +
    "FROM (SELECT l.id, l.stage, l.next_followup, l.updated_at, l.created_at, l.closed_at, " +
    "COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id" +
    scope + " GROUP BY l.id)"
  ).get(...params);
  const totals = stageRows.reduce(function (out, row) {
    out.leads += row.count;
    if (OPEN_STAGES.indexOf(row.stage) >= 0) { out.open_count += row.count; out.open_value += row.value; }
    if (row.stage === "Won") { out.won_count += row.count; out.won_value += row.value; }
    if (row.stage === "Lost") out.lost_count += row.count;
    return out;
  }, { leads: 0, open_count: 0, open_value: 0, won_count: 0, won_value: 0, lost_count: 0 });
  totals.win_rate = totals.won_count + totals.lost_count
    ? Math.round((totals.won_count / (totals.won_count + totals.lost_count)) * 100)
    : null;
  return {
    totals: totals,
    by_stage: STAGES.map(function (stage) {
      const row = stageRows.filter(function (item) { return item.stage === stage; })[0];
      return { stage: stage, count: row ? row.count : 0, value: row ? row.value : 0 };
    }),
    by_source: sourceRows.map(function (row) { return { source: row.source, count: row.count }; }),
    overdue_count: overdue,
    kpis: kpis,
    next_followups: listLeads(user, { open_only: "true", sort: "followup", page: "1", page_size: "6" }).items,
    product_stats: productStats,
    owner_counts: ownerCounts
  };
}

function forecastRange(period) {
  if (period !== "month" && period !== "quarter") throw new HttpError(400, "Forecast period must be month or quarter");
  const nowDate = new Date();
  const year = nowDate.getUTCFullYear();
  const month = nowDate.getUTCMonth();
  const periodStartMonth = period === "quarter" ? Math.floor(month / 3) * 3 : month;
  const fromMonth = new Date(Date.UTC(year, periodStartMonth, 1));
  const throughMonth = new Date(Date.UTC(year, periodStartMonth + (period === "quarter" ? 3 : 1), 0));
  const exclusiveEnd = new Date(Date.UTC(throughMonth.getUTCFullYear(), throughMonth.getUTCMonth(), throughMonth.getUTCDate() + 1));
  return {
    period: period,
    from: nowDate.toISOString().slice(0, 10),
    to: throughMonth.toISOString().slice(0, 10),
    closed_from: fromMonth.toISOString().slice(0, 10) + "T00:00:00.000Z",
    closed_until: exclusiveEnd.toISOString().slice(0, 10) + "T00:00:00.000Z"
  };
}

function opportunityHealthSummary(user, candidates, limit) {
  attachOpportunityHealth(user, candidates);
  const counts = { Healthy: 0, "Needs Attention": 0, "At Risk": 0, Critical: 0 };
  candidates.forEach(function (lead) { counts[lead.opportunity_health.status] += 1; });
  const ranked = candidates.filter(function (lead) { return lead.opportunity_health.status !== "Healthy"; })
    .sort(function (a, b) {
      return a.opportunity_health.score - b.opportunity_health.score || b.value - a.value || a.id - b.id;
    });
  function summaryLead(lead) {
      return {
        id: lead.id,
        company: lead.company,
        owner_name: lead.owner_name,
        stage: lead.stage,
        value: lead.value,
        expected_close_date: lead.expected_close_date,
        opportunity_health: lead.opportunity_health
      };
  }
  const priority = ranked.slice(0, limit).map(summaryLead);
  return {
    total: candidates.length,
    counts: counts,
    at_risk: priority,
    critical_opportunities: ranked.filter(function (lead) { return lead.opportunity_health.status === "Critical"; })
      .slice(0, limit).map(summaryLead),
    at_risk_opportunities: ranked.filter(function (lead) { return lead.opportunity_health.status === "At Risk"; })
      .slice(0, limit).map(summaryLead),
    recommended_next_actions: priority,
    unassessed_count: candidates.filter(function (lead) { return lead.opportunity_health.unassessed_factors.length > 0; }).length
  };
}

function openOpportunityCandidates(user, from, to) {
  const visibility = userScope(user, "l");
  let where = " WHERE l.stage IN (" + OPEN_STAGE_SQL + ")";
  const params = [];
  if (from && to) {
    where += " AND l.expected_close_date >= ? AND l.expected_close_date <= ?";
    params.push(from, to);
  }
  if (visibility.sql) {
    where += " AND " + visibility.sql;
    params.push(...visibility.params);
  }
  return db.prepare(
    "SELECT l.*, u.name AS owner_name, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l JOIN users u ON u.id=l.owner_id AND u.tenant_id=l.tenant_id " +
    "LEFT JOIN lead_lines ll ON ll.lead_id=l.id" + where + " GROUP BY l.id ORDER BY value DESC,l.id"
  ).all(...params);
}

function revenueForecast(user, period) {
  const range = forecastRange(period);
  const visibility = userScope(user, "l");
  const scopeSql = visibility.sql ? " AND " + visibility.sql : "";
  const stageRows = db.prepare(
    "SELECT l.stage, COUNT(DISTINCT l.id) AS count, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage IN (" + OPEN_STAGE_SQL + ") AND l.expected_close_date >= ? AND l.expected_close_date <= ?" +
    scopeSql + " GROUP BY l.stage"
  ).all(range.from, range.to, ...visibility.params);
  const stageByName = Object.create(null);
  stageRows.forEach(function (row) { stageByName[row.stage] = row; });
  const byStage = OPEN_STAGES.map(function (stage) {
    const row = stageByName[stage] || { count: 0, value: 0 };
    const probability = STAGE_PROBABILITIES[stage];
    return {
      stage: stage,
      count: row.count,
      value: row.value,
      probability: probability,
      weighted_value: row.value * probability / 100
    };
  });
  const pipeline = db.prepare(
    "SELECT COUNT(DISTINCT l.id) AS count, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage IN (" + OPEN_STAGE_SQL + ") AND l.expected_close_date >= ? AND l.expected_close_date <= ?" + scopeSql
  ).get(range.from, range.to, ...visibility.params);
  const won = db.prepare(
    "SELECT COUNT(DISTINCT l.id) AS count, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage = 'Won' AND l.closed_at >= ? AND l.closed_at < ?" + scopeSql
  ).get(range.closed_from, range.closed_until, ...visibility.params);
  const overdueCloseDate = db.prepare(
    "SELECT COUNT(DISTINCT l.id) AS count, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage IN (" + OPEN_STAGE_SQL + ") AND l.expected_close_date < ?" + scopeSql
  ).get(range.from, ...visibility.params);
  const undated = db.prepare(
    "SELECT COUNT(DISTINCT l.id) AS count, COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l LEFT JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage IN (" + OPEN_STAGE_SQL + ") AND l.expected_close_date IS NULL" + scopeSql
  ).get(...visibility.params);
  const opportunityHealth = opportunityHealthSummary(user, openOpportunityCandidates(user, range.from, range.to), 10);
  return {
    period: { type: range.period, from: range.from, to: range.to },
    totals: {
      open_opportunities: pipeline.count,
      open_pipeline_value: pipeline.value,
      weighted_forecast: byStage.reduce(function (total, row) { return total + row.weighted_value; }, 0),
      won_deals: won.count,
      won_revenue: won.value,
      overdue_close_date_count: overdueCloseDate.count,
      overdue_close_date_value: overdueCloseDate.value,
      undated_count: undated.count,
      undated_value: undated.value
    },
    by_stage: byStage,
    opportunity_health: opportunityHealth
  };
}

function managerDashboard(user) {
  const visibility = userScope(user, "l");
  const params = visibility.params;
  const today = now().slice(0, 10);
  const monthStart = today.slice(0, 7) + "-01";
  const weekEnd = new Date(Date.parse(today + "T00:00:00Z") + 6 * 86400000).toISOString().slice(0, 10);
  const base = "WITH scoped AS (SELECT l.*, " +
    "COALESCE((SELECT SUM(ll.qty * ll.unit_price) FROM lead_lines ll WHERE ll.lead_id = l.id), 0) AS value, " +
    "(SELECT MAX(a.created_at) FROM activities a WHERE a.lead_id = l.id AND a.type IN ('call','email','meeting')) AS last_contact, " +
    "(SELECT MAX(a.created_at) FROM activities a WHERE a.lead_id = l.id AND a.type <> 'assistant_draft') AS last_activity " +
    "FROM leads l WHERE " + visibility.sql + ") ";
  const open = "stage IN (" + OPEN_STAGE_SQL + ")";
  const totals = db.prepare(base +
    "SELECT COUNT(*) AS leads, COALESCE(SUM(CASE WHEN " + open + " THEN value ELSE 0 END),0) AS open_value, " +
    "COALESCE(SUM(CASE WHEN stage = 'Won' AND substr(closed_at,1,10) >= ? AND substr(closed_at,1,10) <= ? THEN value ELSE 0 END),0) AS won_month, " +
    "COALESCE(SUM(CASE WHEN stage = 'Lost' AND substr(closed_at,1,10) >= ? AND substr(closed_at,1,10) <= ? THEN value ELSE 0 END),0) AS lost_month, " +
    "SUM(CASE WHEN " + open + " AND next_followup < ? THEN 1 ELSE 0 END) AS overdue, " +
    "SUM(CASE WHEN " + open + " AND next_followup = ? THEN 1 ELSE 0 END) AS due_today, " +
    "SUM(CASE WHEN " + open + " AND julianday('now') - julianday(MAX(updated_at, COALESCE(last_activity, updated_at))) >= 14 THEN 1 ELSE 0 END) AS stalled, " +
    "SUM(CASE WHEN " + open + " AND expected_close_date IS NULL THEN 1 ELSE 0 END) AS undated, " +
    "SUM(CASE WHEN " + open + " AND expected_close_date >= ? AND expected_close_date <= ? THEN 1 ELSE 0 END) AS closing_week " +
    "FROM scoped"
  ).get(...params, monthStart, today, monthStart, today, today, today, today, weekEnd);
  ["overdue", "due_today", "stalled", "undated", "closing_week"].forEach(function (key) { totals[key] = totals[key] || 0; });
  const health = db.prepare(base +
    "SELECT CASE WHEN julianday('now') - julianday(MAX(updated_at, COALESCE(last_activity, updated_at))) < 7 THEN 'Healthy' " +
    "WHEN julianday('now') - julianday(MAX(updated_at, COALESCE(last_activity, updated_at))) < 14 THEN 'At risk' ELSE 'Critical' END AS category, " +
    "COUNT(*) AS count, COALESCE(SUM(value),0) AS value FROM scoped WHERE " + open + " GROUP BY category"
  ).all(...params);
  const age = db.prepare(base +
    "SELECT CASE WHEN julianday('now') - julianday(created_at) < 8 THEN '0–7 days' " +
    "WHEN julianday('now') - julianday(created_at) < 16 THEN '8–15 days' " +
    "WHEN julianday('now') - julianday(created_at) < 31 THEN '16–30 days' ELSE '31+ days' END AS category, " +
    "COUNT(*) AS count, COALESCE(SUM(value),0) AS value FROM scoped WHERE " + open + " GROUP BY category"
  ).all(...params);
  const oldLeads = db.prepare(base +
    "SELECT id, company, value FROM scoped WHERE " + open + " AND julianday('now') - julianday(created_at) >= 31 ORDER BY value DESC, id LIMIT 5"
  ).all(...params);
  const dueIds = db.prepare(base +
    "SELECT id FROM scoped WHERE " + open + " AND next_followup IS NOT NULL AND next_followup <= ? " +
    "ORDER BY next_followup, value DESC, id LIMIT 10"
  ).all(...params, today);
  const due = dueIds.map(function (row) { return fetchLeads(user, row.id)[0]; });
  const team = db.prepare(base +
    "SELECT u.id, u.name, u.active, COUNT(s.id) AS opportunities, " +
    "COALESCE(SUM(CASE WHEN s.stage = 'Won' THEN s.value ELSE 0 END),0) AS won_value, " +
    "SUM(CASE WHEN s.stage = 'Won' THEN 1 ELSE 0 END) AS won_count, SUM(CASE WHEN s.stage = 'Lost' THEN 1 ELSE 0 END) AS lost_count, " +
    "SUM(CASE WHEN s.stage IN (" + OPEN_STAGE_SQL + ") AND s.next_followup < ? THEN 1 ELSE 0 END) AS overdue, " +
    "(SELECT COUNT(*) FROM followup_completions fc JOIN scoped x ON x.id = fc.lead_id WHERE fc.completed_by = u.id AND substr(fc.completed_at,1,10) >= ?) AS completed_month " +
    "FROM users u LEFT JOIN scoped s ON s.owner_id = u.id WHERE u.tenant_id = ? AND u.manager_id = ? AND u.role = 'sales' " +
    "GROUP BY u.id ORDER BY won_value DESC, u.name"
  ).all(...params, today, monthStart, user.tenant_id, user.id).map(function (row) {
    row.win_rate = row.won_count + row.lost_count ? Math.round(row.won_count * 100 / (row.won_count + row.lost_count)) : null;
    return row;
  });
  const territories = TERRITORY_MANAGEMENT_ENABLED ? db.prepare(base +
    "SELECT COALESCE(t.name, 'Unassigned') AS name, COALESCE(SUM(CASE WHEN s.stage IN (" + OPEN_STAGE_SQL + ") THEN s.value ELSE 0 END),0) AS pipeline, " +
    "COALESCE(SUM(CASE WHEN s.stage = 'Won' THEN s.value ELSE 0 END),0) AS won, " +
    "SUM(CASE WHEN s.stage = 'Won' THEN 1 ELSE 0 END) AS won_count, SUM(CASE WHEN s.stage = 'Lost' THEN 1 ELSE 0 END) AS lost_count " +
    "FROM scoped s LEFT JOIN territories t ON t.id = s.territory_id AND t.tenant_id = s.tenant_id GROUP BY s.territory_id ORDER BY won DESC, name"
  ).all(...params).map(function (row) {
    row.win_rate = row.won_count + row.lost_count ? Math.round(row.won_count * 100 / (row.won_count + row.lost_count)) : null;
    return row;
  }) : null;
  const activity = db.prepare(base +
    "SELECT SUM(CASE WHEN a.type = 'call' THEN 1 ELSE 0 END) AS calls, SUM(CASE WHEN a.type = 'email' THEN 1 ELSE 0 END) AS emails, " +
    "SUM(CASE WHEN a.type = 'meeting' THEN 1 ELSE 0 END) AS meetings, SUM(CASE WHEN a.type = 'lead_update' THEN 1 ELSE 0 END) AS updates, " +
    "COUNT(DISTINCT CASE WHEN a.type IN ('call','email','meeting') THEN s.id END) AS contacted " +
    "FROM scoped s JOIN activities a ON a.lead_id = s.id WHERE substr(a.created_at,1,10) >= ? AND substr(a.created_at,1,10) <= ?"
  ).get(...params, monthStart, today);
  ["calls", "emails", "meetings", "updates", "contacted"].forEach(function (key) { activity[key] = activity[key] || 0; });
  activity.completed = db.prepare(base +
    "SELECT COUNT(*) AS count FROM followup_completions fc JOIN scoped s ON s.id = fc.lead_id " +
    "WHERE substr(fc.completed_at,1,10) >= ? AND substr(fc.completed_at,1,10) <= ?"
  ).get(...params, monthStart, today).count;
  function trend(format, modifier) {
    return db.prepare(base +
      "SELECT strftime(?, a.created_at) AS period, a.type, COUNT(*) AS count FROM activities a JOIN scoped s ON s.id = a.lead_id " +
      "WHERE a.type IN ('call','email','meeting','task','lead_update') AND julianday(a.created_at) >= julianday('now', ?) GROUP BY period, a.type ORDER BY period DESC, a.type"
    ).all(...params, format, modifier);
  }
  const recent = db.prepare(base +
    "SELECT a.type, a.created_at, s.company, COALESCE(u.name, 'Unknown') AS actor FROM activities a " +
    "JOIN scoped s ON s.id = a.lead_id LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = s.tenant_id " +
    "ORDER BY a.created_at DESC, a.id DESC LIMIT 10"
  ).all(...params);
  const customers = db.prepare(base +
    "SELECT SUM(CASE WHEN record_type = 'Suspect' AND substr(created_at,1,10) >= ? THEN 1 ELSE 0 END) AS prospects, " +
    "SUM(CASE WHEN record_type = 'Customer' AND substr(created_at,1,10) >= ? THEN 1 ELSE 0 END) AS customers, " +
    "SUM(CASE WHEN record_type = 'Customer' AND NOT EXISTS (SELECT 1 FROM scoped s WHERE s.customer_record_id = cr.id AND s.last_contact IS NOT NULL) THEN 1 ELSE 0 END) AS without_contact, " +
    "SUM(CASE WHEN record_type = 'Customer' AND EXISTS (SELECT 1 FROM scoped s WHERE s.customer_record_id = cr.id AND s.last_contact IS NOT NULL) " +
    "AND NOT EXISTS (SELECT 1 FROM scoped s WHERE s.customer_record_id = cr.id AND julianday(s.last_contact) >= julianday('now','-90 days')) THEN 1 ELSE 0 END) AS dormant, " +
    "SUM(CASE WHEN (SELECT COUNT(*) FROM scoped s WHERE s.customer_record_id = cr.id) >= 2 THEN 1 ELSE 0 END) AS repeat_customers " +
    "FROM customer_records cr WHERE cr.tenant_id = ? AND cr.manager_id = ? AND cr.active = 1"
  ).get(...params, monthStart, monthStart, user.tenant_id, user.id);
  ["prospects", "customers", "without_contact", "dormant", "repeat_customers"].forEach(function (key) { customers[key] = customers[key] || 0; });
  const tracking = db.prepare("SELECT started_at FROM dashboard_tracking WHERE id = 1").get().started_at;
  const tracked = db.prepare(base +
    "SELECT COUNT(DISTINCT h.lead_id) AS count FROM lead_stage_history h JOIN scoped s ON s.id = h.lead_id WHERE h.from_stage IS NULL"
  ).get(...params).count;
  const stages = STAGES.filter(function (stage) { return stage !== "Lost"; }).map(function (stage) {
    const current = db.prepare(base + "SELECT COUNT(*) AS count, COALESCE(SUM(value),0) AS value FROM scoped WHERE stage = ?").get(...params, stage);
    const reached = db.prepare(base +
      "SELECT COUNT(DISTINCT h.lead_id) AS count FROM lead_stage_history h JOIN scoped s ON s.id = h.lead_id " +
      "WHERE h.to_stage = ? AND EXISTS (SELECT 1 FROM lead_stage_history start WHERE start.lead_id = h.lead_id AND start.from_stage IS NULL)"
    ).get(...params, stage).count;
    return { stage: stage, count: current.count, value: current.value, tracked_reached: reached };
  });
  function conversion(source, target) {
    const result = db.prepare(base +
      "SELECT COUNT(*) AS denominator, SUM(CASE WHEN EXISTS (SELECT 1 FROM lead_stage_history target " +
      "WHERE target.lead_id = s.id AND target.to_stage = ? " +
      (source ? "AND target.id > (SELECT MIN(origin.id) FROM lead_stage_history origin WHERE origin.lead_id = s.id AND origin.to_stage = ?) " : "") +
      ") THEN 1 ELSE 0 END) AS numerator " +
      "FROM scoped s WHERE EXISTS (SELECT 1 FROM lead_stage_history start WHERE start.lead_id = s.id AND start.from_stage IS NULL) " +
      (source ? "AND EXISTS (SELECT 1 FROM lead_stage_history origin WHERE origin.lead_id = s.id AND origin.to_stage = ?) " : "")
    ).get(...params, target, ...(source ? [source, source] : []));
    return { numerator: result.numerator || 0, denominator: result.denominator,
      percent: result.denominator ? Math.round((result.numerator || 0) * 100 / result.denominator) : null };
  }
  const snapshots = featureEnabled(user.tenant_id, "FORECASTING") ? db.prepare(
    "SELECT id, period, period_from, period_to, captured_at, won_value, weighted_value, pipeline_value " +
    "FROM manager_forecast_snapshots WHERE tenant_id = ? AND manager_id = ? ORDER BY captured_at DESC, id DESC LIMIT 10"
  ).all(user.tenant_id, user.id) : [];
  if (featureEnabled(user.tenant_id, "FORECASTING")) {
    const weightedCases = OPEN_STAGES.map(function (stage) {
      return "WHEN '" + stage + "' THEN value * " + (STAGE_PROBABILITIES[stage] / 100);
    }).join(" ");
    totals.weighted_pipeline = db.prepare(base +
      "SELECT COALESCE(SUM(CASE stage " + weightedCases + " ELSE 0 END), 0) AS value FROM scoped"
    ).get(...params).value;
  } else totals.weighted_pipeline = null;
  stages.forEach(function (item, index) {
    item.conversion = index ? conversion(stages[index - 1].stage, item.stage) : null;
  });
  const opportunityHealth = opportunityHealthSummary(user, openOpportunityCandidates(user), 10);
  return { today: today, tracking_started_at: tracking, tracked_leads: tracked, totals: totals, health: health, age: age,
    old_leads: oldLeads, followups: due, team: team, territories: territories, activity: activity,
    trends: { daily: trend("%Y-%m-%d", "-7 days"), weekly: trend("%Y-W%W", "-56 days"), monthly: trend("%Y-%m", "-6 months") },
    recent: recent, customers: customers, funnel: stages, whatsapp_enabled: featureEnabled(user.tenant_id, "WHATSAPP"),
    opportunity_health: opportunityHealth,
    conversions: { lead_to_opportunity: conversion(null, "Qualified"), opportunity_to_proposal: conversion("Qualified", "Proposal"),
      proposal_to_won: conversion("Proposal", "Won") }, snapshots: snapshots };
}

function logActivity(leadId, userId, type, note) {
  return Number(db.prepare("INSERT INTO activities (lead_id, user_id, type, note, created_at) VALUES (?, ?, ?, ?, ?)").run(leadId, userId, type, note, now()).lastInsertRowid);
}

function recordStageTransition(leadId, fromStage, toStage, actorId, timestamp) {
  try {
    return Number(db.prepare("INSERT INTO lead_stage_history (lead_id, from_stage, to_stage, actor_id, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(leadId, fromStage, toStage, actorId, timestamp).lastInsertRowid);
  } catch (error) {
    throw new Error("Unable to record lead stage history", { cause: error });
  }
}

function recordAutomaticReview(leadId, actor, kind, sourceRef, timestamp) {
  const lead = db.prepare("SELECT l.owner_id FROM leads l JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
    "WHERE l.id = ? AND l.tenant_id = ? AND l.stage IN (" + OPEN_STAGE_SQL + ") AND u.role = 'sales'")
    .get(leadId, actor.tenant_id);
  if (!lead) return;
  const due = new Date(Date.parse(timestamp.slice(0, 10) + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  try {
    db.prepare("INSERT INTO my_day_events (lead_id, assigned_to, kind, due_at, source_ref, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(leadId, lead.owner_id, kind, due, sourceRef, timestamp, actor.id);
  } catch (error) {
    throw new Error("Unable to record automatic review", { cause: error });
  }
}

function recordManagerAssignment(leadId, ownerId, actor, timestamp) {
  if (actor.role !== "manager" || actor.id === ownerId) return;
  const owner = db.prepare("SELECT role FROM users WHERE id = ? AND tenant_id = ?").get(ownerId, actor.tenant_id);
  if (owner && owner.role === "sales") {
    try {
      db.prepare("INSERT INTO my_day_events (lead_id, assigned_to, kind, due_at, created_at, created_by) VALUES (?, ?, 'assignment', ?, ?, ?)")
        .run(leadId, ownerId, timestamp.slice(0, 10), timestamp, actor.id);
    } catch (error) {
      throw new Error("Unable to record manager assignment", { cause: error });
    }
  }
}

function logManagerDiscountApprovals(leadId, userId, lines) {
  const getProduct = db.prepare(
    "SELECT p.name, p.price FROM products p JOIN leads l ON l.id = ? AND l.tenant_id = p.tenant_id WHERE p.id = ?"
  );
  lines.filter(function (line) { return line.manager_discount_approved; }).forEach(function (line) {
    const product = getProduct.get(leadId, line.product_id);
    logActivity(
      leadId,
      userId,
      "note",
      "Manager-approved price for " + product.name + ": " + CURRENCY + line.unit_price.toFixed(2) +
        " (list " + CURRENCY + product.price.toFixed(2) + ")"
    );
  });
}

function readLeadFields(b, cur) {
  const pick = function (k, max) { return b[k] !== undefined ? str(b[k], max) : (cur ? cur[k] : ""); };
  const f = {
    company: pick("company", 200),
    contact: pick("contact", 200),
    email: pick("email", 200),
    phone: pick("phone", 60),
    industry: pick("industry", 200),
    website: pick("website", 300),
    source: pick("source", 60),
    note: pick("note", 2000),
    lost_reason: pick("lost_reason", 200)
  };
  Object.assign(f, readLocationFields(b, cur));
  f.stage = b.stage !== undefined ? b.stage : (cur ? cur.stage : "New");
  if (STAGES.indexOf(f.stage) < 0) throw new HttpError(400, "Unknown stage");
  f.next_followup = b.next_followup !== undefined ? dateOrNull(b.next_followup) : (cur ? cur.next_followup : null);
  f.followup_defer_reason = b.followup_defer_reason !== undefined
    ? deferReason(b.followup_defer_reason) : (cur ? cur.followup_defer_reason : "");
  if (f.next_followup && b.followup_defer_reason === undefined && b.next_followup !== undefined) f.followup_defer_reason = "";
  if (OPEN_STAGES.includes(f.stage)) validateNextAction(f.next_followup, f.followup_defer_reason);
  f.expected_close_date = b.expected_close_date !== undefined
    ? dateOrNull(b.expected_close_date)
    : (cur ? cur.expected_close_date : null);
  if (!f.company) throw new HttpError(400, "Company is required");
  if (f.email && !/^[^@\s]+@[^@\s]+$/.test(f.email)) throw new HttpError(400, "Enter a valid email address");
  if (f.stage === "Lost" && !f.lost_reason) throw new HttpError(400, "Say why the lead was lost");
  if (f.stage !== "Lost") f.lost_reason = "";
  return f;
}

function deferReason(value) {
  if (typeof value !== "string" || value.trim().length > 1000) throw new HttpError(400, "Deferral reason must be text of at most 1,000 characters");
  return value.trim();
}

function validateNextAction(date, reason) {
  if (Boolean(date) === Boolean(reason)) throw new HttpError(400, "Provide either a follow-up date or a deferral reason");
}

function completionNextAction(body) {
  const date = body.next_followup === undefined ? null : dateOrNull(body.next_followup);
  const reason = body.followup_defer_reason === undefined ? "" : deferReason(body.followup_defer_reason);
  validateNextAction(date, reason);
  return { date: date, reason: reason };
}

function cleanLines(b, user, existing) {
  if (!Array.isArray(b.lines) || b.lines.length === 0) throw new HttpError(400, "Add at least one product line");
  if (b.lines.length > 50) throw new HttpError(400, "Too many product lines");
  const existingProducts = new Set(existing.map(function (e) { return e.product_id; }));
  const existingKeys = new Set(existing.map(function (e) { return e.product_id + "|" + e.qty + "|" + e.unit_price; }));
  const getProduct = db.prepare("SELECT * FROM products WHERE id = ? AND tenant_id = ?");
  return b.lines.map(function (l) {
    if (!l || typeof l !== "object" || Array.isArray(l)) throw new HttpError(400, "Each product line must be an object");
    const p = getProduct.get(Number(l.product_id), user.tenant_id);
    if (!p) throw new HttpError(400, "Pick a product from the product master");
    if (!p.active && !existingProducts.has(p.id)) throw new HttpError(400, p.name + " is inactive and cannot be added to leads");
    const qty = finiteNumber(l.qty, "Quantity must be a finite number above zero", Number.MIN_VALUE);
    const price = finiteNumber(l.unit_price, "Unit price must be a finite number zero or more", 0);
    const unchanged = existingKeys.has(p.id + "|" + qty + "|" + price);
    const belowFloor = price < p.price * (1 - MAX_DISCOUNT) - 0.005;
    if (user.role === "sales" && !unchanged && belowFloor) {
      throw new HttpError(400, "The price for " + p.name + " is more than " + Math.round(MAX_DISCOUNT * 100) + "% below list. Ask your manager or an admin to approve it.");
    }
    return {
      product_id: p.id,
      qty: qty,
      unit_price: price,
      manager_discount_approved: user.role === "manager" && !unchanged && belowFloor
    };
  });
}

function insertLines(leadId, lines) {
  const ins = db.prepare("INSERT INTO lead_lines (lead_id, product_id, qty, unit_price) VALUES (?, ?, ?, ?)");
  lines.forEach(function (l) { ins.run(leadId, l.product_id, l.qty, l.unit_price); });
}

function managerIdFor(role, value, fallback, tenantId) {
  const raw = value === undefined ? fallback : value;
  if (role !== "sales") {
    if (raw !== undefined && raw !== null && raw !== "") throw new HttpError(400, "Only sales executives can be assigned a manager");
    return null;
  }
  if (raw === undefined || raw === null || raw === "") return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Select an active sales manager");
  const manager = db.prepare("SELECT id FROM users WHERE id = ? AND tenant_id = ? AND role = 'manager' AND active = 1").get(id, tenantId);
  if (!manager) throw new HttpError(400, "Select an active sales manager");
  return manager.id;
}

function checkOwner(v, actor) {
  const ownerId = Number(v);
  if (!Number.isInteger(ownerId) || ownerId <= 0) throw new HttpError(400, "Pick an active user as the owner");
  const u = db.prepare("SELECT id, role, manager_id FROM users WHERE id = ? AND tenant_id = ? AND active = 1").get(ownerId, actor.tenant_id);
  if (!u) throw new HttpError(400, "Pick an active user as the owner");
  if (u.role === "viewer") throw new HttpError(400, "Read-only users cannot own leads");
  if (actor.role === "manager" && u.id !== actor.id && (u.role !== "sales" || u.manager_id !== actor.id)) {
    throw new HttpError(403, "Managers may assign leads only to themselves or their direct sales team");
  }
  if (actor.role === "sales" && u.id !== actor.id) throw new HttpError(403, "Sales executives may own only their own leads");
  return u.id;
}

const CUSTOMER_HEADERS = [
  "Customer ID", "Company", "Contact", "Email", "Phone", "Record Type",
  "Country", "Region", "City", "Postal Code", "Notes", "Active",
  "Industry", "Website", "Estimated Value", "Assigned Sales User ID"
];

function customerManagerIdFor(user, value, required) {
  if (user.role === "manager") {
    if (value !== undefined && value !== "" && Number(value) !== user.id) {
      throw new HttpError(403, "Managers can access only their own customer list");
    }
    return user.id;
  }
  if (user.role !== "admin" && user.role !== "viewer") throw new HttpError(403, "Managers or admins only");
  if (value === undefined || value === "") {
    if (required) throw new HttpError(400, "Select a Sales Manager for this customer list");
    return null;
  }
  const managerId = Number(value);
  if (!Number.isSafeInteger(managerId) || managerId <= 0) throw new HttpError(400, "Select an active Sales Manager");
  const manager = db.prepare("SELECT id FROM users WHERE id = ? AND tenant_id = ? AND role = 'manager' AND active = 1").get(managerId, user.tenant_id);
  if (!manager) throw new HttpError(400, "Select an active Sales Manager");
  return manager.id;
}

function customerRecordVisible(record, user) {
  if (!user.tenant_id || record.tenant_id !== user.tenant_id) return false;
  if (user.role === "admin" || user.role === "viewer") return true;
  if (user.role === "manager") return record.manager_id === user.id;
  return Boolean(user.manager_id && record.manager_id === user.manager_id);
}

function customerRecordIdFor(value, actor, ownerId, fallback) {
  const raw = value === undefined ? fallback : value;
  if (raw === undefined || raw === null || raw === "") return null;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Select a valid customer-list record");
  const record = db.prepare("SELECT id, tenant_id, manager_id, active FROM customer_records WHERE id = ? AND tenant_id = ?").get(id, actor.tenant_id);
  if (!record) throw new HttpError(400, "Select a valid customer-list record");
  if (!customerRecordVisible(record, actor)) throw new HttpError(404, "Customer record not found");
  if (!record.active && record.id !== fallback) throw new HttpError(400, "Inactive customer records cannot be linked to new leads");
  if (actor.role === "admin") {
    const owner = db.prepare("SELECT id, role, manager_id FROM users WHERE id = ? AND tenant_id = ?").get(ownerId, actor.tenant_id);
    const ownerManagerId = owner.role === "manager" ? owner.id : owner.role === "sales" ? owner.manager_id : null;
    if (ownerManagerId && ownerManagerId !== record.manager_id) {
      throw new HttpError(400, "The selected customer record must belong to the lead owner's manager");
    }
    if (owner.role === "sales" && !owner.manager_id) {
      throw new HttpError(400, "The selected sales owner does not have a manager-owned customer list");
    }
  }
  return record.id;
}

function customerImportCell(row, column, rowNumber) {
  const value = row.getCell(column).value;
  if (value === null || value === undefined) return "";
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    throw new Error("Row " + rowNumber + ": cells must contain plain text or numbers, not formulas or rich content");
  }
  return String(value).trim();
}

function customerIdentity(record) {
  if (record.email) return "email:" + record.email.toLocaleLowerCase("en-US");
  const digits = (record.phone || "").replace(/\D/g, "");
  if (digits) return "phone:" + digits;
  return "company-contact:" + record.company.toLocaleLowerCase("en-US") + "|" + (record.contact || "").toLocaleLowerCase("en-US");
}

function existingCustomerRecord(tenantId, managerId, record) {
  if (record.id) return db.prepare("SELECT * FROM customer_records WHERE id = ? AND manager_id = ? AND tenant_id = ?").get(record.id, managerId, tenantId);
  let matches;
  if (record.email) {
    matches = db.prepare("SELECT * FROM customer_records WHERE tenant_id = ? AND manager_id = ? AND lower(email) = lower(?)").all(tenantId, managerId, record.email);
  } else if (record.phone) {
    const digits = record.phone.replace(/\D/g, "");
    matches = db.prepare("SELECT * FROM customer_records WHERE tenant_id = ? AND manager_id = ? AND phone <> ''").all(tenantId, managerId)
      .filter(function (candidate) { return candidate.phone.replace(/\D/g, "") === digits; });
  } else {
    matches = db.prepare(
      "SELECT * FROM customer_records WHERE tenant_id = ? AND manager_id = ? AND lower(company) = lower(?) AND lower(contact) = lower(?)"
    ).all(tenantId, managerId, record.company, record.contact);
  }
  if (matches.length > 1) throw new Error("This row matches multiple existing records; download the list and use a Customer ID.");
  return matches[0] || null;
}

function customerFieldsFromRow(row) {
  const recordType = row.record_type ? row.record_type.toLocaleLowerCase("en-US") : "suspect";
  if (recordType !== "suspect" && recordType !== "customer") {
    throw new Error("Record Type must be Suspect or Customer");
  }
  const activeText = row.active.toLocaleLowerCase("en-US");
  let active = true;
  if (activeText && ["yes", "y", "true", "1"].indexOf(activeText) >= 0) active = true;
  else if (activeText && ["no", "n", "false", "0"].indexOf(activeText) >= 0) active = false;
  else if (activeText) throw new Error("Active must be Yes or No");
  const record = {
    company: str(row.company, 200),
    contact: str(row.contact, 200),
    email: str(row.email, 200).toLowerCase(),
    phone: str(row.phone, 60),
    record_type: recordType === "customer" ? "Customer" : "Suspect",
    country: str(row.country, 100),
    region: str(row.region, 100),
    city: str(row.city, 100),
    postal_code: str(row.postal_code, 30),
    notes: str(row.notes, 2000),
    active: active ? 1 : 0
  };
  if (!record.company) throw new Error("Company is required");
  if (record.email && !/^[^@\s]+@[^@\s]+$/.test(record.email)) throw new Error("Email is invalid");
  return record;
}

async function customerWorkbook(managerId, tenantId) {
  const manager = db.prepare("SELECT name FROM users WHERE id = ? AND tenant_id = ?").get(managerId, tenantId);
  const records = db.prepare(
    "SELECT id, company, contact, email, phone, record_type, country, region, city, postal_code, notes, active, industry, website, estimated_value, assigned_to " +
    "FROM customer_records WHERE tenant_id = ? AND manager_id = ? ORDER BY company COLLATE NOCASE, id"
  ).all(tenantId, managerId);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Lead Management";
  workbook.subject = "Sales Manager suspect and customer register";
  const instructions = workbook.addWorksheet("Instructions");
  instructions.addRows([
    ["Suspect and Customer Register"],
    ["List owner", manager.name],
    ["Do not edit or rename the column headers in the Customers sheet."],
    ["Keep Customer ID for existing rows to update them. Leave it blank for a new record."],
    ["Uploads merge records. Rows omitted from a workbook are preserved; set Active to No to deactivate a record."],
    ["Record Type must be Suspect or Customer. Active must be Yes or No."],
    ["Assigned Sales User ID must be blank or an active team member listed on the Sales users sheet. Estimated Value is optional and non-negative."],
    ["Maximum upload size: 5 MB. Maximum data rows: 5,000."]
  ]);
  instructions.getRow(1).font = { bold: true, size: 16, color: { argb: "FF1D4ED8" } };
  instructions.getColumn(1).width = 110;

  const customers = workbook.addWorksheet("Customers");
  customers.columns = [
    { header: CUSTOMER_HEADERS[0], key: "id", width: 14 },
    { header: CUSTOMER_HEADERS[1], key: "company", width: 32 },
    { header: CUSTOMER_HEADERS[2], key: "contact", width: 24 },
    { header: CUSTOMER_HEADERS[3], key: "email", width: 32 },
    { header: CUSTOMER_HEADERS[4], key: "phone", width: 20 },
    { header: CUSTOMER_HEADERS[5], key: "record_type", width: 16 },
    { header: CUSTOMER_HEADERS[6], key: "country", width: 18 },
    { header: CUSTOMER_HEADERS[7], key: "region", width: 20 },
    { header: CUSTOMER_HEADERS[8], key: "city", width: 22 },
    { header: CUSTOMER_HEADERS[9], key: "postal_code", width: 16 },
    { header: CUSTOMER_HEADERS[10], key: "notes", width: 40 },
    { header: CUSTOMER_HEADERS[11], key: "active", width: 12 },
    { header: CUSTOMER_HEADERS[12], key: "industry", width: 24 },
    { header: CUSTOMER_HEADERS[13], key: "website", width: 32 },
    { header: CUSTOMER_HEADERS[14], key: "estimated_value", width: 18 },
    { header: CUSTOMER_HEADERS[15], key: "assigned_to", width: 24 }
  ];
  customers.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  customers.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
  customers.views = [{ state: "frozen", ySplit: 1 }];
  customers.autoFilter = { from: "A1", to: "P1" };
  customers.dataValidations.add("F2:F5001", { type: "list", allowBlank: true, formulae: ['"Suspect,Customer"'] });
  customers.dataValidations.add("L2:L5001", { type: "list", allowBlank: true, formulae: ['"Yes,No"'] });
  records.forEach(function (record) {
    customers.addRow({
      id: record.id,
      company: record.company,
      contact: record.contact,
      email: record.email,
      phone: record.phone,
      record_type: record.record_type,
      country: record.country,
      region: record.region,
      city: record.city,
      postal_code: record.postal_code,
      notes: record.notes,
      active: record.active ? "Yes" : "No",
      industry: record.industry, website: record.website,
      estimated_value: record.estimated_value, assigned_to: record.assigned_to
    });
  });
  const salesUsers = workbook.addWorksheet("Sales users");
  salesUsers.columns = [{ header: "User ID", key: "id", width: 14 }, { header: "Name", key: "name", width: 30 }];
  db.prepare("SELECT id, name FROM users WHERE tenant_id = ? AND manager_id = ? AND role = 'sales' AND active = 1 ORDER BY name")
    .all(tenantId, managerId).forEach(function (user) { salesUsers.addRow(user); });
  return workbook.xlsx.writeBuffer();
}

function validateXlsxArchive(buffer) {
  const minEnd = Math.max(0, buffer.length - 65557);
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < minEnd || eocd + 22 > buffer.length) throw new HttpError(400, "Upload a valid .xlsx workbook");
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount > 1000 || directoryOffset + directorySize > eocd) {
    throw new HttpError(400, "The workbook archive is invalid or too complex");
  }
  let offset = directoryOffset;
  let expandedBytes = 0;
  let hasWorkbook = false;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > eocd || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new HttpError(400, "The workbook archive is invalid");
    }
    const expandedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    if (expandedSize === 0xffffffff || expandedSize > 10 * 1024 * 1024) {
      throw new HttpError(400, "The workbook contains an oversized file");
    }
    expandedBytes += expandedSize;
    if (expandedBytes > 20 * 1024 * 1024) throw new HttpError(400, "The workbook is too large when expanded");
    const nameStart = offset + 46;
    const name = buffer.toString("utf8", nameStart, nameStart + nameLength);
    if (name === "xl/workbook.xml") hasWorkbook = true;
    if (name === "xl/vbaProject.bin") throw new HttpError(400, "Macro-enabled workbooks are not supported");
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  if (!hasWorkbook) throw new HttpError(400, "Upload a valid .xlsx workbook");
}

function targetWeightFor(value) {
  const weight = finiteNumber(value, "Allocation weight must be a number above zero and no greater than 1000", Number.MIN_VALUE);
  if (weight > 1000) throw new HttpError(400, "Allocation weight must be a number above zero and no greater than 1000");
  return weight;
}

function territoryIdFor(role, value, fallback, tenantId) {
  if (!TERRITORY_MANAGEMENT_ENABLED) return fallback === undefined ? null : fallback;
  if (role !== "sales") return null;
  const raw = value === undefined ? fallback : value;
  if (raw === undefined || raw === null || raw === "") return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Select a valid territory");
  const territory = db.prepare("SELECT id FROM territories WHERE id = ? AND tenant_id = ?").get(id, tenantId);
  if (!territory) throw new HttpError(400, "Select a valid territory");
  return territory.id;
}

function normalizedLocation(value) {
  return String(value || "").trim().toLocaleLowerCase("en-US");
}

function readLocationFields(b, cur) {
  return {
    country: b.country !== undefined ? str(b.country, 100) : (cur ? cur.country : ""),
    region: b.region !== undefined ? str(b.region, 100) : (cur ? cur.region : ""),
    city: b.city !== undefined ? str(b.city, 100) : (cur ? cur.city : ""),
    postal_code: b.postal_code !== undefined ? str(b.postal_code, 30) : (cur ? cur.postal_code : "")
  };
}

function matchTerritoryFromList(location, territories) {
  const matches = territories.filter(function (territory) {
    return ["country", "region", "city", "postal_code"].every(function (key) {
      const expected = normalizedLocation(territory[key]);
      return !expected || (normalizedLocation(location[key]) && normalizedLocation(location[key]) === expected);
    });
  }).map(function (territory) {
    const specificity = ["country", "region", "city", "postal_code"].filter(function (key) {
      return normalizedLocation(territory[key]) !== "";
    }).length;
    return { territory: territory, specificity: specificity };
  }).sort(function (a, b) { return b.specificity - a.specificity; });
  if (!matches.length) return { territory: null, ambiguous: false };
  const best = matches.filter(function (match) { return match.specificity === matches[0].specificity; });
  return best.length === 1
    ? { territory: best[0].territory, ambiguous: false }
    : { territory: null, ambiguous: true };
}

function matchTerritory(location, tenantId) {
  if (!TERRITORY_MANAGEMENT_ENABLED) return { territory: null, ambiguous: false };
  return matchTerritoryFromList(location, db.prepare("SELECT * FROM territories WHERE tenant_id = ? AND active = 1").all(tenantId));
}

function refreshLeadTerritories(tenantId) {
  if (!TERRITORY_MANAGEMENT_ENABLED) return;
  const leads = db.prepare("SELECT id, country, region, city, postal_code FROM leads WHERE tenant_id = ?").all(tenantId);
  const territories = db.prepare("SELECT * FROM territories WHERE tenant_id = ? AND active = 1").all(tenantId);
  const update = db.prepare("UPDATE leads SET territory_id = ? WHERE id = ? AND tenant_id = ?");
  const tx = db.transaction(function () {
    leads.forEach(function (lead) {
      const match = matchTerritoryFromList(lead, territories);
      update.run(match.territory ? match.territory.id : null, lead.id, tenantId);
    });
  });
  tx();
}

function defaultMonthWeights(year, tenantId) {
  const from = String(year - 3) + "-01-01";
  const to = String(year) + "-01-01";
  const rows = db.prepare(
    "SELECT CAST(substr(l.closed_at, 6, 2) AS INTEGER) AS month, SUM(ll.qty * ll.unit_price) AS value " +
    "FROM leads l JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.tenant_id = ? AND l.stage = 'Won' AND l.closed_at >= ? AND l.closed_at < ? GROUP BY month"
  ).all(tenantId, from, to);
  const values = Array(12).fill(0);
  rows.forEach(function (row) { if (row.month >= 1 && row.month <= 12) values[row.month - 1] = row.value; });
  const total = values.reduce(function (sum, value) { return sum + value; }, 0);
  if (!Number.isFinite(total) || total <= 0) return Array(12).fill(100 / 12);
  const smoothing = total / 12 * 0.05;
  const denominator = total + smoothing * 12;
  return values.map(function (value) { return (value + smoothing) / denominator * 100; });
}

function normalizeMonthWeights(values) {
  if (!Array.isArray(values) || values.length !== 12) {
    throw new HttpError(400, "Provide one non-negative month weight for each of the 12 months");
  }
  const weights = values.map(function (value) {
    return finiteNumber(value, "Month weights must be non-negative numbers", 0);
  });
  const total = weights.reduce(function (sum, value) { return sum + value; }, 0);
  if (!Number.isFinite(total) || total <= 0) throw new HttpError(400, "Month weights must have a finite total greater than zero");
  return weights.map(function (value) { return value / total * 100; });
}

function targetYear(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, "Year must be an integer from 2000 to 2100");
  return year;
}

function targetPlan(year, tenantId) {
  const saved = db.prepare("SELECT * FROM annual_targets WHERE tenant_id = ? AND year = ?").get(tenantId, year);
  const amount = saved ? saved.amount : 0;
  const weights = saved ? JSON.parse(saved.month_weights) : defaultMonthWeights(year, tenantId);
  const members = db.prepare(
    "SELECT u.id, u.name, u.role, u.manager_id, u.territory_id, u.target_weight, " +
    "m.name AS manager_name, COALESCE(m.team_target_weight, 1) AS team_weight, t.name AS territory_name, " +
    "t.active AS territory_active, t.allocation_weight AS territory_weight " +
    "FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.tenant_id = u.tenant_id " +
    "LEFT JOIN territories t ON t.id = u.territory_id AND t.tenant_id = u.tenant_id " +
    "WHERE u.tenant_id = ? AND u.active = 1 AND u.role = 'sales' ORDER BY u.name"
  ).all(tenantId);
  const territories = new Map();
  if (TERRITORY_MANAGEMENT_ENABLED) {
    members.forEach(function (member) {
      const hasTerritory = member.territory_id && member.territory_active;
      const key = hasTerritory ? String(member.territory_id) : "unassigned";
      if (!territories.has(key)) {
        territories.set(key, {
          id: hasTerritory ? member.territory_id : null,
          name: hasTerritory ? member.territory_name : "Unassigned",
          weight: hasTerritory ? member.territory_weight : 1,
          members: []
        });
      }
      territories.get(key).members.push(member);
    });
  }
  const allocations = [];
  const teamAllocations = [];
  const byUser = new Map();
  if (!TERRITORY_MANAGEMENT_ENABLED) {
    const totalWeight = members.reduce(function (sum, member) { return sum + member.target_weight; }, 0);
    members.forEach(function (member) {
      const userTarget = totalWeight > 0 ? amount * member.target_weight / totalWeight : 0;
      byUser.set(member.id, {
        user: member,
        annual_target: userTarget,
        monthly_targets: weights.map(function (weight) { return userTarget * weight / 100; })
      });
    });
  } else if (territories.size) {
    const territoryList = Array.from(territories.values());
    const totalTerritoryWeight = territoryList.reduce(function (sum, territory) { return sum + territory.weight; }, 0);
    territoryList.forEach(function (territory) {
      const territoryTarget = totalTerritoryWeight > 0 ? amount * territory.weight / totalTerritoryWeight : 0;
      allocations.push({
        territory_id: territory.id,
        territory_name: territory.name,
        weight: territory.weight,
        annual_target: territoryTarget
      });
      const teams = new Map();
      territory.members.forEach(function (member) {
        const key = member.manager_id ? "manager:" + member.manager_id : "unmanaged";
        if (!teams.has(key)) {
          teams.set(key, {
            manager_id: member.manager_id,
            name: member.manager_id ? member.manager_name : "Unmanaged sales users",
            weight: member.manager_id ? member.team_weight : 1,
            members: []
          });
        }
        teams.get(key).members.push(member);
      });
      const teamList = Array.from(teams.values());
      const totalTeamWeight = teamList.reduce(function (sum, team) { return sum + team.weight; }, 0);
      teamList.forEach(function (team) {
        const teamTarget = totalTeamWeight > 0 ? territoryTarget * team.weight / totalTeamWeight : 0;
        teamAllocations.push({
          territory_id: territory.id,
          territory_name: territory.name,
          manager_id: team.manager_id,
          team_name: team.name,
          weight: team.weight,
          annual_target: teamTarget
        });
        const totalMemberWeight = team.members.reduce(function (sum, member) { return sum + member.target_weight; }, 0);
        team.members.forEach(function (member) {
          const share = totalMemberWeight > 0 ? member.target_weight / totalMemberWeight : 0;
          const userTarget = teamTarget * share;
          byUser.set(member.id, {
            user: member,
            annual_target: userTarget,
            monthly_targets: weights.map(function (weight) { return userTarget * weight / 100; })
          });
        });
      });
    });
  }
  return {
    amount: amount,
    weights: weights,
    weight_source: saved ? saved.weight_source : (rowsHaveHistory(year, tenantId) ? "historical" : "equal"),
    members: members,
    allocations: allocations,
    teamAllocations: teamAllocations,
    byUser: byUser
  };
}

function rowsHaveHistory(year, tenantId) {
  const result = db.prepare(
    "SELECT COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value FROM leads l " +
    "JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.tenant_id = ? AND l.stage = 'Won' AND l.closed_at >= ? AND l.closed_at < ?"
  ).get(tenantId, String(year - 3) + "-01-01", String(year) + "-01-01");
  return result.value > 0;
}

function targetLeadScope(user, alias) {
  return userScope(user, alias);
}

function targetReport(user, year) {
  const plan = targetPlan(year, user.tenant_id);
  const visible = plan.members.filter(function (member) {
    return user.role === "admin" || user.role === "viewer" || member.id === user.id ||
      (user.role === "manager" && member.manager_id === user.id);
  });
  const target = visible.reduce(function (sum, member) {
    const entry = plan.byUser.get(member.id);
    return sum + (entry ? entry.annual_target : 0);
  }, 0);
  const yearStart = String(year) + "-01-01";
  const yearEnd = String(year + 1) + "-01-01";
  const scope = targetLeadScope(user, "l");
  const scopeSql = " AND " + scope.sql;
  const actualRows = db.prepare(
    "SELECT CAST(substr(l.closed_at, 6, 2) AS INTEGER) AS month, SUM(ll.qty * ll.unit_price) AS value " +
    "FROM leads l JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage = 'Won' AND l.closed_at >= ? AND l.closed_at < ?" + scopeSql + " GROUP BY month"
  ).all(yearStart, yearEnd, ...scope.params);
  const forecastingEnabled = featureEnabled(user.tenant_id, "FORECASTING");
  const forecastRows = forecastingEnabled ? db.prepare(
    "SELECT CAST(substr(l.expected_close_date, 6, 2) AS INTEGER) AS month, l.stage, " +
    "SUM(ll.qty * ll.unit_price) AS value FROM leads l JOIN lead_lines ll ON ll.lead_id = l.id " +
    "WHERE l.stage IN (" + OPEN_STAGE_SQL + ") AND l.expected_close_date >= ? AND l.expected_close_date < ?" +
    scopeSql + " GROUP BY month, l.stage"
  ).all(yearStart, yearEnd, ...scope.params) : [];
  const actuals = Array(12).fill(0);
  const forecasts = Array(12).fill(0);
  actualRows.forEach(function (row) { actuals[row.month - 1] = row.value || 0; });
  forecastRows.forEach(function (row) {
    forecasts[row.month - 1] += (row.value || 0) * (STAGE_PROBABILITIES[row.stage] || 0) / 100;
  });
  const months = Array.from({ length: 12 }, function (_, index) {
    const monthTarget = visible.reduce(function (sum, member) {
      const entry = plan.byUser.get(member.id);
      return sum + (entry ? entry.monthly_targets[index] : 0);
    }, 0);
    return {
      month: index + 1,
      weight: plan.weights[index],
      target: monthTarget,
      actual: actuals[index],
      weighted_forecast: forecastingEnabled ? forecasts[index] : null,
      variance: actuals[index] - monthTarget,
      attainment: monthTarget > 0 ? actuals[index] / monthTarget * 100 : null
    };
  });
  const response = {
    year: year,
    annual_target: target,
    company_target: user.role === "admin" || user.role === "viewer" ? plan.amount : null,
    weight_source: plan.weight_source,
    territory_management_enabled: TERRITORY_MANAGEMENT_ENABLED,
    months: months,
    totals: {
      target: target,
      actual: actuals.reduce(function (sum, value) { return sum + value; }, 0),
      weighted_forecast: forecastingEnabled ? forecasts.reduce(function (sum, value) { return sum + value; }, 0) : null
    }
  };
  if (user.role === "admin" || user.role === "viewer") {
    response.allocations = {
      territories: plan.allocations,
      teams: plan.teamAllocations,
      users: Array.from(plan.byUser.values()).map(function (entry) {
        return {
          user_id: entry.user.id,
          name: entry.user.name,
          role: entry.user.role,
          territory_id: entry.user.territory_id,
          territory_name: entry.user.territory_active ? entry.user.territory_name : null,
          allocation_weight: entry.user.target_weight,
          annual_target: entry.annual_target
        };
      })
    };
  }
  return response;
}

function requireTerritoryManagement() {
  if (!TERRITORY_MANAGEMENT_ENABLED) throw new HttpError(404, "Territory management is disabled");
}

function territoryFields(body, current) {
  const pick = function (key, max) {
    return body[key] !== undefined ? str(body[key], max) : (current ? current[key] : "");
  };
  const result = {
    name: pick("name", 100),
    country: pick("country", 100),
    region: pick("region", 100),
    city: pick("city", 100),
    postal_code: pick("postal_code", 30),
    active: body.active === undefined ? (current ? current.active : 1) : (body.active === true ? 1 : body.active === false ? 0 : null),
    allocation_weight: body.allocation_weight === undefined
      ? (current ? current.allocation_weight : 1)
      : targetWeightFor(body.allocation_weight)
  };
  if (!result.name) throw new HttpError(400, "Territory name is required");
  if (!result.country && !result.region && !result.city && !result.postal_code) {
    throw new HttpError(400, "Set at least one geographic matching field");
  }
  if (result.active === null) throw new HttpError(400, "Active must be true or false");
  return result;
}

function territorySuggestion(location, actor) {
  const match = matchTerritory(location, actor.tenant_id);
  if (match.ambiguous) return { territory: null, owner: null, reason: "More than one territory matches; an admin must resolve the overlap." };
  if (!match.territory) return { territory: null, owner: null, reason: "No active territory matches this location." };
  let candidates = db.prepare(
    "SELECT u.id, u.name, u.target_weight, " +
    "(SELECT COUNT(*) FROM leads l WHERE l.tenant_id = u.tenant_id AND l.owner_id = u.id AND l.stage IN (" + OPEN_STAGE_SQL + ")) AS open_leads " +
    "FROM users u WHERE u.tenant_id = ? AND u.active = 1 AND u.role = 'sales' AND u.territory_id = ?"
  ).all(actor.tenant_id, match.territory.id);
  if (actor.role === "manager") candidates = candidates.filter(function (candidate) {
    return Boolean(db.prepare("SELECT 1 FROM users WHERE id = ? AND tenant_id = ? AND manager_id = ?").get(candidate.id, actor.tenant_id, actor.id));
  });
  candidates.sort(function (a, b) {
    const aLoad = a.open_leads / a.target_weight;
    const bLoad = b.open_leads / b.target_weight;
    return aLoad - bLoad || a.name.localeCompare(b.name);
  });
  return {
    territory: { id: match.territory.id, name: match.territory.name },
    owner: candidates.length ? { id: candidates[0].id, name: candidates[0].name } : null,
    reason: candidates.length ? "Suggested from the matching territory and current open-lead load. Confirm before assigning." :
      "The territory matches, but it has no eligible sales executives in your team."
  };
}

app.get("/api/territories", auth, h(function (req, res) {
  requireTerritoryManagement();
  let whereSql = " WHERE t.tenant_id = ?";
  const params = [req.user.tenant_id];
  if (req.user.role === "manager") {
    whereSql += " AND EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = t.tenant_id AND u.territory_id = t.id AND (u.id = ? OR u.manager_id = ?))";
    params.push(req.user.id, req.user.id);
  } else if (req.user.role === "sales") {
    whereSql += " AND EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = t.tenant_id AND u.territory_id = t.id AND u.id = ?)";
    params.push(req.user.id);
  }
  res.json(db.prepare(
    "SELECT t.*, COUNT(u.id) AS member_count FROM territories t LEFT JOIN users u ON u.tenant_id = t.tenant_id AND u.territory_id = t.id" +
    whereSql + " GROUP BY t.id ORDER BY t.active DESC, t.name"
  ).all(...params));
}));

app.post("/api/territories", auth, adminOnly, h(function (req, res) {
  requireTerritoryManagement();
  const territory = territoryFields(bodyObject(req), null);
  if (db.prepare("SELECT 1 FROM territories WHERE tenant_id = ? AND name = ? COLLATE NOCASE").get(req.user.tenant_id, territory.name)) {
    throw new HttpError(409, "A territory with this name already exists");
  }
  const stamp = now();
  const info = db.prepare(
    "INSERT INTO territories (tenant_id, name, country, region, city, postal_code, active, allocation_weight, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(req.user.tenant_id, territory.name, territory.country, territory.region, territory.city, territory.postal_code, territory.active, territory.allocation_weight, stamp, stamp);
  refreshLeadTerritories(req.user.tenant_id);
  res.status(201).json(db.prepare("SELECT * FROM territories WHERE id = ? AND tenant_id = ?").get(info.lastInsertRowid, req.user.tenant_id));
}));

app.patch("/api/territories/:id", auth, adminOnly, h(function (req, res) {
  requireTerritoryManagement();
  const id = idParam(req);
  const current = db.prepare("SELECT * FROM territories WHERE id = ? AND tenant_id = ?").get(id, req.user.tenant_id);
  if (!current) throw new HttpError(404, "Territory not found");
  const territory = territoryFields(bodyObject(req), current);
  if (db.prepare("SELECT 1 FROM territories WHERE tenant_id = ? AND name = ? COLLATE NOCASE AND id <> ?").get(req.user.tenant_id, territory.name, id)) {
    throw new HttpError(409, "A territory with this name already exists");
  }
  db.prepare(
    "UPDATE territories SET name = ?, country = ?, region = ?, city = ?, postal_code = ?, active = ?, allocation_weight = ?, updated_at = ? WHERE id = ? AND tenant_id = ?"
  ).run(territory.name, territory.country, territory.region, territory.city, territory.postal_code, territory.active, territory.allocation_weight, now(), id, req.user.tenant_id);
  refreshLeadTerritories(req.user.tenant_id);
  res.json(db.prepare("SELECT * FROM territories WHERE id = ? AND tenant_id = ?").get(id, req.user.tenant_id));
}));

app.post("/api/territories/suggest", auth, managerOrAdmin, h(function (req, res) {
  requireTerritoryManagement();
  res.json(territorySuggestion(readLocationFields(bodyObject(req), null), req.user));
}));

app.get("/api/targets/:year", auth, h(function (req, res) {
  res.json(targetReport(req.user, targetYear(req.params.year)));
}));

app.put("/api/targets/:year", auth, adminOnly, h(function (req, res) {
  const year = targetYear(req.params.year);
  const body = bodyObject(req);
  const amount = finiteNumber(body.amount, "Annual target must be a number zero or greater", 0);
  const existing = db.prepare("SELECT * FROM annual_targets WHERE tenant_id = ? AND year = ?").get(req.user.tenant_id, year);
  const weights = body.month_weights === undefined
    ? (existing ? JSON.parse(existing.month_weights) : defaultMonthWeights(year, req.user.tenant_id))
    : normalizeMonthWeights(body.month_weights);
  const source = body.month_weights === undefined
    ? (existing ? existing.weight_source : (rowsHaveHistory(year, req.user.tenant_id) ? "historical" : "equal"))
    : "manual";
  db.prepare(
    "INSERT INTO annual_targets (tenant_id, year, amount, month_weights, weight_source, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(tenant_id, year) DO UPDATE SET amount = excluded.amount, month_weights = excluded.month_weights, " +
    "weight_source = excluded.weight_source, updated_at = excluded.updated_at, updated_by = excluded.updated_by"
  ).run(req.user.tenant_id, year, amount, JSON.stringify(weights), source, now(), req.user.id);
  res.json(targetReport(req.user, year));
}));

app.get("/api/leads", auth, h(function (req, res) { res.json(listLeads(req.user, req.query)); }));

app.get("/api/overview", auth, h(function (req, res) { res.json(overview(req.user)); }));

function requireCollaboration(user) {
  if (!featureEnabled(user.tenant_id, "COLLABORATION")) throw new HttpError(403, "Collaboration is disabled for this workspace", { code: "FEATURE_DISABLED" });
}

function updateNotificationState(table, id, userId, body) {
  const action = body.action === undefined ? "read" : body.action;
  const updates = {
    read: "read_at = COALESCE(read_at, ?)",
    dismiss: "dismissed_at = ?, read_at = COALESCE(read_at, ?)",
    pin: "pinned_at = ?",
    unpin: "pinned_at = NULL"
  };
  if (!Object.prototype.hasOwnProperty.call(updates, action)) throw new HttpError(400, "Invalid notification action");
  const stamp = now();
  const values = action === "dismiss" ? [stamp, stamp] : action === "unpin" ? [] : [stamp];
  const extra = action === "dismiss" && table === "reminder_notifications"
    ? ", email_status = CASE WHEN email_status = 'pending' THEN 'off' ELSE email_status END" : "";
  const result = db.prepare("UPDATE " + table + " SET " + updates[action] + extra + " WHERE id = ? AND user_id = ? AND dismissed_at IS NULL")
    .run(...values, id, userId);
  if (!result.changes) throw new HttpError(404, "Notification not found");
}

function collaborationLead(user, id) {
  const lead = db.prepare("SELECT id, company, owner_id FROM leads WHERE id = ? AND tenant_id = ?").get(id, user.tenant_id);
  if (!lead || !canAccessLead(user, lead.owner_id)) throw new HttpError(404, "Lead not found");
  return lead;
}

function collaborationPeople(user, lead) {
  return db.prepare(
    "SELECT id, name, role FROM users WHERE tenant_id = ? AND active = 1 AND must_change_password = 0 AND id <> ? AND " +
    "(role IN ('admin','viewer') OR id = ? OR (role = 'manager' AND id = " +
    "(SELECT manager_id FROM users WHERE id = ? AND tenant_id = ?))) ORDER BY name, id"
  ).all(user.tenant_id, user.id, lead.owner_id, lead.owner_id, user.tenant_id);
}

function collaborationCustomer(user, id) {
  const record = db.prepare("SELECT id, tenant_id, manager_id, assigned_to, company FROM customer_records WHERE id = ? AND tenant_id = ?")
    .get(id, user.tenant_id);
  if (!record || !customerRecordVisible(record, user)) throw new HttpError(404, "Customer record not found");
  return record;
}

function customerCollaborationPeople(user, record) {
  return db.prepare("SELECT id, name, role FROM users WHERE tenant_id = ? AND active = 1 AND must_change_password = 0 AND id <> ? " +
    "AND (role IN ('admin','viewer') OR (role = 'manager' AND id = ?) OR (role = 'sales' AND manager_id = ?)) ORDER BY name, id")
    .all(user.tenant_id, user.id, record.manager_id, record.manager_id);
}

function customerCollaborationScope(user) {
  if (user.role === "admin" || user.role === "viewer") return { sql: "cr.tenant_id = ?", params: [user.tenant_id] };
  return { sql: "cr.tenant_id = ? AND cr.manager_id = ?", params: [user.tenant_id, user.role === "manager" ? user.id : (user.manager_id || null)] };
}

app.get("/api/leads/:id/collaboration/people", auth, h(function (req, res) {
  requireCollaboration(req.user);
  res.json(collaborationPeople(req.user, collaborationLead(req.user, idParam(req))));
}));

app.get("/api/customer-records/:id/collaboration/people", auth, h(function (req, res) {
  requireCollaboration(req.user);
  res.json(customerCollaborationPeople(req.user, collaborationCustomer(req.user, idParam(req))));
}));

function postCollaborationComment(user, id, body, customer) {
  if (!["comment", "instruction"].includes(body.kind)) throw new HttpError(400, "Choose comment or instruction");
  if (body.kind === "instruction" && !["admin", "manager"].includes(user.role)) throw new HttpError(403, "Only managers and admins can give instructions");
  if (typeof body.body !== "string" || !body.body.trim() || body.body.trim().length > 2000) throw new HttpError(400, "Enter a comment of 1 to 2,000 characters");
  if (!Array.isArray(body.mentions) || body.mentions.length > 50 ||
      body.mentions.some(function (value) { return !Number.isSafeInteger(value) || value <= 0; }) ||
      new Set(body.mentions).size !== body.mentions.length) throw new HttpError(400, "Select up to 50 distinct users to mention");
  if (body.reply_to != null && (!Number.isSafeInteger(body.reply_to) || body.reply_to <= 0)) throw new HttpError(400, "Invalid reply");
  return db.transaction(function () {
    const record = customer ? collaborationCustomer(user, id) : collaborationLead(user, id);
    const eligible = new Set((customer ? customerCollaborationPeople(user, record) : collaborationPeople(user, record)).map(function (person) { return person.id; }));
    if (body.mentions.some(function (value) { return !eligible.has(value); })) throw new HttpError(400, "A mentioned user cannot access this record");
    if (body.reply_to != null && !db.prepare("SELECT id FROM collaboration_comments WHERE id = ? AND tenant_id = ? AND lead_id IS ? AND customer_record_id IS ?")
      .get(body.reply_to, user.tenant_id, customer ? null : id, customer ? id : null)) throw new HttpError(400, "Reply must reference this conversation");
    const stamp = now();
    const comment = db.prepare("INSERT INTO collaboration_comments (tenant_id, lead_id, customer_record_id, reply_to, company_snapshot, author_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(user.tenant_id, customer ? null : id, customer ? id : null, body.reply_to || null, record.company, user.id, body.kind, body.body.trim(), stamp);
    const commentId = Number(comment.lastInsertRowid);
    const mention = db.prepare("INSERT INTO collaboration_mentions (comment_id, user_id) VALUES (?, ?)");
    const notify = db.prepare("INSERT INTO collaboration_notifications (tenant_id, user_id, comment_id, kind, created_at) VALUES (?, ?, ?, ?, ?)");
    function notifyUser(userId, kind) {
      try { notify.run(user.tenant_id, userId, commentId, kind, stamp); }
      catch (error) { throw new Error("Unable to record collaboration notification", { cause: error }); }
    }
    const ownerId = customer ? record.assigned_to : record.owner_id;
    body.mentions.forEach(function (userId) {
      mention.run(commentId, userId);
      notifyUser(userId, body.kind === "instruction" && userId === ownerId ? "instruction" : "mention");
    });
    if (body.kind === "instruction" && eligible.has(ownerId) && !body.mentions.includes(ownerId)) {
      notifyUser(ownerId, "instruction");
    }
    if (!customer && body.kind === "instruction") {
      recordAutomaticReview(id, user, "instruction_review", "comment:" + commentId, stamp);
    }
    return commentId;
  })();
}

app.post("/api/leads/:id/collaboration/comments", auth, h(function (req, res) {
  requireCollaboration(req.user);
  res.status(201).json({ id: postCollaborationComment(req.user, idParam(req), bodyObject(req), false) });
}));

app.post("/api/customer-records/:id/collaboration/comments", auth, h(function (req, res) {
  requireCollaboration(req.user);
  res.status(201).json({ id: postCollaborationComment(req.user, idParam(req), bodyObject(req), true) });
}));

app.get("/api/collaboration/comments", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const scope = userScope(req.user, "l");
  const customerScope = customerCollaborationScope(req.user);
  const page = positiveInt(req.query.page, 1, "Page", 1000000);
  const pageSize = positiveInt(req.query.page_size, 25, "Page size", 100);
  const q = str(req.query.q, 200);
  const params = [req.user.tenant_id, ...scope.params, ...customerScope.params];
  let visible = "((" + scope.sql + ") OR (" + customerScope.sql + ")";
  if (req.user.role === "admin") { visible += " OR ((c.lead_id IS NOT NULL AND l.id IS NULL) OR (c.customer_record_id IS NOT NULL AND cr.id IS NULL))"; }
  visible += ")";
  let where = " WHERE c.tenant_id = ? AND " + visible;
  if (req.query.lead_id !== undefined) {
    if (req.query.customer_record_id !== undefined) throw new HttpError(400, "Choose one conversation record");
    const leadId = positiveInt(req.query.lead_id, null, "Lead", Number.MAX_SAFE_INTEGER);
    collaborationLead(req.user, leadId);
    where += " AND c.lead_id = ?"; params.push(leadId);
  }
  if (req.query.customer_record_id !== undefined) {
    const customerId = positiveInt(req.query.customer_record_id, null, "Customer", Number.MAX_SAFE_INTEGER);
    collaborationCustomer(req.user, customerId);
    where += " AND c.customer_record_id = ?"; params.push(customerId);
  }
  if (q) {
    where += " AND (instr(lower(c.body), lower(?)) > 0 OR instr(lower(c.company_snapshot), lower(?)) > 0 " +
      "OR instr(lower(COALESCE(l.company, cr.company, '')), lower(?)) > 0 OR instr(lower(u.name), lower(?)) > 0 " +
      "OR EXISTS (SELECT 1 FROM collaboration_mentions sm JOIN users su ON su.id = sm.user_id " +
      "WHERE sm.comment_id = c.id AND instr(lower(su.name), lower(?)) > 0))";
    params.push(q, q, q, q, q);
  }
  const from = " FROM collaboration_comments c LEFT JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id" +
    " LEFT JOIN customer_records cr ON cr.id = c.customer_record_id AND cr.tenant_id = c.tenant_id" +
    " JOIN users u ON u.id = c.author_id AND u.tenant_id = c.tenant_id";
  const total = db.prepare("SELECT COUNT(*) AS count" + from + where).get(...params).count;
  const items = db.prepare("SELECT c.id, c.lead_id, c.customer_record_id, c.reply_to, COALESCE(l.company, cr.company, c.company_snapshot) AS company, " +
    "CASE WHEN c.lead_id IS NOT NULL AND l.id IS NULL THEN 1 ELSE 0 END AS deleted_lead, " +
    "CASE WHEN c.customer_record_id IS NOT NULL AND cr.id IS NULL THEN 1 ELSE 0 END AS deleted_customer, c.kind, c.body, c.created_at, u.name AS author_name, " +
    "(SELECT group_concat(mu.name, ', ') FROM collaboration_mentions m JOIN users mu ON mu.id = m.user_id WHERE m.comment_id = c.id) AS mentioned_names" +
    from + where + " ORDER BY c.id DESC LIMIT ? OFFSET ?").all(...params, pageSize, (page - 1) * pageSize);
  res.json({ items: items, total: total, page: page, pages: Math.ceil(total / pageSize) });
}));

app.get("/api/collaboration/notifications", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const scope = userScope(req.user, "l");
  const customerScope = customerCollaborationScope(req.user);
  const from = " FROM collaboration_notifications n JOIN collaboration_comments c ON c.id = n.comment_id AND c.tenant_id = n.tenant_id " +
    "LEFT JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id " +
    "LEFT JOIN customer_records cr ON cr.id = c.customer_record_id AND cr.tenant_id = c.tenant_id " +
    "WHERE n.tenant_id = ? AND n.user_id = ? AND n.dismissed_at IS NULL AND ((" + scope.sql + ") OR (" + customerScope.sql + "))";
  const params = [req.user.tenant_id, req.user.id, ...scope.params, ...customerScope.params];
  const unread = db.prepare("SELECT COUNT(*) AS count" + from + " AND n.read_at IS NULL").get(...params).count;
  const unreadKinds = db.prepare("SELECT COUNT(CASE WHEN n.kind='mention' THEN 1 END) AS mentions, " +
    "COUNT(CASE WHEN n.kind='instruction' THEN 1 END) AS instructions" + from + " AND n.read_at IS NULL").get(...params);
  const items = db.prepare("SELECT n.id, n.kind, n.created_at, n.read_at, n.pinned_at, c.lead_id, c.customer_record_id, " +
    "(SELECT name FROM users WHERE id=c.author_id) AS author_name, COALESCE(l.company, cr.company) AS company" + from + " ORDER BY n.pinned_at IS NULL, n.id DESC LIMIT 100").all(...params);
  res.json({ items: items, unread_count: unread, unread_kinds: unreadKinds, limit: 100 });
}));

app.patch("/api/collaboration/notifications/:id/read", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const scope = userScope(req.user, "l");
  const customerScope = customerCollaborationScope(req.user);
  db.transaction(function () {
    const notification = db.prepare("SELECT n.id FROM collaboration_notifications n " +
      "JOIN collaboration_comments c ON c.id = n.comment_id AND c.tenant_id = n.tenant_id " +
      "LEFT JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id " +
      "LEFT JOIN customer_records cr ON cr.id = c.customer_record_id AND cr.tenant_id = c.tenant_id " +
      "WHERE n.id = ? AND n.tenant_id = ? AND n.user_id = ? AND n.dismissed_at IS NULL AND ((" + scope.sql + ") OR (" + customerScope.sql + "))")
      .get(idParam(req), req.user.tenant_id, req.user.id, ...scope.params, ...customerScope.params);
    if (!notification) throw new HttpError(404, "Notification not found");
    updateNotificationState("collaboration_notifications", notification.id, req.user.id, req.body === undefined ? {} : bodyObject(req));
  })();
  res.json({ ok: true });
}));

function accessibleThread(user, id) {
  requireCollaboration(user);
  const thread = db.prepare(
    "SELECT t.*, l.owner_id, l.company FROM collaboration_threads t " +
    "JOIN leads l ON l.id = t.lead_id AND l.tenant_id = t.tenant_id " +
    "WHERE t.id = ? AND t.tenant_id = ? AND EXISTS (SELECT 1 FROM collaboration_thread_members m " +
    "WHERE m.thread_id = t.id AND m.user_id = ? AND m.left_at IS NULL)"
  ).get(id, user.tenant_id, user.id);
  if (!thread || !canAccessLead(user, thread.owner_id)) throw new HttpError(404, "Conversation not found");
  return thread;
}

function threadMessageVisible(user, threadId, messageId) {
  return Boolean(db.prepare(
    "SELECT 1 FROM collaboration_thread_members WHERE thread_id = ? AND user_id = ? AND joined_after < ? AND (left_after IS NULL OR left_after >= ?)"
  ).get(threadId, user.id, messageId, messageId));
}

function threadRecipients(user, lead, ids, kind) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 ||
      ids.some(function (id) { return !Number.isSafeInteger(id) || id <= 0; }) || new Set(ids).size !== ids.length) {
    throw new HttpError(400, "Select 1 to 50 distinct recipients");
  }
  const people = collaborationPeople(user, lead);
  const eligible = new Set(people.map(function (person) { return person.id; }));
  if (ids.some(function (id) { return !eligible.has(id); })) throw new HttpError(400, "A recipient cannot access this lead");
  if (kind === "direct" && ids.length !== 1) throw new HttpError(400, "Direct messages require exactly one recipient");
  if (kind === "broadcast" && user.role === "manager") {
    const reports = new Set(db.prepare("SELECT id FROM users WHERE tenant_id = ? AND manager_id = ? AND active = 1")
      .all(user.tenant_id, user.id).map(function (row) { return row.id; }));
    if (ids.some(function (id) { return !reports.has(id); })) throw new HttpError(403, "Managers can broadcast only to their direct team");
  }
}

function threadText(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 2000) throw new HttpError(400, "Enter text of 1 to 2,000 characters");
  return value.trim();
}

function writeThreadMessage(user, thread, kind, text, voice, action) {
  const stamp = now();
  let metadata = null;
  if (action !== undefined) {
    if (!action || typeof action !== "object" || Array.isArray(action)) throw new HttpError(400, "Invalid message action");
    const categories = ["information", "action_required", "approval_required", "follow_up_required", "escalation"];
    const priorities = ["urgent", "high", "normal", "information"];
    if (!categories.includes(action.category) || !priorities.includes(action.priority)) throw new HttpError(400, "Choose a message type and priority");
    let assignee = null, due = null, reminder = null;
    if (action.category !== "information") {
      if (!Number.isSafeInteger(action.assignee_id) || action.assignee_id === user.id) throw new HttpError(400, "Choose a recipient for this action");
      assignee = db.prepare("SELECT u.id,u.tenant_id,u.role FROM collaboration_thread_members m " +
        "JOIN users u ON u.id=m.user_id AND u.tenant_id=? WHERE m.thread_id=? AND m.user_id=? " +
        "AND m.left_at IS NULL AND u.active=1 AND u.must_change_password=0 AND u.role<>'viewer'")
        .get(user.tenant_id, thread.id, action.assignee_id);
      if (!assignee || !canAccessLead(assignee, thread.owner_id)) throw new HttpError(400, "Recipient cannot act on this conversation");
      if (action.due_at !== undefined && action.due_at !== null && action.due_at !== "") due = utcSchedule(action.due_at);
      if (action.reminder_at !== undefined && action.reminder_at !== null && action.reminder_at !== "") reminder = utcSchedule(action.reminder_at);
    } else if ((action.assignee_id !== undefined && action.assignee_id !== null) ||
        (action.due_at !== undefined && action.due_at !== null && action.due_at !== "") ||
        (action.reminder_at !== undefined && action.reminder_at !== null && action.reminder_at !== "")) {
      throw new HttpError(400, "Information messages cannot have an assignee, due date or reminder");
    }
    metadata = { category: action.category, priority: action.priority, assignee: assignee, due: due, reminder: reminder };
  }
  const expires = voice ? new Date(Date.parse(stamp) + 90 * 86400000).toISOString() : null;
  const result = db.prepare(
    "INSERT INTO collaboration_thread_messages(thread_id,author_id,kind,body,created_at,audio_type,audio_size,audio_sha256,audio_expires_at) VALUES (?,?,?,?,?,?,?,?,?)"
  ).run(thread.id, user.id, kind, text, stamp, voice ? voice.type : null, voice ? voice.data.length : null,
    voice ? crypto.createHash("sha256").update(voice.data).digest("hex") : null, expires);
  const messageId = Number(result.lastInsertRowid);
  if (metadata) db.prepare("INSERT INTO collaboration_message_actions(message_id,category,priority,assignee_id,due_at,reminder_at,status,updated_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(messageId, metadata.category, metadata.priority, metadata.assignee ? metadata.assignee.id : null, metadata.due, metadata.reminder,
      metadata.assignee ? "pending" : "information", stamp);
  if (voice) db.prepare("INSERT INTO collaboration_voice_blobs(message_id,data,expires_at) VALUES (?,?,?)").run(messageId, voice.data, expires);
  const recipients = db.prepare(
    "SELECT u.* FROM collaboration_thread_members m JOIN users u ON u.id = m.user_id AND u.tenant_id = ? " +
    "WHERE m.thread_id = ? AND m.left_at IS NULL AND u.active = 1 AND u.must_change_password = 0 AND u.id <> ?"
  ).all(user.tenant_id, thread.id, user.id);
  const notify = db.prepare("INSERT INTO collaboration_thread_notifications(user_id,message_id,created_at) VALUES (?,?,?)");
  recipients.filter(function (recipient) { return canAccessLead(recipient, thread.owner_id); }).forEach(function (recipient) {
    notify.run(recipient.id, messageId, stamp);
  });
  return messageId;
}

app.post("/api/collaboration/threads", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const body = bodyObject(req);
  if (!["direct", "channel", "broadcast", "war_room"].includes(body.kind)) throw new HttpError(400, "Choose a conversation type");
  if (body.kind === "broadcast" && !["admin", "manager"].includes(req.user.role)) throw new HttpError(403, "Only managers and admins can broadcast");
  if (!Number.isSafeInteger(body.lead_id) || body.lead_id <= 0) throw new HttpError(400, "Choose a lead");
  const title = threadText(body.title);
  if (title.length > 120) throw new HttpError(400, "Title must be at most 120 characters");
  const text = threadText(body.body);
  const id = db.transaction(function () {
    const lead = collaborationLead(req.user, body.lead_id);
    threadRecipients(req.user, lead, body.recipients, body.kind);
    const stamp = now();
    const result = db.prepare("INSERT INTO collaboration_threads(tenant_id,lead_id,kind,title,created_by,created_at) VALUES (?,?,?,?,?,?)")
      .run(req.user.tenant_id, lead.id, body.kind, title, req.user.id, stamp);
    const threadId = Number(result.lastInsertRowid);
    const add = db.prepare("INSERT INTO collaboration_thread_members(thread_id,user_id,added_by,joined_at,joined_after) VALUES (?,?,?,?,0)");
    [req.user.id].concat(body.recipients).forEach(function (recipient) { add.run(threadId, recipient, req.user.id, stamp); });
    writeThreadMessage(req.user, { id: threadId, owner_id: lead.owner_id }, "text", text, null, body.action);
    return threadId;
  })();
  res.status(201).json({ id: id });
}));

app.get("/api/collaboration/threads", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const page = positiveInt(req.query.page, 1, "Page", 1000000);
  const size = positiveInt(req.query.page_size, 25, "Page size", 100);
  const scope = userScope(req.user, "l");
  const where = " WHERE t.tenant_id = ? AND " + scope.sql +
    " AND EXISTS (SELECT 1 FROM collaboration_thread_members a WHERE a.thread_id=t.id AND a.user_id=? AND a.left_at IS NULL)";
  const from = " FROM collaboration_threads t JOIN leads l ON l.id=t.lead_id AND l.tenant_id=t.tenant_id";
  const params = [req.user.tenant_id, ...scope.params, req.user.id];
  const total = db.prepare("SELECT COUNT(*) AS n" + from + where).get(...params).n;
  const items = db.prepare("SELECT t.id,t.lead_id,t.kind,t.title,t.created_by,t.created_at,l.company" + from + where +
    " ORDER BY COALESCE((SELECT MAX(x.id) FROM collaboration_thread_messages x WHERE x.thread_id=t.id AND EXISTS " +
    "(SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=x.thread_id AND m.user_id=? AND m.joined_after<x.id " +
    "AND (m.left_after IS NULL OR m.left_after>=x.id))), 0) DESC, t.id DESC LIMIT ? OFFSET ?")
    .all(...params, req.user.id, size, (page - 1) * size);
  const latest = db.prepare("SELECT x.body, x.created_at, u.name AS author_name FROM collaboration_thread_messages x " +
    "JOIN users u ON u.id=x.author_id WHERE x.thread_id=? AND EXISTS (SELECT 1 FROM collaboration_thread_members m " +
    "WHERE m.thread_id=x.thread_id AND m.user_id=? AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id)) ORDER BY x.id DESC LIMIT 1");
  const unread = db.prepare("SELECT COUNT(*) AS n FROM collaboration_thread_notifications n " +
    "JOIN collaboration_thread_messages x ON x.id=n.message_id WHERE x.thread_id=? AND n.user_id=? AND n.read_at IS NULL " +
    "AND n.dismissed_at IS NULL AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=x.thread_id " +
    "AND m.user_id=? AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id))");
  items.forEach(function (item) {
    item.latest = latest.get(item.id, req.user.id) || null;
    item.unread_count = unread.get(item.id, req.user.id, req.user.id).n;
  });
  res.json({ items: items, total: total, page: page, pages: Math.ceil(total / size) });
}));

app.get("/api/collaboration/threads/:id", auth, h(function (req, res) {
  const thread = accessibleThread(req.user, idParam(req));
  const members = db.prepare("SELECT u.id,u.name,u.tenant_id,u.role,u.active,u.must_change_password FROM collaboration_thread_members m JOIN users u ON u.id=m.user_id " +
    "WHERE m.thread_id=? AND m.left_at IS NULL AND u.tenant_id=? ORDER BY u.name,u.id").all(thread.id, req.user.tenant_id)
    .map(function (member) { return { id: member.id, name: member.name, action_eligible: Boolean(member.active && !member.must_change_password &&
      member.role !== "viewer" && canAccessLead(member, thread.owner_id)) }; });
  res.json({ id: thread.id, lead_id: thread.lead_id, company: thread.company, kind: thread.kind, title: thread.title,
    created_by: thread.created_by, members: members });
}));

app.post("/api/collaboration/threads/:id/members", auth, h(function (req, res) {
  const id = idParam(req);
  const body = bodyObject(req);
  db.transaction(function () {
    const thread = accessibleThread(req.user, id);
    if (thread.created_by !== req.user.id || !["channel", "war_room"].includes(thread.kind)) throw new HttpError(403, "Only the creator can manage group members");
    const lead = { owner_id: thread.owner_id };
    threadRecipients(req.user, lead, body.recipients, thread.kind);
    const latest = db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM collaboration_thread_messages WHERE thread_id=?").get(id).id;
    const add = db.prepare("INSERT INTO collaboration_thread_members(thread_id,user_id,added_by,joined_at,joined_after) VALUES (?,?,?,?,?)");
    body.recipients.forEach(function (recipient) {
      if (db.prepare("SELECT 1 FROM collaboration_thread_members WHERE thread_id=? AND user_id=? AND left_at IS NULL").get(id, recipient)) {
        throw new HttpError(409, "A user is already a member");
      }
      add.run(id, recipient, req.user.id, now(), latest);
    });
  })();
  res.status(201).json({ ok: true });
}));

app.post("/api/collaboration/threads/:id/leave", auth, h(function (req, res) {
  const id = idParam(req);
  db.transaction(function () {
    const thread = accessibleThread(req.user, id);
    if (thread.created_by === req.user.id && ["channel", "war_room"].includes(thread.kind) &&
        db.prepare("SELECT COUNT(*) AS n FROM collaboration_thread_members WHERE thread_id=? AND left_at IS NULL").get(id).n > 1) {
      throw new HttpError(409, "Remove the other members before leaving your group");
    }
    const latest = db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM collaboration_thread_messages WHERE thread_id=?").get(id).id;
    db.prepare("UPDATE collaboration_thread_members SET left_at=?,left_after=?,removed_by=? WHERE thread_id=? AND user_id=? AND left_at IS NULL")
      .run(now(), latest, req.user.id, thread.id, req.user.id);
  })();
  res.json({ ok: true });
}));

app.post("/api/collaboration/threads/:id/remove-member", auth, h(function (req, res) {
  const id = idParam(req);
  const body = bodyObject(req);
  if (!Number.isSafeInteger(body.user_id) || body.user_id <= 0 || body.user_id === req.user.id) throw new HttpError(400, "Choose another member");
  db.transaction(function () {
    const thread = accessibleThread(req.user, id);
    if (thread.created_by !== req.user.id || !["channel", "war_room"].includes(thread.kind)) throw new HttpError(403, "Only the creator can manage group members");
    const latest = db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM collaboration_thread_messages WHERE thread_id=?").get(id).id;
    const result = db.prepare("UPDATE collaboration_thread_members SET left_at=?,left_after=?,removed_by=? WHERE thread_id=? AND user_id=? AND left_at IS NULL")
      .run(now(), latest, req.user.id, id, body.user_id);
    if (!result.changes) throw new HttpError(404, "Member not found");
  })();
  res.json({ ok: true });
}));

app.get("/api/collaboration/threads/:id/messages", auth, h(function (req, res) {
  const thread = accessibleThread(req.user, idParam(req));
  const page = positiveInt(req.query.page, 1, "Page", 1000000);
  const size = positiveInt(req.query.page_size, 25, "Page size", 100);
  const q = str(req.query.q, 200);
  const where = " WHERE x.thread_id=? AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=x.thread_id " +
    "AND m.user_id=? AND m.joined_after < x.id AND (m.left_after IS NULL OR m.left_after >= x.id)) " +
    "AND (?='' OR instr(lower(x.body),lower(?))>0)";
  const params = [thread.id, req.user.id, q, q];
  const total = db.prepare("SELECT COUNT(*) AS n FROM collaboration_thread_messages x" + where).get(...params).n;
  const items = db.prepare("SELECT x.id,x.author_id,u.name AS author_name,x.kind,x.body,x.created_at,x.audio_type,x.audio_size,x.audio_expires_at, " +
    "a.category,a.priority,a.assignee_id,a.due_at,a.reminder_at,a.version,a.status AS action_status,a.resolved_at,au.name AS assignee_name " +
    "FROM collaboration_thread_messages x JOIN users u ON u.id=x.author_id " +
    "LEFT JOIN collaboration_message_actions a ON a.message_id=x.id LEFT JOIN users au ON au.id=a.assignee_id" + where + " ORDER BY x.id DESC LIMIT ? OFFSET ?")
    .all(...params, size, (page - 1) * size);
  const receiptRecipients = db.prepare("SELECT u.id, u.tenant_id, u.role, n.read_at FROM collaboration_thread_notifications n " +
    "JOIN users u ON u.id=n.user_id AND u.tenant_id=? JOIN collaboration_thread_members m " +
    "ON m.thread_id=? AND m.user_id=u.id AND m.left_at IS NULL " +
    "WHERE n.message_id=? AND m.joined_after<? AND (m.left_after IS NULL OR m.left_after>=?) AND u.active=1");
  items.forEach(function (item) {
    if (item.author_id !== req.user.id) return;
    const recipients = receiptRecipients.all(req.user.tenant_id, thread.id, item.id, item.id, item.id)
      .filter(function (recipient) { return canAccessLead(recipient, thread.owner_id); });
    item.receipts = { read: recipients.filter(function (recipient) { return !!recipient.read_at; }).length, total: recipients.length };
  });
  res.json({ items: items, total: total, page: page, pages: Math.ceil(total / size) });
}));

app.patch("/api/collaboration/threads/:id/read", auth, h(function (req, res) {
  db.transaction(function () {
    const thread = accessibleThread(req.user, idParam(req));
    db.prepare("UPDATE collaboration_thread_notifications SET read_at=COALESCE(read_at, ?) " +
      "WHERE user_id=? AND dismissed_at IS NULL AND message_id IN (SELECT x.id FROM collaboration_thread_messages x " +
      "WHERE x.thread_id=? AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=x.thread_id " +
      "AND m.user_id=? AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id)))")
      .run(now(), req.user.id, thread.id, req.user.id);
  })();
  res.json({ ok: true });
}));

app.post("/api/collaboration/threads/:id/messages", auth, h(function (req, res) {
  const id = idParam(req), body = bodyObject(req), text = threadText(body.body);
  const messageId = db.transaction(function () {
    const thread = accessibleThread(req.user, id);
    if (thread.kind === "broadcast") throw new HttpError(403, "Broadcasts do not accept replies");
    return writeThreadMessage(req.user, thread, "text", text, null, body.action);
  })();
  res.status(201).json({ id: messageId });
}));

app.patch("/api/collaboration/threads/:id/messages/:messageId/action", auth, h(function (req, res) {
  const threadId = idParam(req), messageId = positiveInt(req.params.messageId, null, "Message", Number.MAX_SAFE_INTEGER);
  const body = bodyObject(req);
  db.transaction(function () {
    const thread = accessibleThread(req.user, threadId);
    if (!threadMessageVisible(req.user, thread.id, messageId)) throw new HttpError(404, "Message not found");
    const action = db.prepare("SELECT a.*,x.author_id FROM collaboration_message_actions a JOIN collaboration_thread_messages x ON x.id=a.message_id " +
      "WHERE a.message_id=? AND x.thread_id=?").get(messageId, thread.id);
    if (!action || (action.assignee_id !== req.user.id && action.author_id !== req.user.id)) throw new HttpError(404, "Action not found");
    if (["information", "completed", "approved", "rejected"].includes(action.status)) throw new HttpError(409, "Action has already been resolved");
    if (body.schedule !== undefined) {
      if (Object.keys(body).some(function (key) { return !["schedule", "expected_version"].includes(key); }) ||
          !Number.isSafeInteger(body.expected_version) || !body.schedule || typeof body.schedule !== "object" || Array.isArray(body.schedule) ||
          Object.keys(body.schedule).some(function (key) { return !["priority", "due_at", "reminder_at"].includes(key); }) ||
          !["priority", "due_at", "reminder_at"].every(function (key) { return Object.prototype.hasOwnProperty.call(body.schedule, key); }) ||
          !["urgent", "high", "normal", "information"].includes(body.schedule.priority)) throw new HttpError(400, "Invalid action schedule");
      if (body.expected_version !== action.version) throw new HttpError(409, "Action changed; refresh and review it");
      const due = body.schedule.due_at === null ? null : utcSchedule(body.schedule.due_at);
      const reminder = body.schedule.reminder_at === null ? null : utcSchedule(body.schedule.reminder_at);
      db.prepare("UPDATE collaboration_message_actions SET priority=?,due_at=?,reminder_at=?,updated_at=?,version=version+1 WHERE message_id=?")
        .run(body.schedule.priority, due, reminder, now(), messageId);
    } else {
      if (action.assignee_id !== req.user.id) throw new HttpError(404, "Action not found");
      if (Object.keys(body).length !== 1) throw new HttpError(400, "Invalid action status request");
      const decision = body.status;
      const choices = ["pending", "in_progress", "waiting", "escalated", "rejected"]
        .concat(action.category === "approval_required" ? ["approved"] : ["completed"]);
      if (!choices.includes(decision)) throw new HttpError(400, "Choose a valid action outcome");
      if (decision === action.status) throw new HttpError(409, "Action already has this status");
      const terminal = ["completed", "approved", "rejected"].includes(decision), stamp = now();
      db.prepare("UPDATE collaboration_message_actions SET status=?,resolved_at=?,resolved_by=?,updated_at=?,version=version+1 WHERE message_id=?")
        .run(decision, terminal ? stamp : null, terminal ? req.user.id : null, stamp, messageId);
    }
  })();
  res.json({ ok: true });
}));

const ACTIVE_ACTION_SQL = "'pending','in_progress','waiting','escalated'";
function collaborationActionScope(user, leadId) {
  const scope = userScope(user, "l");
  const from = " FROM collaboration_message_actions a JOIN collaboration_thread_messages x ON x.id=a.message_id " +
    "JOIN collaboration_threads t ON t.id=x.thread_id JOIN leads l ON l.id=t.lead_id AND l.tenant_id=t.tenant_id " +
    "JOIN users u ON u.id=x.author_id WHERE a.assignee_id=? AND t.tenant_id=? AND " + scope.sql +
    " AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? AND m.left_at IS NULL) " +
    "AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? " +
    "AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id))" + (leadId ? " AND l.id=?" : "");
  const params = [user.id, user.tenant_id, ...scope.params, user.id, user.id];
  if (leadId) params.push(leadId);
  return { from: from, params: params };
}
function collaborationActionSelect(scope) {
  return "SELECT x.id AS message_id,x.body,x.created_at,u.name AS author_name,t.id AS thread_id,t.title,l.id AS lead_id,l.company, " +
    "a.category,a.priority,a.due_at,a.reminder_at,a.status,a.resolved_at,a.updated_at,a.version" + scope.from;
}
function activeCollaborationActions(user, leadId, from, to) {
  const scoped = collaborationActionScope(user, leadId);
  let where = " AND a.status IN (" + ACTIVE_ACTION_SQL + ")";
  const params = scoped.params.slice();
  if (from && to) {
    where += " AND a.due_at IS NOT NULL AND substr(a.due_at,1,10) BETWEEN ? AND ?";
    params.push(from, to);
  }
  const total = db.prepare("SELECT COUNT(*) AS count" + scoped.from + where).get(...params).count;
  const items = db.prepare(collaborationActionSelect(scoped) + where +
    " ORDER BY a.due_at IS NULL,a.due_at,CASE a.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,x.id DESC LIMIT 100").all(...params);
  return { items: items, total: total, limit: 100 };
}

function attachOpportunityHealth(user, leads) {
  const active = leads.filter(function (lead) { return OPEN_STAGES.includes(lead.stage); });
  leads.forEach(function (lead) { lead.opportunity_health = null; });
  if (!active.length) return leads;

  const today = now().slice(0, 10);
  const currentTime = Date.parse(now());
  const todayTime = Date.parse(today + "T00:00:00.000Z");
  const byId = new Map();
  active.forEach(function (lead) {
    byId.set(lead.id, {
      lead: lead,
      activity: null,
      stageChanged: null,
      events: [],
      actions: []
    });
  });
  const ids = active.map(function (lead) { return lead.id; });
  const chunks = [];
  for (let index = 0; index < ids.length; index += 300) chunks.push(ids.slice(index, index + 300));

  chunks.forEach(function (chunk) {
    const placeholders = chunk.map(function () { return "?"; }).join(",");
    db.prepare(
      "SELECT lead_id, MAX(created_at) AS latest FROM activities WHERE lead_id IN (" + placeholders + ") " +
      "AND type <> 'assistant_draft' AND NOT (type = 'task' AND note LIKE 'My Day %') GROUP BY lead_id"
    ).all(...chunk).forEach(function (row) { byId.get(row.lead_id).activity = row.latest; });
    db.prepare(
      "SELECT lead_id, MAX(created_at) AS latest FROM lead_stage_history WHERE lead_id IN (" + placeholders + ") GROUP BY lead_id"
    ).all(...chunk).forEach(function (row) { byId.get(row.lead_id).stageChanged = row.latest; });
    db.prepare(
      "SELECT e.lead_id, e.kind, e.due_at FROM my_day_events e JOIN leads l ON l.id=e.lead_id " +
      "WHERE l.tenant_id=? AND e.assigned_to=l.owner_id AND e.completed_at IS NULL AND e.cancelled_at IS NULL " +
      "AND e.lead_id IN (" + placeholders + ")"
    ).all(user.tenant_id, ...chunk).forEach(function (row) { byId.get(row.lead_id).events.push(row); });
  });

  const collaborationEnabled = featureEnabled(user.tenant_id, "COLLABORATION");
  if (collaborationEnabled) {
    const scoped = collaborationActionScope(user, null);
    chunks.forEach(function (chunk) {
      const placeholders = chunk.map(function () { return "?"; }).join(",");
      db.prepare(
        "SELECT l.id AS lead_id, a.category, a.due_at, a.status" + scoped.from +
        " AND a.status IN (" + ACTIVE_ACTION_SQL + ") AND l.id IN (" + placeholders + ")"
      ).all(...scoped.params, ...chunk).forEach(function (row) { byId.get(row.lead_id).actions.push(row); });
    });
  }

  function daysSince(value) {
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return null;
    return Math.floor((todayTime - Date.parse(new Date(timestamp).toISOString().slice(0, 10) + "T00:00:00.000Z")) / 86400000);
  }
  function isOverdue(value) {
    if (!value) return false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value < today;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) && timestamp < currentTime;
  }
  function healthFor(record) {
    const lead = record.lead;
    const factors = [];
    const unassessed = [];
    let penalty = 0;
    const recommendations = Object.create(null);
    function add(code, label, points, reason, recommendation) {
      factors.push({ code: code, label: label, points: points, reason: reason });
      penalty += points;
      recommendations[code] = { code: code, action: recommendation, reason: reason };
    }

    if (!lead.next_followup) {
      add("missing_follow_up", "Missing Follow-Up", 10,
        lead.followup_defer_reason ? "No follow-up date is set; deferral reason: " + lead.followup_defer_reason : "No follow-up date is set.",
        "Create a follow-up and set its due date this week, or record a deferral reason.");
    }
    if (!lead.next_followup && !record.events.length && !record.actions.length) {
      add("missing_next_action", "Missing Next Action", 10,
        "No follow-up date or active scheduled task visible to this user is recorded.",
        "Create a dated follow-up this week or schedule a task.");
    }

    const activityAge = record.activity ? daysSince(record.activity) : null;
    if (!record.activity || activityAge >= 14) {
      add("no_activity", "No Activity", 20,
        record.activity ? "The latest logged activity was " + activityAge + " days ago." : "No activity is logged for this opportunity.",
        "Schedule customer contact and record the outcome.");
    }

    if (lead.expected_close_date) {
      const closeDays = daysSince(lead.expected_close_date + "T00:00:00.000Z");
      if (closeDays !== null && closeDays <= 7) {
        add("close_date_approaching", "Expected Close Date Approaching", 10,
          closeDays < 0 ? "The expected close date passed " + Math.abs(closeDays) + " days ago." :
            "The expected close date is " + closeDays + " days away.",
          "Review the expected close date and agree the next close step.");
      }
    } else {
      unassessed.push({ code: "close_date_approaching", reason: "No expected close date is set, so proximity cannot be assessed." });
    }

    const stageAge = record.stageChanged ? daysSince(record.stageChanged) : null;
    if (stageAge === null) {
      unassessed.push({ code: "stalled_stage", reason: "No recorded stage transition is available to establish stage age." });
    } else if (stageAge >= 14) {
      add("stalled_stage", "Stalled Stage", 15,
        "The current stage has not changed in " + stageAge + " days.",
        "Review stage progress; update the stage only when supported by recorded evidence.");
    }

    const overdueItems = [];
    if (isOverdue(lead.next_followup)) overdueItems.push("follow-up");
    record.events.forEach(function (event) {
      if (isOverdue(event.due_at)) overdueItems.push("scheduled " + event.kind.replace(/_/g, " "));
    });
    record.actions.forEach(function (action) {
      if (isOverdue(action.due_at)) overdueItems.push("collaboration action");
    });
    if (overdueItems.length) {
      const points = Math.min(20, overdueItems.length * 10);
      add("overdue_tasks", "Overdue Tasks", points,
        overdueItems.length + " overdue item" + (overdueItems.length === 1 ? "" : "s") + ": " + overdueItems.join(", ") + ".",
        "Complete or reschedule the overdue work.");
    }

    if (!collaborationEnabled) {
      unassessed.push({ code: "manager_escalations", reason: "Collaboration is disabled, so manager escalations cannot be assessed." });
    } else {
      const escalated = record.actions.filter(function (action) {
        return action.status === "escalated" || action.category === "escalation";
      });
      if (escalated.length) {
        add("manager_escalations", "Manager Escalations", 25,
          escalated.length + " active escalation" + (escalated.length === 1 ? "" : "s") + " is visible to this user.",
          "Resolve the pending escalated action.");
      }
    }

    const score = Math.max(0, 100 - penalty);
    const status = score >= 91 ? "Healthy" : score >= 76 ? "Needs Attention" : score >= 51 ? "At Risk" : "Critical";
    if (!lead.expected_close_date) {
      recommendations.missing_close_date = {
        code: "missing_close_date",
        action: "Set the expected close date.",
        reason: "No expected close date is recorded; set one using the current opportunity evidence."
      };
    }
    const recommendationOrder = ["manager_escalations", "overdue_tasks", "missing_next_action", "missing_follow_up",
      "missing_close_date", "no_activity", "close_date_approaching", "stalled_stage"];
    const chosenRecommendation = recommendationOrder.map(function (code) { return recommendations[code]; })
      .filter(Boolean)[0];
    const recommendation = chosenRecommendation || {
      code: "maintain_next_action",
      action: unassessed.length ? "Maintain the recorded next action and review the unassessed signals." :
        "Maintain the current follow-up and review progress at the next customer touchpoint.",
      reason: unassessed.length ? "Some health signals cannot be assessed from available records." :
        "No rule-based action is currently indicated."
    };
    return {
      score: score,
      status: status,
      factors: factors,
      recommended_next_action: recommendation.action,
      recommended_action_code: recommendation.code,
      recommended_action_reason: recommendation.reason,
      unassessed_factors: unassessed,
      score_basis: "100 minus the listed rule-based penalties; score is capped at 0.",
      data_scope_note: "Activity means activity logged in LeadOx. Scheduled tasks are assigned to the opportunity owner; collaboration actions respect this user's existing access."
    };
  }

  active.forEach(function (lead) { lead.opportunity_health = healthFor(byId.get(lead.id)); });
  return leads;
}

app.get("/api/collaboration/actions", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const leadId = req.query.lead_id === undefined ? null : positiveInt(req.query.lead_id, null, "Lead", Number.MAX_SAFE_INTEGER);
  if (leadId) collaborationLead(req.user, leadId);
  const scoped = collaborationActionScope(req.user, leadId), from = scoped.from, params = scoped.params;
  const counts = db.prepare("SELECT COUNT(CASE WHEN a.status IN (" + ACTIVE_ACTION_SQL + ") THEN 1 END) AS pending, " +
    "COUNT(CASE WHEN a.status IN (" + ACTIVE_ACTION_SQL + ") AND a.category='approval_required' THEN 1 END) AS approvals, " +
    "COUNT(CASE WHEN a.status IN ('completed','approved') THEN 1 END) AS completed, " +
    "COUNT(CASE WHEN a.status='rejected' THEN 1 END) AS rejected, " +
    "COUNT(CASE WHEN a.status IN (" + ACTIVE_ACTION_SQL + ") AND a.due_at IS NOT NULL AND a.due_at<? THEN 1 END) AS overdue" + from)
    .get(now(), ...params);
  const select = collaborationActionSelect(scoped);
  const pending = db.prepare(select + " AND a.status IN (" + ACTIVE_ACTION_SQL + ") ORDER BY " +
    "CASE WHEN a.due_at IS NOT NULL AND a.due_at<? THEN 0 ELSE 1 END, " +
    "CASE a.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, " +
    "a.due_at IS NULL,a.due_at,x.id DESC LIMIT 50").all(...params, now());
  const completed = db.prepare(select + " AND a.status IN ('completed','approved','rejected') ORDER BY a.resolved_at DESC,x.id DESC LIMIT 50").all(...params);
  res.json({ counts: counts, items: pending.concat(completed), limit: 50 });
}));

app.get("/api/collaboration/since-login", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const since = req.user.session_previous_login_at;
  if (!since) return res.json({ since: null, items: [], limit: 50 });
  const scope = userScope(req.user, "l");
  const messages = db.prepare("SELECT CASE WHEN t.kind='broadcast' THEN 'announcement' ELSE 'message' END AS type,x.created_at,u.name AS actor,t.title AS subject,l.company,t.id AS thread_id " +
    "FROM collaboration_thread_notifications n JOIN collaboration_thread_messages x ON x.id=n.message_id " +
    "JOIN collaboration_threads t ON t.id=x.thread_id JOIN leads l ON l.id=t.lead_id AND l.tenant_id=t.tenant_id " +
    "JOIN users u ON u.id=x.author_id WHERE n.user_id=? AND t.tenant_id=? AND x.created_at>=? AND " + scope.sql +
    " AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? AND m.left_at IS NULL) " +
    "AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? AND m.joined_after<x.id " +
    "AND (m.left_after IS NULL OR m.left_after>=x.id)) ORDER BY x.created_at DESC,x.id DESC LIMIT 50")
    .all(req.user.id, req.user.tenant_id, since, ...scope.params, req.user.id, req.user.id);
  const customerScope = customerCollaborationScope(req.user);
  const comments = db.prepare("SELECT n.kind AS type,n.created_at,u.name AS actor,COALESCE(l.company,cr.company) AS company, " +
    "c.lead_id,c.customer_record_id FROM collaboration_notifications n JOIN collaboration_comments c ON c.id=n.comment_id " +
    "JOIN users u ON u.id=c.author_id LEFT JOIN leads l ON l.id=c.lead_id AND l.tenant_id=c.tenant_id " +
    "LEFT JOIN customer_records cr ON cr.id=c.customer_record_id AND cr.tenant_id=c.tenant_id WHERE n.user_id=? AND n.tenant_id=? " +
    "AND n.created_at>=? AND ((" + scope.sql + ") OR (" + customerScope.sql + ")) ORDER BY n.id DESC LIMIT 50")
    .all(req.user.id, req.user.tenant_id, since, ...scope.params, ...customerScope.params);
  const assignments = db.prepare("SELECT 'assignment' AS type,e.created_at,u.name AS actor,l.company,l.id AS lead_id " +
    "FROM my_day_events e JOIN leads l ON l.id=e.lead_id JOIN users u ON u.id=e.created_by " +
    "WHERE e.kind='assignment' AND e.assigned_to=? AND e.created_at>=? AND " + scope.sql + " ORDER BY e.id DESC LIMIT 50")
    .all(req.user.id, since, ...scope.params);
  const stages = db.prepare("SELECT 'opportunity_update' AS type,h.created_at,u.name AS actor,l.company,l.id AS lead_id,h.to_stage AS subject " +
    "FROM lead_stage_history h JOIN leads l ON l.id=h.lead_id LEFT JOIN users u ON u.id=h.actor_id " +
    "WHERE h.from_stage IS NOT NULL AND h.created_at>=? AND " + scope.sql + " ORDER BY h.id DESC LIMIT 50")
    .all(since, ...scope.params);
  const updates = db.prepare("SELECT 'lead_update' AS type,a.created_at,u.name AS actor,l.company,l.id AS lead_id " +
    "FROM activities a JOIN leads l ON l.id=a.lead_id LEFT JOIN users u ON u.id=a.user_id " +
    "WHERE a.type='lead_update' AND a.created_at>=? AND " + scope.sql + " ORDER BY a.id DESC LIMIT 50")
    .all(since, ...scope.params);
  const actionScope = collaborationActionScope(req.user, null);
  const actionAssignments = db.prepare("SELECT CASE WHEN a.category='approval_required' THEN 'approval' ELSE 'task_assigned' END AS type, " +
    "x.created_at,u.name AS actor,l.company,t.id AS thread_id,t.title AS subject" + actionScope.from +
    " AND x.created_at>=? ORDER BY x.id DESC LIMIT 50").all(...actionScope.params, since);
  const approvalDecisions = db.prepare("SELECT 'approval' AS type,a.resolved_at AS created_at,recipient.name AS actor,l.company, " +
    "t.id AS thread_id,a.status AS subject FROM collaboration_message_actions a JOIN collaboration_thread_messages x ON x.id=a.message_id " +
    "JOIN collaboration_threads t ON t.id=x.thread_id JOIN leads l ON l.id=t.lead_id AND l.tenant_id=t.tenant_id " +
    "JOIN users recipient ON recipient.id=a.assignee_id WHERE x.author_id=? AND t.tenant_id=? AND a.category='approval_required' " +
    "AND a.status IN ('approved','rejected') AND a.resolved_at>=? AND " + scope.sql +
    " AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? AND m.left_at IS NULL) " +
    "AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? " +
    "AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id)) ORDER BY a.resolved_at DESC LIMIT 50")
    .all(req.user.id, req.user.tenant_id, since, ...scope.params, req.user.id, req.user.id);
  const customers = db.prepare("SELECT 'customer_update' AS type,cr.updated_at AS created_at,u.name AS actor,cr.company,cr.id AS customer_record_id " +
    "FROM customer_records cr LEFT JOIN users u ON u.id=cr.updated_by AND u.tenant_id=cr.tenant_id " +
    "WHERE cr.updated_at>=? AND " + customerScope.sql + " ORDER BY cr.updated_at DESC,cr.id DESC LIMIT 50")
    .all(since, ...customerScope.params);
  const items = messages.concat(comments, assignments, stages, updates, actionAssignments, approvalDecisions, customers).sort(function (a, b) {
    return b.created_at.localeCompare(a.created_at);
  }).slice(0, 50);
  res.json({ since: since, items: items, limit: 50 });
}));

app.post("/api/collaboration/threads/:id/voice", auth, express.json({ limit: "7mb" }), h(function (req, res) {
  const id = idParam(req), body = bodyObject(req), transcript = threadText(body.transcript);
  if (!["audio/webm", "audio/ogg", "audio/mp4"].includes(body.type) || typeof body.data !== "string" ||
      body.data.length > 6990508 || body.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(body.data)) {
    throw new HttpError(400, "Invalid voice recording");
  }
  const data = Buffer.from(body.data, "base64");
  if (data.toString("base64") !== body.data || data.length < 12 || data.length > 5 * 1024 * 1024 ||
      (body.type === "audio/webm" && !data.subarray(0, 4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))) ||
      (body.type === "audio/ogg" && data.toString("ascii",0,4) !== "OggS") ||
      (body.type === "audio/mp4" && data.toString("ascii",4,8) !== "ftyp")) throw new HttpError(400, "Invalid voice recording");
  const messageId = db.transaction(function () {
    const thread = accessibleThread(req.user, id);
    if (thread.kind === "broadcast") throw new HttpError(403, "Broadcasts do not accept replies");
    return writeThreadMessage(req.user, thread, "voice", transcript, { type: body.type, data: data });
  })();
  res.status(201).json({ id: messageId });
}));

app.get("/api/collaboration/threads/:id/voice/:messageId", auth, h(function (req, res) {
  const thread = accessibleThread(req.user, idParam(req));
  const messageId = Number(req.params.messageId);
  if (!Number.isSafeInteger(messageId) || messageId <= 0 || !threadMessageVisible(req.user, thread.id, messageId)) throw new HttpError(404, "Recording not found");
  const audio = db.prepare("SELECT v.data,m.audio_type FROM collaboration_voice_blobs v JOIN collaboration_thread_messages m ON m.id=v.message_id " +
    "WHERE v.message_id=? AND m.thread_id=? AND v.expires_at>?").get(messageId, thread.id, now());
  if (!audio) throw new HttpError(404, "Recording expired or unavailable");
  res.type(audio.audio_type).set("X-Content-Type-Options", "nosniff").send(audio.data);
}));

app.get("/api/collaboration/threads/:id/summary", auth, h(function (req, res) {
  const thread = accessibleThread(req.user, idParam(req));
  const rows = db.prepare(
    "SELECT x.body,x.created_at,u.name AS author_name FROM collaboration_thread_messages x JOIN users u ON u.id=x.author_id " +
    "WHERE x.thread_id=? AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=x.thread_id AND m.user_id=? " +
    "AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id)) ORDER BY x.id DESC LIMIT 10"
  ).all(thread.id, req.user.id);
  res.json({ method: "local-extractive", excerpts: rows.reverse() });
}));

function visibleThreadNotification(user, notificationId) {
  const row = db.prepare("SELECT n.id,n.message_id,m.thread_id FROM collaboration_thread_notifications n " +
    "JOIN collaboration_thread_messages m ON m.id=n.message_id WHERE n.id=? AND n.user_id=? AND n.dismissed_at IS NULL").get(notificationId, user.id);
  if (!row) throw new HttpError(404, "Notification not found");
  accessibleThread(user, row.thread_id);
  if (!threadMessageVisible(user, row.thread_id, row.message_id)) throw new HttpError(404, "Notification not found");
  return row;
}

app.get("/api/collaboration/thread-notifications", auth, h(function (req, res) {
  requireCollaboration(req.user);
  const scope = userScope(req.user, "l");
  const from = " FROM collaboration_thread_notifications n JOIN collaboration_thread_messages x ON x.id=n.message_id " +
    "LEFT JOIN collaboration_message_actions ma ON ma.message_id=x.id " +
    "JOIN collaboration_threads t ON t.id=x.thread_id JOIN leads l ON l.id=t.lead_id AND l.tenant_id=t.tenant_id " +
    "WHERE n.user_id=? AND t.tenant_id=? AND n.dismissed_at IS NULL AND " + scope.sql +
    " AND EXISTS (SELECT 1 FROM collaboration_thread_members a WHERE a.thread_id=t.id AND a.user_id=? AND a.left_at IS NULL)" +
    " AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=? " +
    "AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id))";
  const params = [req.user.id, req.user.tenant_id, ...scope.params, req.user.id, req.user.id];
  const unread = db.prepare("SELECT COUNT(*) AS n" + from + " AND n.read_at IS NULL").get(...params).n;
  const announcements = db.prepare("SELECT COUNT(*) AS n" + from + " AND n.read_at IS NULL AND t.kind='broadcast'").get(...params).n;
  const items = db.prepare("SELECT n.id,n.created_at,n.read_at,n.pinned_at,t.id AS thread_id,t.title,t.kind,l.company, " +
    "(SELECT name FROM users WHERE id=x.author_id) AS author_name,COALESCE(ma.priority,'normal') AS priority,ma.category" + from +
    " ORDER BY n.pinned_at IS NULL, CASE COALESCE(ma.priority,'normal') WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, n.id DESC LIMIT 100").all(...params);
  res.json({ items: items, unread_count: unread, unread_announcements: announcements });
}));

app.patch("/api/collaboration/thread-notifications/:id/read", auth, h(function (req, res) {
  db.transaction(function () {
    const notification = visibleThreadNotification(req.user, idParam(req));
    updateNotificationState("collaboration_thread_notifications", notification.id, req.user.id, req.body === undefined ? {} : bodyObject(req));
  })();
  res.json({ ok: true });
}));

app.get("/api/calendar", auth, h(function (req, res) {
  const from = dateOrNull(req.query.from);
  const to = dateOrNull(req.query.to);
  if (!from || !to || from > to || Date.parse(to) - Date.parse(from) > 92 * 86400000) {
    throw new HttpError(400, "Provide a valid UTC date range of at most 93 days");
  }
  const scope = userScope(req.user, "l");
  const events = [];
  const leads = db.prepare(
    "SELECT l.id, l.company, l.next_followup, l.expected_close_date, u.name AS owner_name " +
    "FROM leads l JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
    "WHERE " + scope.sql + " AND l.stage IN (" + OPEN_STAGE_SQL + ") AND " +
    "((l.next_followup BETWEEN ? AND ?) OR (l.expected_close_date BETWEEN ? AND ?))"
  ).all(...scope.params, from, to, from, to);
  leads.forEach(function (lead) {
    [["followup", lead.next_followup], ["closing", lead.expected_close_date]].forEach(function (item) {
      if (item[1] && item[1] >= from && item[1] <= to) {
        events.push({ id: item[0] + ":" + lead.id, type: item[0], lead_id: lead.id, company: lead.company,
          owner: lead.owner_name, due_at: item[1], all_day: true });
      }
    });
  });
  db.prepare(
    "SELECT e.id, e.kind, e.due_at, l.id AS lead_id, l.company, u.name AS owner_name " +
    "FROM my_day_events e JOIN leads l ON l.id = e.lead_id AND e.assigned_to = l.owner_id " +
    "JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
    "WHERE " + scope.sql + " AND l.stage IN (" + OPEN_STAGE_SQL + ") " +
    "AND e.kind IN ('call','meeting','demo','proposal','assignment','meeting_review','stage_review','instruction_review') AND e.completed_at IS NULL AND e.cancelled_at IS NULL " +
    "AND substr(e.due_at,1,10) >= ? AND substr(e.due_at,1,10) <= ?"
  ).all(...scope.params, from, to).forEach(function (event) {
    events.push({ id: "event:" + event.id, type: event.kind, lead_id: event.lead_id, company: event.company,
      owner: event.owner_name, due_at: event.due_at, all_day: event.due_at.length === 10 });
  });
  db.prepare(
    "SELECT f.id, f.due_date, m.title FROM market_followups f JOIN market_items m ON m.id = f.item_id " +
    "WHERE f.user_id = ? AND m.tenant_id = ? AND f.completed_at IS NULL AND f.due_date BETWEEN ? AND ?"
  ).all(req.user.id, req.user.tenant_id, from, to).forEach(function (event) {
    events.push({ id: "market:" + event.id, type: "market_followup", lead_id: null, company: event.title,
      owner: req.user.name, due_at: event.due_date, all_day: true });
  });
  let collaborationTotal = 0;
  if (featureEnabled(req.user.tenant_id, "COLLABORATION")) {
    const actions = activeCollaborationActions(req.user, null, from, to);
    collaborationTotal = actions.total;
    actions.items.forEach(function (action) {
      events.push({ id: "collaboration:" + action.message_id, type: "collaboration_action", lead_id: action.lead_id,
        company: action.company, owner: req.user.name, due_at: action.due_at, all_day: false, action: action });
    });
  }
  events.sort(function (a, b) { return a.due_at.localeCompare(b.due_at) || a.id.localeCompare(b.id); });
  const undatedWhere = " WHERE " + scope.sql + " AND l.stage IN (" + OPEN_STAGE_SQL + ") AND (l.next_followup IS NULL OR l.next_followup = '')";
  const undatedTotal = db.prepare("SELECT COUNT(*) AS count FROM leads l" + undatedWhere).get(...scope.params).count;
  const undated = db.prepare(
    "SELECT l.id, l.company, l.followup_defer_reason, u.name AS owner_name FROM leads l " +
    "JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id" + undatedWhere +
    " ORDER BY CASE WHEN trim(l.followup_defer_reason) = '' THEN 0 ELSE 1 END, l.id DESC LIMIT 100"
  ).all(...scope.params);
  res.json({ from: from, to: to, timezone: "UTC", events: events, undated_actions: undated, undated_total: undatedTotal,
    collaboration_total: collaborationTotal, collaboration_limit: 100 });
}));

const reminderVisibilitySql = "((n.kind <> 'collaboration_action' AND (l.owner_id = n.user_id OR (n.kind = 'manager_closing' AND EXISTS " +
  "(SELECT 1 FROM users owner JOIN users manager ON manager.id = n.user_id AND manager.tenant_id = n.tenant_id AND manager.role = 'manager' " +
  "WHERE owner.id = l.owner_id AND owner.tenant_id = n.tenant_id AND owner.role = 'sales' AND owner.manager_id = manager.id)))) " +
  "OR (n.kind='collaboration_action' AND EXISTS (SELECT 1 FROM collaboration_thread_messages x " +
  "JOIN collaboration_threads t ON t.id=x.thread_id AND t.tenant_id=n.tenant_id AND t.lead_id=l.id " +
  "JOIN collaboration_message_actions a ON a.message_id=x.id AND a.assignee_id=n.user_id " +
  "JOIN users recipient ON recipient.id=n.user_id AND recipient.tenant_id=n.tenant_id " +
  "WHERE x.id=n.collaboration_message_id AND a.status IN (" + ACTIVE_ACTION_SQL + ") " +
  "AND (recipient.role IN ('admin','viewer') OR l.owner_id=recipient.id OR (recipient.role='manager' AND EXISTS " +
  "(SELECT 1 FROM users owner WHERE owner.id=l.owner_id AND owner.tenant_id=n.tenant_id AND owner.manager_id=recipient.id))) " +
  "AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=recipient.id AND m.left_at IS NULL) " +
  "AND EXISTS (SELECT 1 FROM collaboration_thread_members m WHERE m.thread_id=t.id AND m.user_id=recipient.id " +
  "AND m.joined_after<x.id AND (m.left_after IS NULL OR m.left_after>=x.id)))))";

app.get("/api/notifications", auth, h(function (req, res) {
  reminders.syncUser(req.user);
  const notifications = db.prepare(
    "SELECT n.id, n.kind, n.created_at, n.read_at, n.pinned_at, n.email_status, l.id AS lead_id, l.company, l.stage, l.next_followup, l.followup_defer_reason, " +
    "n.collaboration_message_id, x.thread_id, x.body AS action_body, a.category AS action_category, a.priority AS action_priority " +
    "FROM reminder_notifications n JOIN leads l ON l.id = n.lead_id AND l.tenant_id = n.tenant_id " +
    "LEFT JOIN collaboration_thread_messages x ON x.id=n.collaboration_message_id " +
    "LEFT JOIN collaboration_message_actions a ON a.message_id=x.id " +
    "WHERE n.tenant_id = ? AND n.user_id = ? AND " + reminderVisibilitySql + " AND n.resolved_at IS NULL AND n.dismissed_at IS NULL ORDER BY n.pinned_at IS NULL, n.created_at DESC, n.id DESC LIMIT 100"
  ).all(req.user.tenant_id, req.user.id);
  const unread = db.prepare(
    "SELECT COUNT(*) AS count FROM reminder_notifications n JOIN leads l " +
    "ON l.id = n.lead_id AND l.tenant_id = n.tenant_id " +
    "WHERE n.tenant_id = ? AND n.user_id = ? AND " + reminderVisibilitySql + " AND n.resolved_at IS NULL AND n.dismissed_at IS NULL AND n.read_at IS NULL"
  ).get(req.user.tenant_id, req.user.id).count;
  const pref = db.prepare("SELECT email_enabled FROM notification_preferences WHERE user_id = ?").get(req.user.id);
  res.json({ items: notifications, unread_count: unread, email_enabled: Boolean(pref && pref.email_enabled), smtp_configured: Boolean(smtpTransport), limit: 100 });
}));

app.patch("/api/notifications/preferences", auth, h(function (req, res) {
  const enabled = bodyObject(req).email_enabled;
  if (typeof enabled !== "boolean") throw new HttpError(400, "email_enabled must be a boolean");
  if (enabled && !smtpTransport) throw new HttpError(409, "Email reminders are not configured on this server");
  db.transaction(function () {
    db.prepare("INSERT INTO notification_preferences (user_id, email_enabled) VALUES (?, ?) " +
      "ON CONFLICT(user_id) DO UPDATE SET email_enabled = excluded.email_enabled").run(req.user.id, enabled ? 1 : 0);
    if (!enabled) db.prepare("UPDATE reminder_notifications SET email_status = 'off', email_lease_until = NULL, email_lease_token = NULL " +
      "WHERE user_id = ? AND email_status IN ('pending','sending')").run(req.user.id);
  })();
  res.json({ email_enabled: enabled, smtp_configured: Boolean(smtpTransport) });
}));

app.patch("/api/notifications/:id/read", auth, h(function (req, res) {
  const id = idParam(req);
  reminders.syncUser(req.user);
  db.transaction(function () {
    const visible = db.prepare("SELECT n.id FROM reminder_notifications n JOIN leads l ON l.id = n.lead_id AND l.tenant_id = n.tenant_id " +
      "WHERE n.id = ? AND n.tenant_id = ? AND n.user_id = ? AND n.resolved_at IS NULL AND n.dismissed_at IS NULL AND " + reminderVisibilitySql)
      .get(id, req.user.tenant_id, req.user.id);
    if (!visible) throw new HttpError(404, "Notification not found");
    updateNotificationState("reminder_notifications", id, req.user.id, req.body === undefined ? {} : bodyObject(req));
  })();
  res.json({ ok: true });
}));

function myDayTasks(user, includeFuture) {
  const today = now().slice(0, 10);
  const closeLimit = new Date(Date.parse(today + "T00:00:00Z") + 6 * 86400000).toISOString().slice(0, 10);
  const horizon = new Date(Date.parse(today + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10);
  const leads = db.prepare(
    "SELECT l.id, l.company, l.phone, l.email, l.stage, l.next_followup, l.followup_defer_reason, l.expected_close_date, l.updated_at, " +
    "COALESCE((SELECT SUM(qty * unit_price) FROM lead_lines WHERE lead_id = l.id), 0) AS value, " +
    "(SELECT MAX(created_at) FROM activities WHERE lead_id = l.id AND type <> 'assistant_draft' AND NOT (type = 'task' AND note LIKE 'My Day %')) AS last_activity " +
    "FROM leads l WHERE l.tenant_id = ? AND l.owner_id = ? AND l.stage IN (" + OPEN_STAGE_SQL + ")"
  ).all(user.tenant_id, user.id);
  attachOpportunityHealth(user, leads);
  const byId = new Map(leads.map(function (lead) { return [lead.id, lead]; }));
  const states = db.prepare(
    "SELECT r.* FROM my_day_reminders r JOIN leads l ON l.id = r.lead_id " +
    "WHERE l.tenant_id = ? AND l.owner_id = ? AND r.user_id = ?"
  ).all(user.tenant_id, user.id, user.id);
  const stateMap = new Map(states.map(function (s) { return [s.kind + ":" + s.lead_id + ":" + s.source, s]; }));
  const tasks = [];
  const upcoming = [];
  function add(kind, lead, source, due, eventId, createdAt) {
    const key = kind + ":" + lead.id + ":" + source;
    const state = stateMap.get(key);
    if (state && state.completed_at) return;
    if (state && state.due_at) due = state.due_at;
    const cutoff = kind === "closing" ? closeLimit : today;
    const task = { key: key, kind: kind, lead_id: lead.id, company: lead.company, phone: lead.phone,
      email: lead.email, value: lead.value, due_at: due, event_id: eventId || null, created_at: createdAt || null,
      priority: due.slice(0, 10) < today ? "High" : kind === "closing" ? "Medium" : "Normal" };
    if (due.slice(0, 10) > today && due.slice(0, 10) <= closeLimit) upcoming.push(task);
    if (includeFuture || due.slice(0, 10) <= cutoff) tasks.push(task);
  }
  leads.forEach(function (lead) {
    if (lead.next_followup) add("followup", lead, lead.next_followup, lead.next_followup);
    if (lead.expected_close_date) add("closing", lead, lead.expected_close_date, lead.expected_close_date);
    const last = lead.last_activity && lead.last_activity > lead.updated_at ? lead.last_activity : lead.updated_at;
    const due = new Date(Date.parse(last) + 7 * 86400000).toISOString().slice(0, 10);
    add("inactivity", lead, last, due);
  });
  db.prepare(
    "SELECT e.* FROM my_day_events e JOIN leads l ON l.id = e.lead_id " +
    "WHERE l.tenant_id = ? AND l.owner_id = ? AND e.assigned_to = ? AND e.completed_at IS NULL AND e.cancelled_at IS NULL AND (? = 1 OR e.due_at < ?)"
  ).all(user.tenant_id, user.id, user.id, includeFuture ? 1 : 0, horizon).forEach(function (event) {
    const lead = byId.get(event.lead_id);
    if (lead) add(event.kind, lead, String(event.id), event.due_at, event.id, event.created_at);
  });
  tasks.sort(function (a, b) { return a.due_at.localeCompare(b.due_at) || a.company.localeCompare(b.company) || a.key.localeCompare(b.key); });
  upcoming.sort(function (a, b) { return a.due_at.localeCompare(b.due_at) || a.company.localeCompare(b.company) || a.key.localeCompare(b.key); });
  const currentTime = Date.parse(now());
  function lastChange(lead) {
    return lead.last_activity && lead.last_activity > lead.updated_at ? lead.last_activity : lead.updated_at;
  }
  function inactiveFor(lead, days) {
    return currentTime - Date.parse(lastChange(lead)) >= days * 86400000;
  }
  function summary(lead) {
    return { id: lead.id, company: lead.company, value: lead.value, stage: lead.stage,
      opportunity_health: lead.opportunity_health };
  }
  const highValue = leads.slice().sort(function (a, b) { return b.value - a.value || a.id - b.id; }).slice(0, 5);
  const healthOpportunities = leads.filter(function (lead) { return lead.opportunity_health.status !== "Healthy"; })
    .sort(function (a, b) {
      return a.opportunity_health.score - b.opportunity_health.score || b.value - a.value || a.id - b.id;
    }).slice(0, 5);
  return { today: today, tasks: tasks, upcoming: upcoming,
    collaboration_actions: featureEnabled(user.tenant_id, "COLLABORATION") ? activeCollaborationActions(user, null) : null,
    high_value: highValue.map(summary),
    attention: {
      inactive: leads.filter(function (lead) { return inactiveFor(lead, 7); }).map(summary),
      missing_close: leads.filter(function (lead) { return !lead.expected_close_date; }).map(summary),
      stale: leads.filter(function (lead) { return inactiveFor(lead, 14); }).map(summary),
      high_value_at_risk: highValue.filter(function (lead) {
        return lead.value > 0 && (inactiveFor(lead, 7) || (lead.next_followup && lead.next_followup < today));
      }).map(summary),
      opportunity_health: healthOpportunities.map(summary)
    },
    whatsapp_enabled: featureEnabled(user.tenant_id, "WHATSAPP") };
}

function utcSchedule(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value + ":00.000Z")) ||
      new Date(value + ":00.000Z").toISOString().slice(0, 16) !== value) {
    throw new HttpError(400, "Enter a valid UTC date and time");
  }
  return value + ":00.000Z";
}

app.get("/api/my-day", auth, h(function (req, res) {
  if (req.user.role !== "sales") throw new HttpError(403, "Sales executives only");
  res.json(myDayTasks(req.user));
}));

app.post("/api/leads/:id/my-day-events", auth, h(function (req, res) {
  const id = idParam(req);
  const b = bodyObject(req);
  if (["call", "meeting", "demo", "proposal"].indexOf(b.kind) < 0) throw new HttpError(400, "Unknown event type");
  const lead = db.prepare("SELECT l.id, l.owner_id, l.stage, u.role AS owner_role FROM leads l " +
    "JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id WHERE l.id = ? AND l.tenant_id = ?").get(id, req.user.tenant_id);
  if (!lead || !canAccessLead(req.user, lead.owner_id)) throw new HttpError(404, "Lead not found");
  if (OPEN_STAGES.indexOf(lead.stage) < 0) throw new HttpError(409, "The lead is closed");
  if (lead.owner_role !== "sales") throw new HttpError(400, "Assign the lead to a Sales Executive before scheduling My Day events");
  let due;
  if (b.kind === "proposal") {
    const sent = dateOrNull(b.sent_date);
    if (!sent || sent > now().slice(0, 10)) throw new HttpError(400, "Enter a proposal sent date that is not in the future");
    due = new Date(Date.parse(sent + "T00:00:00Z") + 3 * 86400000).toISOString().slice(0, 10);
  } else due = utcSchedule(b.due_at);
  const stamp = now();
  const note = b.kind === "proposal" ? "Proposal sent on " + b.sent_date : "Scheduled " + b.kind + " for " + due + " UTC";
  const result = db.transaction(function () {
    let sourceRef = null;
    if (b.source_thread_id !== undefined || b.source_message_id !== undefined) {
      if (b.kind !== "meeting" || !Number.isSafeInteger(b.source_thread_id) || b.source_thread_id <= 0 ||
          !Number.isSafeInteger(b.source_message_id) || b.source_message_id <= 0) throw new HttpError(400, "Invalid source message");
      const thread = accessibleThread(req.user, b.source_thread_id);
      if (thread.lead_id !== id || !threadMessageVisible(req.user, thread.id, b.source_message_id) ||
          !db.prepare("SELECT 1 FROM collaboration_thread_messages WHERE id=? AND thread_id=?").get(b.source_message_id, thread.id)) {
        throw new HttpError(404, "Message not found");
      }
      sourceRef = "thread:" + thread.id + ":message:" + b.source_message_id;
      if (db.prepare("SELECT 1 FROM my_day_events WHERE lead_id=? AND kind='meeting' AND source_ref=? AND cancelled_at IS NULL")
        .get(id, sourceRef)) throw new HttpError(409, "A meeting has already been created from this message");
    }
    let item;
    try {
      item = db.prepare("INSERT INTO my_day_events (lead_id, assigned_to, kind, due_at, source_date, source_ref, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, lead.owner_id, b.kind, due, b.kind === "proposal" ? b.sent_date : null, sourceRef, stamp, req.user.id);
    } catch (error) {
      throw new Error("Unable to record My Day event", { cause: error });
    }
    logActivity(id, req.user.id, "note", note);
    return item;
  })();
  res.status(201).json({ id: Number(result.lastInsertRowid), due_at: due, created_at: stamp, note: note });
}));

app.post("/api/my-day/actions", auth, h(function (req, res) {
  if (req.user.role !== "sales") throw new HttpError(403, "Sales executives only");
  const b = bodyObject(req);
  if (typeof b.key !== "string" || !["complete", "reschedule"].includes(b.action)) throw new HttpError(400, "Invalid task action");
  db.transaction(function () {
    const task = myDayTasks(req.user, true).tasks.find(function (item) { return item.key === b.key; });
    if (!task) throw new HttpError(409, "This task is no longer available; refresh My Day");
    const stamp = now();
    let due;
    if (b.action === "reschedule") {
      due = task.kind === "call" || task.kind === "meeting" || task.kind === "demo" ? utcSchedule(b.due_at) : dateOrNull(b.due_at);
      if (!due) throw new HttpError(400, "A new date is required");
    }
    if (task.event_id) {
      if (b.action === "complete") {
        db.prepare("UPDATE my_day_events SET completed_at = ?, completed_by = ? WHERE id = ?").run(stamp, req.user.id, task.event_id);
      } else db.prepare("UPDATE my_day_events SET due_at = ? WHERE id = ?").run(due, task.event_id);
    } else if (task.kind === "followup") {
      if (b.action === "complete") {
        const next = completionNextAction(b);
        try {
          db.prepare("INSERT INTO followup_completions (lead_id, due_date, completed_at, completed_by) VALUES (?, ?, ?, ?)")
            .run(task.lead_id, task.due_at, stamp, req.user.id);
        } catch (error) {
          throw new Error("Unable to record follow-up completion", { cause: error });
        }
        db.prepare("UPDATE leads SET next_followup = ?, followup_defer_reason = ?, updated_at = ? WHERE id = ? AND tenant_id = ?")
          .run(next.date, next.reason, stamp, task.lead_id, req.user.tenant_id);
        logActivity(task.lead_id, req.user.id, "note", next.date ? "Next follow-up: " + next.date : "Follow-up deferred: " + next.reason);
      } else {
        db.prepare("UPDATE leads SET next_followup = ?, followup_defer_reason = '', updated_at = ? WHERE id = ? AND tenant_id = ?")
          .run(due, stamp, task.lead_id, req.user.tenant_id);
      }
    } else {
      const source = task.key.slice((task.kind + ":" + task.lead_id + ":").length);
      db.prepare("INSERT INTO my_day_reminders (lead_id, user_id, kind, source, due_at, completed_at) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(lead_id, user_id, kind, source) DO UPDATE SET due_at = excluded.due_at, completed_at = excluded.completed_at")
        .run(task.lead_id, req.user.id, task.kind, source, due || null, b.action === "complete" ? stamp : null);
    }
    logActivity(task.lead_id, req.user.id, "task", "My Day " + task.kind + " " + (b.action === "complete" ? "completed" : "rescheduled"));
  })();
  res.json({ ok: true });
}));

app.get("/api/manager/dashboard", auth, h(function (req, res) {
  if (req.user.role !== "manager") throw new HttpError(403, "Sales managers only");
  res.json(managerDashboard(req.user));
}));
const MARKET_KINDS = ["news", "event", "conference", "exhibition", "tender", "procurement"];
function marketItem(user, id) {
  const item = db.prepare("SELECT * FROM market_items WHERE id = ? AND tenant_id = ?").get(id, user.tenant_id);
  if (!item) throw new HttpError(404, "Market item not found");
  return item;
}

app.get("/api/market/items", auth, h(function (req, res) {
  const page = positiveInt(req.query.page, 1, "Page", 1000000);
  const pageSize = positiveInt(req.query.page_size, 25, "Page size", 100);
  const where = ["m.tenant_id = ?"], params = [req.user.tenant_id];
  ["kind", "industry", "country", "territory", "product_category"].forEach(function (key) {
    const value = str(req.query[key], 100);
    if (value) { where.push("m." + key + " = ? COLLATE NOCASE"); params.push(value); }
  });
  if (req.query.bookmarked !== undefined && !["true", "false"].includes(req.query.bookmarked)) throw new HttpError(400, "Invalid bookmark filter");
  if (req.query.bookmarked === "true") {
    where.push("EXISTS (SELECT 1 FROM market_bookmarks b WHERE b.item_id = m.id AND b.user_id = ?)");
    params.push(req.user.id);
  }
  const clause = where.join(" AND ");
  const total = db.prepare("SELECT COUNT(*) AS n FROM market_items m WHERE " + clause).get(...params).n;
  const items = db.prepare(
    "SELECT m.id, m.kind, m.title, m.summary, m.source_url, m.industry, m.country, m.territory, m.product_category, m.event_date, " +
    "m.origin, m.created_at, EXISTS (SELECT 1 FROM market_bookmarks b WHERE b.item_id = m.id AND b.user_id = ?) AS bookmarked " +
    "FROM market_items m WHERE " + clause + " ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?"
  ).all(req.user.id, ...params, pageSize, (page - 1) * pageSize);
  res.json({ items: items, total: total, page: page, pages: Math.ceil(total / pageSize) });
}));

app.post("/api/market/items", auth, h(function (req, res) {
  const b = bodyObject(req);
  if (!MARKET_KINDS.includes(b.kind)) throw new HttpError(400, "Select a valid market item type");
  const title = str(b.title, 200);
  if (!title) throw new HttpError(400, "Title is required");
  if (typeof b.source_url !== "string" || b.source_url.length > 2048) throw new HttpError(400, "A valid HTTPS source URL is required");
  let url;
  try { url = new URL(b.source_url.trim()); } catch (error) { throw new HttpError(400, "A valid HTTPS source URL is required"); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw new HttpError(400, "A valid HTTPS source URL is required");
  const date = dateOrNull(b.event_date);
  const result = db.prepare(
    "INSERT INTO market_items (tenant_id,kind,title,summary,source_url,industry,country,territory,product_category,event_date,created_by,created_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
  ).run(req.user.tenant_id, b.kind, title, str(b.summary, 1000), url.href, str(b.industry, 100), str(b.country, 100),
    str(b.territory, 100), str(b.product_category, 100), date, req.user.id, now());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
}));

app.put("/api/market/items/:id/bookmark", auth, h(function (req, res) {
  marketItem(req.user, idParam(req));
  db.prepare("INSERT OR IGNORE INTO market_bookmarks (item_id,user_id,created_at) VALUES (?,?,?)").run(idParam(req), req.user.id, now());
  res.json({ bookmarked: true });
}));
app.delete("/api/market/items/:id/bookmark", auth, h(function (req, res) {
  marketItem(req.user, idParam(req));
  db.prepare("DELETE FROM market_bookmarks WHERE item_id = ? AND user_id = ?").run(idParam(req), req.user.id);
  res.json({ bookmarked: false });
}));

app.get("/api/market/followups", auth, h(function (req, res) {
  const items = db.prepare(
    "SELECT f.id, f.item_id, f.due_date, f.note, m.title FROM market_followups f " +
    "JOIN market_items m ON m.id = f.item_id WHERE f.user_id = ? AND m.tenant_id = ? AND f.completed_at IS NULL " +
    "ORDER BY f.due_date, f.id LIMIT 100"
  ).all(req.user.id, req.user.tenant_id);
  res.json({ items: items, limit: 100 });
}));
app.post("/api/market/items/:id/followups", auth, h(function (req, res) {
  marketItem(req.user, idParam(req));
  const b = bodyObject(req), due = dateOrNull(b.due_date);
  if (!due) throw new HttpError(400, "Follow-up date is required");
  const result = db.prepare("INSERT INTO market_followups (item_id,user_id,due_date,note,created_at) VALUES (?,?,?,?,?)")
    .run(idParam(req), req.user.id, due, str(b.note, 500), now());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
}));
app.patch("/api/market/followups/:id", auth, h(function (req, res) {
  const result = db.prepare(
    "UPDATE market_followups SET completed_at = ? WHERE id = ? AND user_id = ? AND completed_at IS NULL " +
    "AND item_id IN (SELECT id FROM market_items WHERE tenant_id = ?)"
  ).run(now(), idParam(req), req.user.id, req.user.tenant_id);
  if (!result.changes) throw new HttpError(404, "Follow-up not found");
  res.json({ ok: true });
}));

app.get("/api/coaching", auth, h(function (req, res) {
  res.json(coaching.report(req.user));
}));
app.put("/api/coaching/goals", auth, h(function (req, res) {
  const body = bodyObject(req);
  const goals = body.goals;
  if (!goals || typeof goals !== "object" || Array.isArray(goals)) throw new HttpError(400, "Provide all coaching goals");
  COACHING_PERIODS.forEach(function (period) {
    if (!goals[period] || typeof goals[period] !== "object" || Array.isArray(goals[period])) throw new HttpError(400, "Provide all coaching goals");
    COACHING_METRICS.forEach(function (metric) {
      const target = goals[period][metric];
      if (!Number.isSafeInteger(target) || target < 1 || target > 10000) throw new HttpError(400, "Each goal must be a whole number from 1 to 10000");
    });
  });
  coaching.saveGoals(req.user, goals);
  res.json(coaching.report(req.user));
}));
app.get("/api/forecast", auth, h(function (req, res) {
  if (!featureEnabled(req.user.tenant_id, "FORECASTING")) {
    throw new HttpError(403, "Forecasting is not enabled for this workspace", { code: "FEATURE_DISABLED", feature: "FORECASTING" });
  }
  const period = req.query.period === undefined ? "month" : req.query.period;
  res.json(revenueForecast(req.user, period));
}));

app.post("/api/manager/forecast-snapshots", auth, h(function (req, res) {
  if (req.user.role !== "manager") throw new HttpError(403, "Sales managers only");
  if (!featureEnabled(req.user.tenant_id, "FORECASTING")) {
    throw new HttpError(403, "Forecasting is not enabled for this workspace", { code: "FEATURE_DISABLED", feature: "FORECASTING" });
  }
  const period = bodyObject(req).period;
  const range = forecastRange(period);
  const forecast = revenueForecast(req.user, period);
  const timestamp = now();
  const result = db.prepare(
    "INSERT INTO manager_forecast_snapshots (tenant_id, manager_id, period, period_from, period_to, captured_at, won_value, weighted_value, pipeline_value) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(req.user.tenant_id, req.user.id, period, range.closed_from.slice(0, 10), range.to, timestamp,
    forecast.totals.won_revenue, forecast.totals.weighted_forecast, forecast.totals.open_pipeline_value);
  res.status(201).json({ id: Number(result.lastInsertRowid), captured_at: timestamp });
}));

function similarCompany(a, b) {
  a = a.trim().toLowerCase().replace(/\s+/g, " ");
  b = b.trim().toLowerCase().replace(/\s+/g, " ");
  if (a.length < 4 || b.length < 4 || a.slice(0, 3) !== b.slice(0, 3)) return false;
  const max = Math.min(2, Math.floor(Math.max(a.length, b.length) * 0.2));
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, function (_, i) { return i; });
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length] <= max;
}

function findLeadDuplicates(user, input) {
  const company = str(input.company, 200);
  const email = str(input.email, 200);
  const phone = str(input.phone, 60).replace(/\D/g, "");
  const scope = userScope(user, "l");
  const conditions = [], params = [];
  if (company) {
    conditions.push("l.company = ? COLLATE NOCASE");
    params.push(company);
    if (company.length >= 4) {
      conditions.push("l.company LIKE ? ESCAPE '\\'");
      params.push(company.slice(0, 3).replace(/[\\%_]/g, "\\$&") + "%");
    }
  }
  if (email) { conditions.push("l.email = ? COLLATE NOCASE"); params.push(email); }
  if (phone) {
    conditions.push("phone_digits(l.phone) = ?");
    params.push(phone);
  }
  if (!conditions.length) return { matches: [], truncated: false };
  const rank = "(? <> '' AND X.company = ? COLLATE NOCASE) OR (? <> '' AND X.email = ? COLLATE NOCASE) OR (? <> '' AND phone_digits(X.phone) = ?)";
  const rankParams = [company, company, email, email, phone, phone];
  const rows = db.prepare("SELECT l.id, l.company, l.email, l.phone, l.stage, u.name AS owner_name FROM leads l " +
    "JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id WHERE " + scope.sql + " AND (" +
    conditions.join(" OR ") + ") ORDER BY (" + rank.replace(/X\./g, "l.") + ") DESC, l.id DESC LIMIT 201")
    .all(...scope.params, ...params, ...rankParams);
  const customerId = input.customer_record_id ? Number(input.customer_record_id) : null;
  if (customerId !== null && (!Number.isSafeInteger(customerId) || customerId <= 0)) throw new HttpError(400, "Invalid customer record");
  const managerId = user.role === "manager" ? user.id : user.role === "sales" ? user.manager_id : null;
  const customerScope = user.role === "admin" || user.role === "viewer" ? "c.tenant_id = ?" : "c.tenant_id = ? AND c.manager_id = ?";
  const customerParams = user.role === "admin" || user.role === "viewer" ? [user.tenant_id] : [user.tenant_id, managerId];
  const customers = db.prepare("SELECT c.id, c.company, c.email, c.phone, c.record_type AS stage, u.name AS owner_name FROM customer_records c " +
    "JOIN users u ON u.id = c.manager_id AND u.tenant_id = c.tenant_id WHERE " + customerScope +
    " AND c.active = 1 AND (? IS NULL OR c.id <> ?) AND (" +
    conditions.map(function (condition) { return condition.replace(/l\./g, "c."); }).join(" OR ") +
    ") ORDER BY (" + rank.replace(/X\./g, "c.") + ") DESC, c.id DESC LIMIT 201")
    .all(...customerParams, customerId, customerId, ...params, ...rankParams);
  const matches = [];
  function collect(row, type) {
    const reasons = [];
    if (company && row.company.toLowerCase() === company.toLowerCase()) reasons.push("company");
    else if (company && similarCompany(company, row.company)) reasons.push("similar company");
    if (email && row.email.toLowerCase() === email.toLowerCase()) reasons.push("email");
    if (phone && row.phone.replace(/\D/g, "") === phone) reasons.push("phone");
    if (reasons.length) matches.push({ id: row.id, type: type, company: row.company, owner_name: row.owner_name, stage: row.stage, reasons: reasons });
  }
  rows.slice(0, 200).forEach(function (row) { collect(row, "lead"); });
  customers.slice(0, 200).forEach(function (row) { collect(row, "prospect"); });
  return { matches: matches.slice(0, 20), truncated: rows.length > 200 || customers.length > 200 || matches.length > 20 };
}

app.get("/api/leads/duplicates", auth, h(function (req, res) {
  res.json(findLeadDuplicates(req.user, req.query));
}));

app.get("/api/leads/:id", auth, h(function (req, res) {
  const lead = fetchLeads(req.user, idParam(req))[0];
  if (!lead) throw new HttpError(404, "Lead not found");
  attachOpportunityHealth(req.user, [lead]);
  lead.collaboration_actions = featureEnabled(req.user.tenant_id, "COLLABORATION") ? activeCollaborationActions(req.user, lead.id) : null;
  lead.activities = db.prepare(
    "SELECT a.id, a.type, a.note, a.created_at, COALESCE(u.name, 'System') AS user_name " +
    "FROM activities a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = ? WHERE a.lead_id = ? ORDER BY a.id DESC"
  ).all(req.user.tenant_id, lead.id);
  res.json(lead);
}));

function requireSalesAssistant(user) {
  if (!featureEnabled(user.tenant_id, "AI_COPILOT")) {
    throw new HttpError(403, "Sales Assistant is not enabled for this workspace", { code: "FEATURE_DISABLED", feature: "AI_COPILOT" });
  }
}

const COPILOT_INTENTS = ["overdue", "calls", "closing_month", "create_followup", "high_value", "inactive", "unsupported"];
const COPILOT_RECOMMENDATIONS = ["", "overdue", "calls", "closing_month", "create_followup", "high_value", "inactive"];
function copilotDates() {
  const today = now().slice(0, 10);
  return { today: today, tomorrow: new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10) };
}
app.get("/api/copilot/context", auth, h(function (req, res) {
  requireSalesAssistant(req.user);
  res.json(copilotDates());
}));
app.get("/api/copilot/history", auth, h(function (req, res) {
  requireSalesAssistant(req.user);
  const items = db.prepare("SELECT id, prompt, intent, outcome, recommendation, feedback, created_at FROM copilot_history " +
    "WHERE tenant_id = ? AND user_id = ? ORDER BY id DESC LIMIT 25").all(req.user.tenant_id, req.user.id);
  const usage = db.prepare("SELECT intent, COUNT(*) AS count FROM copilot_history WHERE tenant_id = ? AND user_id = ? GROUP BY intent ORDER BY intent")
    .all(req.user.tenant_id, req.user.id);
  res.json({ items: items, total: usage.reduce(function (sum, row) { return sum + row.count; }, 0), by_intent: usage, limit: 25 });
}));
app.post("/api/copilot/history", auth, h(function (req, res) {
  requireSalesAssistant(req.user);
  const b = bodyObject(req);
  if (typeof b.prompt !== "string" || !b.prompt.trim() || b.prompt.trim().length > 500) throw new HttpError(400, "Prompt must contain 1 to 500 characters");
  if (!COPILOT_INTENTS.includes(b.intent) || !["shown", "needs_confirmation", "failed", "unsupported"].includes(b.outcome) ||
      !COPILOT_RECOMMENDATIONS.includes(b.recommendation)) throw new HttpError(400, "Invalid command record");
  if ((b.outcome === "needs_confirmation" && b.intent !== "create_followup") ||
      (b.outcome === "unsupported" && b.intent !== "unsupported")) throw new HttpError(400, "Invalid command outcome");
  const result = db.prepare("INSERT INTO copilot_history (tenant_id,user_id,prompt,intent,outcome,recommendation,created_at) VALUES (?,?,?,?,?,?,?)")
    .run(req.user.tenant_id, req.user.id, b.prompt.trim(), b.intent, b.outcome, b.recommendation, now());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
}));
app.patch("/api/copilot/history/:id", auth, h(function (req, res) {
  requireSalesAssistant(req.user);
  const id = idParam(req), b = bodyObject(req);
  const entry = db.prepare("SELECT intent,outcome FROM copilot_history WHERE id = ? AND tenant_id = ? AND user_id = ?")
    .get(id, req.user.tenant_id, req.user.id);
  if (!entry) throw new HttpError(404, "Command record not found");
  if (b.feedback === undefined && b.outcome === undefined) throw new HttpError(400, "Provide feedback or an outcome");
  if (b.feedback !== undefined && !["helpful", "not_helpful"].includes(b.feedback)) throw new HttpError(400, "Invalid feedback");
  if (b.outcome !== undefined && (entry.intent !== "create_followup" || entry.outcome !== "needs_confirmation" ||
      !["completed", "failed"].includes(b.outcome))) throw new HttpError(400, "Invalid outcome change");
  db.prepare("UPDATE copilot_history SET feedback = COALESCE(?, feedback), outcome = COALESCE(?, outcome) WHERE id = ? AND tenant_id = ? AND user_id = ?")
    .run(b.feedback === undefined ? null : b.feedback, b.outcome === undefined ? null : b.outcome, id, req.user.tenant_id, req.user.id);
  res.json({ ok: true });
}));

app.get("/api/sales-assistant/usage", auth, h(function (req, res) {
  requireSalesAssistant(req.user);
  const scope = userScope(req.user, "l");
  const rows = db.prepare("SELECT u.kind, COUNT(*) AS count FROM sales_assistant_usage u " +
    "JOIN leads l ON l.id = u.lead_id AND l.tenant_id = u.tenant_id WHERE " + scope.sql +
    " GROUP BY u.kind ORDER BY u.kind").all(...scope.params);
  res.json({ total: rows.reduce(function (sum, row) { return sum + row.count; }, 0), by_kind: rows });
}));

app.post("/api/leads/:id/sales-assistant", auth, h(function (req, res) {
  requireSalesAssistant(req.user);
  const lead = fetchLeads(req.user, idParam(req))[0];
  if (!lead) throw new HttpError(404, "Lead not found");
  const body = bodyObject(req);
  if (!ASSISTANT_KINDS.includes(body.kind)) throw new HttpError(400, "Select a valid draft type");
  function field(name, fallback, max, required) {
    const raw = body[name] === undefined ? fallback : body[name];
    if (typeof raw !== "string" || raw.trim().length > max || (required && !raw.trim())) {
      throw new HttpError(400, name + " must be " + (required ? "nonempty and " : "") + "at most " + max + " characters");
    }
    return raw.trim();
  }
  const input = {
    company: field("company", lead.company, 200, true),
    industry: field("industry", lead.industry, 200, false),
    product: field("product", "", 200, true),
    country: field("country", lead.country, 100, false),
    stage: field("stage", lead.stage, 30, true),
    pain_points: field("pain_points", "", 500, true)
  };
  if (!STAGES.includes(input.stage)) throw new HttpError(400, "Select a valid lead stage");
  const outputs = generateDraft(body.kind, input);
  const stamp = now();
  let activityId;
  try {
    activityId = db.transaction(function () {
      const result = db.prepare("INSERT INTO activities (lead_id, user_id, type, note, created_at) VALUES (?, ?, 'assistant_draft', ?, ?)")
        .run(lead.id, req.user.id, outputs.map(function (item) { return item.label + "\n" + item.text; }).join("\n\n"), stamp);
      db.prepare("INSERT INTO sales_assistant_usage (tenant_id, user_id, lead_id, activity_id, kind, provider, created_at) VALUES (?, ?, ?, ?, ?, 'local-template', ?)")
        .run(req.user.tenant_id, req.user.id, lead.id, result.lastInsertRowid, body.kind, stamp);
      return Number(result.lastInsertRowid);
    })();
  } catch (error) {
    throw new Error("Unable to save assistant draft and usage", { cause: error });
  }
  res.status(201).json({ provider: "local-template", activity_id: activityId, outputs: outputs });
}));

app.post("/api/leads", auth, h(function (req, res) {
  const b = bodyObject(req);
  let marketSource = null;
  if (b.market_item_id !== undefined && b.market_item_id !== null) {
    if (!Number.isSafeInteger(b.market_item_id) || b.market_item_id <= 0) throw new HttpError(400, "Invalid market item");
    marketSource = marketItem(req.user, b.market_item_id);
    if (!["event", "conference", "exhibition"].includes(marketSource.kind)) throw new HttpError(400, "Select an event, conference or exhibition");
  }
  const f = readLeadFields(b, null);
  const ownerId = b.owner_id !== undefined ? checkOwner(b.owner_id, req.user) : req.user.id;
  const customerRecordId = customerRecordIdFor(b.customer_record_id, req.user, ownerId, null);
  const lines = cleanLines(b, req.user, []);
  const territoryMatch = matchTerritory(f, req.user.tenant_id);
  const territoryId = territoryMatch.territory ? territoryMatch.territory.id : null;
  if (!b.force) {
    const dup = findLeadDuplicates(req.user, Object.assign({}, f, { customer_record_id: customerRecordId }));
    if (dup.matches.length) throw new HttpError(409, "A potentially duplicate lead or prospect is visible to you.", { duplicate: true });
  }
  const stamp = now();
  const closedAt = f.stage === "Won" || f.stage === "Lost" ? stamp : null;
  const id = db.transaction(function () {
    const info = db.prepare(
      "INSERT INTO leads (tenant_id, company, contact, email, phone, industry, website, source, stage, owner_id, country, region, city, postal_code, territory_id, customer_record_id, next_followup, followup_defer_reason, expected_close_date, note, lost_reason, created_at, updated_at, closed_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(req.user.tenant_id, f.company, f.contact, f.email, f.phone, f.industry, f.website, f.source, f.stage, ownerId, f.country, f.region, f.city, f.postal_code,
      territoryId, customerRecordId, f.next_followup, f.followup_defer_reason, f.expected_close_date, f.note, f.lost_reason, stamp, stamp, closedAt);
    insertLines(info.lastInsertRowid, lines);
    logActivity(info.lastInsertRowid, req.user.id, "note", "Lead created");
    if (f.followup_defer_reason) logActivity(info.lastInsertRowid, req.user.id, "note", "Follow-up deferred: " + f.followup_defer_reason);
    if (marketSource) {
      db.prepare("INSERT INTO market_item_leads (item_id,lead_id,created_by,created_at) VALUES (?,?,?,?)")
        .run(marketSource.id, info.lastInsertRowid, req.user.id, stamp);
      logActivity(info.lastInsertRowid, req.user.id, "note", "Market event source: " + marketSource.title);
    }
    recordStageTransition(info.lastInsertRowid, null, f.stage, req.user.id, stamp);
    recordManagerAssignment(info.lastInsertRowid, ownerId, req.user, stamp);
    logManagerDiscountApprovals(info.lastInsertRowid, req.user.id, lines);
    return info.lastInsertRowid;
  })();
  res.status(201).json(fetchLeads(req.user, id)[0]);
}));

app.patch("/api/leads/:id", auth, h(function (req, res) {
  const id = idParam(req);
  const cur = db.prepare("SELECT * FROM leads WHERE id = ? AND tenant_id = ?").get(id, req.user.tenant_id);
  if (!cur || !canAccessLead(req.user, cur.owner_id)) throw new HttpError(404, "Lead not found");
  const b = bodyObject(req);
  if (b.collaboration_followup !== undefined) {
    requireCollaboration(req.user);
    if (Object.keys(b).length !== 1 || !b.collaboration_followup || typeof b.collaboration_followup !== "object" ||
        Array.isArray(b.collaboration_followup)) throw new HttpError(400, "Invalid collaboration follow-up request");
    const source = b.collaboration_followup;
    if (Object.keys(source).some(function (key) { return !["thread_id", "message_id", "owner_id", "expected_followup", "expected_defer_reason", "due_date"].includes(key); }) ||
        !Number.isSafeInteger(source.thread_id) || source.thread_id <= 0 ||
        !Number.isSafeInteger(source.message_id) || source.message_id <= 0 ||
        !Number.isSafeInteger(source.owner_id) || source.owner_id <= 0 ||
        !Object.prototype.hasOwnProperty.call(source, "expected_followup") ||
        !Object.prototype.hasOwnProperty.call(source, "expected_defer_reason")) throw new HttpError(400, "Invalid collaboration follow-up request");
    const expected = source.expected_followup;
    if (expected !== null && (typeof expected !== "string" || !dateOrNull(expected))) throw new HttpError(400, "Invalid expected follow-up date");
    const expectedReason = deferReason(source.expected_defer_reason);
    const due = dateOrNull(source.due_date);
    if (!due) throw new HttpError(400, "Choose a follow-up date");
    db.transaction(function () {
      const thread = accessibleThread(req.user, source.thread_id);
      if (thread.lead_id !== id || !threadMessageVisible(req.user, thread.id, source.message_id) ||
          !db.prepare("SELECT 1 FROM collaboration_thread_messages WHERE id=? AND thread_id=?").get(source.message_id, thread.id)) {
        throw new HttpError(404, "Message not found");
      }
      if (db.prepare("SELECT 1 FROM activities WHERE collaboration_message_id=?").get(source.message_id)) {
        throw new HttpError(409, "A follow-up has already been created from this message");
      }
      const scope = userScope(req.user, "leads");
      const stamp = now();
      const changed = db.prepare("UPDATE leads SET next_followup=?,followup_defer_reason='',updated_at=? WHERE id=? AND tenant_id=? " +
        "AND owner_id=? AND next_followup IS ? AND followup_defer_reason=? AND stage IN (" + OPEN_STAGE_SQL + ") AND " + scope.sql)
        .run(due, stamp, id, req.user.tenant_id, source.owner_id, expected, expectedReason, ...scope.params);
      if (!changed.changes) throw new HttpError(409, "Lead or follow-up changed; review it again");
      db.prepare("INSERT INTO activities (lead_id,user_id,type,note,created_at,collaboration_message_id) VALUES (?,?,'lead_update','Lead updated',?,?)")
        .run(id, req.user.id, stamp, source.message_id);
    })();
    return res.json(fetchLeads(req.user, id)[0]);
  }
  if (b.copilot !== undefined && b.copilot !== true) throw new HttpError(400, "Invalid Copilot request");
  if (b.copilot === true) {
    requireSalesAssistant(req.user);
    if (Object.keys(b).some(function (key) { return !["copilot", "next_followup", "expected_next_followup", "expected_defer_reason", "require_open"].includes(key); }) ||
        !Object.prototype.hasOwnProperty.call(b, "expected_next_followup") ||
        !Object.prototype.hasOwnProperty.call(b, "expected_defer_reason") || b.require_open !== true) {
      throw new HttpError(400, "Invalid Copilot follow-up request");
    }
    const expected = b.expected_next_followup;
    if (expected !== null && (typeof expected !== "string" || !dateOrNull(expected))) throw new HttpError(400, "Invalid expected follow-up date");
    const expectedReason = deferReason(b.expected_defer_reason);
    const due = dateOrNull(b.next_followup);
    if (!due) throw new HttpError(400, "A follow-up date is required");
    db.transaction(function () {
      if (due !== copilotDates().tomorrow) throw new HttpError(409, "The UTC date changed; run the command again");
      const scope = userScope(req.user, "leads");
      const changed = db.prepare("UPDATE leads SET next_followup = ?, followup_defer_reason = '', updated_at = ? WHERE id = ? AND tenant_id = ? " +
        "AND owner_id = ? AND next_followup IS ? AND followup_defer_reason = ? AND stage IN (" + OPEN_STAGE_SQL + ") AND " + scope.sql)
        .run(due, now(), id, req.user.tenant_id, cur.owner_id, expected, expectedReason, ...scope.params);
      if (!changed.changes) throw new HttpError(409, "Lead or follow-up changed; review it again");
      logActivity(id, req.user.id, "lead_update", "Lead updated");
    })();
    return res.json(fetchLeads(req.user, id)[0]);
  }
  const f = readLeadFields(b, cur);
  let ownerId = cur.owner_id;
  if (b.owner_id !== undefined) ownerId = checkOwner(b.owner_id, req.user);
  const customerRecordId = customerRecordIdFor(b.customer_record_id, req.user, ownerId, cur.customer_record_id);
  const territoryMatch = matchTerritory(f, req.user.tenant_id);
  const territoryId = TERRITORY_MANAGEMENT_ENABLED
    ? (territoryMatch.territory ? territoryMatch.territory.id : null)
    : cur.territory_id;
  const existing = db.prepare("SELECT product_id, qty, unit_price FROM lead_lines WHERE lead_id = ? ORDER BY id").all(id);
  const lines = b.lines !== undefined ? cleanLines(b, req.user, existing) : null;
  const changed = Object.keys(f).some(function (key) { return f[key] !== cur[key]; }) ||
    ownerId !== cur.owner_id || territoryId !== cur.territory_id || customerRecordId !== cur.customer_record_id ||
    (lines && JSON.stringify(lines.map(function (line) { return [line.product_id, line.qty, line.unit_price]; })) !==
      JSON.stringify(existing.map(function (line) { return [line.product_id, line.qty, line.unit_price]; })));
  const stamp = now();
  const closing = f.stage === "Won" || f.stage === "Lost";
  const closedAt = closing ? (cur.closed_at && cur.stage === f.stage ? cur.closed_at : stamp) : null;
  db.transaction(function () {
    let stageHistoryId = null;
    db.prepare(
      "UPDATE leads SET company = ?, contact = ?, email = ?, phone = ?, industry = ?, website = ?, source = ?, stage = ?, owner_id = ?, country = ?, region = ?, city = ?, postal_code = ?, territory_id = ?, customer_record_id = ?, next_followup = ?, followup_defer_reason = ?, expected_close_date = ?, note = ?, lost_reason = ?, updated_at = ?, closed_at = ? WHERE id = ? AND tenant_id = ?"
    ).run(f.company, f.contact, f.email, f.phone, f.industry, f.website, f.source, f.stage, ownerId, f.country, f.region, f.city, f.postal_code,
      territoryId, customerRecordId, f.next_followup, f.followup_defer_reason, f.expected_close_date, f.note, f.lost_reason, stamp, closedAt, id, req.user.tenant_id);
    if (lines) {
      db.prepare("DELETE FROM lead_lines WHERE lead_id = ?").run(id);
      insertLines(id, lines);
      logManagerDiscountApprovals(id, req.user.id, lines);
    }
    if (f.stage !== cur.stage) {
      logActivity(id, req.user.id, "note", "Stage changed from " + cur.stage + " to " + f.stage);
      stageHistoryId = recordStageTransition(id, cur.stage, f.stage, req.user.id, stamp);
    }
    if (changed) logActivity(id, req.user.id, "lead_update", "Lead updated");
    if (f.followup_defer_reason && f.followup_defer_reason !== cur.followup_defer_reason) {
      logActivity(id, req.user.id, "note", "Follow-up deferred: " + f.followup_defer_reason);
    }
    if (ownerId !== cur.owner_id || closing) {
      db.prepare("UPDATE my_day_events SET cancelled_at = ? WHERE lead_id = ? AND completed_at IS NULL AND cancelled_at IS NULL").run(stamp, id);
    }
    if (ownerId !== cur.owner_id) {
      recordManagerAssignment(id, ownerId, req.user, stamp);
      const o = db.prepare("SELECT name FROM users WHERE id = ? AND tenant_id = ?").get(ownerId, req.user.tenant_id);
      logActivity(id, req.user.id, "note", "Lead reassigned to " + o.name);
    }
    if (stageHistoryId && !closing) recordAutomaticReview(id, req.user, "stage_review", "stage:" + stageHistoryId, stamp);
  })();
  res.json(fetchLeads(req.user, id)[0]);
}));

app.delete("/api/leads/:id", auth, adminOnly, h(function (req, res) {
  const result = db.prepare("DELETE FROM leads WHERE id = ? AND tenant_id = ?").run(idParam(req), req.user.tenant_id);
  if (!result.changes) throw new HttpError(404, "Lead not found");
  res.json({ ok: true });
}));

app.post("/api/leads/:id/activities", auth, h(function (req, res) {
  const id = idParam(req);
  const lead = fetchLeads(req.user, id)[0];
  if (!lead) throw new HttpError(404, "Lead not found");
  const b = bodyObject(req);
  const type = ACTIVITY_TYPES.indexOf(b.type) >= 0 ? b.type : "note";
  const note = str(b.note, 1000);
  if (!note) throw new HttpError(400, "Write what happened");
  db.transaction(function () {
    const activityId = logActivity(id, req.user.id, type, note);
    if (type === "meeting") recordAutomaticReview(id, req.user, "meeting_review", "activity:" + activityId, now());
  })();
  res.status(201).json({ ok: true });
}));

app.post("/api/leads/:id/followup-completions", auth, h(function (req, res) {
  const id = idParam(req);
  const body = bodyObject(req);
  db.transaction(function () {
    const lead = db.prepare("SELECT id, owner_id, stage, next_followup FROM leads WHERE id = ? AND tenant_id = ?")
      .get(id, req.user.tenant_id);
    if (!lead || !canAccessLead(req.user, lead.owner_id)) throw new HttpError(404, "Lead not found");
    if (OPEN_STAGES.indexOf(lead.stage) < 0 || !lead.next_followup) throw new HttpError(409, "This lead has no open follow-up to complete");
    if (body.expected_followup !== lead.next_followup) throw new HttpError(409, "Follow-up changed; refresh and review it");
    const next = completionNextAction(body);
    const timestamp = now();
    try {
      db.prepare("INSERT INTO followup_completions (lead_id, due_date, completed_at, completed_by) VALUES (?, ?, ?, ?)")
        .run(id, lead.next_followup, timestamp, req.user.id);
    } catch (error) {
      throw new Error("Unable to record follow-up completion", { cause: error });
    }
    db.prepare("UPDATE leads SET next_followup = ?, followup_defer_reason = ?, updated_at = ? WHERE id = ? AND tenant_id = ?")
      .run(next.date, next.reason, timestamp, id, req.user.tenant_id);
    logActivity(id, req.user.id, "task", "Follow-up completed");
    logActivity(id, req.user.id, "note", next.date ? "Next follow-up: " + next.date : "Follow-up deferred: " + next.reason);
  })();
  res.json({ ok: true });
}));

// ---------- Export ----------
function csvCell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[\u0000-\u0020]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

app.get("/api/export/leads.csv", auth, function (req, res, next) {
  const visibility = userScope(req.user, "l");
  const whereSql = visibility.sql ? " WHERE " + visibility.sql : "";
  const params = visibility.params;
  const statement = db.prepare(
    "SELECT l.id, l.company, l.contact, l.email, l.phone, l.source, l.stage, u.name AS owner_name, " +
    "COALESCE(GROUP_CONCAT(p.name || ' x' || ll.qty, '; '), '') AS products, " +
    "COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value, l.next_followup, l.expected_close_date, " +
    "l.country, l.region, l.city, l.postal_code, t.name AS territory_name, cr.company AS customer_record_company, " +
    "l.lost_reason, l.created_at " +
    "FROM leads l JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
    "LEFT JOIN territories t ON t.id = l.territory_id AND t.tenant_id = l.tenant_id " +
    "LEFT JOIN customer_records cr ON cr.id = l.customer_record_id AND cr.tenant_id = l.tenant_id " +
    "LEFT JOIN lead_lines ll ON ll.lead_id = l.id " +
    "LEFT JOIN products p ON p.id = ll.product_id AND p.tenant_id = l.tenant_id" +
    whereSql + " GROUP BY l.id ORDER BY l.id DESC"
  );
  const iterator = statement.iterate(...params);
  let closed = false;
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", 'attachment; filename="leads.csv"');
  res.write(["ID", "Company", "Contact", "Email", "Phone", "Source", "Stage", "Owner", "Products", "Value", "Next follow-up", "Expected close date", "Country", "Region", "City", "Postal code", "Territory", "Customer list record", "Lost reason", "Created"].map(csvCell).join(",") + "\r\n");
  res.once("close", function () {
    closed = true;
    if (typeof iterator.return === "function") iterator.return();
  });
  function writeNext() {
    try {
      while (!closed) {
        const row = iterator.next();
        if (row.done) {
          closed = true;
          res.end();
          return;
        }
        const l = row.value;
        const values = [l.id, l.company, l.contact, l.email, l.phone, l.source, l.stage, l.owner_name,
          l.products, l.value, l.next_followup || "", l.expected_close_date || "", l.country, l.region, l.city,
          l.postal_code, l.territory_name || "", l.customer_record_company || "", l.lost_reason, l.created_at.slice(0, 10)];
        if (!res.write(values.map(csvCell).join(",") + "\r\n")) {
          res.once("drain", writeNext);
          return;
        }
      }
    } catch (e) {
      if (res.headersSent) { console.error(e); res.destroy(e); }
      else next(e);
    }
  }
  writeNext();
});

// ---------- Reports (admin) ----------
app.get("/api/reports", auth, managerOrAdmin, h(function (req, res) {
  const from = dateOrNull(req.query.from);
  const to = dateOrNull(req.query.to);
  if (from && to && from > to) throw new HttpError(400, "Start date must not be after end date");
  const conditions = [];
  const params = [];
  const visibility = userScope(req.user, "l");
  if (visibility.sql) { conditions.push(visibility.sql); params.push(...visibility.params); }
  if (from) { conditions.push("l.created_at >= ?"); params.push(from + "T00:00:00.000Z"); }
  if (to) {
    conditions.push("l.created_at < ?");
    params.push(new Date(Date.parse(to + "T00:00:00.000Z") + 86400000).toISOString());
  }
  const whereSql = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const base = "WITH scoped AS (" +
    "SELECT l.id, l.tenant_id, l.stage, l.source, l.lost_reason, l.created_at, l.closed_at, u.name AS owner_name, " +
    "COALESCE(SUM(ll.qty * ll.unit_price), 0) AS value " +
    "FROM leads l JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id LEFT JOIN lead_lines ll ON ll.lead_id = l.id" +
    whereSql + " GROUP BY l.id)";
  const totals = db.prepare(base +
    " SELECT COUNT(*) AS leads, " +
    "COALESCE(SUM(CASE WHEN stage IN (" + OPEN_STAGE_SQL + ") THEN value ELSE 0 END), 0) AS open_value, " +
    "COALESCE(SUM(CASE WHEN stage = 'Won' THEN value ELSE 0 END), 0) AS won_value, " +
    "SUM(CASE WHEN stage = 'Won' THEN 1 ELSE 0 END) AS won_count, " +
    "SUM(CASE WHEN stage = 'Lost' THEN 1 ELSE 0 END) AS lost_count, " +
    "AVG(CASE WHEN stage = 'Won' THEN value END) AS avg_deal, " +
    "AVG(CASE WHEN stage = 'Won' AND closed_at IS NOT NULL THEN julianday(closed_at) - julianday(created_at) END) AS avg_cycle_days " +
    "FROM scoped").get(...params);
  const byOwnerRaw = db.prepare(base +
    " SELECT owner_name AS owner, COUNT(*) AS leads, " +
    "COALESCE(SUM(CASE WHEN stage IN (" + OPEN_STAGE_SQL + ") THEN value ELSE 0 END), 0) AS open_value, " +
    "COALESCE(SUM(CASE WHEN stage = 'Won' THEN value ELSE 0 END), 0) AS won_value, " +
    "SUM(CASE WHEN stage = 'Won' THEN 1 ELSE 0 END) AS won_count, " +
    "SUM(CASE WHEN stage = 'Lost' THEN 1 ELSE 0 END) AS lost_count FROM scoped GROUP BY owner_name ORDER BY owner_name"
  ).all(...params);
  const byProduct = db.prepare(base +
    " SELECT p.code, p.name, COUNT(DISTINCT s.id) AS leads, SUM(ll.qty) AS units, " +
    "COALESCE(SUM(CASE WHEN s.stage IN (" + OPEN_STAGE_SQL + ") THEN ll.qty * ll.unit_price ELSE 0 END), 0) AS open_value, " +
    "COALESCE(SUM(CASE WHEN s.stage = 'Won' THEN ll.qty * ll.unit_price ELSE 0 END), 0) AS won_value " +
    "FROM scoped s JOIN lead_lines ll ON ll.lead_id = s.id JOIN products p ON p.id = ll.product_id AND p.tenant_id = s.tenant_id " +
    "GROUP BY p.id ORDER BY (open_value + won_value) DESC"
  ).all(...params);
  const funnelRaw = db.prepare(base +
    " SELECT stage, COUNT(*) AS count, COALESCE(SUM(value), 0) AS value FROM scoped GROUP BY stage"
  ).all(...params);
  const bySource = db.prepare(base +
    " SELECT COALESCE(NULLIF(source, ''), 'Not set') AS source, COUNT(*) AS leads, " +
    "COALESCE(SUM(CASE WHEN stage = 'Won' THEN value ELSE 0 END), 0) AS won_value " +
    "FROM scoped GROUP BY COALESCE(NULLIF(source, ''), 'Not set') ORDER BY source"
  ).all(...params);
  const lostReasons = db.prepare(base +
    " SELECT COALESCE(NULLIF(lost_reason, ''), 'Not recorded') AS reason, COUNT(*) AS leads, " +
    "COALESCE(SUM(value), 0) AS value FROM scoped WHERE stage = 'Lost' " +
    "GROUP BY COALESCE(NULLIF(lost_reason, ''), 'Not recorded') ORDER BY reason"
  ).all(...params);
  const monthlyWon = db.prepare(base +
    " SELECT substr(closed_at, 1, 7) AS month, COUNT(*) AS deals, COALESCE(SUM(value), 0) AS value " +
    "FROM scoped WHERE stage = 'Won' AND closed_at IS NOT NULL GROUP BY substr(closed_at, 1, 7) ORDER BY month"
  ).all(...params);
  const funnelByStage = Object.create(null);
  funnelRaw.forEach(function (row) { funnelByStage[row.stage] = row; });
  const rate = function (won, lost) { return won + lost ? Math.round((won / (won + lost)) * 100) : null; };
  res.json({
    totals: {
      leads: totals.leads,
      open_value: totals.open_value,
      won_value: totals.won_value,
      win_rate: rate(totals.won_count, totals.lost_count),
      avg_deal: totals.avg_deal,
      avg_cycle_days: totals.avg_cycle_days
    },
    by_owner: byOwnerRaw.map(function (row) {
      return { owner: row.owner, leads: row.leads, open_value: row.open_value, won_value: row.won_value, win_rate: rate(row.won_count, row.lost_count) };
    }),
    by_product: byProduct,
    funnel: STAGES.map(function (stage) {
      const row = funnelByStage[stage];
      return { stage: stage, count: row ? row.count : 0, value: row ? row.value : 0 };
    }),
    by_source: bySource,
    lost_reasons: lostReasons,
    monthly_won: monthlyWon
  });
}));

// ---------- Errors ----------
app.use("/api", function (req, res) { res.status(404).json({ error: "Not found" }); });
app.use(function (err, req, res, next) {
  if (err instanceof HttpError) return res.status(err.status).json(Object.assign({ error: err.message }, err.extra));
  if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "Bad request" });
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "Request is too large" });
  if (err && err.code && String(err.code).indexOf("SQLITE_CONSTRAINT") === 0) return res.status(400).json({ error: "That value is already in use or not allowed" });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
});

setInterval(function () { db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now()); }, 3600 * 1000);
function purgeExpiredCollaborationAudio() {
  try { db.prepare("DELETE FROM collaboration_voice_blobs WHERE expires_at <= ?").run(now()); }
  catch (error) { console.error("[collaboration] Voice retention cleanup failed:", error); }
}
purgeExpiredCollaborationAudio();
setInterval(purgeExpiredCollaborationAudio, 3600 * 1000);

let remindersRunning = false;
async function runReminders() {
  if (remindersRunning) return;
  remindersRunning = true;
  try {
    const users = db.prepare(
      "SELECT u.id, u.tenant_id, u.role FROM users u JOIN tenants t ON t.id = u.tenant_id " +
      "WHERE u.active = 1 AND u.must_change_password = 0 AND t.status = 'active' AND " +
      "(EXISTS (SELECT 1 FROM leads l WHERE l.tenant_id = u.tenant_id AND l.owner_id = u.id AND l.stage IN (" + OPEN_STAGE_SQL + ")) " +
      "OR (u.role = 'manager' AND EXISTS (SELECT 1 FROM leads l JOIN users s ON s.id = l.owner_id AND s.tenant_id = l.tenant_id WHERE l.tenant_id = u.tenant_id AND s.manager_id = u.id AND l.stage IN (" + OPEN_STAGE_SQL + "))) " +
      "OR EXISTS (SELECT 1 FROM collaboration_message_actions a WHERE a.assignee_id=u.id AND a.status IN (" + ACTIVE_ACTION_SQL + ") AND a.reminder_at IS NOT NULL) " +
      "OR EXISTS (SELECT 1 FROM reminder_notifications n WHERE n.user_id = u.id AND n.resolved_at IS NULL))"
    ).all();
    users.forEach(function (user) { reminders.syncUser(user); });
    await reminders.deliverPending();
  } catch (error) {
    console.error("[reminders] Reminder processing failed:", error);
  } finally {
    remindersRunning = false;
  }
}
setTimeout(runReminders, 10000);
setInterval(runReminders, 60000);

app.listen(PORT, "127.0.0.1", function () {
  console.log("LeadOx is listening on 127.0.0.1:" + PORT);
});
