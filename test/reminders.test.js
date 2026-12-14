"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Database = require("better-sqlite3");
const { createReminderService } = require("../reminders");

function fixture(transport) {
  const db = new Database(":memory:");
  db.exec([
    "CREATE TABLE tenants (id INTEGER PRIMARY KEY, status TEXT);",
    "CREATE TABLE users (id INTEGER PRIMARY KEY, tenant_id INTEGER, email TEXT, active INTEGER, must_change_password INTEGER);",
    "CREATE TABLE leads (id INTEGER PRIMARY KEY, tenant_id INTEGER, owner_id INTEGER, stage TEXT, created_at TEXT, updated_at TEXT, next_followup TEXT, followup_defer_reason TEXT NOT NULL DEFAULT '', expected_close_date TEXT);",
    "CREATE TABLE activities (id INTEGER PRIMARY KEY, lead_id INTEGER, type TEXT, note TEXT, created_at TEXT);",
    "CREATE TABLE my_day_events (id INTEGER PRIMARY KEY, lead_id INTEGER, assigned_to INTEGER, kind TEXT, due_at TEXT, completed_at TEXT, cancelled_at TEXT);",
    "CREATE TABLE notification_preferences (user_id INTEGER PRIMARY KEY, email_enabled INTEGER);",
    "CREATE TABLE reminder_notifications (id INTEGER PRIMARY KEY, tenant_id INTEGER, user_id INTEGER, lead_id INTEGER, kind TEXT, occurrence TEXT, " +
      "created_at TEXT, read_at TEXT, resolved_at TEXT, email_status TEXT, email_attempts INTEGER DEFAULT 0, email_next_attempt TEXT, email_lease_until TEXT, email_lease_token TEXT, UNIQUE(user_id,kind,occurrence));",
    "INSERT INTO tenants VALUES (1,'active');",
    "INSERT INTO users VALUES (1,1,'recipient@example.test',1,0);",
    "INSERT INTO notification_preferences VALUES (1,1);"
  ].join("\n"));
  const now = new Date().toISOString();
  const yesterday = new Date(Date.parse(now) - 86400000).toISOString().slice(0, 10);
  db.prepare("INSERT INTO leads (id, tenant_id, owner_id, stage, created_at, updated_at, next_followup) VALUES (1,1,1,'New',?,?,?)").run(now, now, yesterday);
  return { db: db, service: createReminderService(db, { openStages: ["New"], transport: transport, from: "sender@example.test" }) };
}

test("email delivery deduplicates claims and does not include customer information", async function () {
  let release;
  const messages = [];
  const transport = { sendMail: function (message) {
    messages.push(message);
    return new Promise(function (resolve) { release = resolve; });
  } };
  const { db, service } = fixture(transport);
  try {
    service.syncUser({ id: 1, tenant_id: 1 });
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reminder_notifications").get().n, 1);
    const first = service.deliverPending();
    await service.deliverPending();
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0], { from: "sender@example.test", to: "recipient@example.test", subject: "LeadOx reminder",
      text: "You have a reminder in LeadOx. Sign in to your workspace to review it." });
    release({ accepted: ["recipient@example.test"] });
    await first;
    assert.equal(db.prepare("SELECT email_status FROM reminder_notifications").get().email_status, "sent");
  } finally { db.close(); }
});

test("email failures retry with a limit and never send reassigned lead reminders", async function () {
  let attempts = 0;
  const { db, service } = fixture({ sendMail: async function () { attempts++; throw new Error("transport failure"); } });
  try {
    service.syncUser({ id: 1, tenant_id: 1 });
    for (let i = 0; i < 5; i++) {
      await service.deliverPending();
      db.prepare("UPDATE reminder_notifications SET email_next_attempt = '2000-01-01T00:00:00.000Z'").run();
    }
    assert.equal(attempts, 5);
    assert.equal(db.prepare("SELECT email_status FROM reminder_notifications").get().email_status, "failed");
    await service.deliverPending();
    assert.equal(attempts, 5);
    db.prepare("UPDATE reminder_notifications SET email_status = 'pending', email_attempts = 0").run();
    db.prepare("UPDATE leads SET owner_id = 2").run();
    await service.deliverPending();
    assert.equal(attempts, 5);
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.ok(db.prepare("SELECT resolved_at FROM reminder_notifications").get().resolved_at);
  } finally { db.close(); }
});

test("email requires opt-in and recovers an expired delivery lease", async function () {
  let attempts = 0;
  const { db, service } = fixture({ sendMail: async function () { attempts++; return { accepted: ["recipient@example.test"] }; } });
  try {
    db.prepare("UPDATE notification_preferences SET email_enabled = 0").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    await service.deliverPending();
    assert.equal(attempts, 0);
    db.prepare("UPDATE notification_preferences SET email_enabled = 1").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    await service.deliverPending();
    assert.equal(attempts, 0, "opt-in does not send existing alerts");
    db.prepare("UPDATE leads SET next_followup = '2000-01-01'").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    db.prepare("UPDATE reminder_notifications SET email_status = 'sending', email_attempts = 1, " +
      "email_lease_until = '2000-01-01T00:00:00.000Z', email_lease_token = 'old' WHERE resolved_at IS NULL").run();
    await service.deliverPending();
    assert.equal(attempts, 1);
    const active = db.prepare("SELECT email_status, email_attempts FROM reminder_notifications WHERE resolved_at IS NULL").get();
    assert.deepEqual(active, { email_status: "sent", email_attempts: 2 });
  } finally { db.close(); }
});

test("generated drafts do not reset inactivity or customer contact reminders", function () {
  const { db, service } = fixture(null);
  try {
    const old = new Date(Date.now() - 8 * 86400000).toISOString();
    db.prepare("UPDATE leads SET created_at = ?, updated_at = ?, next_followup = NULL").run(old, old);
    db.prepare("INSERT INTO activities (lead_id, type, note, created_at) VALUES (1, 'assistant_draft', 'Draft', ?)").run(new Date().toISOString());
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.deepEqual(db.prepare("SELECT kind FROM reminder_notifications ORDER BY kind").all().map(function (row) { return row.kind; }),
      ["inactive", "missing_next_action", "not_contacted"]);
  } finally { db.close(); }
});

test("undated next actions produce owner reminders and resolve when scheduled", function () {
  const { db, service } = fixture(null);
  try {
    db.prepare("UPDATE leads SET next_followup = NULL, followup_defer_reason = 'Waiting for customer'").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.deepEqual(db.prepare("SELECT kind FROM reminder_notifications WHERE resolved_at IS NULL").all(), [{ kind: "deferred_followup" }]);
    db.prepare("UPDATE leads SET followup_defer_reason = ''").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.deepEqual(db.prepare("SELECT kind FROM reminder_notifications WHERE resolved_at IS NULL").all(), [{ kind: "missing_next_action" }]);
    db.prepare("UPDATE leads SET next_followup = '2999-01-01'").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reminder_notifications WHERE resolved_at IS NULL").get().n, 0);
    db.prepare("UPDATE leads SET next_followup = NULL, owner_id = 2").run();
    service.syncUser({ id: 1, tenant_id: 1 });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reminder_notifications WHERE user_id = 1 AND resolved_at IS NULL").get().n, 0);
  } finally { db.close(); }
});
