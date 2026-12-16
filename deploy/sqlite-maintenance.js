"use strict";

const fs = require("node:fs");
const path = require("node:path");

function databaseFor(appDir, dbPath) {
  const Database = require(path.join(appDir, "node_modules", "better-sqlite3"));
  return new Database(dbPath, { readonly: true, fileMustExist: true });
}

function verifyDatabase(appDir, dbPath) {
  const db = databaseFor(appDir, dbPath);
  try {
    const integrity = db.pragma("integrity_check");
    const foreignKeys = db.pragma("foreign_key_check");
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
      throw new Error("SQLite integrity_check failed: " + JSON.stringify(integrity));
    }
    if (foreignKeys.length) {
      throw new Error("SQLite foreign_key_check failed: " + JSON.stringify(foreignKeys.slice(0, 20)));
    }
    console.log("SQLite integrity_check=ok; foreign_key_check=ok");
  } finally {
    db.close();
  }
}

async function main() {
  const [operation, appDir, dbPath, backupPath] = process.argv.slice(2);
  if (!["check", "backup"].includes(operation) || !appDir || !dbPath) {
    throw new Error("Usage: sqlite-maintenance.js check APP_DIR DB_PATH | backup APP_DIR DB_PATH BACKUP_PATH");
  }

  verifyDatabase(appDir, dbPath);
  if (operation === "check") return;
  if (!backupPath) throw new Error("A backup destination is required.");

  const db = databaseFor(appDir, dbPath);
  try {
    await db.backup(backupPath);
  } finally {
    db.close();
  }
  fs.chmodSync(backupPath, 0o600);
  verifyDatabase(appDir, backupPath);
  console.log("SQLite backup verified: " + backupPath);
}

main().catch(function (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
