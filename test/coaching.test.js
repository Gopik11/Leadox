"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Database = require("better-sqlite3");
const { createCoachingService } = require("../coaching");

function fixture() {
  const db = new Database(":memory:");
  db.exec([
    "CREATE TABLE users (id INTEGER PRIMARY KEY, tenant_id INTEGER, name TEXT, role TEXT, manager_id INTEGER, active INTEGER);",
    "CREATE TABLE leads (id INTEGER PRIMARY KEY, tenant_id INTEGER, owner_id INTEGER);",
    "CREATE TABLE activities (id INTEGER PRIMARY KEY, lead_id INTEGER, user_id INTEGER, type TEXT, note TEXT, created_at TEXT);",
    "CREATE TABLE followup_completions (lead_id INTEGER, completed_by INTEGER, completed_at TEXT);",
    "CREATE TABLE coaching_goals (user_id INTEGER, period TEXT, metric TEXT, target INTEGER, PRIMARY KEY(user_id,period,metric));",
    "INSERT INTO users VALUES (1,1,'Manager','manager',NULL,1),(2,1,'Alex','sales',1,1),(3,1,'Blair','sales',1,1),",
    "(4,1,'Other Manager','manager',NULL,1),(5,1,'Other Sales','sales',4,1),(6,2,'Other Tenant','sales',1,1);",
    "INSERT INTO leads VALUES (1,1,2),(2,1,3),(3,1,5),(4,2,6);"
  ].join("\n"));
  function scope(user, alias) {
    if (user.role === "manager") return { sql: alias + ".tenant_id = ? AND (" + alias + ".owner_id = ? OR " +
      alias + ".owner_id IN (SELECT id FROM users WHERE tenant_id = ? AND manager_id = ?))", params: [user.tenant_id, user.id, user.tenant_id, user.id] };
    return { sql: alias + ".tenant_id = ? AND " + alias + ".owner_id = ?", params: [user.tenant_id, user.id] };
  }
  return { db: db, service: createCoachingService(db, scope) };
}

test("coaching counts completed work once, scores against goals, and limits rankings to the team", function () {
  const { db, service } = fixture();
  const date = new Date("2026-03-04T12:00:00.000Z");
  try {
    const activity = db.prepare("INSERT INTO activities (lead_id,user_id,type,note,created_at) VALUES (?,?,?,?,?)");
    const today = "2026-03-04T09:00:00.000Z";
    activity.run(1, 2, "call", "Called", today);
    activity.run(1, 2, "meeting", "Met", today);
    activity.run(1, 2, "task", "My Day meeting completed", today);
    activity.run(1, 2, "task", "My Day followup completed", today);
    activity.run(1, 2, "task", "My Day call rescheduled", today);
    activity.run(1, 2, "assistant_draft", "Draft", today);
    activity.run(1, 2, "lead_update", "Lead updated", today);
    activity.run(1, 2, "note", "Lead created", "2026-03-02T09:00:00.000Z");
    activity.run(1, 2, "call", "Future", "2026-03-05T00:00:00.000Z");
    activity.run(2, 3, "call", "Team call", today);
    activity.run(3, 5, "call", "Other team", today);
    activity.run(4, 6, "call", "Other tenant", today);
    db.prepare("INSERT INTO followup_completions VALUES (1,2,?)").run(today);
    const alex = { id: 2, tenant_id: 1, role: "sales", manager_id: 1 };
    let report = service.report(alex, date);
    assert.deepEqual(report.periods.day.counts, { calls: 1, meetings: 1, followups: 1, tasks: 1, pipeline: 1 });
    assert.equal(report.score, 24);
    assert.equal(report.periods.week.counts.pipeline, 2);
    assert.deepEqual(report.ranking.map(function (row) { return row.name; }), ["Alex", "Blair"]);
    assert.equal(report.ranking[0].rank, 1);
    const goals = Object.fromEntries(["day", "week", "month"].map(function (period) {
      return [period, { calls: 1, meetings: 1, followups: 1, tasks: 1, pipeline: 1 }];
    }));
    service.saveGoals(alex, goals);
    report = service.report(alex, date);
    assert.equal(report.score, 100);
    assert.equal(report.periods.month.targets.calls, 1);
    assert.equal(service.report({ id: 4, tenant_id: 1, role: "manager" }, date).ranking[0].name, "Other Sales");
    db.prepare("UPDATE leads SET owner_id = 5 WHERE id = 1").run();
    assert.equal(service.report(alex, date).score, 0, "events on transferred leads leave the original scope");
  } finally { db.close(); }
});

test("coaching uses UTC Monday and month boundaries and assigns shared ranks", function () {
  const { db, service } = fixture();
  try {
    const insert = db.prepare("INSERT INTO activities (lead_id,user_id,type,note,created_at) VALUES (?,?, 'call', '', ?)");
    insert.run(1, 2, "2025-12-29T00:00:00.000Z");
    insert.run(1, 2, "2025-12-31T23:59:59.999Z");
    insert.run(1, 2, "2026-01-01T00:00:00.000Z");
    insert.run(1, 2, "2026-01-02T00:00:00.000Z");
    insert.run(2, 3, "2026-01-01T12:00:00.000Z");
    const report = service.report({ id: 2, tenant_id: 1, role: "sales", manager_id: 1 }, new Date("2026-01-01T23:00:00Z"));
    assert.equal(report.periods.day.counts.calls, 1);
    assert.equal(report.periods.week.counts.calls, 3);
    assert.equal(report.periods.month.counts.calls, 1);
    assert.deepEqual(report.ranking.map(function (member) { return member.rank; }), [1, 1]);
  } finally { db.close(); }
});
