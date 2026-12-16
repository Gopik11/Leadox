"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const Database = require("better-sqlite3");

const root = path.resolve(__dirname, "..");
const helper = path.join(root, "deploy", "sqlite-maintenance.js");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "leadox-deploy-test-"));
  t.after(function () { fs.rmSync(directory, { recursive: true, force: true }); });
  return directory;
}

function runHelper(args) {
  return spawnSync(process.execPath, [helper, ...args], { cwd: root, encoding: "utf8" });
}

test("deployment SQLite helper creates and verifies a consistent backup", function (t) {
  const directory = fixture(t);
  const source = path.join(directory, "source.sqlite");
  const backup = path.join(directory, "backup.sqlite");
  const db = new Database(source);
  db.exec([
    "PRAGMA foreign_keys = ON;",
    "CREATE TABLE accounts (id INTEGER PRIMARY KEY);",
    "CREATE TABLE activities (account_id INTEGER REFERENCES accounts(id));",
    "INSERT INTO accounts VALUES (1);",
    "INSERT INTO activities VALUES (1);"
  ].join("\n"));
  db.close();

  const result = runHelper(["backup", root, source, backup]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /integrity_check=ok; foreign_key_check=ok/);
  assert.ok(fs.existsSync(backup));

  const copied = new Database(backup, { readonly: true });
  try {
    assert.equal(copied.prepare("SELECT COUNT(*) AS count FROM activities").get().count, 1);
  } finally {
    copied.close();
  }
});

test("SQLite backup restores the pre-deployment database state", function (t) {
  const directory = fixture(t);
  const source = path.join(directory, "source.sqlite");
  const backup = path.join(directory, "backup.sqlite");
  const restored = path.join(directory, "restored.sqlite");
  const db = new Database(source);
  db.exec("CREATE TABLE release_state (value TEXT); INSERT INTO release_state VALUES ('before');");
  db.close();

  const backupResult = runHelper(["backup", root, source, backup]);
  assert.equal(backupResult.status, 0, backupResult.stderr);

  const changed = new Database(source);
  changed.prepare("UPDATE release_state SET value = 'after'").run();
  changed.close();
  fs.copyFileSync(backup, restored);

  const checkResult = runHelper(["check", root, restored]);
  assert.equal(checkResult.status, 0, checkResult.stderr);
  const restoredDb = new Database(restored, { readonly: true });
  try {
    assert.equal(restoredDb.prepare("SELECT value FROM release_state").get().value, "before");
  } finally {
    restoredDb.close();
  }
});

test("deployment SQLite helper rejects foreign-key violations", function (t) {
  const directory = fixture(t);
  const source = path.join(directory, "invalid.sqlite");
  const db = new Database(source);
  db.pragma("foreign_keys = OFF");
  db.exec([
    "CREATE TABLE accounts (id INTEGER PRIMARY KEY);",
    "CREATE TABLE activities (account_id INTEGER REFERENCES accounts(id));",
    "INSERT INTO activities VALUES (999);"
  ].join("\n"));
  db.close();

  const result = runHelper(["check", root, source]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /foreign_key_check failed/);
});
