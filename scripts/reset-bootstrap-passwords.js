"use strict";

const path = require("node:path");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");

function requiredPassword(name, minimumLength) {
  const value = process.env[name] || "";
  if (value.length < minimumLength || /^replace-with-/i.test(value.trim())) {
    throw new Error(name + " is missing, too short, or still a placeholder");
  }
  return value;
}

function main() {
  const args = process.argv.slice(2);
  if (args.some(function (arg) { return arg !== "--apply"; })) {
    throw new Error("The only supported option is --apply");
  }

  const apply = args.includes("--apply");
  const dbPath = process.env.DB_PATH
    ? path.resolve(process.cwd(), process.env.DB_PATH)
    : path.join(__dirname, "..", "data", "leads.db");
  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const superadminEmail = (process.env.SUPERADMIN_EMAIL || "").trim().toLowerCase();
  const emailPattern = /^[^@\s]+@[^@\s]+$/;

  if (!emailPattern.test(adminEmail) || !emailPattern.test(superadminEmail) || adminEmail === superadminEmail) {
    throw new Error("ADMIN_EMAIL and SUPERADMIN_EMAIL must be valid and distinct");
  }

  const adminPassword = requiredPassword("ADMIN_PASSWORD", 10);
  const superadminPassword = requiredPassword("SUPERADMIN_PASSWORD", 16);
  const db = new Database(dbPath, { fileMustExist: true, readonly: !apply });

  try {
    const defaultTenant = db.prepare(
      "SELECT id, status FROM tenants WHERE slug = 'default'"
    ).get();
    if (!defaultTenant || defaultTenant.status !== "active") {
      throw new Error("The active default tenant was not found");
    }

    const findUser = db.prepare(
      "SELECT id, role, active, tenant_id, password_hash FROM users WHERE email = ?"
    );
    const admin = findUser.get(adminEmail);
    const superadmin = findUser.get(superadminEmail);

    if (!admin || admin.role !== "admin" || admin.active !== 1 || admin.tenant_id !== defaultTenant.id) {
      throw new Error("The active default-tenant Admin configured by ADMIN_EMAIL was not found");
    }
    if (!superadmin || superadmin.role !== "superadmin" || superadmin.active !== 1 || superadmin.tenant_id !== null) {
      throw new Error("The active Superadmin configured by SUPERADMIN_EMAIL was not found");
    }

    const updates = [];
    if (!bcrypt.compareSync(adminPassword, admin.password_hash)) {
      updates.push({ user: admin, password: adminPassword });
    }
    if (!bcrypt.compareSync(superadminPassword, superadmin.password_hash)) {
      updates.push({ user: superadmin, password: superadminPassword });
    }

    console.log("Database: " + dbPath);
    console.log("Default Admin password matches .env: " + !updates.some(function (item) { return item.user.id === admin.id; }));
    console.log("Superadmin password matches .env: " + !updates.some(function (item) { return item.user.id === superadmin.id; }));

    if (!apply) {
      console.log("Dry run only. No account or session rows were changed. Add --apply to update mismatched hashes.");
      return;
    }
    if (updates.length === 0) {
      console.log("Both hashes already match .env. No changes made.");
      return;
    }

    const preparedUpdates = updates.map(function (item) {
      return { id: item.user.id, hash: bcrypt.hashSync(item.password, 12) };
    });

    db.transaction(function () {
      const updateHash = db.prepare("UPDATE users SET password_hash = ? WHERE id = ?");
      const revokeSessions = db.prepare("DELETE FROM sessions WHERE user_id = ?");

      preparedUpdates.forEach(function (item) {
        const result = updateHash.run(item.hash, item.id);
        if (result.changes !== 1) throw new Error("Expected exactly one user row to update");
        revokeSessions.run(item.id);
      });
    })();

    console.log("Updated mismatched password hashes and revoked those users' sessions.");
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error("Bootstrap password reset aborted: " + error.message);
  process.exitCode = 1;
}
