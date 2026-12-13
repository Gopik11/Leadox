"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const ExcelJS = require("exceljs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { after, before, test } = require("node:test");

const root = path.resolve(__dirname, "..");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lead-management-test-"));
let server;
let baseUrl;
let dbPath;

async function unusedPort() {
  const listener = net.createServer();
  await new Promise(function (resolve, reject) {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const port = listener.address().port;
  await new Promise(function (resolve) { listener.close(resolve); });
  return port;
}

async function requestAt(origin, url, method, body, cookie) {
  const headers = { "X-Requested-With": "fetch" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  return fetch(origin + url, {
    method: method || "GET",
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function requestWithHost(origin, url, host) {
  const parsed = new URL(origin);
  return new Promise(function (resolve, reject) {
    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port,
      path: url,
      headers: { Host: host }
    }, function (response) {
      const chunks = [];
      response.on("data", function (chunk) { chunks.push(chunk); });
      response.on("end", function () {
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.once("error", reject);
    req.end();
  });
}

async function request(url, method, body, cookie) {
  return requestAt(baseUrl, url, method, body, cookie);
}

async function json(response) {
  return response.json();
}

function runNode(args, env) {
  return new Promise(function (resolve, reject) {
    const proc = spawn(process.execPath, args, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: Object.assign({}, process.env, env)
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", function (chunk) { stdout += chunk; });
    proc.stderr.on("data", function (chunk) { stderr += chunk; });
    proc.once("error", reject);
    proc.once("close", function (code) { resolve({ code: code, stdout: stdout, stderr: stderr }); });
  });
}

async function waitReady(proc, url) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error("Test server exited during startup");
    try {
      const response = await fetch(url + "/api/health");
      if (response.ok) return;
    } catch (e) {}
    await new Promise(function (resolve) { setTimeout(resolve, 50); });
  }
  throw new Error("Test server did not become ready");
}

before(async function () {
  const port = await unusedPort();
  dbPath = path.join(tempDir, "leads.db");
  baseUrl = "http://127.0.0.1:" + port;
  server = spawn(process.execPath, ["server.js"], {
    cwd: root,
    stdio: "ignore",
    env: Object.assign({}, process.env, {
      PORT: String(port),
      DB_PATH: dbPath,
      NODE_ENV: "test",
      COOKIE_SECURE: "false",
      TERRITORY_MANAGEMENT_ENABLED: "true",
      MAX_DISCOUNT: "0.15",
      ADMIN_EMAIL: "admin@example.test",
      ADMIN_PASSWORD: "integration-test-password-2026",
      SUPERADMIN_EMAIL: "superadmin@example.test",
      SUPERADMIN_PASSWORD: "integration-superadmin-password-2026"
    })
  });
  await waitReady(server, baseUrl);
});

after(async function () {
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, "exit");
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("validates inputs, paginates results, and keeps dashboard/report aggregates correct", async function () {
  const login = await request("/api/login", "POST", {
    email: "admin@example.test",
    password: "integration-test-password-2026"
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const productResponse = await request("/api/products", "POST", {
    code: "SKU-1", name: "Consulting", category: "Services", unit: "hour", price: 100, active: true
  }, cookie);
  assert.equal(productResponse.status, 201);
  const product = await json(productResponse);

  const invalidDate = await request("/api/leads", "POST", {
    company: "Invalid date",
    next_followup: "2026-02-31",
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, cookie);
  assert.equal(invalidDate.status, 400);

  const invalidDateSuffix = await request("/api/leads", "POST", {
    company: "Invalid suffix",
    next_followup: "2026-12-31junk",
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, cookie);
  assert.equal(invalidDateSuffix.status, 400);

  const invalidExpectedCloseDate = await request("/api/leads", "POST", {
    company: "Invalid expected close",
    expected_close_date: "2026-02-31",
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, cookie);
  assert.equal(invalidExpectedCloseDate.status, 400);

  const invalidPrice = await request("/api/leads", "POST", {
    company: "Invalid price",
    lines: [{ product_id: product.id, qty: 1, unit_price: "Infinity" }]
  }, cookie);
  assert.equal(invalidPrice.status, 400);

  for (const lead of [
    { company: "Alpha", phone: "  =1+1", source: "Referral", stage: "New", lines: [
      { product_id: product.id, qty: 1, unit_price: 100 },
      { product_id: product.id, qty: 2, unit_price: 50 }
    ] },
    { company: "Bravo", source: "Website", stage: "Won", lines: [
      { product_id: product.id, qty: 1, unit_price: 100 }
    ] }
  ]) {
    const response = await request("/api/leads", "POST", lead, cookie);
    assert.equal(response.status, 201);
  }

  const page = await json(await request("/api/leads?page=2&page_size=1", "GET", undefined, cookie));
  assert.equal(page.total, 2);
  assert.equal(page.page, 2);
  assert.equal(page.pages, 2);
  assert.equal(page.items.length, 1);

  const oversizedPage = await request("/api/leads?page_size=101", "GET", undefined, cookie);
  assert.equal(oversizedPage.status, 400);

  const overview = await json(await request("/api/overview", "GET", undefined, cookie));
  assert.equal(overview.totals.leads, 2);
  assert.equal(overview.totals.open_count, 1);
  assert.equal(overview.totals.open_value, 200);
  assert.equal(overview.totals.won_value, 100);
  assert.equal(overview.product_stats[0].leads, 2);
  assert.equal(overview.kpis.avg_deal_value, 100);
  assert.equal(overview.kpis.missing_followup_count, 1);
  assert.equal(overview.kpis.stale_open_count, 0);

  const reportResponse = await request("/api/reports", "GET", undefined, cookie);
  assert.equal(reportResponse.status, 200);
  const report = await json(reportResponse);
  assert.equal(report.totals.leads, 2);
  assert.equal(report.totals.open_value, 200);
  assert.equal(report.by_product[0].leads, 2);
  assert.equal(report.by_product[0].units, 4);

  const csvResponse = await request("/api/export/leads.csv", "GET", undefined, cookie);
  assert.equal(csvResponse.status, 200);
  const csv = await csvResponse.text();
  assert.match(csv, /Alpha/);
  assert.match(csv, /Expected close date/);
  assert.match(csv, /Postal code/);
  assert.match(csv, /"'=1\+1"/);

  const invalidRange = await request("/api/reports?from=2026-02-31", "GET", undefined, cookie);
  assert.equal(invalidRange.status, 400);

  const managerResponse = await request("/api/users", "POST", {
    name: "Sales Manager",
    email: "manager@example.test",
    role: "manager",
    password: "manager-test-password-2026"
  }, cookie);
  assert.equal(managerResponse.status, 201);
  const manager = await json(managerResponse);

  const invalidManager = await request("/api/users", "POST", {
    name: "Invalid Assignment",
    email: "invalid-assignment@example.test",
    role: "sales",
    manager_id: 999999,
    password: "sales-test-password-2026"
  }, cookie);
  assert.equal(invalidManager.status, 400);

  const userResponse = await request("/api/users", "POST", {
    name: "Sales User",
    email: "sales@example.test",
    role: "sales",
    manager_id: manager.id,
    password: "sales-test-password-2026"
  }, cookie);
  assert.equal(userResponse.status, 201);
  const salesUser = await json(userResponse);
  const salesLogin = await request("/api/login", "POST", {
    email: "sales@example.test",
    password: "sales-test-password-2026"
  });
  assert.equal(salesLogin.status, 200);
  const salesCookie = salesLogin.headers.get("set-cookie").split(";")[0];

  const rejectedDiscount = await request("/api/leads", "POST", {
    company: "Discounted",
    lines: [{ product_id: product.id, qty: 1, unit_price: 70 }]
  }, salesCookie);
  assert.equal(rejectedDiscount.status, 400);

  const salesLead = await request("/api/leads", "POST", {
    company: "Sales-owned",
    lines: [{ product_id: product.id, qty: 1, unit_price: 90 }]
  }, salesCookie);
  assert.equal(salesLead.status, 201);
  const salesList = await json(await request("/api/leads?page=1&page_size=100", "GET", undefined, salesCookie));
  assert.equal(salesList.total, 1);
  assert.equal(salesList.items[0].company, "Sales-owned");

  const outsiderResponse = await request("/api/users", "POST", {
    name: "Unassigned Sales User",
    email: "outsider@example.test",
    role: "sales",
    password: "outsider-test-password-2026"
  }, cookie);
  assert.equal(outsiderResponse.status, 201);
  const outsider = await json(outsiderResponse);
  const outsiderLogin = await request("/api/login", "POST", {
    email: "outsider@example.test",
    password: "outsider-test-password-2026"
  });
  assert.equal(outsiderLogin.status, 200);
  const outsiderCookie = outsiderLogin.headers.get("set-cookie").split(";")[0];

  const managerLogin = await request("/api/login", "POST", {
    email: "manager@example.test",
    password: "manager-test-password-2026"
  });
  assert.equal(managerLogin.status, 200);
  const managerCookie = managerLogin.headers.get("set-cookie").split(";")[0];
  const team = await json(await request("/api/team", "GET", undefined, managerCookie));
  assert.equal(team.length, 2);
  assert.ok(team.some(function (member) { return member.id === salesUser.id && member.manager_id === manager.id; }));
  assert.ok(team.every(function (member) { return member.id !== outsider.id; }));
  assert.equal((await request("/api/users/" + manager.id, "PATCH", { active: false }, cookie)).status, 400);
  const currentAdmin = await json(await request("/api/me", "GET", undefined, cookie));
  assert.equal((await request("/api/users/" + currentAdmin.user.id, "PATCH", { active: false }, cookie)).status, 400);
  assert.equal((await request("/api/leads/" + salesList.items[0].id, "PATCH", { owner_id: outsider.id }, managerCookie)).status, 403);
  assert.equal((await request("/api/leads", "POST", {
    company: "Outside team",
    owner_id: outsider.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 90 }]
  }, managerCookie)).status, 403);

  const managerLeadResponse = await request("/api/leads", "POST", {
    company: "Manager-assigned",
    owner_id: salesUser.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 50 }]
  }, managerCookie);
  assert.equal(managerLeadResponse.status, 201);
  const managerLead = await json(managerLeadResponse);
  const managerLeadDetail = await json(await request("/api/leads/" + managerLead.id, "GET", undefined, managerCookie));
  assert.ok(managerLeadDetail.activities.some(function (activity) { return activity.note.indexOf("Manager-approved price") >= 0; }));
  const privateManagerLeadResponse = await request("/api/leads", "POST", {
    company: "Manager-owned",
    lines: [{ product_id: product.id, qty: 1, unit_price: 90 }]
  }, managerCookie);
  assert.equal(privateManagerLeadResponse.status, 201);
  const privateManagerLead = await json(privateManagerLeadResponse);
  assert.equal((await request("/api/leads/" + privateManagerLead.id, "GET", undefined, salesCookie)).status, 404);
  const managerLeads = await json(await request("/api/leads?page=1&page_size=100", "GET", undefined, managerCookie));
  assert.equal(managerLeads.total, 3);
  assert.ok(managerLeads.items.some(function (lead) { return lead.company === "Sales-owned"; }));

  const managerReport = await json(await request("/api/reports", "GET", undefined, managerCookie));
  assert.equal(managerReport.totals.leads, 3);
  assert.equal((await request("/api/users", "GET", undefined, managerCookie)).status, 403);
  assert.equal((await request("/api/products", "POST", {
    code: "MGR-1", name: "Restricted", price: 1
  }, managerCookie)).status, 403);
  assert.equal((await request("/api/reports", "GET", undefined, salesCookie)).status, 403);
  assert.equal((await request("/api/users/" + outsider.id, "PATCH", { active: false }, cookie)).status, 200);
  assert.equal((await request("/api/me", "GET", undefined, outsiderCookie)).status, 401);
  const salesTeam = await json(await request("/api/team", "GET", undefined, salesCookie));
  assert.equal(salesTeam.length, 1);

  const overviewBeforeNegotiation = await json(await request("/api/overview", "GET", undefined, cookie));
  const reportBeforeNegotiation = await json(await request("/api/reports", "GET", undefined, cookie));
  const nowUtc = new Date();
  const forecastCloseDate = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const negotiationResponse = await request("/api/leads", "POST", {
    company: "Negotiation-stage lead",
    stage: "Negotiation",
    expected_close_date: forecastCloseDate,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, cookie);
  assert.equal(negotiationResponse.status, 201);
  const negotiationLead = await json(negotiationResponse);
  assert.equal(negotiationLead.expected_close_date, forecastCloseDate);
  const overviewAfterNegotiation = await json(await request("/api/overview", "GET", undefined, cookie));
  const negotiationStage = overviewAfterNegotiation.by_stage.filter(function (item) { return item.stage === "Negotiation"; })[0];
  assert.equal(negotiationStage.count, 1);
  assert.equal(negotiationStage.value, 100);
  assert.equal(overviewAfterNegotiation.totals.open_count, overviewBeforeNegotiation.totals.open_count + 1);
  assert.equal(overviewAfterNegotiation.totals.open_value, overviewBeforeNegotiation.totals.open_value + 100);

  const negotiationList = await json(await request("/api/leads?stage=Negotiation&page=1&page_size=100", "GET", undefined, cookie));
  assert.equal(negotiationList.total, 1);
  assert.equal(negotiationList.items[0].id, negotiationLead.id);
  const openLeads = await json(await request("/api/leads?open_only=true&page=1&page_size=100", "GET", undefined, cookie));
  assert.ok(openLeads.items.some(function (lead) { return lead.id === negotiationLead.id; }));

  const reportAfterNegotiation = await json(await request("/api/reports", "GET", undefined, cookie));
  const negotiationFunnelStage = reportAfterNegotiation.funnel.filter(function (item) { return item.stage === "Negotiation"; })[0];
  assert.equal(negotiationFunnelStage.count, 1);
  assert.equal(reportAfterNegotiation.totals.open_value, reportBeforeNegotiation.totals.open_value + 100);

  const forecast = await json(await request("/api/forecast?period=month", "GET", undefined, cookie));
  assert.equal(forecast.totals.open_opportunities, 1);
  assert.equal(forecast.totals.open_pipeline_value, 100);
  assert.equal(forecast.totals.weighted_forecast, 80);
  assert.equal(forecast.totals.won_revenue, 100);
  assert.equal(forecast.totals.undated_count, 4);
  assert.equal(forecast.by_stage.filter(function (item) { return item.stage === "Negotiation"; })[0].probability, 80);
  assert.equal((await request("/api/forecast?period=year", "GET", undefined, cookie)).status, 400);
  const quarterForecast = await json(await request("/api/forecast?period=quarter", "GET", undefined, cookie));
  assert.equal(quarterForecast.period.type, "quarter");
  assert.equal(quarterForecast.totals.open_opportunities, 1);
  assert.equal(quarterForecast.totals.weighted_forecast, 80);
  const managerForecast = await json(await request("/api/forecast?period=month", "GET", undefined, managerCookie));
  assert.equal(managerForecast.totals.open_opportunities, 0);
  assert.equal(managerForecast.totals.undated_count, 3);
  const salesForecast = await json(await request("/api/forecast?period=month", "GET", undefined, salesCookie));
  assert.equal(salesForecast.totals.undated_count, 2);

  const year = new Date().getFullYear();
  const seasonalTarget = await json(await request("/api/targets/" + (year + 1), "GET", undefined, cookie));
  assert.equal(seasonalTarget.weight_source, "historical");
  const historicalPeakMonth = new Date().getMonth();
  const otherMonth = (historicalPeakMonth + 6) % 12;
  assert.ok(seasonalTarget.months[historicalPeakMonth].weight > seasonalTarget.months[otherMonth].weight);
  const territoryResponse = await request("/api/territories", "POST", {
    name: "Pacific Northwest",
    country: "US",
    region: "Washington",
    allocation_weight: 2
  }, cookie);
  assert.equal(territoryResponse.status, 201);
  const territory = await json(territoryResponse);
  const assignedUser = await request("/api/users/" + salesUser.id, "PATCH", {
    territory_id: territory.id,
    target_weight: 2
  }, cookie);
  assert.equal(assignedUser.status, 200);
  const secondSalesResponse = await request("/api/users", "POST", {
    name: "Second Sales Executive",
    email: "second-sales@example.test",
    role: "sales",
    manager_id: manager.id,
    territory_id: territory.id,
    password: "second-sales-password-2026"
  }, cookie);
  assert.equal(secondSalesResponse.status, 201);
  const secondSales = await json(secondSalesResponse);

  const broadTerritoryResponse = await request("/api/territories", "POST", {
    name: "United States",
    country: "US"
  }, cookie);
  assert.equal(broadTerritoryResponse.status, 201);
  const suggestion = await json(await request("/api/territories/suggest", "POST", {
    country: "us",
    region: "washington",
    city: "Seattle"
  }, managerCookie));
  assert.equal(suggestion.territory.id, territory.id);
  assert.equal(suggestion.owner.id, secondSales.id);

  const locatedLeadResponse = await request("/api/leads", "POST", {
    company: "Located opportunity",
    owner_id: salesUser.id,
    country: "US",
    region: "Washington",
    city: "Seattle",
    lines: [{ product_id: product.id, qty: 1, unit_price: 90 }]
  }, managerCookie);
  assert.equal(locatedLeadResponse.status, 201);
  const locatedLead = await json(locatedLeadResponse);
  assert.equal(locatedLead.territory_id, territory.id);
  assert.equal(locatedLead.territory_name, "Pacific Northwest");
  const locationSearch = await json(await request("/api/leads?q=Seattle&page=1&page_size=100", "GET", undefined, cookie));
  assert.ok(locationSearch.items.some(function (lead) { return lead.id === locatedLead.id; }));
  const unmanagedSalesResponse = await request("/api/users", "POST", {
    name: "Unmanaged Sales Executive",
    email: "unmanaged-sales@example.test",
    role: "sales",
    territory_id: territory.id,
    target_weight: 1,
    password: "unmanaged-sales-password-2026"
  }, cookie);
  assert.equal(unmanagedSalesResponse.status, 201);
  const unmanagedSales = await json(unmanagedSalesResponse);
  assert.equal((await request("/api/users/" + manager.id, "PATCH", { team_target_weight: 2 }, cookie)).status, 200);

  const ambiguousResponse = await request("/api/territories", "POST", {
    name: "Duplicate Washington",
    country: "US",
    region: "Washington"
  }, cookie);
  assert.equal(ambiguousResponse.status, 201);
  const ambiguousSuggestion = await json(await request("/api/territories/suggest", "POST", {
    country: "US",
    region: "Washington"
  }, cookie));
  assert.equal(ambiguousSuggestion.territory, null);
  assert.match(ambiguousSuggestion.reason, /More than one territory/);

  const weights = Array.from({ length: 12 }, function (_, index) { return index + 1; });
  const targetResponse = await request("/api/targets/" + year, "PUT", {
    amount: 1200,
    month_weights: weights
  }, cookie);
  assert.equal(targetResponse.status, 200);
  const target = await json(targetResponse);
  assert.equal(target.company_target, 1200);
  assert.equal(target.weight_source, "manual");
  assert.equal(Math.round(target.months.reduce(function (sum, month) { return sum + month.weight; }, 0)), 100);
  assert.equal(Math.round(target.allocations.users.reduce(function (sum, member) { return sum + member.annual_target; }, 0)), 1200);
  assert.equal(target.allocations.teams.length, 2);
  const managerTeamTarget = target.allocations.teams.filter(function (team) { return team.manager_id === manager.id; })[0];
  assert.equal(Math.round(managerTeamTarget.annual_target), 800);
  assert.equal(Math.round(target.allocations.users.filter(function (member) { return member.user_id === salesUser.id; })[0].annual_target), 533);
  assert.equal(Math.round(target.allocations.users.filter(function (member) { return member.user_id === unmanagedSales.id; })[0].annual_target), 400);
  assert.equal(target.months[0].target < target.months[11].target, true);
  assert.equal((await request("/api/targets/" + year, "PUT", { amount: 500 }, salesCookie)).status, 403);
  assert.equal((await request("/api/targets/" + year, "PUT", { amount: -1 }, cookie)).status, 400);
  assert.equal((await request("/api/targets/" + year, "PUT", {
    amount: 500,
    month_weights: Array(12).fill(0)
  }, cookie)).status, 400);
  assert.equal((await request("/api/territories", "POST", { name: "No geography" }, cookie)).status, 400);
  assert.equal((await request("/api/territories", "POST", { name: "Manager forbidden" }, managerCookie)).status, 403);
  const salesTarget = await json(await request("/api/targets/" + year, "GET", undefined, salesCookie));
  assert.ok(salesTarget.annual_target > 0);
  assert.equal(salesTarget.allocations, undefined);
  const managerTarget = await json(await request("/api/targets/" + year, "GET", undefined, managerCookie));
  assert.ok(managerTarget.annual_target > salesTarget.annual_target);
});

test("disables territory routes while retaining direct target allocation", async function () {
  const port = await unusedPort();
  const origin = "http://127.0.0.1:" + port;
  const disabledDbPath = path.join(tempDir, "territories-disabled.db");
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: root,
    stdio: "ignore",
    env: Object.assign({}, process.env, {
      PORT: String(port),
      DB_PATH: disabledDbPath,
      NODE_ENV: "test",
      COOKIE_SECURE: "false",
      TERRITORY_MANAGEMENT_ENABLED: "false",
      ADMIN_EMAIL: "disabled-admin@example.test",
      ADMIN_PASSWORD: "disabled-admin-password-2026",
      SUPERADMIN_EMAIL: "disabled-superadmin@example.test",
      SUPERADMIN_PASSWORD: "disabled-superadmin-password-2026"
    })
  });
  try {
    await waitReady(proc, origin);
    const login = await requestAt(origin, "/api/login", "POST", {
      email: "disabled-admin@example.test",
      password: "disabled-admin-password-2026"
    });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const me = await json(await requestAt(origin, "/api/me", "GET", undefined, cookie));
    assert.equal(me.config.territory_management_enabled, false);
    assert.equal((await requestAt(origin, "/api/territories", "GET", undefined, cookie)).status, 404);
    const salesResponse = await requestAt(origin, "/api/users", "POST", {
      name: "Direct allocation",
      email: "direct@example.test",
      role: "sales",
      target_weight: 3,
      password: "direct-allocation-password-2026"
    }, cookie);
    assert.equal(salesResponse.status, 201);

    const year = new Date().getFullYear() + 1;
    const initial = await json(await requestAt(origin, "/api/targets/" + year, "GET", undefined, cookie));
    assert.equal(initial.weight_source, "equal");
    assert.ok(initial.months.every(function (month) { return Math.abs(month.weight - 100 / 12) < 0.001; }));
    const saved = await json(await requestAt(origin, "/api/targets/" + year, "PUT", { amount: 900 }, cookie));
    assert.equal(saved.allocations.territories.length, 0);
    assert.equal(saved.allocations.users.length, 1);
    assert.equal(saved.allocations.users[0].name, "Direct allocation");
    assert.equal(saved.allocations.users[0].annual_target, 900);
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill();
      await once(proc, "exit");
    }
  }
});

test("rejects invalid production configuration and placeholder bootstrap passwords", async function () {
  const port = await unusedPort();
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: root,
    stdio: "ignore",
    env: Object.assign({}, process.env, {
      PORT: String(port),
      DB_PATH: path.join(tempDir, "invalid-config.db"),
      NODE_ENV: "test",
      MAX_DISCOUNT: "not-a-number",
      ADMIN_EMAIL: "admin@example.test",
      ADMIN_PASSWORD: "integration-test-password-2026"
    })
  });
  const result = await once(proc, "exit");
  assert.notEqual(result[0], 0);

  const productionPort = await unusedPort();
  const insecureProc = spawn(process.execPath, ["server.js"], {
    cwd: root,
    stdio: "ignore",
    env: Object.assign({}, process.env, {
      PORT: String(productionPort),
      DB_PATH: path.join(tempDir, "insecure-production.db"),
      NODE_ENV: "production",
      COOKIE_SECURE: "false",
      MAX_DISCOUNT: "0.15",
      ADMIN_EMAIL: "admin@example.test",
      ADMIN_PASSWORD: "integration-test-password-2026"
    })
  });
  const insecureResult = await once(insecureProc, "exit");
  assert.notEqual(insecureResult[0], 0);

  const placeholderResult = await runNode(["server.js"], {
    PORT: String(await unusedPort()),
    DB_PATH: path.join(tempDir, "placeholder-passwords.db"),
    NODE_ENV: "production",
    COOKIE_SECURE: "true",
    MAX_DISCOUNT: "0.15",
    ADMIN_EMAIL: "admin@example.test",
    ADMIN_PASSWORD: "replace-with-a-random-password-of-at-least-16-characters",
    SUPERADMIN_EMAIL: "superadmin@example.test",
    SUPERADMIN_PASSWORD: "replace-with-a-different-random-password-of-at-least-16-characters"
  });
  assert.notEqual(placeholderResult.code, 0);
  assert.match(placeholderResult.stderr, /ADMIN_PASSWORD is still set to a placeholder/i);
  assert.match(placeholderResult.stderr, /SUPERADMIN_PASSWORD is still set to a placeholder/i);
  assert.match(placeholderResult.stderr, /Replace placeholder bootstrap passwords/i);
});

test("bootstrap password reset is dry-run by default, updates hashes atomically, and revokes sessions", async function () {
  const resetDbPath = path.join(tempDir, "bootstrap-password-reset.db");
  const oldAdminPassword = "old-admin-password-2026";
  const oldSuperadminPassword = "old-superadmin-password-2026";
  const nextAdminPassword = "new-admin-password-2026";
  const nextSuperadminPassword = "new-superadmin-password-2026";
  const initialAdminHash = bcrypt.hashSync(oldAdminPassword, 4);
  const initialSuperadminHash = bcrypt.hashSync(oldSuperadminPassword, 4);
  const setupDb = new Database(resetDbPath);
  setupDb.exec(
    "CREATE TABLE tenants (id INTEGER PRIMARY KEY, slug TEXT NOT NULL, status TEXT NOT NULL);" +
    "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, " +
    "active INTEGER NOT NULL, tenant_id INTEGER, password_hash TEXT NOT NULL);" +
    "CREATE TABLE sessions (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL);"
  );
  setupDb.prepare("INSERT INTO tenants (id, slug, status) VALUES (1, 'default', 'active')").run();
  setupDb.prepare("INSERT INTO users (id, email, role, active, tenant_id, password_hash) VALUES (?, ?, ?, 1, ?, ?)").run(
    1, "admin@example.test", "admin", 1, initialAdminHash
  );
  setupDb.prepare("INSERT INTO users (id, email, role, active, tenant_id, password_hash) VALUES (?, ?, ?, 1, ?, ?)").run(
    2, "superadmin@example.test", "superadmin", null, initialSuperadminHash
  );
  setupDb.prepare("INSERT INTO sessions (user_id) VALUES (?), (?)").run(1, 2);
  setupDb.close();

  const resetScript = path.join(root, "scripts", "reset-bootstrap-passwords.js");
  const env = {
    DB_PATH: resetDbPath,
    ADMIN_EMAIL: "admin@example.test",
    ADMIN_PASSWORD: nextAdminPassword,
    SUPERADMIN_EMAIL: "superadmin@example.test",
    SUPERADMIN_PASSWORD: nextSuperadminPassword
  };
  const dryRun = await runNode([resetScript], env);
  assert.equal(dryRun.code, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /Dry run only/);
  let verifyDb = new Database(resetDbPath, { readonly: true });
  assert.equal(verifyDb.prepare("SELECT password_hash FROM users WHERE id = 1").get().password_hash, initialAdminHash);
  assert.equal(verifyDb.prepare("SELECT COUNT(*) AS count FROM sessions").get().count, 2);
  verifyDb.close();

  const applied = await runNode([resetScript, "--apply"], env);
  assert.equal(applied.code, 0, applied.stderr);
  assert.match(applied.stdout, /Updated mismatched password hashes/);
  verifyDb = new Database(resetDbPath, { readonly: true });
  assert.equal(bcrypt.compareSync(nextAdminPassword, verifyDb.prepare("SELECT password_hash FROM users WHERE id = 1").get().password_hash), true);
  assert.equal(bcrypt.compareSync(nextSuperadminPassword, verifyDb.prepare("SELECT password_hash FROM users WHERE id = 2").get().password_hash), true);
  assert.equal(verifyDb.prepare("SELECT COUNT(*) AS count FROM sessions").get().count, 0);
  const adminHashAfterReset = verifyDb.prepare("SELECT password_hash FROM users WHERE id = 1").get().password_hash;
  verifyDb.close();

  const placeholderRun = await runNode([resetScript, "--apply"], Object.assign({}, env, {
    ADMIN_PASSWORD: "replace-with-a-random-password-of-at-least-16-characters"
  }));
  assert.notEqual(placeholderRun.code, 0);
  assert.match(placeholderRun.stderr, /still a placeholder/i);
  verifyDb = new Database(resetDbPath, { readonly: true });
  assert.equal(verifyDb.prepare("SELECT password_hash FROM users WHERE id = 1").get().password_hash, adminHashAfterReset);
  verifyDb.close();
});

test("migrates an existing single-tenant database without orphaning business data or sessions", async function () {
  const legacyPath = path.join(tempDir, "legacy-users.db");
  const legacyDb = new Database(legacyPath);
  legacyDb.pragma("foreign_keys = ON");
  legacyDb.exec(
    "CREATE TABLE territories (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, country TEXT NOT NULL DEFAULT '', " +
    "region TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', postal_code TEXT NOT NULL DEFAULT '', " +
    "active INTEGER NOT NULL DEFAULT 1, allocation_weight REAL NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); " +
    "CREATE TABLE products (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, " +
    "category TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT 'unit', price REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1); " +
    "CREATE TABLE users (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, " +
    "password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','manager','sales')), " +
    "active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL, " +
    "territory_id INTEGER REFERENCES territories(id) ON DELETE SET NULL, target_weight REAL NOT NULL DEFAULT 1, " +
    "team_target_weight REAL NOT NULL DEFAULT 1); " +
    "CREATE TABLE customer_records (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, manager_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, " +
    "company TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', " +
    "record_type TEXT NOT NULL DEFAULT 'Suspect', country TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT '', " +
    "city TEXT NOT NULL DEFAULT '', postal_code TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, " +
    "created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER REFERENCES users(id)); " +
    "CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL); " +
    "CREATE TABLE leads (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', " +
    "email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', " +
    "stage TEXT NOT NULL DEFAULT 'New', owner_id INTEGER NOT NULL REFERENCES users(id), country TEXT NOT NULL DEFAULT '', " +
    "region TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', postal_code TEXT NOT NULL DEFAULT '', " +
    "territory_id INTEGER REFERENCES territories(id) ON DELETE SET NULL, " +
    "customer_record_id INTEGER REFERENCES customer_records(id) ON DELETE SET NULL, next_followup TEXT, " +
    "note TEXT NOT NULL DEFAULT '', lost_reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, " +
    "updated_at TEXT NOT NULL, closed_at TEXT); " +
    "CREATE TABLE lead_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE, " +
    "product_id INTEGER NOT NULL REFERENCES products(id), qty REAL NOT NULL, unit_price REAL NOT NULL); " +
    "CREATE TABLE activities (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE, " +
    "user_id INTEGER REFERENCES users(id), type TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL); " +
    "CREATE TABLE annual_targets (year INTEGER PRIMARY KEY, amount REAL NOT NULL, month_weights TEXT NOT NULL, " +
    "weight_source TEXT NOT NULL DEFAULT 'historical', updated_at TEXT NOT NULL, updated_by INTEGER REFERENCES users(id));"
  );
  const legacyTimestamp = new Date().toISOString();
  legacyDb.prepare("INSERT INTO territories (name,country,created_at,updated_at) VALUES (?,?,?,?)")
    .run("Legacy Territory", "US", legacyTimestamp, legacyTimestamp);
  legacyDb.prepare("INSERT INTO products (code,name,price) VALUES (?,?,?)")
    .run("LEGACY-PRODUCT", "Legacy Product", 250);
  const insertLegacyUser = legacyDb.prepare(
    "INSERT INTO users (name,email,password_hash,role,active,created_at,manager_id,territory_id) VALUES (?,?,? ,?,1,?,?,?)"
  );
  insertLegacyUser.run("Legacy Admin", "legacy@example.test", "existing-hash", "admin", legacyTimestamp, null, null);
  insertLegacyUser.run("Legacy Manager", "legacy-manager@example.test", "manager-hash", "manager", legacyTimestamp, null, 1);
  insertLegacyUser.run("Legacy Sales", "legacy-sales@example.test", "sales-hash", "sales", legacyTimestamp, 2, 1);
  legacyDb.prepare("INSERT INTO customer_records (manager_id,company,created_at,updated_at) VALUES (?,?,?,?)")
    .run(2, "Legacy Customer", legacyTimestamp, legacyTimestamp);
  legacyDb.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .run("legacy-session-hash", 1, Date.now() + 3600000);
  legacyDb.prepare(
    "INSERT INTO leads (company,owner_id,territory_id,customer_record_id,created_at,updated_at) VALUES (?,?,?,?,?,?)"
  ).run("Legacy opportunity", 3, 1, 1, legacyTimestamp, legacyTimestamp);
  legacyDb.prepare("INSERT INTO lead_lines (lead_id,product_id,qty,unit_price) VALUES (1,1,2,225)").run();
  legacyDb.prepare("INSERT INTO activities (lead_id,user_id,type,note,created_at) VALUES (1,3,'call','Legacy activity',?)")
    .run(legacyTimestamp);
  legacyDb.prepare("INSERT INTO annual_targets (year,amount,month_weights,weight_source,updated_at,updated_by) VALUES (?,?,?,?,?,?)")
    .run(new Date().getFullYear(), 12000, JSON.stringify(Array(12).fill(100 / 12)), "manual", legacyTimestamp, 1);
  legacyDb.close();

  const port = await unusedPort();
  const url = "http://127.0.0.1:" + port;
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: root,
    stdio: "ignore",
    env: Object.assign({}, process.env, {
      PORT: String(port),
      DB_PATH: legacyPath,
      NODE_ENV: "test",
      COOKIE_SECURE: "false",
      ADMIN_EMAIL: "unused@example.test",
      ADMIN_PASSWORD: "integration-test-password-2026",
      SUPERADMIN_EMAIL: "legacy-superadmin@example.test",
      SUPERADMIN_PASSWORD: "legacy-superadmin-password-2026"
    })
  });

  try {
    await waitReady(proc, url);
    const migratedDb = new Database(legacyPath);
    const columns = migratedDb.pragma("table_info(users)");
    const admin = migratedDb.prepare("SELECT role, email, tenant_id FROM users WHERE id = 1").get();
    const session = migratedDb.prepare("SELECT user_id FROM sessions WHERE token_hash = ?").get("legacy-session-hash");
    const leads = migratedDb.pragma("table_info(leads)");
    const lead = migratedDb.prepare("SELECT company, expected_close_date, tenant_id, territory_id, customer_record_id FROM leads WHERE id = 1").get();
    const product = migratedDb.prepare("SELECT code, tenant_id FROM products WHERE id = 1").get();
    const customer = migratedDb.prepare("SELECT company, tenant_id FROM customer_records WHERE id = 1").get();
    const target = migratedDb.prepare("SELECT amount, tenant_id FROM annual_targets WHERE year = ?").get(new Date().getFullYear());
    assert.ok(columns.some(function (column) { return column.name === "manager_id"; }));
    assert.ok(columns.some(function (column) { return column.name === "territory_id"; }));
    assert.ok(columns.some(function (column) { return column.name === "target_weight"; }));
    assert.ok(columns.some(function (column) { return column.name === "team_target_weight"; }));
    assert.ok(columns.some(function (column) { return column.name === "tenant_id"; }));
    assert.ok(columns.some(function (column) { return column.name === "must_change_password"; }));
    assert.ok(leads.some(function (column) { return column.name === "expected_close_date"; }));
    assert.equal(admin.role, "admin");
    assert.equal(admin.email, "legacy@example.test");
    assert.equal(admin.tenant_id, 1);
    assert.equal(session.user_id, 1);
    assert.equal(lead.company, "Legacy opportunity");
    assert.equal(lead.expected_close_date, null);
    assert.equal(lead.tenant_id, 1);
    assert.equal(lead.territory_id, 1);
    assert.equal(lead.customer_record_id, 1);
    assert.deepEqual(product, { code: "LEGACY-PRODUCT", tenant_id: 1 });
    assert.deepEqual(customer, { company: "Legacy Customer", tenant_id: 1 });
    assert.deepEqual(target, { amount: 12000, tenant_id: 1 });
    assert.equal(migratedDb.prepare("SELECT COUNT(*) AS count FROM lead_lines WHERE lead_id = 1 AND product_id = 1").get().count, 1);
    assert.equal(migratedDb.prepare("SELECT COUNT(*) AS count FROM activities WHERE lead_id = 1 AND user_id = 3").get().count, 1);
    assert.deepEqual(migratedDb.pragma("foreign_key_check"), []);
    migratedDb.prepare("INSERT INTO users (name,email,password_hash,role,active,created_at,tenant_id) VALUES (?,?,?,?,1,?,1)")
      .run("New Manager", "new-manager@example.test", "hash", "manager", new Date().toISOString());
    migratedDb.close();
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill();
      await once(proc, "exit");
    }
  }
});

test("imports manager-owned customer workbooks and links records to team leads", async function () {
  const login = await request("/api/login", "POST", {
    email: "admin@example.test",
    password: "integration-test-password-2026"
  });
  const adminCookie = login.headers.get("set-cookie").split(";")[0];

  async function createManager(name, email) {
    const response = await request("/api/users", "POST", {
      name: name,
      email: email,
      role: "manager",
      password: "manager-test-password-2026"
    }, adminCookie);
    assert.equal(response.status, 201);
    return json(response);
  }

  async function templateFor(managerId) {
    const response = await request("/api/customer-records/template.xlsx?manager_id=" + managerId, "GET", undefined, adminCookie);
    assert.equal(response.status, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    return workbook;
  }

  async function importWorkbook(managerId, workbook) {
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    return fetch(baseUrl + "/api/customer-records/import.xlsx?manager_id=" + managerId, {
      method: "POST",
      headers: {
        "X-Requested-With": "fetch",
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Cookie: adminCookie
      },
      body: content
    });
  }

  const manager = await createManager("Registry Manager", "registry-manager@example.test");
  const otherManager = await createManager("Other Registry Manager", "other-registry-manager@example.test");
  const template = await templateFor(manager.id);
  assert.ok(template.getWorksheet("Instructions"));
  const customers = template.getWorksheet("Customers");
  assert.deepEqual(customers.getRow(1).values.slice(1), [
    "Customer ID", "Company", "Contact", "Email", "Phone", "Record Type",
    "Country", "Region", "City", "Postal Code", "Notes", "Active"
  ]);
  customers.addRow(["", "Registry Prospect", "Alex Example", "alex@registry.test", "555-0101", "Suspect",
    "US", "WA", "Seattle", "98101", "First import", "Yes"]);
  customers.addRow(["", "Existing Client", "Jamie Example", "jamie@client.test", "555-0102", "Customer",
    "US", "OR", "Portland", "97201", "", "Yes"]);
  const importResponse = await importWorkbook(manager.id, template);
  assert.equal(importResponse.status, 200);
  assert.deepEqual(
    (({ created, updated, skipped }) => ({ created, updated, skipped }))(await json(importResponse)),
    { created: 2, updated: 0, skipped: 0 }
  );

  const updateWorkbook = await templateFor(manager.id);
  const updateCustomers = updateWorkbook.getWorksheet("Customers");
  const prospect = updateCustomers.getRow(2);
  if (updateCustomers.rowCount > 2) updateCustomers.spliceRows(3, updateCustomers.rowCount - 2);
  prospect.getCell(2).value = "Registry Prospect Updated";
  prospect.getCell(11).value = "Updated from Excel";
  updateCustomers.addRow(["", "", "Missing company", "", "", "Suspect", "", "", "", "", "", "Yes"]);
  const updateResponse = await importWorkbook(manager.id, updateWorkbook);
  assert.equal(updateResponse.status, 200);
  const updateResult = await json(updateResponse);
  assert.equal(updateResult.updated, 1);
  assert.equal(updateResult.created, 0);
  assert.equal(updateResult.skipped, 1);
  assert.equal(updateResult.errors[0].row, 3);

  const managerLogin = await request("/api/login", "POST", {
    email: "registry-manager@example.test",
    password: "manager-test-password-2026"
  });
  const managerCookie = managerLogin.headers.get("set-cookie").split(";")[0];
  const managerRecords = await json(await request("/api/customer-records?active_only=false", "GET", undefined, managerCookie));
  assert.equal(managerRecords.total, 2, "records omitted from an upload must be preserved");
  const linkedRecord = managerRecords.items.filter(function (record) { return record.company === "Registry Prospect Updated"; })[0];
  assert.ok(linkedRecord);

  const otherManagerLogin = await request("/api/login", "POST", {
    email: "other-registry-manager@example.test",
    password: "manager-test-password-2026"
  });
  const otherManagerCookie = otherManagerLogin.headers.get("set-cookie").split(";")[0];
  const otherManagerView = await request("/api/customer-records?manager_id=" + manager.id, "GET", undefined, otherManagerCookie);
  assert.equal(otherManagerView.status, 200);
  assert.equal((await json(otherManagerView)).total, 0, "a manager sees only their own list even when another manager ID is requested");
  const deniedTemplate = await request("/api/customer-records/template.xlsx?manager_id=" + manager.id, "GET", undefined, otherManagerCookie);
  assert.equal(deniedTemplate.status, 403);

  const salesResponse = await request("/api/users", "POST", {
    name: "Registry Sales Executive",
    email: "registry-sales@example.test",
    role: "sales",
    manager_id: manager.id,
    password: "sales-test-password-2026"
  }, adminCookie);
  assert.equal(salesResponse.status, 201);
  const salesLogin = await request("/api/login", "POST", {
    email: "registry-sales@example.test",
    password: "sales-test-password-2026"
  });
  const salesCookie = salesLogin.headers.get("set-cookie").split(";")[0];
  const salesRecords = await json(await request("/api/customer-records", "GET", undefined, salesCookie));
  assert.equal(salesRecords.total, 2);

  const productResponse = await request("/api/products", "POST", {
    code: "REGISTRY-TEST", name: "Registry Test Product", category: "Services", unit: "unit", price: 100, active: true
  }, adminCookie);
  const product = await json(productResponse);
  const leadResponse = await request("/api/leads", "POST", {
    company: linkedRecord.company,
    contact: linkedRecord.contact,
    email: linkedRecord.email,
    customer_record_id: linkedRecord.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, salesCookie);
  assert.equal(leadResponse.status, 201);
  const linkedLead = await json(leadResponse);
  assert.equal(linkedLead.customer_record_id, linkedRecord.id);
  assert.equal(linkedLead.customer_record_company, linkedRecord.company);
  const managerLeadResponse = await request("/api/leads", "POST", {
    company: "Manager-Owned Linked Lead",
    customer_record_id: linkedRecord.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, managerCookie);
  assert.equal(managerLeadResponse.status, 201);
  const salesRegistryAfterLeads = await json(await request("/api/customer-records", "GET", undefined, salesCookie));
  assert.equal(salesRegistryAfterLeads.items.filter(function (record) { return record.id === linkedRecord.id; })[0].linked_leads, 1);
  const managerRegistryAfterLeads = await json(await request("/api/customer-records", "GET", undefined, managerCookie));
  assert.equal(managerRegistryAfterLeads.items.filter(function (record) { return record.id === linkedRecord.id; })[0].linked_leads, 2);

  const otherTemplate = await templateFor(otherManager.id);
  otherTemplate.getWorksheet("Customers").addRow(["", "Other Manager Record", "", "", "", "Suspect",
    "", "", "", "", "", "Yes"]);
  const otherImportResponse = await importWorkbook(otherManager.id, otherTemplate);
  assert.equal(otherImportResponse.status, 200);
  const otherRecords = await json(await request("/api/customer-records?manager_id=" + otherManager.id, "GET", undefined, adminCookie));
  const otherRecord = otherRecords.items[0];
  const crossManagerLead = await request("/api/leads", "POST", {
    company: "Cross Manager Lead",
    customer_record_id: otherRecord.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, salesCookie);
  assert.equal(crossManagerLead.status, 404);
});

test("isolates tenant data, provisions one-time tenant admin access, and suspends workspaces", async function () {
  const marketingResponse = await requestWithHost(baseUrl, "/", "www.leadox.cloud");
  assert.equal(marketingResponse.status, 200);
  assert.match(marketingResponse.body, /A clearer path from lead to close/);
  const marketingApiResponse = await requestWithHost(baseUrl, "/api/health", "www.leadox.cloud");
  assert.equal(marketingApiResponse.status, 404);

  const superLogin = await request("/api/login", "POST", {
    email: "superadmin@example.test",
    password: "integration-superadmin-password-2026"
  });
  assert.equal(superLogin.status, 200);
  const superCookie = superLogin.headers.get("set-cookie").split(";")[0];
  const superMe = await json(await request("/api/me", "GET", undefined, superCookie));
  assert.equal(superMe.user.role, "superadmin");
  assert.equal((await request("/api/leads", "GET", undefined, superCookie)).status, 403);

  const createdTenantResponse = await request("/api/superadmin/tenants", "POST", {
    name: "Northwind Workspace",
    slug: "northwind-sales",
    admin_name: "Northwind Admin",
    admin_email: "northwind-admin@example.test"
  }, superCookie);
  assert.equal(createdTenantResponse.status, 201);
  const createdTenant = await json(createdTenantResponse);
  assert.equal(createdTenant.tenant.status, "active");
  assert.equal(typeof createdTenant.temporary_password, "string");
  assert.equal(createdTenant.temporary_password.length, 48);
  const tenantId = createdTenant.tenant.id;

  const tenantLogin = await request("/api/login", "POST", {
    email: createdTenant.admin_email,
    password: createdTenant.temporary_password
  });
  assert.equal(tenantLogin.status, 200);
  const tenantCookie = tenantLogin.headers.get("set-cookie").split(";")[0];
  const tenantMe = await json(await request("/api/me", "GET", undefined, tenantCookie));
  assert.equal(tenantMe.user.must_change_password, true);
  assert.equal(tenantMe.user.tenant_id, tenantId);
  assert.equal((await request("/api/products", "GET", undefined, tenantCookie)).status, 403);

  const passwordChanged = await request("/api/password", "POST", {
    current: createdTenant.temporary_password,
    next: "northwind-admin-final-password-2026"
  }, tenantCookie);
  assert.equal(passwordChanged.status, 200);

  const defaultLogin = await request("/api/login", "POST", {
    email: "admin@example.test",
    password: "integration-test-password-2026"
  });
  assert.equal(defaultLogin.status, 200);
  const defaultCookie = defaultLogin.headers.get("set-cookie").split(";")[0];
  const defaultTerritoryResponse = await request("/api/territories", "POST", {
    name: "Shared Territory Name", country: "US"
  }, defaultCookie);
  assert.equal(defaultTerritoryResponse.status, 201);
  const tenantTerritoryResponse = await request("/api/territories", "POST", {
    name: "Shared Territory Name", country: "CA"
  }, tenantCookie);
  assert.equal(tenantTerritoryResponse.status, 201);
  const tenantTerritories = await json(await request("/api/territories", "GET", undefined, tenantCookie));
  assert.deepEqual(tenantTerritories.map(function (territory) { return territory.country; }), ["CA"]);

  const sharedCode = "TENANT-SHARED-CODE";
  const defaultProductResponse = await request("/api/products", "POST", {
    code: sharedCode, name: "Default Tenant Product", price: 100
  }, defaultCookie);
  assert.equal(defaultProductResponse.status, 201);
  const defaultProduct = await json(defaultProductResponse);

  const tenantProductResponse = await request("/api/products", "POST", {
    code: sharedCode, name: "Northwind Tenant Product", price: 175
  }, tenantCookie);
  assert.equal(tenantProductResponse.status, 201);
  const tenantProduct = await json(tenantProductResponse);
  assert.notEqual(defaultProduct.id, tenantProduct.id);
  const tenantProducts = await json(await request("/api/products", "GET", undefined, tenantCookie));
  assert.deepEqual(tenantProducts.map(function (product) { return product.name; }), ["Northwind Tenant Product"]);
  assert.equal((await request("/api/products/" + defaultProduct.id, "PATCH", { name: "Changed" }, tenantCookie)).status, 404);

  const defaultLeadResponse = await request("/api/leads", "POST", {
    company: "Default Tenant Opportunity",
    lines: [{ product_id: defaultProduct.id, qty: 2, unit_price: 100 }]
  }, defaultCookie);
  assert.equal(defaultLeadResponse.status, 201);
  const defaultLead = await json(defaultLeadResponse);

  const crossTenantProductLead = await request("/api/leads", "POST", {
    company: "Invalid Cross-Tenant Product",
    lines: [{ product_id: defaultProduct.id, qty: 1, unit_price: 100 }]
  }, tenantCookie);
  assert.equal(crossTenantProductLead.status, 400);
  const crossTenantOwnerLead = await request("/api/leads", "POST", {
    company: "Invalid Cross-Tenant Owner",
    owner_id: 1,
    lines: [{ product_id: tenantProduct.id, qty: 1, unit_price: 100 }]
  }, tenantCookie);
  assert.equal(crossTenantOwnerLead.status, 400);

  const tenantLeadResponse = await request("/api/leads", "POST", {
    company: "Northwind Tenant Opportunity",
    expected_close_date: new Date().toISOString().slice(0, 10),
    lines: [{ product_id: tenantProduct.id, qty: 1, unit_price: 175 }]
  }, tenantCookie);
  assert.equal(tenantLeadResponse.status, 201);
  const tenantLead = await json(tenantLeadResponse);
  const directDb = new Database(dbPath);
  directDb.pragma("foreign_keys = ON");
  assert.throws(function () {
    directDb.prepare("INSERT INTO lead_lines (lead_id, product_id, qty, unit_price) VALUES (?, ?, 1, 100)")
      .run(defaultLead.id, tenantProduct.id);
  }, /tenant boundary violation/);
  directDb.close();
  const tenantLeadList = await json(await request("/api/leads?page=1&page_size=100", "GET", undefined, tenantCookie));
  assert.deepEqual(tenantLeadList.items.map(function (lead) { return lead.company; }), ["Northwind Tenant Opportunity"]);
  assert.equal((await request("/api/leads/" + defaultLead.id, "GET", undefined, tenantCookie)).status, 404);
  assert.equal((await request("/api/leads/" + defaultLead.id, "PATCH", { company: "Leaked" }, tenantCookie)).status, 404);
  assert.equal((await request("/api/leads/" + defaultLead.id, "DELETE", undefined, tenantCookie)).status, 404);
  const tenantCsv = await (await request("/api/export/leads.csv", "GET", undefined, tenantCookie)).text();
  assert.ok(tenantCsv.includes("Northwind Tenant Opportunity"));
  assert.ok(!tenantCsv.includes("Default Tenant Opportunity"));
  const tenantReport = await json(await request("/api/reports", "GET", undefined, tenantCookie));
  assert.equal(tenantReport.totals.leads, 1);
  assert.equal(tenantReport.by_product[0].name, "Northwind Tenant Product");
  assert.ok(tenantLead.id > 0);

  const year = new Date().getFullYear();
  const defaultTarget = await request("/api/targets/" + year, "PUT", { amount: 5000 }, defaultCookie);
  const tenantTarget = await request("/api/targets/" + year, "PUT", { amount: 7000 }, tenantCookie);
  assert.equal(defaultTarget.status, 200);
  assert.equal(tenantTarget.status, 200);
  assert.equal((await json(await request("/api/targets/" + year, "GET", undefined, tenantCookie))).company_target, 7000);
  assert.equal((await json(await request("/api/targets/" + year, "GET", undefined, defaultCookie))).company_target, 5000);

  const tenantList = await json(await request("/api/superadmin/tenants", "GET", undefined, superCookie));
  const tenantSummary = tenantList.find(function (tenant) { return tenant.id === tenantId; });
  assert.equal(tenantSummary.lead_count, 1);
  assert.equal("temporary_password" in tenantSummary, false);
  assert.equal((await request("/api/superadmin/tenants", "GET", undefined, defaultCookie)).status, 403);
  assert.equal((await request("/api/superadmin/tenants", "POST", {
    name: "Duplicate slug", slug: "northwind-sales", admin_name: "Other", admin_email: "other@example.test"
  }, superCookie)).status, 400);

  assert.equal((await request("/api/superadmin/tenants/" + tenantId, "PATCH", { status: "suspended" }, superCookie)).status, 200);
  assert.equal((await request("/api/me", "GET", undefined, tenantCookie)).status, 403);
  const suspendedLogin = await request("/api/login", "POST", {
    email: createdTenant.admin_email,
    password: "northwind-admin-final-password-2026"
  });
  assert.equal(suspendedLogin.status, 403);
  assert.equal((await request("/api/superadmin/tenants/" + tenantId, "PATCH", { status: "active" }, superCookie)).status, 200);
  assert.equal((await request("/api/me", "GET", undefined, tenantCookie)).status, 200);
});
