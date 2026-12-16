"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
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

async function requestWithHost(origin, url, host, method, body) {
  const parsed = new URL(origin);
  return new Promise(function (resolve, reject) {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port,
      path: url,
      method: method || "GET",
      headers: Object.assign({ Host: host }, data ? { "Content-Type": "application/json", "X-Requested-With": "fetch" } : {})
    }, function (response) {
      const chunks = [];
      response.on("data", function (chunk) { chunks.push(chunk); });
      response.on("end", function () {
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.once("error", reject);
    if (data) req.write(data);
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
      SMTP_ENABLED: "false",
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
    followup_defer_reason: "Awaiting planning",
    expected_close_date: "2026-02-31",
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, cookie);
  assert.equal(invalidExpectedCloseDate.status, 400);

  const invalidPrice = await request("/api/leads", "POST", {
    company: "Invalid price",
    followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: product.id, qty: 1, unit_price: "Infinity" }]
  }, cookie);
  assert.equal(invalidPrice.status, 400);

  for (const lead of [
    { company: "Alpha", phone: "  =1+1", source: "Referral", stage: "New", followup_defer_reason: "Awaiting planning", lines: [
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
  assert.equal((await request("/api/superadmin/activity", "GET", undefined, salesCookie)).status, 403);
  assert.equal((await request("/api/superadmin/features", "GET", undefined, salesCookie)).status, 403);

  const rejectedDiscount = await request("/api/leads", "POST", {
    company: "Discounted",
    followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: product.id, qty: 1, unit_price: 70 }]
  }, salesCookie);
  assert.equal(rejectedDiscount.status, 400);

  const salesLead = await request("/api/leads", "POST", {
    company: "Sales-owned",
    followup_defer_reason: "Awaiting planning",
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
  const personalMarketItem = await request("/api/market/items", "POST", {
    kind: "news", title: "Team market update", source_url: "https://example.test/news"
  }, cookie);
  assert.equal(personalMarketItem.status, 201);
  const personalMarketId = (await json(personalMarketItem)).id;
  assert.equal((await request("/api/market/items/" + personalMarketId + "/bookmark", "PUT", undefined, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/market/items?bookmarked=true", "GET", undefined, managerCookie))).total, 0);
  assert.equal((await json(await request("/api/market/items?bookmarked=true", "GET", undefined, salesCookie))).total, 1);
  const personalMarketFollowup = await request("/api/market/items/" + personalMarketId + "/followups", "POST",
    { due_date: "2026-03-16" }, salesCookie);
  assert.equal(personalMarketFollowup.status, 201);
  const personalMarketFollowupId = (await json(personalMarketFollowup)).id;
  assert.equal((await json(await request("/api/market/followups", "GET", undefined, managerCookie))).items.length, 0);
  assert.equal((await request("/api/market/followups/" + personalMarketFollowupId, "PATCH", {}, managerCookie)).status, 404);
  assert.equal((await request("/api/market/followups/" + personalMarketFollowupId, "PATCH", {}, salesCookie)).status, 200);
  assert.equal((await request("/api/leads", "POST", { company: "Not an event", market_item_id: personalMarketId,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }] }, salesCookie)).status, 400);
  assert.equal((await request("/api/market/items/" + personalMarketId + "/bookmark", "DELETE", undefined, salesCookie)).status, 200);
  assert.equal((await request("/api/coaching")).status, 401);
  const coachingBefore = await json(await request("/api/coaching", "GET", undefined, salesCookie));
  assert.ok(coachingBefore.ranking.some(function (member) { return member.id === salesUser.id; }));
  assert.ok(!coachingBefore.ranking.some(function (member) { return member.id === outsider.id; }));
  const personalGoals = Object.fromEntries(["day", "week", "month"].map(function (period) {
    return [period, { calls: 2, meetings: 2, followups: 2, tasks: 2, pipeline: 2 }];
  }));
  assert.equal((await request("/api/coaching/goals", "PUT", { goals: personalGoals }, salesCookie)).status, 200);
  const invalidGoals = structuredClone(personalGoals);
  invalidGoals.month.calls = 0;
  assert.equal((await request("/api/coaching/goals", "PUT", { goals: invalidGoals }, salesCookie)).status, 400);
  const coachingAfter = await json(await request("/api/coaching", "GET", undefined, salesCookie));
  assert.equal(coachingAfter.periods.month.targets.calls, 2);
  const managerCoaching = await json(await request("/api/coaching", "GET", undefined, managerCookie));
  assert.notEqual(managerCoaching.periods.day.targets.calls, 2);
  assert.equal((await request("/api/superadmin/activity", "GET", undefined, managerCookie)).status, 403);
  assert.equal((await request("/api/superadmin/features", "GET", undefined, managerCookie)).status, 403);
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
    followup_defer_reason: "Awaiting planning",
    owner_id: outsider.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 90 }]
  }, managerCookie)).status, 403);

  const managerLeadResponse = await request("/api/leads", "POST", {
    company: "Manager-assigned",
    followup_defer_reason: "Awaiting planning",
    owner_id: salesUser.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 50 }]
  }, managerCookie);
  assert.equal(managerLeadResponse.status, 201);
  const managerLead = await json(managerLeadResponse);
  const managerLeadDetail = await json(await request("/api/leads/" + managerLead.id, "GET", undefined, managerCookie));
  assert.ok(managerLeadDetail.activities.some(function (activity) { return activity.note.indexOf("Manager-approved price") >= 0; }));
  const privateManagerLeadResponse = await request("/api/leads", "POST", {
    company: "Manager-owned",
    followup_defer_reason: "Awaiting planning",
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
    followup_defer_reason: "Awaiting planning",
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
  assert.ok(negotiationList.items[0].opportunity_health.factors.some(function (factor) { return factor.code === "missing_follow_up"; }));
  assert.ok(negotiationList.items[0].opportunity_health.recommended_next_action);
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
  assert.equal(forecast.opportunity_health.total, 1);
  assert.equal(forecast.opportunity_health.at_risk[0].id, negotiationLead.id);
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
    followup_defer_reason: "Awaiting planning",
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
  legacyDb.exec(
    "CREATE TABLE platform_audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_at TEXT NOT NULL, actor_id INTEGER NOT NULL, " +
    "actor_email TEXT NOT NULL, tenant_id INTEGER NOT NULL, tenant_name TEXT NOT NULL, tenant_slug TEXT NOT NULL, " +
    "action TEXT NOT NULL CHECK (action IN ('tenant_created','tenant_suspended','tenant_reactivated')));" +
    "CREATE TRIGGER platform_audit_no_update BEFORE UPDATE ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;" +
    "CREATE TRIGGER platform_audit_no_delete BEFORE DELETE ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;"
  );
  legacyDb.prepare("INSERT INTO platform_audit_log (id,occurred_at,actor_id,actor_email,tenant_id,tenant_name,tenant_slug,action) VALUES (7,?,99,'platform@example.test',1,'Default Workspace','default','tenant_created')")
    .run(legacyTimestamp);
  legacyDb.close();

  const port = await unusedPort();
  const url = "http://127.0.0.1:" + port;
  const legacyOptions = {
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
  };
  let proc = spawn(process.execPath, ["server.js"], legacyOptions);

  try {
    await waitReady(proc, url);
    const migratedDb = new Database(legacyPath);
    assert.deepEqual(migratedDb.prepare("SELECT id, action, feature_code FROM platform_audit_log").get(), { id: 7, action: "tenant_created", feature_code: null });
    assert.throws(function () { migratedDb.prepare("DELETE FROM platform_audit_log WHERE id = 7").run(); }, /append-only/);
    assert.deepEqual(migratedDb.prepare("SELECT event_type, performed_by, performed_by_role FROM platform_activity").get(),
      { event_type: "SUBSCRIPTION_CREATED", performed_by: null, performed_by_role: "system" });
    assert.deepEqual(migratedDb.prepare(
      "SELECT p.code, s.status, s.renewal_date FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.workspace_id = 1"
    ).get(), { code: "PROFESSIONAL", status: "active", renewal_date: null });
    const columns = migratedDb.pragma("table_info(users)");
    const admin = migratedDb.prepare("SELECT role, email, tenant_id FROM users WHERE id = 1").get();
    const session = migratedDb.prepare("SELECT user_id FROM sessions WHERE token_hash = ?").get("legacy-session-hash");
    const leads = migratedDb.pragma("table_info(leads)");
    const lead = migratedDb.prepare("SELECT company, next_followup, followup_defer_reason, expected_close_date, tenant_id, territory_id, customer_record_id FROM leads WHERE id = 1").get();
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
    assert.ok(leads.some(function (column) { return column.name === "followup_defer_reason"; }));
    assert.equal(admin.role, "admin");
    assert.equal(admin.email, "legacy@example.test");
    assert.equal(admin.tenant_id, 1);
    assert.equal(session.user_id, 1);
    assert.equal(lead.company, "Legacy opportunity");
    assert.equal(lead.next_followup, null);
    assert.equal(lead.followup_defer_reason, "");
    assert.equal(lead.expected_close_date, null);
    assert.equal(lead.tenant_id, 1);
    assert.equal(lead.territory_id, 1);
    assert.equal(lead.customer_record_id, 1);
    assert.deepEqual(product, { code: "LEGACY-PRODUCT", tenant_id: 1 });
    assert.deepEqual(customer, { company: "Legacy Customer", tenant_id: 1 });
    assert.deepEqual(target, { amount: 12000, tenant_id: 1 });
    assert.equal(migratedDb.prepare("SELECT COUNT(*) AS count FROM lead_lines WHERE lead_id = 1 AND product_id = 1").get().count, 1);
    assert.equal(migratedDb.prepare("SELECT COUNT(*) AS count FROM activities WHERE lead_id = 1 AND user_id = 3").get().count, 1);
    assert.equal(migratedDb.prepare("SELECT COUNT(*) AS count FROM my_day_events").get().count, 0, "migration must not invent events");
    migratedDb.prepare("INSERT INTO my_day_events (lead_id, assigned_to, kind, due_at, source_date, created_at, created_by) VALUES (1, 3, 'proposal', ?, ?, ?, 3)")
      .run("2026-01-04", "2026-01-01", legacyTimestamp);
    assert.deepEqual(migratedDb.pragma("foreign_key_check"), []);
    migratedDb.prepare("INSERT INTO users (name,email,password_hash,role,active,created_at,tenant_id) VALUES (?,?,?,?,1,?,1)")
      .run("New Manager", "new-manager@example.test", "hash", "manager", new Date().toISOString());
    migratedDb.close();
    const superLogin = await requestAt(url, "/api/login", "POST", {
      email: "legacy-superadmin@example.test", password: "legacy-superadmin-password-2026"
    });
    assert.equal(superLogin.status, 200);
    const superCookie = superLogin.headers.get("set-cookie").split(";")[0];
    const created = await requestAt(url, "/api/superadmin/tenants", "POST", {
      name: "Migration Workspace", slug: "migration-workspace", admin_name: "Migration Admin", admin_email: "migration-admin@example.test"
    }, superCookie);
    assert.equal(created.status, 201);
    const workspace = (await json(created)).tenant;
    assert.equal((await requestAt(url, "/api/superadmin/tenants/" + workspace.id + "/features", "PATCH", {
      features: [{ code: "AI_COPILOT", enabled: true }]
    }, superCookie)).status, 200);
    proc.kill();
    await once(proc, "exit");
    const featureEraDb = new Database(legacyPath);
    featureEraDb.pragma("foreign_keys = OFF");
    featureEraDb.exec(
      "INSERT INTO collaboration_comments(id,tenant_id,lead_id,company_snapshot,author_id,kind,body,created_at) " +
      "VALUES(42,1,1,'Legacy opportunity',3,'comment','Existing discussion','2026-01-01T00:00:00Z');" +
      "INSERT INTO collaboration_mentions(comment_id,user_id) VALUES(42,1);" +
      "INSERT INTO collaboration_notifications(tenant_id,user_id,comment_id,kind,created_at) VALUES(1,1,42,'mention','2026-01-01T00:00:00Z');" +
      "ALTER TABLE collaboration_notifications DROP COLUMN dismissed_at; ALTER TABLE collaboration_notifications DROP COLUMN pinned_at;" +
      "ALTER TABLE collaboration_thread_notifications DROP COLUMN dismissed_at; ALTER TABLE collaboration_thread_notifications DROP COLUMN pinned_at;" +
      "ALTER TABLE reminder_notifications DROP COLUMN dismissed_at; ALTER TABLE reminder_notifications DROP COLUMN pinned_at;" +
      "CREATE TABLE collaboration_comments_old (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id), " +
      "lead_id INTEGER NOT NULL, company_snapshot TEXT NOT NULL, author_id INTEGER NOT NULL REFERENCES users(id), " +
      "kind TEXT NOT NULL CHECK (kind IN ('comment','instruction')), body TEXT NOT NULL, created_at TEXT NOT NULL);" +
      "INSERT INTO collaboration_comments_old SELECT id,tenant_id,lead_id,company_snapshot,author_id,kind,body,created_at FROM collaboration_comments;" +
      "DROP TRIGGER collaboration_mentions_tenant_insert; DROP TRIGGER collaboration_notifications_tenant_insert;" +
      "DROP TABLE collaboration_comments; ALTER TABLE collaboration_comments_old RENAME TO collaboration_comments;" +
      "CREATE TRIGGER collaboration_mentions_tenant_insert BEFORE INSERT ON collaboration_mentions " +
      "WHEN NOT EXISTS (SELECT 1 FROM collaboration_comments c JOIN users u ON u.id=NEW.user_id AND u.tenant_id=c.tenant_id WHERE c.id=NEW.comment_id) " +
      "BEGIN SELECT RAISE(ABORT,'collaboration tenant boundary violation'); END;" +
      "CREATE TRIGGER collaboration_notifications_tenant_insert BEFORE INSERT ON collaboration_notifications " +
      "WHEN NOT EXISTS (SELECT 1 FROM collaboration_comments c JOIN users u ON u.id=NEW.user_id AND u.tenant_id=c.tenant_id WHERE c.id=NEW.comment_id AND c.tenant_id=NEW.tenant_id) " +
      "BEGIN SELECT RAISE(ABORT,'collaboration tenant boundary violation'); END;" +
      "CREATE TABLE my_day_events_old (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE, " +
      "assigned_to INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK (kind IN ('call','meeting','proposal','assignment')), " +
      "due_at TEXT NOT NULL, source_date TEXT, created_at TEXT NOT NULL, created_by INTEGER NOT NULL REFERENCES users(id), " +
      "completed_at TEXT, completed_by INTEGER REFERENCES users(id), cancelled_at TEXT);" +
      "INSERT INTO my_day_events_old SELECT id,lead_id,assigned_to,kind,due_at,source_date,created_at,created_by,completed_at,completed_by,cancelled_at FROM my_day_events; DROP TABLE my_day_events;" +
      "ALTER TABLE my_day_events_old RENAME TO my_day_events;" +
      "CREATE INDEX idx_my_day_events_assignee ON my_day_events(assigned_to, completed_at, due_at);" +
      "CREATE TABLE audit_feature_era (id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_at TEXT NOT NULL, actor_id INTEGER NOT NULL, " +
      "actor_email TEXT NOT NULL, tenant_id INTEGER NOT NULL, tenant_name TEXT NOT NULL, tenant_slug TEXT NOT NULL, " +
      "action TEXT NOT NULL CHECK (action IN ('tenant_created','tenant_suspended','tenant_reactivated','feature_enabled','feature_disabled')), " +
      "feature_code TEXT, previous_override INTEGER, new_override INTEGER, previous_enabled INTEGER, new_enabled INTEGER);" +
      "INSERT INTO audit_feature_era SELECT id,occurred_at,actor_id,actor_email,tenant_id,tenant_name,tenant_slug,action," +
      "feature_code,previous_override,new_override,previous_enabled,new_enabled FROM platform_audit_log WHERE action NOT LIKE 'subscription_%';" +
      "DROP TABLE platform_audit_log; ALTER TABLE audit_feature_era RENAME TO platform_audit_log;" +
      "CREATE TRIGGER platform_audit_no_update BEFORE UPDATE ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;" +
      "CREATE TRIGGER platform_audit_no_delete BEFORE DELETE ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'platform audit log is append-only'); END;" +
      "DELETE FROM subscriptions; DELETE FROM platform_activity WHERE event_type = 'SUBSCRIPTION_CREATED';"
    );
    featureEraDb.close();
    proc = spawn(process.execPath, ["server.js"], legacyOptions);
    await waitReady(proc, url);
    const retained = await json(await requestAt(url, "/api/superadmin/activity?event_type=WORKSPACE_CREATED", "GET", undefined, superCookie));
    assert.equal(retained.total, 1);
    assert.equal(retained.items[0].workspace_slug, "migration-workspace");
    const retainedFeatures = await json(await requestAt(url, "/api/superadmin/tenants/" + workspace.id + "/features", "GET", undefined, superCookie));
    assert.equal(retainedFeatures.features.find(function (feature) { return feature.code === "AI_COPILOT"; }).enabled, true);
    assert.equal(retainedFeatures.history.total, 1);
    assert.equal(retainedFeatures.history.items[0].new_override, 1);
    const restartedDb = new Database(legacyPath);
    assert.deepEqual(restartedDb.prepare("SELECT id,lead_id,customer_record_id,reply_to,body FROM collaboration_comments WHERE id = 42").get(),
      { id: 42, lead_id: 1, customer_record_id: null, reply_to: null, body: "Existing discussion" });
    assert.equal(restartedDb.prepare("SELECT COUNT(*) AS n FROM collaboration_mentions WHERE comment_id=42").get().n, 1);
    assert.equal(restartedDb.prepare("SELECT COUNT(*) AS n FROM collaboration_notifications WHERE comment_id=42").get().n, 1);
    for (const table of ["collaboration_notifications", "collaboration_thread_notifications", "reminder_notifications"]) {
      const columns = restartedDb.pragma("table_info(" + table + ")").map(function (column) { return column.name; });
      assert.ok(columns.includes("dismissed_at") && columns.includes("pinned_at"));
    }
    assert.deepEqual(restartedDb.pragma("foreign_key_check"), []);
    assert.throws(function () { restartedDb.prepare("DELETE FROM collaboration_comments WHERE id=42").run(); }, /append-only/);
    const foreignAdmin = restartedDb.prepare("SELECT id FROM users WHERE tenant_id = ? AND role = 'admin'").get(workspace.id).id;
    assert.throws(function () { restartedDb.prepare("INSERT INTO collaboration_mentions(comment_id,user_id) VALUES(42,?)").run(foreignAdmin); }, /tenant boundary/);
    assert.throws(function () { restartedDb.prepare("INSERT INTO collaboration_notifications(tenant_id,user_id,comment_id,kind,created_at) VALUES(1,?,42,'mention',?)").run(foreignAdmin, legacyTimestamp); }, /tenant boundary/);
    assert.deepEqual(restartedDb.prepare("SELECT kind, due_at, source_date FROM my_day_events").get(),
      { kind: "proposal", due_at: "2026-01-04", source_date: "2026-01-01" });
    restartedDb.prepare("INSERT INTO my_day_events (lead_id, assigned_to, kind, due_at, created_at, created_by) VALUES (1, 3, 'demo', ?, ?, 3)")
      .run("2026-01-04T09:00:00.000Z", legacyTimestamp);
    assert.equal(restartedDb.prepare("SELECT COUNT(*) AS count FROM platform_audit_log WHERE id = 7").get().count, 1);
    assert.equal(restartedDb.prepare("SELECT COUNT(*) AS count FROM subscriptions").get().count, 2);
    assert.equal(restartedDb.prepare("SELECT COUNT(*) AS count FROM platform_activity WHERE event_type = 'SUBSCRIPTION_CREATED'").get().count, 2);
    assert.throws(function () { restartedDb.prepare("UPDATE platform_audit_log SET actor_id = 1 WHERE id = 7").run(); }, /append-only/);
    restartedDb.close();
    proc.kill();
    await once(proc, "exit");
    proc = spawn(process.execPath, ["server.js"], legacyOptions);
    await waitReady(proc, url);
    const idempotentDb = new Database(legacyPath);
    assert.equal(idempotentDb.prepare("SELECT COUNT(*) AS count FROM collaboration_comments WHERE id = 42").get().count, 1);
    assert.deepEqual(idempotentDb.pragma("foreign_key_check"), []);
    assert.equal(idempotentDb.prepare("SELECT COUNT(*) AS count FROM subscriptions").get().count, 2);
    assert.equal(idempotentDb.prepare("SELECT COUNT(*) AS count FROM platform_audit_log WHERE action = 'subscription_created'").get().count, 2);
    assert.equal(idempotentDb.prepare("SELECT COUNT(*) AS count FROM platform_activity WHERE event_type = 'SUBSCRIPTION_CREATED'").get().count, 2);
    idempotentDb.close();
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
    "Country", "Region", "City", "Postal Code", "Notes", "Active",
    "Industry", "Website", "Estimated Value", "Assigned Sales User ID"
  ]);
  customers.addRow(["", "Registry Prospect", "Alex Example", "alex@registry.test", "555-0101", "Suspect",
    "US", "WA", "Seattle", "98101", "First import", "Yes"]);
  customers.addRow(["", "Existing Client", "Jamie Example", "jamie@client.test", "555-0102", "Customer",
    "US", "OR", "Portland", "97201", "", "Yes", "Aerospace", "https://example.test", 12500]);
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
  prospect.getCell(6).value = "Suspect";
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
  const salesUser = await json(salesResponse);
  const salesRecords = await json(await request("/api/customer-records", "GET", undefined, salesCookie));
  assert.equal(salesRecords.total, 2);
  assert.equal(linkedRecord.industry, "Aerospace");
  assert.equal(linkedRecord.estimated_value, 12500);
  assert.ok((await json(await request("/api/customer-records?q=Aerospace", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === linkedRecord.id; }));
  assert.ok((await json(await request("/api/customer-records?q=US", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === linkedRecord.id; }));
  const valueRecommendations = await json(await request("/api/customer-records?recommendation=value", "GET", undefined, salesCookie));
  assert.equal(valueRecommendations.items[0].id, linkedRecord.id);
  assert.ok((await json(await request("/api/customer-records?recommendation=unassigned", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === linkedRecord.id; }));
  const assignWorkbook = await templateFor(manager.id);
  let assignRow;
  assignWorkbook.getWorksheet("Customers").eachRow(function (row, number) {
    if (number > 1 && row.getCell(1).value === linkedRecord.id) assignRow = row;
  });
  assert.ok(assignRow);
  assignRow.getCell(16).value = salesUser.id;
  assert.equal((await importWorkbook(manager.id, assignWorkbook)).status, 200);
  assert.ok(!(await json(await request("/api/customer-records?recommendation=unassigned", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === linkedRecord.id; }));
  const legacyWorkbook = await templateFor(manager.id);
  legacyWorkbook.getWorksheet("Customers").spliceColumns(13, 4);
  assert.equal((await importWorkbook(manager.id, legacyWorkbook)).status, 200);
  const preserved = (await json(await request("/api/customer-records", "GET", undefined, salesCookie))).items.find(function (item) { return item.id === linkedRecord.id; });
  assert.equal(preserved.industry, "Aerospace");
  assert.equal(preserved.assigned_to, salesUser.id);
  const invalidAssignment = await templateFor(manager.id);
  invalidAssignment.getWorksheet("Customers").eachRow(function (row, number) {
    if (number > 1 && row.getCell(1).value === linkedRecord.id) row.getCell(16).value = otherManager.id;
  });
  const invalidResult = await json(await importWorkbook(manager.id, invalidAssignment));
  assert.ok(invalidResult.errors.some(function (error) { return error.message.includes("active Sales Executive"); }));

  const productResponse = await request("/api/products", "POST", {
    code: "REGISTRY-TEST", name: "Registry Test Product", category: "Services", unit: "unit", price: 100, active: true
  }, adminCookie);
  const product = await json(productResponse);
  const leadResponse = await request("/api/leads", "POST", {
    company: linkedRecord.company,
    followup_defer_reason: "Awaiting planning",
    contact: linkedRecord.contact,
    email: linkedRecord.email,
    phone: linkedRecord.phone,
    industry: linkedRecord.industry,
    website: linkedRecord.website,
    customer_record_id: linkedRecord.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, salesCookie);
  assert.equal(leadResponse.status, 201);
  const linkedLead = await json(leadResponse);
  assert.equal(linkedLead.customer_record_id, linkedRecord.id);
  assert.equal(linkedLead.customer_record_company, linkedRecord.company);
  assert.equal(linkedLead.industry, "Aerospace");
  assert.equal(linkedLead.website, "https://example.test");
  const duplicates = await json(await request("/api/leads/duplicates?phone=5550102", "GET", undefined, salesCookie));
  assert.ok(duplicates.matches.some(function (item) { return item.id === linkedLead.id && item.reasons.includes("phone"); }));
  const similar = await json(await request("/api/leads/duplicates?company=Registry%20Prospect%20Update", "GET", undefined, salesCookie));
  assert.ok(similar.matches.some(function (item) { return item.id === linkedLead.id && item.reasons.includes("similar company"); }));
  assert.equal((await request("/api/leads", "POST", { company: "Different Company", phone: linkedRecord.phone,
    followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }] }, salesCookie)).status, 409);
  assert.equal((await request("/api/leads/" + linkedLead.id + "/activities", "POST", { type: "call", note: "Conversation" }, salesCookie)).status, 201);
  const history = await json(await request("/api/customer-records/" + linkedRecord.id + "/history", "GET", undefined, salesCookie));
  assert.ok(history.leads.some(function (lead) { return lead.id === linkedLead.id; }));
  assert.ok(history.activities.some(function (activity) { return activity.note === "Conversation"; }));
  assert.ok((await json(await request("/api/customer-records?recommendation=recent", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === linkedRecord.id; }));
  const managerLeadResponse = await request("/api/leads", "POST", {
    company: "Manager-Owned Linked Lead",
    followup_defer_reason: "Awaiting planning",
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
    followup_defer_reason: "Awaiting planning",
    customer_record_id: otherRecord.id,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, salesCookie);
  assert.equal(crossManagerLead.status, 404);
  assert.equal((await request("/api/customer-records/" + linkedRecord.id + "/history", "GET", undefined, otherManagerCookie)).status, 404);
  assert.equal((await json(await request("/api/leads/duplicates?email=" + encodeURIComponent(linkedRecord.email), "GET", undefined, otherManagerCookie))).matches.length, 0);
});

test("isolates tenant data, provisions one-time tenant admin access, and suspends workspaces", async function () {
  const marketingResponse = await requestWithHost(baseUrl, "/", "www.leadox.cloud");
  assert.equal(marketingResponse.status, 200);
  assert.match(marketingResponse.body, /A clearer path from lead to close/);
  assert.match(marketingResponse.body, /GUIDED ONBOARDING/);
  assert.match(marketingResponse.body, /Workspaces are provisioned by a LeadOx Superadmin/);
  assert.match(marketingResponse.body, /href="https:\/\/app\.leadox\.cloud\/"/);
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
  assert.equal((await request("/api/coaching", "GET", undefined, superCookie)).status, 403);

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
  assert.equal((await request("/api/superadmin/audit-log")).status, 401);
  assert.equal((await request("/api/superadmin/audit-log", "GET", undefined, defaultCookie)).status, 403);
  assert.equal((await request("/api/superadmin/audit-log", "GET", undefined, tenantCookie)).status, 403);
  assert.equal((await request("/api/superadmin/activity")).status, 401);
  assert.equal((await request("/api/superadmin/activity", "GET", undefined, defaultCookie)).status, 403);
  assert.equal((await request("/api/superadmin/activity", "GET", undefined, tenantCookie)).status, 403);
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
  assert.equal((await request("/api/market/items")).status, 401);
  assert.equal((await request("/api/market/items", "GET", undefined, superCookie)).status, 403);
  assert.equal((await request("/api/market/items", "POST", {
    kind: "event", title: "Unsafe", source_url: "javascript:alert(1)"
  }, defaultCookie)).status, 400);
  const marketCreate = await request("/api/market/items", "POST", {
    kind: "exhibition", title: "Sample trade exhibition", source_url: "https://example.test/event",
    industry: "Energy", country: "United Arab Emirates", territory: "Abu Dhabi", product_category: "Services", event_date: "2026-03-15"
  }, defaultCookie);
  assert.equal(marketCreate.status, 201);
  const marketId = (await json(marketCreate)).id;
  const marketPath = "/api/market/items/" + marketId;
  assert.equal((await json(await request("/api/market/items?industry=energy&country=United%20Arab%20Emirates&territory=Abu%20Dhabi&product_category=Services", "GET", undefined, defaultCookie))).total, 1);
  assert.equal((await json(await request("/api/market/items?industry=other", "GET", undefined, defaultCookie))).total, 0);
  assert.equal((await json(await request("/api/market/items", "GET", undefined, tenantCookie))).total, 0);
  assert.equal((await request(marketPath + "/bookmark", "PUT", undefined, tenantCookie)).status, 404);
  assert.equal((await request(marketPath + "/bookmark", "PUT", undefined, defaultCookie)).status, 200);
  assert.equal((await json(await request("/api/market/items?bookmarked=true", "GET", undefined, defaultCookie))).total, 1);
  const followupResponse = await request(marketPath + "/followups", "POST", { due_date: "2026-03-16", note: "Review source" }, defaultCookie);
  assert.equal(followupResponse.status, 201);
  const marketFollowupId = (await json(followupResponse)).id;
  assert.equal((await json(await request("/api/market/followups", "GET", undefined, tenantCookie))).items.length, 0);
  assert.equal((await request("/api/market/followups/" + marketFollowupId, "PATCH", {}, tenantCookie)).status, 404);
  const marketCalendar = await json(await request("/api/calendar?from=2026-03-01&to=2026-03-31", "GET", undefined, defaultCookie));
  assert.ok(marketCalendar.events.some(function (event) { return event.type === "market_followup" && event.id === "market:" + marketFollowupId; }));
  const linkedLead = await request("/api/leads", "POST", { company: "Market Event Prospect", market_item_id: marketId,
    followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: defaultProduct.id, qty: 1, unit_price: 100 }] }, defaultCookie);
  assert.equal(linkedLead.status, 201);
  const linkedLeadId = (await json(linkedLead)).id;
  const inspectMarketDb = new Database(dbPath, { readonly: true });
  try {
    assert.equal(inspectMarketDb.prepare("SELECT COUNT(*) AS n FROM market_item_leads WHERE item_id = ? AND lead_id = ?").get(marketId, linkedLeadId).n, 1);
  } finally { inspectMarketDb.close(); }
  assert.equal((await request("/api/leads", "POST", { company: "Cross-tenant Market Prospect", market_item_id: marketId }, tenantCookie)).status, 404);
  assert.equal((await request("/api/market/followups/" + marketFollowupId, "PATCH", {}, defaultCookie)).status, 200);
  assert.equal((await json(await request("/api/market/followups", "GET", undefined, defaultCookie))).items.length, 0);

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
    followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: defaultProduct.id, qty: 2, unit_price: 100 }]
  }, defaultCookie);
  assert.equal(defaultLeadResponse.status, 201);
  const defaultLead = await json(defaultLeadResponse);

  const crossTenantProductLead = await request("/api/leads", "POST", {
    company: "Invalid Cross-Tenant Product",
    followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: defaultProduct.id, qty: 1, unit_price: 100 }]
  }, tenantCookie);
  assert.equal(crossTenantProductLead.status, 400);
  const crossTenantOwnerLead = await request("/api/leads", "POST", {
    company: "Invalid Cross-Tenant Owner",
    followup_defer_reason: "Awaiting planning",
    owner_id: 1,
    lines: [{ product_id: tenantProduct.id, qty: 1, unit_price: 100 }]
  }, tenantCookie);
  assert.equal(crossTenantOwnerLead.status, 400);

  const tenantLeadResponse = await request("/api/leads", "POST", {
    company: "Northwind Tenant Opportunity",
    followup_defer_reason: "Awaiting planning",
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
  assert.equal((await request("/api/superadmin/tenants/" + tenantId, "PATCH", { status: "active" }, superCookie)).status, 200);

  const activityUrl = "/api/superadmin/activity?workspace_id=" + tenantId;
  const activity = await json(await request(activityUrl + "&page_size=2", "GET", undefined, superCookie));
  assert.equal(activity.total, 6);
  assert.equal(activity.pages, 3);
  assert.deepEqual(activity.items.map(function (item) { return item.event_type; }), ["WORKSPACE_REACTIVATED", "WORKSPACE_SUSPENDED"]);
  const allActivity = await json(await request(activityUrl + "&page_size=100", "GET", undefined, superCookie));
  assert.deepEqual(allActivity.items.map(function (item) { return item.event_type; }), [
    "WORKSPACE_REACTIVATED", "WORKSPACE_SUSPENDED", "TENANT_ADMIN_LOGIN", "SUBSCRIPTION_CREATED", "TENANT_ADMIN_CREATED", "WORKSPACE_CREATED"
  ]);
  const loginEvent = allActivity.items.find(function (item) { return item.event_type === "TENANT_ADMIN_LOGIN"; });
  assert.equal(loginEvent.performed_by, tenantMe.user.id);
  assert.equal(loginEvent.performed_by_role, "admin");
  assert.equal(loginEvent.workspace_name, "Northwind Workspace");
  assert.equal(loginEvent.workspace_slug, "northwind-sales");
  assert.equal(loginEvent.status, "success");
  assert.deepEqual(JSON.parse(loginEvent.metadata_json), { status: "success" });
  assert.ok(!JSON.stringify(allActivity).includes(createdTenant.admin_email));
  assert.ok(!JSON.stringify(allActivity).includes(createdTenant.temporary_password));
  assert.ok(!JSON.stringify(allActivity).includes("Northwind Tenant Opportunity"));
  const filtered = await json(await request(activityUrl + "&event_type=TENANT_ADMIN_LOGIN", "GET", undefined, superCookie));
  assert.equal(filtered.total, 1);
  assert.equal((await request(activityUrl + "&page_size=101", "GET", undefined, superCookie)).status, 400);
  assert.equal((await request(activityUrl + "&workspace_id=1&workspace_id=2", "GET", undefined, superCookie)).status, 400);
  assert.equal((await request(activityUrl + "&event_type=bad-value", "GET", undefined, superCookie)).status, 400);
  assert.equal((await request(activityUrl + "&from=2025-02-29", "GET", undefined, superCookie)).status, 400);
  assert.equal((await request(activityUrl + "&from=2025-03-01&to=2025-02-28", "GET", undefined, superCookie)).status, 400);

  const secondAdmin = await request("/api/users", "POST", {
    name: "Second Admin", email: "second-admin@example.test", role: "admin", password: "second-admin-password"
  }, tenantCookie);
  assert.equal(secondAdmin.status, 201);
  const createdAdmins = await json(await request(activityUrl + "&event_type=TENANT_ADMIN_CREATED", "GET", undefined, superCookie));
  assert.equal(createdAdmins.total, 2);
  assert.equal(createdAdmins.items[0].performed_by, tenantMe.user.id);
  assert.equal(createdAdmins.items[0].performed_by_role, "admin");
  assert.ok(!JSON.stringify(createdAdmins).includes("second-admin@example.test"));

  const audit = await json(await request("/api/superadmin/audit-log?page=1&page_size=2", "GET", undefined, superCookie));
  assert.equal(audit.total, 5);
  assert.equal(audit.pages, 3);
  assert.deepEqual(audit.items.map(function (item) { return item.action; }), ["tenant_reactivated", "tenant_suspended"]);
  const older = await json(await request("/api/superadmin/audit-log?page=2&page_size=2", "GET", undefined, superCookie));
  assert.equal(older.items[0].action, "subscription_created");
  assert.equal(older.items[1].action, "tenant_created");
  assert.equal(older.items[1].actor_id, superMe.user.id);
  assert.equal(older.items[1].actor_email, "superadmin@example.test");
  assert.equal(older.items[1].tenant_id, tenantId);
  assert.equal(older.items[1].tenant_name, "Northwind Workspace");
  assert.equal(older.items[1].tenant_slug, "northwind-sales");
  assert.ok(!JSON.stringify(older).includes(createdTenant.admin_email));
  assert.ok(!JSON.stringify(older).includes(createdTenant.temporary_password));
  assert.equal((await request("/api/superadmin/audit-log?page_size=101", "GET", undefined, superCookie)).status, 400);

  const auditDb = new Database(dbPath);
  try {
    assert.throws(function () { auditDb.prepare("UPDATE platform_audit_log SET action = 'tenant_created'").run(); }, /append-only/);
    assert.throws(function () { auditDb.prepare("DELETE FROM platform_audit_log").run(); }, /append-only/);
    auditDb.exec("CREATE TRIGGER test_audit_failure BEFORE INSERT ON platform_audit_log BEGIN SELECT RAISE(ABORT, 'test audit failure'); END");
    assert.equal((await request("/api/superadmin/tenants/" + tenantId, "PATCH", { status: "suspended" }, superCookie)).status, 500);
    assert.equal(auditDb.prepare("SELECT status FROM tenants WHERE id = ?").get(tenantId).status, "active");
    assert.equal((await request("/api/superadmin/tenants", "POST", {
      name: "Rollback Workspace", slug: "rollback-workspace", admin_name: "Rollback Admin", admin_email: "rollback@example.test"
    }, superCookie)).status, 500);
    assert.equal(auditDb.prepare("SELECT COUNT(*) AS count FROM tenants WHERE slug = 'rollback-workspace'").get().count, 0);
    assert.equal(auditDb.prepare("SELECT COUNT(*) AS count FROM users WHERE email = 'rollback@example.test'").get().count, 0);
    assert.equal(auditDb.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count, 5);
  } finally {
    auditDb.exec("DROP TRIGGER IF EXISTS test_audit_failure");
    auditDb.close();
  }

  const activityDb = new Database(dbPath);
  try {
    const insertFixture = activityDb.prepare(
      "INSERT INTO platform_activity (event_type,workspace_id,workspace_slug,performed_by,performed_by_role,description,metadata_json,created_at) VALUES ('TEST_PLATFORM_EVENT',?,'northwind-sales',?,'superadmin','Test event','{\"status\":\"success\"}',?)"
    );
    insertFixture.run(tenantId, superMe.user.id, "2025-01-02T00:00:00.000Z");
    insertFixture.run(tenantId, superMe.user.id, "2025-01-02T23:59:59.999Z");
    insertFixture.run(tenantId, superMe.user.id, "2025-01-03T00:00:00.000Z");
    const boundaryUrl = activityUrl + "&event_type=TEST_PLATFORM_EVENT&from=2025-01-02&to=2025-01-02&page_size=1";
    const boundaryFirst = await json(await request(boundaryUrl + "&page=1", "GET", undefined, superCookie));
    const boundarySecond = await json(await request(boundaryUrl + "&page=2", "GET", undefined, superCookie));
    assert.equal(boundaryFirst.total, 2);
    assert.equal(boundaryFirst.items[0].created_at, "2025-01-02T23:59:59.999Z");
    assert.equal(boundarySecond.items[0].created_at, "2025-01-02T00:00:00.000Z");
    assert.equal((await json(await request("/api/superadmin/activity?workspace_id=1&event_type=TEST_PLATFORM_EVENT", "GET", undefined, superCookie))).total, 0);

    activityDb.exec("CREATE TRIGGER test_activity_failure BEFORE INSERT ON platform_activity BEGIN SELECT RAISE(ABORT, 'test activity failure'); END");
    const auditCount = activityDb.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count;
    const sessionCount = activityDb.prepare("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?").get(tenantMe.user.id).count;
    const failedLogin = await request("/api/login", "POST", {
      email: createdTenant.admin_email, password: "northwind-admin-final-password-2026"
    });
    assert.equal(failedLogin.status, 500);
    assert.equal(failedLogin.headers.get("set-cookie"), null);
    assert.equal(activityDb.prepare("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?").get(tenantMe.user.id).count, sessionCount);
    assert.equal((await request("/api/superadmin/tenants/" + tenantId, "PATCH", { status: "suspended" }, superCookie)).status, 500);
    assert.equal(activityDb.prepare("SELECT status FROM tenants WHERE id = ?").get(tenantId).status, "active");
    assert.equal(activityDb.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count, auditCount);
    assert.equal((await request("/api/superadmin/tenants", "POST", {
      name: "Activity Rollback", slug: "activity-rollback", admin_name: "Rollback", admin_email: "activity-rollback@example.test"
    }, superCookie)).status, 500);
    assert.equal(activityDb.prepare("SELECT COUNT(*) AS count FROM tenants WHERE slug = 'activity-rollback'").get().count, 0);
    assert.equal(activityDb.prepare("SELECT COUNT(*) AS count FROM users WHERE email = 'activity-rollback@example.test'").get().count, 0);
    assert.equal((await request("/api/users", "POST", {
      name: "Rollback Admin", email: "rollback-admin@example.test", role: "admin", password: "rollback-admin-password"
    }, tenantCookie)).status, 500);
    assert.equal(activityDb.prepare("SELECT COUNT(*) AS count FROM users WHERE email = 'rollback-admin@example.test'").get().count, 0);
    assert.equal(activityDb.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count, auditCount);
  } finally {
    activityDb.exec("DROP TRIGGER IF EXISTS test_activity_failure");
    activityDb.close();
  }
});

test("manager command center tracks team-scoped activity, conversions, follow-ups and forecast snapshots", async function () {
  function sessionFor(email) {
    const database = new Database(dbPath);
    try {
      const user = database.prepare("SELECT id FROM users WHERE email = ?").get(email);
      const token = crypto.randomBytes(32).toString("hex");
      const hash = crypto.createHash("sha256").update(token).digest("hex");
      database.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
        .run(hash, user.id, Date.now() + 3600000);
      return "sid=" + token;
    } finally { database.close(); }
  }
  const adminCookie = sessionFor("admin@example.test");
  async function createUser(name, email, role, managerId) {
    const response = await request("/api/users", "POST", { name: name, email: email, role: role,
      manager_id: managerId, password: "dashboard-test-password-2026" }, adminCookie);
    assert.equal(response.status, 201);
    return json(response);
  }
  const manager = await createUser("Dashboard Manager", "dashboard-manager@example.test", "manager");
  const sales = await createUser("Dashboard Sales", "dashboard-sales@example.test", "sales", manager.id);
  const otherManager = await createUser("Other Manager", "dashboard-other-manager@example.test", "manager");
  const otherSales = await createUser("Other Sales", "dashboard-other-sales@example.test", "sales", otherManager.id);
  const managerCookie = sessionFor("dashboard-manager@example.test");
  const salesCookie = sessionFor("dashboard-sales@example.test");
  const otherCookie = sessionFor("dashboard-other-sales@example.test");
  const productResponse = await request("/api/products", "POST", {
    code: "DASHBOARD-ITEM", name: "Dashboard item", category: "Services", unit: "unit", price: 100, active: true
  }, adminCookie);
  assert.equal(productResponse.status, 201);
  const product = await json(productResponse);
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  const leadResponse = await request("/api/leads", "POST", { company: "Dashboard Team Lead", next_followup: yesterday,
    expected_close_date: today, lines: [{ product_id: product.id, qty: 1, unit_price: 100 }] }, salesCookie);
  assert.equal(leadResponse.status, 201);
  const lead = await json(leadResponse);
  const otherLeadResponse = await request("/api/leads", "POST", { company: "Other Team Private Lead", next_followup: yesterday,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }] }, otherCookie);
  assert.equal(otherLeadResponse.status, 201);
  const otherLead = await json(otherLeadResponse);
  const tenantAdminCookie = sessionFor("northwind-admin@example.test");
  const tenantManagerResponse = await request("/api/users", "POST", {
    name: "Northwind Manager", email: "northwind-manager@example.test", role: "manager", password: "dashboard-test-password-2026"
  }, tenantAdminCookie);
  assert.equal(tenantManagerResponse.status, 201);
  const tenantManager = await json(tenantManagerResponse);
  const tenantSalesResponse = await request("/api/users", "POST", {
    name: "Northwind Sales", email: "northwind-sales@example.test", role: "sales",
    manager_id: tenantManager.id, password: "dashboard-test-password-2026"
  }, tenantAdminCookie);
  assert.equal(tenantSalesResponse.status, 201);
  const tenantSalesCookie = sessionFor("northwind-sales@example.test");
  const tenantManagerCookie = sessionFor("northwind-manager@example.test");
  const tenantProducts = await json(await request("/api/products", "GET", undefined, tenantAdminCookie));
  const tenantLeadResponse = await request("/api/leads", "POST", {
    company: "Northwind Dashboard Private", next_followup: yesterday,
    lines: [{ product_id: tenantProducts[0].id, qty: 1, unit_price: 175 }]
  }, tenantManagerCookie);
  assert.equal(tenantLeadResponse.status, 201);
  const tenantLead = await json(tenantLeadResponse);
  const directDb = new Database(dbPath);
  try {
    directDb.exec("CREATE TRIGGER test_stage_tracking_failure BEFORE INSERT ON lead_stage_history WHEN NEW.from_stage IS NOT NULL BEGIN SELECT RAISE(ABORT, 'stage history failure'); END");
    assert.equal((await request("/api/leads/" + lead.id, "PATCH", { stage: "Contacted" }, salesCookie)).status, 500);
    assert.equal(directDb.prepare("SELECT stage FROM leads WHERE id = ?").get(lead.id).stage, "New");
    directDb.exec("DROP TRIGGER test_stage_tracking_failure");
  } finally {
    directDb.exec("DROP TRIGGER IF EXISTS test_stage_tracking_failure");
    directDb.close();
  }
  for (const stage of ["Contacted", "Qualified", "Proposal"]) {
    assert.equal((await request("/api/leads/" + lead.id, "PATCH", { stage: stage }, salesCookie)).status, 200);
  }
  assert.equal((await request("/api/leads/" + lead.id, "PATCH", { stage: "Proposal" }, salesCookie)).status, 200);
  assert.equal((await request("/api/leads/" + lead.id + "/activities", "POST", { type: "call", note: "Called the prospect" }, salesCookie)).status, 201);
  assert.equal((await request("/api/manager/dashboard", "GET", undefined, salesCookie)).status, 403);
  assert.equal((await request("/api/manager/dashboard", "GET", undefined, adminCookie)).status, 403);
  assert.equal((await request("/api/manager/dashboard")).status, 401);
  assert.equal((await request("/api/leads/" + otherLead.id + "/followup-completions", "POST", {}, managerCookie)).status, 404);
  assert.equal((await request("/api/leads/" + tenantLead.id + "/followup-completions", "POST", {}, managerCookie)).status, 404);
  assert.equal((await request("/api/leads/" + lead.id + "/followup-completions", "POST", {}, tenantManagerCookie)).status, 404);
  const tenantDashboard = await json(await request("/api/manager/dashboard", "GET", undefined, tenantManagerCookie));
  assert.equal(tenantDashboard.followups[0].id, tenantLead.id);
  assert.ok(!JSON.stringify(tenantDashboard).includes("Dashboard Team Lead"));
  const response = await request("/api/manager/dashboard", "GET", undefined, managerCookie);
  assert.equal(response.status, 200);
  let dashboard = await json(response);
  assert.equal(dashboard.totals.open_value, 100);
  assert.equal(dashboard.totals.weighted_pipeline, 60);
  assert.equal(dashboard.totals.overdue, 1);
  assert.equal(dashboard.followups[0].id, lead.id);
  assert.equal(dashboard.activity.calls, 1);
  assert.equal(dashboard.activity.updates, 3);
  assert.equal(dashboard.activity.contacted, 1);
  assert.equal(dashboard.conversions.lead_to_opportunity.percent, 100);
  assert.equal(dashboard.conversions.opportunity_to_proposal.percent, 100);
  assert.equal(dashboard.conversions.proposal_to_won.percent, 0);
  assert.equal(dashboard.team.length, 1);
  assert.equal(dashboard.team[0].name, "Dashboard Sales");
  assert.equal(dashboard.opportunity_health.total, 1);
  assert.equal(dashboard.opportunity_health.at_risk[0].id, lead.id);
  assert.equal(dashboard.opportunity_health.at_risk[0].opportunity_health.score, 80);
  assert.equal(dashboard.opportunity_health.at_risk[0].opportunity_health.status, "Needs Attention");
  assert.ok(!JSON.stringify(dashboard).includes("Other Team Private Lead"));
  assert.ok(!JSON.stringify(dashboard).includes("Northwind Dashboard Private"));
  const healthLeadResponse = await request("/api/leads", "POST", {
    company: "Explainable health test",
    next_followup: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10),
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, salesCookie);
  assert.equal(healthLeadResponse.status, 201, await healthLeadResponse.clone().text());
  const healthLead = await json(healthLeadResponse);
  const healthDb = new Database(dbPath);
  try {
    const healthy = (await json(await request("/api/leads/" + healthLead.id, "GET", undefined, salesCookie))).opportunity_health;
    assert.equal(healthy.score, 100);
    assert.equal(healthy.status, "Healthy");
    assert.equal(healthy.recommended_action_code, "missing_close_date");
    assert.equal(healthy.recommended_next_action, "Set the expected close date.");
    const closeSoon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    healthDb.prepare("UPDATE leads SET expected_close_date=? WHERE id=?").run(closeSoon, healthLead.id);
    const closeHealth = (await json(await request("/api/leads/" + healthLead.id, "GET", undefined, salesCookie))).opportunity_health;
    assert.equal(closeHealth.score, 90);
    assert.equal(closeHealth.status, "Needs Attention");
    assert.deepEqual(closeHealth.factors.map(function (factor) { return factor.code; }), ["close_date_approaching"]);
    const old = new Date(Date.now() - 15 * 86400000).toISOString();
    const nonApproachingClose = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
    healthDb.prepare("UPDATE leads SET expected_close_date=? WHERE id=?").run(nonApproachingClose, healthLead.id);
    healthDb.prepare("UPDATE activities SET created_at=? WHERE lead_id=?").run(old, healthLead.id);
    const noActivity = (await json(await request("/api/leads/" + healthLead.id, "GET", undefined, salesCookie))).opportunity_health;
    assert.equal(noActivity.score, 80);
    assert.deepEqual(noActivity.factors.map(function (factor) { return factor.code; }), ["no_activity"]);
    assert.equal(noActivity.recommended_action_code, "no_activity");
    assert.equal(noActivity.recommended_next_action, "Schedule customer contact and record the outcome.");
    healthDb.prepare("UPDATE leads SET next_followup=NULL,followup_defer_reason=?,expected_close_date=?,updated_at=? WHERE id=?")
      .run("Customer requested a delay", yesterday, old, healthLead.id);
    healthDb.prepare("UPDATE lead_stage_history SET created_at=? WHERE lead_id=?").run(old, healthLead.id);
    healthDb.prepare(
      "INSERT INTO my_day_events (lead_id,assigned_to,kind,due_at,created_at,created_by) VALUES (?,?, 'call', ?, ?, ?)"
    ).run(healthLead.id, sales.id, yesterday, old, sales.id);
    const health = (await json(await request("/api/leads/" + healthLead.id, "GET", undefined, salesCookie))).opportunity_health;
    assert.equal(health.score, 35);
    assert.equal(health.status, "Critical");
    assert.deepEqual(health.factors.map(function (factor) { return factor.code; }),
      ["missing_follow_up", "no_activity", "close_date_approaching", "stalled_stage", "overdue_tasks"]);
    assert.equal(health.factors.find(function (factor) { return factor.code === "missing_follow_up"; }).points, 10);
    assert.equal(health.factors.find(function (factor) { return factor.code === "overdue_tasks"; }).points, 10);
    assert.equal(health.recommended_action_code, "overdue_tasks");
    assert.equal(health.recommended_next_action, "Complete or reschedule the overdue work.");
    const managerHealth = await json(await request("/api/manager/dashboard", "GET", undefined, managerCookie));
    assert.ok(managerHealth.opportunity_health.at_risk.some(function (item) {
      return item.id === healthLead.id && item.opportunity_health.score === 35;
    }));
    assert.equal(managerHealth.opportunity_health.critical_opportunities[0].id, healthLead.id);
    assert.ok(managerHealth.opportunity_health.recommended_next_actions.some(function (item) {
      return item.id === healthLead.id && item.opportunity_health.recommended_action_code === "overdue_tasks";
    }));
    assert.ok(!JSON.stringify(managerHealth.opportunity_health).includes("Other Team Private Lead"));
    healthDb.prepare("DELETE FROM lead_stage_history WHERE lead_id=?").run(healthLead.id);
    healthDb.prepare("UPDATE leads SET expected_close_date=NULL WHERE id=?").run(healthLead.id);
    const incompleteEvidence = (await json(await request("/api/leads/" + healthLead.id, "GET", undefined, salesCookie))).opportunity_health;
    assert.equal(incompleteEvidence.score, 60);
    assert.ok(incompleteEvidence.unassessed_factors.some(function (factor) { return factor.code === "stalled_stage"; }));
    assert.ok(incompleteEvidence.unassessed_factors.some(function (factor) { return factor.code === "close_date_approaching"; }));
    assert.ok(!incompleteEvidence.factors.some(function (factor) { return factor.code === "stalled_stage" || factor.code === "close_date_approaching"; }));
    assert.equal(incompleteEvidence.status, "At Risk");
    const managerAtRisk = await json(await request("/api/manager/dashboard", "GET", undefined, managerCookie));
    assert.ok(managerAtRisk.opportunity_health.at_risk_opportunities.some(function (item) {
      return item.id === healthLead.id && item.opportunity_health.score === 60;
    }));
    const myDayHealth = await json(await request("/api/my-day", "GET", undefined, salesCookie));
    assert.equal(myDayHealth.attention.opportunity_health.find(function (item) { return item.id === healthLead.id; }).opportunity_health.score, 60);
  } finally {
    healthDb.prepare("DELETE FROM leads WHERE id=?").run(healthLead.id);
    healthDb.close();
  }
  const managerAlerts = await json(await request("/api/notifications", "GET", undefined, managerCookie));
  const closeAlert = managerAlerts.items.find(function (item) { return item.kind === "manager_closing" && item.lead_id === lead.id; });
  assert.ok(closeAlert);
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, otherCookie))).items.some(function (item) { return item.lead_id === lead.id; }));
  assert.equal((await request("/api/notifications/" + closeAlert.id + "/read", "PATCH", { action: "pin" }, managerCookie)).status, 200);
  assert.ok((await json(await request("/api/notifications", "GET", undefined, managerCookie))).items.find(function (item) { return item.id === closeAlert.id; }).pinned_at);
  assert.equal((await request("/api/notifications/" + closeAlert.id + "/read", "PATCH", { action: "dismiss" }, otherCookie)).status, 404);
  assert.equal((await request("/api/notifications/" + closeAlert.id + "/read", "PATCH", { action: "dismiss" }, managerCookie)).status, 200);
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, managerCookie))).items.some(function (item) { return item.id === closeAlert.id; }));
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, managerCookie))).items.some(function (item) { return item.id === closeAlert.id; }), "dismissal survives reconciliation");
  const scopedDb = new Database(dbPath);
  try {
    const old = new Date(Date.now() - 15 * 86400000).toISOString();
    scopedDb.prepare("UPDATE leads SET updated_at = ?, created_at = ? WHERE id = ?").run(old, old, lead.id);
    scopedDb.prepare("UPDATE activities SET created_at = ? WHERE lead_id = ?").run(old, lead.id);
    const critical = await json(await request("/api/manager/dashboard", "GET", undefined, managerCookie));
    assert.equal(critical.health.find(function (item) { return item.category === "Critical"; }).count, 1);
    assert.equal(critical.totals.stalled, 1);
    assert.equal(critical.age.find(function (item) { return item.category === "8–15 days"; }).count, 1);
    scopedDb.prepare("UPDATE leads SET updated_at = ?, created_at = ? WHERE id = ?").run(new Date().toISOString(), new Date().toISOString(), lead.id);
  } finally { scopedDb.close(); }
  const snapshot = await request("/api/manager/forecast-snapshots", "POST", { period: "month" }, managerCookie);
  assert.equal(snapshot.status, 201);
  dashboard = await json(await request("/api/manager/dashboard", "GET", undefined, managerCookie));
  assert.equal(dashboard.snapshots.length, 1);
  assert.equal(dashboard.snapshots[0].weighted_value, 60);
  assert.equal((await request("/api/manager/forecast-snapshots", "POST", { period: "year" }, managerCookie)).status, 400);
  assert.equal((await request("/api/manager/forecast-snapshots", "POST", { period: "month" }, salesCookie)).status, 403);
  const rollbackDb = new Database(dbPath);
  try {
    assert.equal((await request("/api/leads/" + lead.id + "/followup-completions", "POST", { expected_followup: yesterday }, managerCookie)).status, 400);
    assert.equal((await request("/api/leads/" + lead.id + "/followup-completions", "POST", {
      expected_followup: "2000-01-01", followup_defer_reason: "Waiting"
    }, managerCookie)).status, 409);
    assert.equal(rollbackDb.prepare("SELECT COUNT(*) AS n FROM followup_completions WHERE lead_id = ?").get(lead.id).n, 0);
    rollbackDb.exec("CREATE TRIGGER test_followup_tracking_failure BEFORE INSERT ON followup_completions BEGIN SELECT RAISE(ABORT, 'completion failure'); END");
    assert.equal((await request("/api/leads/" + lead.id + "/followup-completions", "POST", {
      expected_followup: yesterday, followup_defer_reason: "Awaiting response"
    }, managerCookie)).status, 500);
    assert.equal(rollbackDb.prepare("SELECT next_followup FROM leads WHERE id = ?").get(lead.id).next_followup, yesterday);
  } finally {
    rollbackDb.exec("DROP TRIGGER IF EXISTS test_followup_tracking_failure");
    rollbackDb.close();
  }
  assert.equal((await request("/api/leads/" + lead.id + "/followup-completions", "POST", {
    expected_followup: yesterday, followup_defer_reason: "Awaiting response"
  }, managerCookie)).status, 200);
  assert.equal((await request("/api/leads/" + lead.id + "/followup-completions", "POST", {}, managerCookie)).status, 409);
  dashboard = await json(await request("/api/manager/dashboard", "GET", undefined, managerCookie));
  assert.equal(dashboard.totals.overdue, 0);
  assert.equal(dashboard.activity.completed, 1);
  assert.equal((await json(await request("/api/leads/" + lead.id, "GET", undefined, salesCookie))).next_followup, null);
  const superCookie = sessionFor("superadmin@example.test");
  const featuresUrl = "/api/superadmin/tenants/1/features";
  try {
    assert.equal((await request(featuresUrl, "PATCH", { features: [{ code: "FORECASTING", enabled: false }] }, superCookie)).status, 200);
    dashboard = await json(await request("/api/manager/dashboard", "GET", undefined, managerCookie));
    assert.equal(dashboard.totals.weighted_pipeline, null);
    assert.deepEqual(dashboard.snapshots, []);
    assert.equal((await request("/api/manager/forecast-snapshots", "POST", { period: "month" }, managerCookie)).status, 403);
  } finally {
    assert.equal((await request(featuresUrl, "PATCH", { features: [{ code: "FORECASTING", enabled: null }] }, superCookie)).status, 200);
  }

  const assignedResponse = await request("/api/leads", "POST", {
    company: "Assigned My Day Lead", owner_id: sales.id, next_followup: yesterday, expected_close_date: today,
    lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, managerCookie);
  assert.equal(assignedResponse.status, 201);
  const assigned = await json(assignedResponse);
  const agingDb = new Database(dbPath);
  try {
    const old = new Date(Date.now() - 15 * 86400000).toISOString();
    agingDb.prepare("UPDATE leads SET created_at = ?, updated_at = ? WHERE id = ?").run(old, old, assigned.id);
    agingDb.prepare("UPDATE activities SET created_at = ? WHERE lead_id = ?").run(old, assigned.id);
  } finally { agingDb.close(); }
  assert.equal((await request("/api/my-day", "GET", undefined, managerCookie)).status, 403);
  assert.equal((await request("/api/my-day")).status, 401);
  let myDay = await json(await request("/api/my-day", "GET", undefined, salesCookie));
  assert.deepEqual(myDay.tasks.filter(function (task) { return task.lead_id === assigned.id; }).map(function (task) { return task.kind; }).sort(),
    ["assignment", "closing", "followup", "inactivity"]);
  assert.ok(myDay.attention.inactive.some(function (item) { return item.id === assigned.id; }));
  assert.ok(myDay.attention.stale.some(function (item) { return item.id === assigned.id; }));
  assert.ok(myDay.attention.high_value_at_risk.some(function (item) { return item.id === assigned.id; }));
  assert.ok(!myDay.attention.missing_close.some(function (item) { return item.id === assigned.id; }));
  assert.ok(myDay.tasks.find(function (item) { return item.lead_id === assigned.id && item.kind === "assignment"; }).created_at);
  const inactivity = myDay.tasks.find(function (task) { return task.lead_id === assigned.id && task.kind === "inactivity"; });
  let notifications = await json(await request("/api/notifications", "GET", undefined, salesCookie));
  const alertKinds = notifications.items.filter(function (item) { return item.lead_id === assigned.id; }).map(function (item) { return item.kind; }).sort();
  assert.deepEqual(alertKinds, ["closing", "inactive", "lead_assigned", "missed_followup", "not_contacted"]);
  const notification = notifications.items.find(function (item) { return item.lead_id === assigned.id && item.kind === "missed_followup"; });
  assert.equal((await request("/api/notifications/" + notification.id + "/read", "PATCH", {}, tenantSalesCookie)).status, 404);
  assert.equal((await request("/api/notifications/" + notification.id + "/read", "PATCH", {}, salesCookie)).status, 200);
  notifications = await json(await request("/api/notifications", "GET", undefined, salesCookie));
  assert.ok(notifications.items.find(function (item) { return item.id === notification.id; }).read_at);
  assert.equal(notifications.items.filter(function (item) { return item.lead_id === assigned.id; }).length, 5, "refresh must not duplicate alerts");
  assert.equal(notifications.unread_count, notifications.items.filter(function (item) { return !item.read_at; }).length);
  assert.equal((await request("/api/notifications/preferences", "PATCH", { email_enabled: true }, salesCookie)).status, 409);
  assert.equal((await request("/api/notifications")).status, 401);
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, tenantSalesCookie))).tasks.some(function (task) { return task.lead_id === assigned.id; }));
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, tenantSalesCookie))).attention.stale.some(function (item) { return item.id === assigned.id; }));
  assert.equal((await request("/api/my-day/actions", "POST", { key: inactivity.key, action: "complete" }, tenantSalesCookie)).status, 409);
  assert.equal((await request("/api/my-day/actions", "POST", { key: inactivity.key, action: "reschedule", due_at: today }, salesCookie)).status, 200);
  myDay = await json(await request("/api/my-day", "GET", undefined, salesCookie));
  assert.equal(myDay.tasks.find(function (task) { return task.key === inactivity.key; }).due_at, today);
  assert.equal((await request("/api/my-day/actions", "POST", { key: inactivity.key, action: "complete" }, otherCookie)).status, 409);
  assert.equal((await request("/api/leads/" + assigned.id + "/my-day-events", "POST",
    { kind: "call", due_at: today + "T25:00" }, salesCookie)).status, 400);
  assert.equal((await request("/api/leads/" + assigned.id + "/my-day-events", "POST",
    { kind: "call", due_at: today + "T09:00" }, tenantManagerCookie)).status, 404);
  for (const kind of ["call", "meeting", "demo"]) {
    assert.equal((await request("/api/leads/" + assigned.id + "/my-day-events", "POST",
      { kind: kind, due_at: today + (kind === "call" ? "T09:00" : "T14:00") }, salesCookie)).status, 201);
  }
  const threeDaysAgo = new Date(Date.parse(today + "T00:00:00Z") - 3 * 86400000).toISOString().slice(0, 10);
  assert.equal((await request("/api/leads/" + assigned.id + "/my-day-events", "POST",
    { kind: "proposal", sent_date: threeDaysAgo }, salesCookie)).status, 201);
  myDay = await json(await request("/api/my-day", "GET", undefined, salesCookie));
  assert.ok(["call", "meeting", "demo", "proposal"].every(function (kind) { return myDay.tasks.some(function (task) { return task.lead_id === assigned.id && task.kind === kind; }); }));
  const calendarUrl = "/api/calendar?from=" + yesterday + "&to=" + today;
  const ownCalendar = await json(await request(calendarUrl, "GET", undefined, salesCookie));
  assert.equal(ownCalendar.timezone, "UTC");
  assert.ok(["followup", "closing", "call", "meeting", "demo", "proposal", "assignment"].every(function (kind) {
    return ownCalendar.events.some(function (event) { return event.lead_id === assigned.id && event.type === kind; });
  }));
  assert.equal(ownCalendar.events.find(function (event) { return event.lead_id === assigned.id && event.type === "followup"; }).all_day, true);
  assert.equal(ownCalendar.events.find(function (event) { return event.lead_id === assigned.id && event.type === "demo"; }).all_day, false);
  assert.ok((await json(await request(calendarUrl, "GET", undefined, managerCookie))).events.some(function (event) { return event.lead_id === assigned.id; }));
  assert.ok((await json(await request(calendarUrl, "GET", undefined, adminCookie))).events.some(function (event) { return event.lead_id === assigned.id; }));
  assert.ok(!(await json(await request(calendarUrl, "GET", undefined, tenantSalesCookie))).events.some(function (event) { return event.lead_id === assigned.id; }));
  assert.ok(!(await json(await request(calendarUrl, "GET", undefined, otherCookie))).events.some(function (event) { return event.lead_id === assigned.id; }));
  assert.equal((await request("/api/calendar?from=2020-01-01&to=2021-01-01", "GET", undefined, salesCookie)).status, 400);
  notifications = await json(await request("/api/notifications", "GET", undefined, salesCookie));
  assert.ok(notifications.items.some(function (item) { return item.lead_id === assigned.id && item.kind === "proposal"; }));
  const call = myDay.tasks.find(function (task) { return task.lead_id === assigned.id && task.kind === "call"; });
  assert.equal(call.due_at, today + "T09:00:00.000Z");
  assert.equal((await request("/api/my-day/actions", "POST", { key: call.key, action: "complete" }, salesCookie)).status, 200);
  assert.equal((await request("/api/my-day/actions", "POST", { key: call.key, action: "complete" }, salesCookie)).status, 409);
  myDay = await json(await request("/api/my-day", "GET", undefined, salesCookie));
  const followup = myDay.tasks.find(function (task) { return task.lead_id === assigned.id && task.kind === "followup"; });
  const myDayRollbackDb = new Database(dbPath);
  try {
    assert.equal((await request("/api/my-day/actions", "POST", { key: followup.key, action: "complete" }, salesCookie)).status, 400);
    assert.equal(myDayRollbackDb.prepare("SELECT COUNT(*) AS n FROM followup_completions WHERE lead_id = ?").get(assigned.id).n, 0);
    myDayRollbackDb.exec("CREATE TRIGGER test_my_day_completion_failure BEFORE INSERT ON followup_completions BEGIN SELECT RAISE(ABORT, 'completion failure'); END");
    assert.equal((await request("/api/my-day/actions", "POST", { key: followup.key, action: "complete", followup_defer_reason: "Awaiting response" }, salesCookie)).status, 500);
    assert.equal(myDayRollbackDb.prepare("SELECT next_followup FROM leads WHERE id = ?").get(assigned.id).next_followup, yesterday);
  } finally {
    myDayRollbackDb.exec("DROP TRIGGER IF EXISTS test_my_day_completion_failure");
    myDayRollbackDb.close();
  }
  assert.equal((await request("/api/my-day/actions", "POST", { key: followup.key, action: "complete", followup_defer_reason: "Awaiting response" }, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/leads/" + assigned.id, "GET", undefined, salesCookie))).next_followup, null);
  assert.equal((await request("/api/leads/" + assigned.id, "PATCH", { owner_id: otherSales.id }, adminCookie)).status, 200);
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, salesCookie))).tasks.some(function (task) { return task.lead_id === assigned.id; }));
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, salesCookie))).items.some(function (item) { return item.lead_id === assigned.id; }));
  assert.ok(!(await json(await request(calendarUrl, "GET", undefined, salesCookie))).events.some(function (event) { return event.lead_id === assigned.id; }));
  assert.equal((await request("/api/leads/" + assigned.id, "PATCH", { owner_id: sales.id }, adminCookie)).status, 200);
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, salesCookie))).tasks.some(function (task) { return task.lead_id === assigned.id && task.kind === "meeting"; }));

  const actionBody = { company: "Next action validation fixture", lines: [{ product_id: product.id, qty: 1, unit_price: 100 }] };
  assert.equal((await request("/api/leads", "POST", actionBody, salesCookie)).status, 400);
  assert.equal((await request("/api/leads", "POST", Object.assign({}, actionBody, { followup_defer_reason: "   " }), salesCookie)).status, 400);
  assert.equal((await request("/api/leads", "POST", Object.assign({}, actionBody, {
    next_followup: today, followup_defer_reason: "Waiting"
  }), salesCookie)).status, 400);
  const deferredResponse = await request("/api/leads", "POST", Object.assign({}, actionBody, { followup_defer_reason: "Waiting for customer" }), salesCookie);
  assert.equal(deferredResponse.status, 201);
  const deferred = await json(deferredResponse);
  assert.ok((await json(await request("/api/my-day", "GET", undefined, salesCookie))).attention.missing_close.some(function (item) { return item.id === deferred.id; }));
  let review = await json(await request(calendarUrl, "GET", undefined, salesCookie));
  assert.ok(review.undated_actions.some(function (row) { return row.id === deferred.id && row.followup_defer_reason === "Waiting for customer"; }));
  assert.ok(!(await json(await request(calendarUrl, "GET", undefined, otherCookie))).undated_actions.some(function (row) { return row.id === deferred.id; }));
  assert.ok(!(await json(await request(calendarUrl, "GET", undefined, tenantSalesCookie))).undated_actions.some(function (row) { return row.id === deferred.id; }));
  assert.ok((await json(await request("/api/notifications", "GET", undefined, salesCookie))).items.some(function (row) {
    return row.lead_id === deferred.id && row.kind === "deferred_followup" && row.followup_defer_reason === "Waiting for customer";
  }));
  const legacyDb = new Database(dbPath);
  legacyDb.prepare("UPDATE leads SET followup_defer_reason = '' WHERE id = ?").run(deferred.id);
  legacyDb.close();
  assert.equal((await request("/api/leads/" + deferred.id, "PATCH", { company: "Still missing action" }, salesCookie)).status, 400);
  review = await json(await request(calendarUrl, "GET", undefined, salesCookie));
  assert.ok(review.undated_actions.some(function (row) { return row.id === deferred.id && row.followup_defer_reason === ""; }));
  assert.ok((await json(await request("/api/notifications", "GET", undefined, salesCookie))).items.some(function (row) {
    return row.lead_id === deferred.id && row.kind === "missing_next_action";
  }));
  assert.equal((await request("/api/leads/" + deferred.id, "PATCH", { next_followup: yesterday }, salesCookie)).status, 200);
  assert.ok(!(await json(await request(calendarUrl, "GET", undefined, salesCookie))).undated_actions.some(function (row) { return row.id === deferred.id; }));
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, salesCookie))).items.some(function (row) {
    return row.lead_id === deferred.id && ["missing_next_action", "deferred_followup"].includes(row.kind);
  }));
  const nextTask = (await json(await request("/api/my-day", "GET", undefined, salesCookie))).tasks.find(function (row) {
    return row.lead_id === deferred.id && row.kind === "followup";
  });
  assert.equal((await request("/api/my-day/actions", "POST", { key: nextTask.key, action: "complete", next_followup: today }, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/leads/" + deferred.id, "GET", undefined, salesCookie))).next_followup, today);
  assert.equal((await request("/api/leads/" + deferred.id, "PATCH", { stage: "Won", next_followup: "" }, salesCookie)).status, 200);
  assert.equal((await request("/api/leads/" + deferred.id, "PATCH", { stage: "New" }, salesCookie)).status, 400);
  assert.equal((await request("/api/leads/" + deferred.id, "PATCH", { stage: "New", followup_defer_reason: "Reopening review" }, salesCookie)).status, 200);
  assert.equal((await request("/api/leads/" + deferred.id, "PATCH", { next_followup: today }, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/leads/" + deferred.id, "GET", undefined, salesCookie))).followup_defer_reason, "");
  assert.equal((await request("/api/leads/" + deferred.id, "DELETE", undefined, adminCookie)).status, 200);

  const collaborationLeadResponse = await request("/api/leads", "POST", {
    company: "Collaboration Fixture", followup_defer_reason: "Reviewing", lines: [{ product_id: product.id, qty: 1, unit_price: 100 }]
  }, salesCookie);
  assert.equal(collaborationLeadResponse.status, 201);
  const collaborationLead = await json(collaborationLeadResponse);
  const commentsUrl = "/api/leads/" + collaborationLead.id + "/collaboration/comments";
  const failedReviewDb = new Database(dbPath);
  try {
    failedReviewDb.exec("CREATE TRIGGER test_review_failure BEFORE INSERT ON my_day_events WHEN NEW.kind='meeting_review' BEGIN SELECT RAISE(ABORT,'review failure'); END");
    assert.equal((await request("/api/leads/" + collaborationLead.id + "/activities", "POST",
      { type: "meeting", note: "Must roll back" }, salesCookie)).status, 500);
    assert.equal(failedReviewDb.prepare("SELECT COUNT(*) AS n FROM activities WHERE lead_id=? AND note='Must roll back'").get(collaborationLead.id).n, 0);
  } finally { failedReviewDb.exec("DROP TRIGGER IF EXISTS test_review_failure"); failedReviewDb.close(); }
  assert.equal((await request("/api/leads/" + collaborationLead.id + "/activities", "POST",
    { type: "meeting", note: "Discussed next steps" }, salesCookie)).status, 201);
  assert.equal((await request("/api/leads/" + collaborationLead.id, "PATCH", { stage: "Contacted" }, salesCookie)).status, 200);
  assert.equal((await request(commentsUrl, "POST", { kind: "instruction", body: "Review next steps", mentions: [] }, managerCookie)).status, 201);
  const tomorrow = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  let reviewItems = (await json(await request("/api/my-day", "GET", undefined, salesCookie))).upcoming.filter(function (item) {
    return item.lead_id === collaborationLead.id && ["meeting_review", "stage_review", "instruction_review"].includes(item.kind);
  });
  assert.deepEqual(reviewItems.map(function (item) { return item.kind; }).sort(), ["instruction_review", "meeting_review", "stage_review"]);
  assert.ok(reviewItems.every(function (item) { return item.due_at === tomorrow; }));
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, otherCookie))).upcoming.some(function (item) { return item.lead_id === collaborationLead.id; }));
  const restrictedOwnerDb = new Database(dbPath);
  try {
    restrictedOwnerDb.prepare("UPDATE users SET must_change_password=1 WHERE id=?").run(sales.id);
    assert.equal((await request(commentsUrl, "POST", { kind: "instruction", body: "Review after activation", mentions: [] }, managerCookie)).status, 201);
    assert.equal(restrictedOwnerDb.prepare("SELECT COUNT(*) AS n FROM my_day_events WHERE lead_id=? AND kind='instruction_review'").get(collaborationLead.id).n, 2);
  } finally { restrictedOwnerDb.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(sales.id); restrictedOwnerDb.close(); }
  const reviewDb = new Database(dbPath);
  try {
    const sources = reviewDb.prepare("SELECT kind,source_ref FROM my_day_events WHERE lead_id=? AND kind LIKE '%_review' ORDER BY kind").all(collaborationLead.id);
    assert.ok(sources.some(function (item) { return item.kind === "meeting_review" && /^activity:\d+$/.test(item.source_ref); }));
    assert.ok(sources.some(function (item) { return item.kind === "stage_review" && /^stage:\d+$/.test(item.source_ref); }));
    assert.ok(sources.some(function (item) { return item.kind === "instruction_review" && /^comment:\d+$/.test(item.source_ref); }));
    reviewDb.prepare("UPDATE my_day_events SET due_at=? WHERE lead_id=? AND kind='meeting_review'").run(today, collaborationLead.id);
  } finally { reviewDb.close(); }
  const dueReview = (await json(await request("/api/my-day", "GET", undefined, salesCookie))).tasks.find(function (item) {
    return item.lead_id === collaborationLead.id && item.kind === "meeting_review";
  });
  assert.equal((await request("/api/my-day/actions", "POST", { key: dueReview.key, action: "complete" }, otherCookie)).status, 409);
  assert.equal((await request("/api/my-day/actions", "POST", { key: dueReview.key, action: "complete" }, salesCookie)).status, 200);
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, salesCookie))).tasks.some(function (item) { return item.key === dueReview.key; }));
  const futureReview = reviewItems.find(function (item) { return item.kind === "stage_review"; });
  const rescheduled = new Date(Date.parse(today + "T00:00:00Z") + 4 * 86400000).toISOString().slice(0, 10);
  assert.equal((await request("/api/my-day/actions", "POST", { key: futureReview.key, action: "reschedule", due_at: rescheduled }, otherCookie)).status, 409);
  assert.equal((await request("/api/my-day/actions", "POST", { key: futureReview.key, action: "reschedule", due_at: rescheduled }, salesCookie)).status, 200);
  assert.ok((await json(await request("/api/calendar?from=" + today + "&to=" + rescheduled, "GET", undefined, salesCookie))).events
    .some(function (item) { return item.id === "event:" + futureReview.event_id && item.due_at === rescheduled; }));
  assert.equal((await request("/api/my-day/actions", "POST", { key: futureReview.key, action: "complete" }, salesCookie)).status, 200);
  const customerDb = new Database(dbPath);
  let customerId, otherCustomerId;
  try {
    const insertCustomer = customerDb.prepare("INSERT INTO customer_records (tenant_id,manager_id,company,assigned_to,created_at,updated_at) VALUES (?,?,?,?,?,?)");
    const stamp = new Date().toISOString();
    customerId = Number(insertCustomer.run(1, manager.id, "Shared Customer", sales.id, stamp, stamp).lastInsertRowid);
    otherCustomerId = Number(insertCustomer.run(1, otherManager.id, "Other Customer", otherSales.id, stamp, stamp).lastInsertRowid);
  } finally { customerDb.close(); }
  const customerUrl = "/api/customer-records/" + customerId + "/collaboration";
  assert.ok((await json(await request(customerUrl + "/people", "GET", undefined, salesCookie))).some(function (person) { return person.id === manager.id; }));
  assert.equal((await request(customerUrl + "/people", "GET", undefined, otherCookie)).status, 404);
  assert.equal((await request(customerUrl + "/people", "GET", undefined, tenantSalesCookie)).status, 404);
  const customerPost = await request(customerUrl + "/comments", "POST", { kind: "instruction", body: "Please call Friday", mentions: [sales.id] }, managerCookie);
  assert.equal(customerPost.status, 201);
  const customerComment = await json(customerPost);
  const reply = await request(customerUrl + "/comments", "POST", { kind: "comment", body: "Will call", mentions: [manager.id], reply_to: customerComment.id }, salesCookie);
  assert.equal(reply.status, 201);
  assert.equal((await request("/api/customer-records/" + otherCustomerId + "/collaboration/comments", "POST",
    { kind: "comment", body: "Invalid reply", mentions: [], reply_to: customerComment.id }, adminCookie)).status, 400);
  const customerCommentsUrl = "/api/collaboration/comments?customer_record_id=" + customerId;
  const customerComments = await json(await request(customerCommentsUrl, "GET", undefined, salesCookie));
  assert.equal(customerComments.total, 2);
  assert.ok(customerComments.items.some(function (item) { return item.reply_to === customerComment.id && item.customer_record_id === customerId; }));
  assert.equal((await request(customerCommentsUrl, "GET", undefined, otherCookie)).status, 404);
  assert.equal((await request(customerCommentsUrl, "GET", undefined, tenantSalesCookie)).status, 404);
  assert.ok(!(await json(await request("/api/collaboration/comments?q=call%20Friday", "GET", undefined, otherCookie))).items.length);
  const customerAlert = (await json(await request("/api/collaboration/notifications", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.customer_record_id === customerId && item.kind === "instruction"; });
  assert.ok(customerAlert);
  assert.equal((await request("/api/collaboration/notifications/" + customerAlert.id + "/read", "PATCH", {}, otherCookie)).status, 404);
  assert.equal((await request("/api/collaboration/notifications/" + customerAlert.id + "/read", "PATCH", {}, salesCookie)).status, 200);
  assert.equal((await request("/api/collaboration/notifications/" + customerAlert.id + "/read", "PATCH", { action: "pin" }, salesCookie)).status, 200);
  assert.ok((await json(await request("/api/collaboration/notifications", "GET", undefined, salesCookie))).items.find(function (item) { return item.id === customerAlert.id; }).pinned_at);
  assert.equal((await request("/api/collaboration/notifications/" + customerAlert.id + "/read", "PATCH", { action: "dismiss" }, salesCookie)).status, 200);
  assert.ok(!(await json(await request("/api/collaboration/notifications", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === customerAlert.id; }));
  assert.equal((await request(customerUrl + "/comments", "POST", { kind: "comment", body: "Invalid mention", mentions: [otherSales.id] }, salesCookie)).status, 400);
  const reassignmentDb = new Database(dbPath);
  try { reassignmentDb.prepare("UPDATE customer_records SET manager_id=?, assigned_to=? WHERE id=?").run(otherManager.id, otherSales.id, customerId); }
  finally { reassignmentDb.close(); }
  assert.equal((await request(customerCommentsUrl, "GET", undefined, salesCookie)).status, 404);
  assert.ok(!(await json(await request("/api/collaboration/notifications", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === customerAlert.id; }));
  assert.equal((await json(await request(customerCommentsUrl, "GET", undefined, otherCookie))).total, 2);
  const people = await json(await request("/api/leads/" + collaborationLead.id + "/collaboration/people", "GET", undefined, salesCookie));
  assert.ok(people.some(function (person) { return person.id === manager.id; }));
  assert.ok(!people.some(function (person) { return person.id === otherSales.id || person.id === tenantManager.id; }));
  assert.equal((await request(commentsUrl, "POST", { kind: "instruction", body: "Forbidden", mentions: [] }, salesCookie)).status, 403);
  assert.equal((await request(commentsUrl, "POST", { kind: "comment", body: "Hidden recipient", mentions: [otherSales.id] }, salesCookie)).status, 400);
  assert.equal((await request(commentsUrl, "POST", { kind: "comment", body: "   ", mentions: [] }, salesCookie)).status, 400);
  assert.equal((await request(commentsUrl, "POST", { kind: "comment", body: "Cross tenant", mentions: [] }, tenantSalesCookie)).status, 404);
  const comment = await request(commentsUrl, "POST", { kind: "comment", body: "Please review the renewal", mentions: [manager.id] }, salesCookie);
  assert.equal(comment.status, 201);
  const commentId = (await json(comment)).id;
  const guardDb = new Database(dbPath);
  try {
    assert.throws(function () { guardDb.prepare("INSERT INTO collaboration_mentions (comment_id, user_id) VALUES (?, ?)").run(commentId, tenantManager.id); }, /tenant boundary/);
    guardDb.exec("CREATE TRIGGER test_collaboration_notification_failure BEFORE INSERT ON collaboration_notifications BEGIN SELECT RAISE(ABORT, 'notification failure'); END");
    assert.equal((await request(commentsUrl, "POST", { kind: "comment", body: "Must roll back", mentions: [manager.id] }, salesCookie)).status, 500);
    assert.equal(guardDb.prepare("SELECT COUNT(*) AS n FROM collaboration_comments WHERE body = 'Must roll back'").get().n, 0);
  } finally { guardDb.exec("DROP TRIGGER IF EXISTS test_collaboration_notification_failure"); guardDb.close(); }
  assert.equal((await request(commentsUrl, "POST", { kind: "instruction", body: "Prepare a proposal", mentions: [sales.id] }, managerCookie)).status, 201);
  const managerNotifications = await json(await request("/api/collaboration/notifications", "GET", undefined, managerCookie));
  assert.ok(managerNotifications.items.some(function (item) { return item.lead_id === collaborationLead.id && item.kind === "mention"; }));
  const salesNotifications = await json(await request("/api/collaboration/notifications", "GET", undefined, salesCookie));
  const instruction = salesNotifications.items.find(function (item) { return item.lead_id === collaborationLead.id && item.kind === "instruction"; });
  assert.ok(instruction);
  assert.equal((await request("/api/collaboration/notifications/" + instruction.id + "/read", "PATCH", {}, otherCookie)).status, 404);
  assert.equal((await request("/api/collaboration/notifications/" + instruction.id + "/read", "PATCH", {}, salesCookie)).status, 200);
  const search = await json(await request("/api/collaboration/comments?q=renewal", "GET", undefined, managerCookie));
  assert.ok(search.items.some(function (item) { return item.lead_id === collaborationLead.id && item.mentioned_names === manager.name; }));
  assert.ok((await json(await request("/api/collaboration/comments?q=Dashboard%20Manager", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === commentId; }));
  assert.ok(!(await json(await request("/api/collaboration/comments?q=renewal", "GET", undefined, otherCookie))).items.some(function (item) { return item.lead_id === collaborationLead.id; }));
  assert.ok(!(await json(await request("/api/collaboration/comments?q=renewal", "GET", undefined, tenantManagerCookie))).items.some(function (item) { return item.lead_id === collaborationLead.id; }));
  const threadResponse = await request("/api/collaboration/threads", "POST", {
    lead_id: collaborationLead.id, kind: "war_room", title: "Renewal room", body: "First discussion", recipients: [sales.id]
  }, managerCookie);
  assert.equal(threadResponse.status, 201);
  const threadId = (await json(threadResponse)).id;
  const threadUrl = "/api/collaboration/threads/" + threadId;
  assert.equal((await request(threadUrl, "GET", undefined, adminCookie)).status, 404);
  assert.equal((await request(threadUrl, "GET", undefined, tenantManagerCookie)).status, 404);
  assert.equal((await request(threadUrl + "/remove-member", "POST", { user_id: sales.id }, managerCookie)).status, 200);
  assert.equal((await request(threadUrl + "/messages", "GET", undefined, salesCookie)).status, 404);
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "While absent" }, managerCookie)).status, 201);
  assert.equal((await request(threadUrl + "/members", "POST", { recipients: [sales.id] }, managerCookie)).status, 201);
  const rejoinedThread = (await json(await request("/api/collaboration/threads", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.id === threadId; });
  assert.equal(rejoinedThread.latest.body, "First discussion");
  assert.equal(rejoinedThread.unread_count, 1);
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "After rejoining" }, managerCookie)).status, 201);
  const visibleMessages = await json(await request(threadUrl + "/messages", "GET", undefined, salesCookie));
  assert.deepEqual(visibleMessages.items.map(function (item) { return item.body; }), ["After rejoining", "First discussion"]);
  const listedThread = (await json(await request("/api/collaboration/threads", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.id === threadId; });
  assert.equal(listedThread.latest.body, "After rejoining");
  assert.equal(listedThread.unread_count, 2);
  const beforeRead = await json(await request(threadUrl + "/messages", "GET", undefined, managerCookie));
  assert.deepEqual(beforeRead.items.find(function (item) { return item.body === "After rejoining"; }).receipts, { read: 0, total: 1 });
  assert.equal((await request(threadUrl + "/read", "PATCH", {}, adminCookie)).status, 404);
  assert.equal((await request(threadUrl + "/read", "PATCH", {}, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/collaboration/threads", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.id === threadId; }).unread_count, 0);
  const afterRead = await json(await request(threadUrl + "/messages", "GET", undefined, managerCookie));
  assert.deepEqual(afterRead.items.find(function (item) { return item.body === "After rejoining"; }).receipts, { read: 1, total: 1 });
  assert.equal(afterRead.items.find(function (item) { return item.body === "While absent"; }).receipts.total, 0);
  const approval = await request(threadUrl + "/messages", "POST", { body: "Approve renewal",
    action: { category: "approval_required", priority: "urgent", assignee_id: sales.id, due_at: "2000-01-01T10:00" } }, managerCookie);
  assert.equal(approval.status, 201);
  const approvalId = (await json(approval)).id;
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "Invalid recipient",
    action: { category: "action_required", priority: "high", assignee_id: otherSales.id } }, managerCookie)).status, 400);
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "Invalid type",
    action: { category: "completed", priority: "high", assignee_id: sales.id } }, managerCookie)).status, 400);
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "Invalid due date",
    action: { category: "action_required", priority: "normal", assignee_id: sales.id, due_at: 0 } }, managerCookie)).status, 400);
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "Invalid information",
    action: { category: "information", priority: "normal", assignee_id: 0 } }, managerCookie)).status, 400);
  let actionCenter = await json(await request("/api/collaboration/actions", "GET", undefined, salesCookie));
  assert.equal(actionCenter.counts.approvals, 1);
  assert.equal(actionCenter.counts.overdue, 1);
  assert.equal(actionCenter.items[0].body, "Approve renewal");
  assert.equal(actionCenter.items[0].priority, "urgent");
  assert.equal((await json(await request("/api/collaboration/actions", "GET", undefined, otherCookie))).counts.pending, 0);
  const actionLegacyPath = path.join(tempDir, "legacy-actions.db");
  const backupSource = new Database(dbPath, { readonly: true });
  try { await backupSource.backup(actionLegacyPath); } finally { backupSource.close(); }
  const legacyActions = new Database(actionLegacyPath);
  try {
    legacyActions.pragma("foreign_keys = OFF");
    legacyActions.exec("DROP TRIGGER IF EXISTS collab_action_guard; DROP TRIGGER IF EXISTS collab_action_no_delete; " +
      "DROP TRIGGER IF EXISTS collab_action_tenant_insert; " +
      "CREATE TABLE old_actions (message_id INTEGER PRIMARY KEY REFERENCES collaboration_thread_messages(id), " +
      "category TEXT NOT NULL, priority TEXT NOT NULL, assignee_id INTEGER REFERENCES users(id), due_at TEXT, " +
      "status TEXT NOT NULL, resolved_at TEXT, resolved_by INTEGER REFERENCES users(id)); " +
      "INSERT INTO old_actions SELECT message_id,category,priority,assignee_id,due_at,status,resolved_at,resolved_by FROM collaboration_message_actions; " +
      "DROP TABLE collaboration_message_actions; ALTER TABLE old_actions RENAME TO collaboration_message_actions;");
  } finally { legacyActions.close(); }
  const migrationPort = await unusedPort();
  const migrationServer = spawn(process.execPath, ["server.js"], { cwd: root, stdio: "ignore",
    env: Object.assign({}, process.env, { PORT: String(migrationPort), DB_PATH: actionLegacyPath, NODE_ENV: "test",
      COOKIE_SECURE: "false", SMTP_ENABLED: "false", ADMIN_EMAIL: "unused@example.test",
      ADMIN_PASSWORD: "integration-test-password-2026", SUPERADMIN_EMAIL: "superadmin@example.test",
      SUPERADMIN_PASSWORD: "integration-superadmin-password-2026" }) });
  try {
    await waitReady(migrationServer, "http://127.0.0.1:" + migrationPort);
    const migrated = new Database(actionLegacyPath, { readonly: true });
    try {
      const row = migrated.prepare("SELECT status,version,reminder_at FROM collaboration_message_actions WHERE message_id=?").get(approvalId);
      assert.deepEqual(row, { status: "pending", version: 1, reminder_at: null });
      assert.deepEqual(migrated.pragma("foreign_key_check"), []);
    } finally { migrated.close(); }
  } finally {
    if (migrationServer.exitCode === null && migrationServer.signalCode === null) {
      migrationServer.kill();
      await once(migrationServer, "exit");
    }
  }
  const approvalUrl = threadUrl + "/messages/" + approvalId + "/action";
  const actionSchedule = { priority: "high", due_at: "2000-01-02T10:00", reminder_at: "2000-01-01T10:00" };
  assert.equal((await request(approvalUrl, "PATCH", { schedule: actionSchedule, expected_version: 1 }, managerCookie)).status, 200);
  assert.equal((await request(approvalUrl, "PATCH", { schedule: actionSchedule, expected_version: 1 }, salesCookie)).status, 409);
  assert.equal((await request(approvalUrl, "PATCH", { schedule: actionSchedule, expected_version: 2 }, otherCookie)).status, 404);
  assert.equal((await request(approvalUrl, "PATCH", { schedule: Object.assign({}, actionSchedule, { due_at: "2026-02-30T10:00" }), expected_version: 2 }, salesCookie)).status, 400);
  assert.equal((await request(approvalUrl, "PATCH", { status: "in_progress" }, salesCookie)).status, 200);
  assert.equal((await request(approvalUrl, "PATCH", { status: "waiting" }, salesCookie)).status, 200);
  actionCenter = await json(await request("/api/collaboration/actions", "GET", undefined, salesCookie));
  assert.equal(actionCenter.items.find(function (item) { return item.message_id === approvalId; }).status, "waiting");
  assert.equal(actionCenter.counts.approvals, 1);
  assert.ok((await json(await request("/api/my-day", "GET", undefined, salesCookie))).collaboration_actions.items
    .some(function (item) { return item.message_id === approvalId; }));
  assert.ok((await json(await request("/api/leads/" + collaborationLead.id, "GET", undefined, salesCookie))).collaboration_actions.items
    .some(function (item) { return item.message_id === approvalId; }));
  const actionCalendar = "/api/calendar?from=2000-01-01&to=2000-01-03";
  assert.ok((await json(await request(actionCalendar, "GET", undefined, salesCookie))).events
    .some(function (event) { return event.action && event.action.message_id === approvalId; }));
  assert.ok(!(await json(await request(actionCalendar, "GET", undefined, managerCookie))).events
    .some(function (event) { return event.action && event.action.message_id === approvalId; }));
  assert.equal((await request(approvalUrl, "PATCH", { status: "approved" }, tenantSalesCookie)).status, 404);
  assert.ok(!(await json(await request("/api/collaboration/actions", "GET", undefined, tenantSalesCookie))).items
    .some(function (item) { return item.message_id === approvalId; }));
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, tenantSalesCookie))).collaboration_actions.items
    .some(function (item) { return item.message_id === approvalId; }));
  assert.ok(!(await json(await request(actionCalendar, "GET", undefined, tenantSalesCookie))).events
    .some(function (event) { return event.action && event.action.message_id === approvalId; }));
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, tenantSalesCookie))).items
    .some(function (item) { return item.collaboration_message_id === approvalId; }));
  let actionReminder = (await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.collaboration_message_id === approvalId; });
  assert.ok(actionReminder);
  assert.equal(actionReminder.email_status, "off");
  assert.equal(actionReminder.action_body, "Approve renewal");
  assert.equal((await request("/api/notifications/" + actionReminder.id + "/read", "PATCH", { action: "dismiss" }, salesCookie)).status, 200);
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
    .some(function (item) { return item.collaboration_message_id === approvalId; }));
  const rescheduledAction = Object.assign({}, actionSchedule, { reminder_at: "2000-01-02T10:00" });
  assert.equal((await request(approvalUrl, "PATCH", { schedule: rescheduledAction, expected_version: 4 }, salesCookie)).status, 200);
  const newReminder = (await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.collaboration_message_id === approvalId; });
  assert.ok(newReminder && newReminder.id !== actionReminder.id);
  try {
    assert.equal((await request(featuresUrl, "PATCH", { features: [{ code: "COLLABORATION", enabled: false }] }, superCookie)).status, 200);
    assert.equal((await request("/api/collaboration/actions", "GET", undefined, salesCookie)).status, 403);
    assert.equal((await json(await request("/api/my-day", "GET", undefined, salesCookie))).collaboration_actions, null);
    assert.ok(!(await json(await request(actionCalendar, "GET", undefined, salesCookie))).events
      .some(function (event) { return event.action && event.action.message_id === approvalId; }));
    assert.ok(!(await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
      .some(function (item) { return item.collaboration_message_id === approvalId; }));
  } finally {
    assert.equal((await request(featuresUrl, "PATCH", { features: [{ code: "COLLABORATION", enabled: null }] }, superCookie)).status, 200);
  }
  assert.ok((await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
    .some(function (item) { return item.collaboration_message_id === approvalId; }));
  const alertsBeforeEscalation = (await json(await request("/api/collaboration/thread-notifications", "GET", undefined, managerCookie))).unread_count;
  assert.equal((await request(approvalUrl, "PATCH", { status: "escalated" }, salesCookie)).status, 200);
  const escalationHealth = (await json(await request("/api/leads/" + collaborationLead.id, "GET", undefined, salesCookie))).opportunity_health;
  assert.equal(escalationHealth.factors.find(function (factor) { return factor.code === "manager_escalations"; }).points, 25);
  assert.equal(escalationHealth.recommended_action_code, "manager_escalations");
  assert.equal(escalationHealth.recommended_next_action, "Resolve the pending escalated action.");
  assert.equal((await json(await request("/api/collaboration/thread-notifications", "GET", undefined, managerCookie))).unread_count, alertsBeforeEscalation);
  assert.equal((await request(threadUrl + "/remove-member", "POST", { user_id: sales.id }, managerCookie)).status, 200);
  assert.ok(!(await json(await request("/api/my-day", "GET", undefined, salesCookie))).collaboration_actions.items
    .some(function (item) { return item.message_id === approvalId; }));
  assert.ok(!(await json(await request(actionCalendar, "GET", undefined, salesCookie))).events
    .some(function (event) { return event.action && event.action.message_id === approvalId; }));
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
    .some(function (item) { return item.collaboration_message_id === approvalId; }));
  assert.equal((await request(threadUrl + "/members", "POST", { recipients: [sales.id] }, managerCookie)).status, 201);
  assert.ok((await json(await request("/api/my-day", "GET", undefined, salesCookie))).collaboration_actions.items
    .some(function (item) { return item.message_id === approvalId; }));
  assert.equal((await request(approvalUrl, "PATCH", { status: "approved" }, managerCookie)).status, 404);
  assert.equal((await request(approvalUrl, "PATCH", { status: "completed" }, salesCookie)).status, 400);
  assert.equal((await request(approvalUrl, "PATCH", { status: "rejected" }, salesCookie)).status, 200);
  assert.equal((await request(approvalUrl, "PATCH", { status: "approved" }, salesCookie)).status, 409);
  actionCenter = await json(await request("/api/collaboration/actions", "GET", undefined, salesCookie));
  assert.equal(actionCenter.counts.completed, 0);
  assert.equal(actionCenter.counts.rejected, 1);
  assert.equal(actionCenter.items[0].status, "rejected");
  assert.equal((await request(approvalUrl, "PATCH", { schedule: actionSchedule, expected_version: 6 }, salesCookie)).status, 409);
  const taskResponse = await request(threadUrl + "/messages", "POST", { body: "Call customer",
    action: { category: "follow_up_required", priority: "high", assignee_id: sales.id, reminder_at: "2099-01-01T10:00" } }, managerCookie);
  const taskId = (await json(taskResponse)).id;
  assert.equal(taskResponse.status, 201);
  assert.ok(!(await json(await request("/api/notifications", "GET", undefined, salesCookie))).items
    .some(function (item) { return item.collaboration_message_id === taskId; }));
  assert.equal((await request(threadUrl + "/messages/" + taskId + "/action", "PATCH", { status: "completed" }, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/collaboration/actions", "GET", undefined, salesCookie))).counts.completed, 1);
  const approvedResponse = await request(threadUrl + "/messages", "POST", { body: "Approve proposal",
    action: { category: "approval_required", priority: "normal", assignee_id: sales.id } }, managerCookie);
  assert.equal(approvedResponse.status, 201);
  const approvedId = (await json(approvedResponse)).id;
  const approvedUrl = threadUrl + "/messages/" + approvedId + "/action";
  assert.equal((await request(approvedUrl, "PATCH", { status: "approved" }, salesCookie)).status, 200);
  assert.equal((await request(approvedUrl, "PATCH", { status: "rejected" }, salesCookie)).status, 409);
  assert.equal((await json(await request("/api/collaboration/actions", "GET", undefined, salesCookie))).counts.completed, 2);
  const schedule = { kind: "meeting", due_at: "2099-01-01T10:00", source_thread_id: threadId, source_message_id: taskId };
  const scheduleUrl = "/api/leads/" + collaborationLead.id + "/my-day-events";
  assert.equal((await request(scheduleUrl, "POST", schedule, otherCookie)).status, 404);
  assert.equal((await request(scheduleUrl, "POST", Object.assign({}, schedule, { source_message_id: 999999 }), managerCookie)).status, 404);
  assert.equal((await request(scheduleUrl, "POST", schedule, managerCookie)).status, 201);
  assert.equal((await request(scheduleUrl, "POST", schedule, managerCookie)).status, 409);
  const eventDb = new Database(dbPath);
  try {
    assert.ok(eventDb.prepare("SELECT 1 FROM my_day_events WHERE lead_id=? AND kind='meeting' AND source_ref=?")
      .get(collaborationLead.id, "thread:" + threadId + ":message:" + taskId));
  } finally { eventDb.close(); }
  const currentLead = await json(await request("/api/leads/" + collaborationLead.id, "GET", undefined, managerCookie));
  const sourceFollowup = { thread_id: threadId, message_id: taskId, owner_id: currentLead.owner_id,
    expected_followup: currentLead.next_followup, expected_defer_reason: currentLead.followup_defer_reason, due_date: "2099-01-03" };
  const leadUrl = "/api/leads/" + collaborationLead.id;
  assert.equal((await request(leadUrl, "PATCH", { collaboration_followup: Object.assign({}, sourceFollowup, { owner_id: otherSales.id }) }, managerCookie)).status, 409);
  assert.equal((await request(leadUrl, "PATCH", { collaboration_followup: sourceFollowup }, otherCookie)).status, 404);
  assert.equal((await request(leadUrl, "PATCH", { collaboration_followup: sourceFollowup }, managerCookie)).status, 200);
  assert.equal((await json(await request(leadUrl, "GET", undefined, managerCookie))).next_followup, "2099-01-03");
  assert.equal((await request(leadUrl, "PATCH", { collaboration_followup: sourceFollowup }, managerCookie)).status, 409);
  const conversionDb = new Database(dbPath);
  try {
    const recorded = conversionDb.prepare("SELECT note FROM activities WHERE collaboration_message_id=?").get(taskId);
    assert.equal(recorded.note, "Lead updated");
  } finally { conversionDb.close(); }
  const sessionDb = new Database(dbPath);
  try {
    sessionDb.prepare("UPDATE users SET last_login_at=? WHERE id=?").run("2000-01-01T00:00:00.000Z", sales.id);
    sessionDb.prepare("UPDATE sessions SET previous_login_at=? WHERE user_id=?").run("2000-01-01T00:00:00.000Z", manager.id);
  }
  finally { sessionDb.close(); }
  async function salesLoginForFeed() {
    return fetch(baseUrl + "/api/login", { method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "fetch", "X-Forwarded-For": "198.51.100.40" },
      body: JSON.stringify({ email: "dashboard-sales@example.test", password: "dashboard-test-password-2026" }) });
  }
  const loginResponse = await salesLoginForFeed();
  assert.equal(loginResponse.status, 200);
  const feedCookie = loginResponse.headers.get("set-cookie").split(";")[0];
  const feed = await json(await request("/api/collaboration/since-login", "GET", undefined, feedCookie));
  assert.equal(feed.since, "2000-01-01T00:00:00.000Z");
  assert.ok(feed.items.some(function (item) { return item.type === "message" && item.thread_id === threadId; }));
  assert.ok(feed.items.some(function (item) { return item.type === "approval" && item.thread_id === threadId; }));
  assert.ok(feed.items.some(function (item) { return item.type === "task_assigned" && item.thread_id === threadId; }));
  assert.ok(!feed.items.some(function (item) { return item.company === "Other Team Private Lead"; }));
  const managerFeed = await json(await request("/api/collaboration/since-login", "GET", undefined, managerCookie));
  assert.ok(managerFeed.items.some(function (item) { return item.type === "approval" && item.thread_id === threadId && item.subject === "approved"; }));
  const nextLogin = await salesLoginForFeed();
  assert.equal(nextLogin.status, 200);
  assert.equal((await json(await request("/api/collaboration/since-login", "GET", undefined, feedCookie))).since, feed.since);
  const bulkResponse = await request("/api/collaboration/threads", "POST", {
    lead_id: collaborationLead.id, kind: "direct", title: "Many unread", body: "First", recipients: [sales.id]
  }, managerCookie);
  const bulkId = (await json(bulkResponse)).id;
  const bulkDb = new Database(dbPath);
  try {
    bulkDb.transaction(function () {
      const stamp = new Date().toISOString();
      const message = bulkDb.prepare("INSERT INTO collaboration_thread_messages(thread_id,author_id,kind,body,created_at) VALUES (?,?,'text',?,?)");
      const notify = bulkDb.prepare("INSERT INTO collaboration_thread_notifications(user_id,message_id,created_at) VALUES (?,?,?)");
      for (let i = 0; i < 100; i++) {
        const id = Number(message.run(bulkId, manager.id, "Message " + i, stamp).lastInsertRowid);
        notify.run(sales.id, id, stamp);
      }
    })();
  } finally { bulkDb.close(); }
  assert.equal((await json(await request("/api/collaboration/threads", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.id === bulkId; }).unread_count, 101);
  assert.equal((await request("/api/collaboration/threads/" + bulkId + "/read", "PATCH", {}, salesCookie)).status, 200);
  assert.equal((await json(await request("/api/collaboration/threads", "GET", undefined, salesCookie))).items
    .find(function (item) { return item.id === bulkId; }).unread_count, 0);
  const privateSearch = await json(await request(threadUrl + "/messages?q=absent", "GET", undefined, salesCookie));
  assert.equal(privateSearch.total, 0);
  const summary = await json(await request(threadUrl + "/summary", "GET", undefined, salesCookie));
  assert.ok(!summary.excerpts.some(function (item) { return item.body === "While absent"; }));
  const voice = await request(threadUrl + "/voice", "POST", { type: "audio/webm",
    data: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]).toString("base64"), transcript: "Discuss pricing" }, salesCookie);
  assert.equal(voice.status, 201);
  const voiceId = (await json(voice)).id;
  assert.equal((await request(threadUrl + "/voice/" + voiceId, "GET", undefined, managerCookie)).status, 200);
  assert.equal((await request(threadUrl + "/voice/" + voiceId, "GET", undefined, adminCookie)).status, 404);
  assert.equal((await json(await request(threadUrl + "/messages?q=pricing", "GET", undefined, managerCookie))).total, 1);
  const voiceDb = new Database(dbPath);
  try {
    const metadata = voiceDb.prepare("SELECT created_at,audio_expires_at FROM collaboration_thread_messages WHERE id=?").get(voiceId);
    assert.equal(Date.parse(metadata.audio_expires_at) - Date.parse(metadata.created_at), 90 * 86400000);
    assert.throws(function () { voiceDb.prepare("UPDATE collaboration_thread_messages SET body='changed' WHERE id=?").run(voiceId); }, /append-only/);
    assert.throws(function () { voiceDb.prepare("DELETE FROM collaboration_thread_members WHERE thread_id=?").run(threadId); }, /append-only/);
    assert.throws(function () {
      voiceDb.prepare("INSERT INTO collaboration_thread_members(thread_id,user_id,added_by,joined_at,joined_after) VALUES (?,?,?,?,0)")
        .run(threadId, tenantManager.id, manager.id, new Date().toISOString());
    }, /tenant boundary/);
    voiceDb.prepare("UPDATE collaboration_voice_blobs SET expires_at=? WHERE message_id=?").run("2000-01-01T00:00:00.000Z", voiceId);
  } finally { voiceDb.close(); }
  assert.equal((await request(threadUrl + "/voice/" + voiceId, "GET", undefined, managerCookie)).status, 404);
  assert.equal((await json(await request(threadUrl + "/messages?q=pricing", "GET", undefined, managerCookie))).total, 1);
  assert.equal((await request(threadUrl + "/voice", "POST", { type: "audio/webm", data: "not-base64", transcript: "Invalid" }, salesCookie)).status, 400);
  const maxVoice = Buffer.alloc(5 * 1024 * 1024);
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(maxVoice);
  assert.equal((await request(threadUrl + "/voice", "POST", { type: "audio/webm", data: maxVoice.toString("base64"), transcript: "Maximum size" }, salesCookie)).status, 201);
  assert.equal((await request(threadUrl + "/voice", "POST", { type: "audio/webm",
    data: Buffer.concat([maxVoice, Buffer.from([0])]).toString("base64"), transcript: "Too large" }, salesCookie)).status, 400);
  assert.equal((await request(threadUrl + "/messages", "POST", { body: "Notification check" }, managerCookie)).status, 201);
  const threadNotifications = await json(await request("/api/collaboration/thread-notifications", "GET", undefined, salesCookie));
  const threadNotification = threadNotifications.items.find(function (item) { return item.thread_id === threadId; });
  assert.ok(threadNotification);
  assert.equal((await request("/api/collaboration/thread-notifications/" + threadNotification.id + "/read", "PATCH", undefined, salesCookie)).status, 200);
  assert.equal((await request("/api/collaboration/thread-notifications/" + threadNotification.id + "/read", "PATCH", { action: "pin" }, salesCookie)).status, 200);
  assert.ok((await json(await request("/api/collaboration/thread-notifications", "GET", undefined, salesCookie))).items.find(function (item) { return item.id === threadNotification.id; }).pinned_at);
  assert.equal((await request("/api/collaboration/thread-notifications/" + threadNotification.id + "/read", "PATCH", { action: "dismiss" }, salesCookie)).status, 200);
  assert.ok(!(await json(await request("/api/collaboration/thread-notifications", "GET", undefined, salesCookie))).items.some(function (item) { return item.id === threadNotification.id; }));
  const broadcastResponse = await request("/api/collaboration/threads", "POST", {
    lead_id: collaborationLead.id, kind: "broadcast", title: "Team update", body: "Update", recipients: [sales.id]
  }, managerCookie);
  assert.equal(broadcastResponse.status, 201);
  const broadcastId = (await json(broadcastResponse)).id;
  assert.equal((await request("/api/collaboration/threads/" + broadcastId + "/messages", "POST", { body: "Reply" }, salesCookie)).status, 403);
  assert.equal((await request("/api/collaboration/threads", "POST", {
    lead_id: collaborationLead.id, kind: "broadcast", title: "Outside team", body: "Update", recipients: [otherSales.id]
  }, managerCookie)).status, 400);
  assert.equal((await request("/api/leads/" + collaborationLead.id, "PATCH", { owner_id: otherSales.id }, adminCookie)).status, 200);
  assert.equal((await request(threadUrl, "GET", undefined, salesCookie)).status, 404);
  assert.equal((await request(threadUrl + "/read", "PATCH", {}, salesCookie)).status, 404);
  assert.equal((await request(threadUrl + "/voice/" + voiceId, "GET", undefined, managerCookie)).status, 404);
  assert.ok(!(await json(await request("/api/collaboration/notifications", "GET", undefined, managerCookie))).items.some(function (item) { return item.lead_id === collaborationLead.id; }));
  assert.equal((await request("/api/collaboration/comments?lead_id=" + collaborationLead.id, "GET", undefined, salesCookie)).status, 404);
  assert.equal((await request("/api/collaboration/notifications/" + instruction.id + "/read", "PATCH", {}, salesCookie)).status, 404);
  assert.equal((await request("/api/leads/" + collaborationLead.id, "DELETE", undefined, adminCookie)).status, 200);
  const audit = await json(await request("/api/collaboration/comments?q=renewal", "GET", undefined, adminCookie));
  assert.ok(audit.items.some(function (item) { return item.lead_id === collaborationLead.id && item.deleted_lead === 1; }));
  const auditDb = new Database(dbPath);
  try {
    assert.throws(function () { auditDb.prepare("DELETE FROM collaboration_comments WHERE id = ?").run((search.items.find(function (item) { return item.lead_id === collaborationLead.id; })).id); }, /append-only/);
  } finally { auditDb.close(); }
  try {
    assert.equal((await request(featuresUrl, "PATCH", { features: [{ code: "COLLABORATION", enabled: false }] }, superCookie)).status, 200);
    assert.equal((await request("/api/collaboration/comments", "GET", undefined, salesCookie)).status, 403);
    assert.equal((await request("/api/collaboration/threads", "GET", undefined, salesCookie)).status, 403);
  } finally {
    assert.equal((await request(featuresUrl, "PATCH", { features: [{ code: "COLLABORATION", enabled: null }] }, superCookie)).status, 200);
  }
});

test("manages subscriptions with validation, isolated access and transactional history", async function () {
  const superLogin = await request("/api/login", "POST", {
    email: "superadmin@example.test", password: "integration-superadmin-password-2026"
  });
  const superCookie = superLogin.headers.get("set-cookie").split(";")[0];
  const adminLogin = await request("/api/login", "POST", { email: "admin@example.test", password: "integration-test-password-2026" });
  const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];
  const createdResponse = await request("/api/superadmin/tenants", "POST", {
    name: "Subscription Workspace", slug: "subscription-workspace", admin_name: "Subscription Admin", admin_email: "subscription-admin@example.test"
  }, superCookie);
  assert.equal(createdResponse.status, 201);
  const created = await json(createdResponse);
  const tenantLogin = await request("/api/login", "POST", { email: created.admin_email, password: created.temporary_password });
  const tenantCookie = tenantLogin.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/password", "POST", { current: created.temporary_password, next: "subscription-final-password-2026" }, tenantCookie)).status, 200);
  const plans = await json(await request("/api/superadmin/plans", "GET", undefined, superCookie));
  assert.deepEqual(plans.map(function (plan) { return plan.code; }), ["STARTER", "PROFESSIONAL", "ENTERPRISE"]);
  const tenants = await json(await request("/api/superadmin/tenants", "GET", undefined, superCookie));
  const tenant = tenants.find(function (item) { return item.id === created.tenant.id; });
  assert.equal(tenant.plan_name, "Professional");
  assert.equal(tenant.subscription_status, "active");
  assert.equal(tenant.renewal_date, null);
  const url = "/api/superadmin/subscriptions/" + tenant.subscription_id;
  assert.equal((await request("/api/superadmin/plans")).status, 401);
  for (const endpoint of ["/api/superadmin/plans", "/api/superadmin/subscriptions", url]) {
    assert.equal((await request(endpoint, "GET", undefined, adminCookie)).status, 403);
    assert.equal((await request(endpoint, "GET", undefined, tenantCookie)).status, 403);
  }
  assert.equal((await request(url, "PATCH", { status: "expired" }, tenantCookie)).status, 403);
  assert.equal((await request(url, "PATCH", { status: "expired" }, adminCookie)).status, 403);
  assert.equal((await request("/api/superadmin/subscriptions/999999", "GET", undefined, superCookie)).status, 404);
  assert.equal((await request("/api/superadmin/subscriptions/999999", "PATCH", { status: "active" }, superCookie)).status, 404);
  const noCsrf = await fetch(baseUrl + url, { method: "PATCH", headers: { Cookie: superCookie, "Content-Type": "application/json" }, body: JSON.stringify({ status: "trial" }) });
  assert.equal(noCsrf.status, 403);
  for (const invalid of [{}, { status: "unknown" }, { plan_id: "1" }, { plan_id: 999999 }, { start_date: "2026-02-31" },
    { start_date: null }, { renewal_date: "2000-01-01" }, { workspace_id: 1 }, { renewal_date: 4 }]) {
    assert.equal((await request(url, "PATCH", invalid, superCookie)).status, 400, JSON.stringify(invalid));
  }
  const today = new Date().toISOString().slice(0, 10);
  const day = function (offset) { return new Date(Date.parse(today + "T00:00:00Z") + offset * 86400000).toISOString().slice(0, 10); };
  const before = await json(await request("/api/superadmin/subscriptions?page=1&page_size=1", "GET", undefined, superCookie));
  assert.equal(before.items.length, 1);
  assert.equal(before.renewal_window.from, today);
  assert.equal(before.renewal_window.to, day(30));
  assert.equal((await request("/api/superadmin/subscriptions?page_size=101", "GET", undefined, superCookie)).status, 400);
  let detail = await json(await request(url, "GET", undefined, superCookie));
  assert.equal(detail.history.total, 1);
  assert.equal(detail.history.items[0].action, "subscription_created");
  assert.equal(detail.history.items[0].before, null);
  assert.equal(detail.history.items[0].after.plan_code, "PROFESSIONAL");
  const change = { plan_id: plans[0].id, status: "trial", start_date: today, renewal_date: day(30) };
  assert.equal((await json(await request(url, "PATCH", change, superCookie))).updated, true);
  const after = await json(await request("/api/superadmin/subscriptions", "GET", undefined, superCookie));
  assert.equal(after.summary.upcoming_renewals, before.summary.upcoming_renewals + 1);
  assert.equal(after.summary.trial, before.summary.trial + 1);
  assert.equal((await json(await request(url, "PATCH", change, superCookie))).updated, false);
  detail = await json(await request(url + "?history_page_size=1", "GET", undefined, superCookie));
  assert.equal(detail.history.total, 2);
  assert.equal(detail.history.pages, 2);
  assert.equal(detail.history.items[0].before.plan_code, "PROFESSIONAL");
  assert.equal(detail.history.items[0].after.plan_code, "STARTER");
  assert.equal(detail.history.items[0].actor_role, "superadmin");
  assert.equal((await request(url, "PATCH", { status: "suspended", renewal_date: day(31) }, superCookie)).status, 200);
  assert.equal((await request("/api/me", "GET", undefined, tenantCookie)).status, 200);
  const outside = await json(await request("/api/superadmin/subscriptions", "GET", undefined, superCookie));
  assert.equal(outside.summary.upcoming_renewals, before.summary.upcoming_renewals);
  assert.equal(outside.summary.suspended, before.summary.suspended + 1);
  let events = await json(await request("/api/superadmin/activity?workspace_id=" + tenant.id + "&page_size=100", "GET", undefined, superCookie));
  assert.equal(events.items.filter(function (item) { return item.event_type === "SUBSCRIPTION_CHANGED"; }).length, 2);
  assert.equal(events.items.filter(function (item) { return item.event_type === "SUBSCRIPTION_RENEWED"; }).length, 1);
  assert.equal(events.items.filter(function (item) { return item.event_type === "SUBSCRIPTION_SUSPENDED"; }).length, 1);
  assert.ok(!JSON.stringify(events).includes(created.admin_email));
  const db = new Database(dbPath);
  try {
    assert.throws(function () {
      db.prepare("INSERT INTO subscriptions (workspace_id,plan_id,status,start_date,created_at,updated_at) VALUES (?,?,'active',?,?,?)")
        .run(tenant.id, plans[0].id, today, new Date().toISOString(), new Date().toISOString());
    }, /UNIQUE/);
    const auditCount = db.prepare("SELECT COUNT(*) AS count FROM platform_audit_log WHERE subscription_id = ?").get(tenant.subscription_id).count;
    db.exec("CREATE TRIGGER test_subscription_audit_failure BEFORE INSERT ON platform_audit_log WHEN NEW.action = 'subscription_changed' BEGIN SELECT RAISE(ABORT, 'test audit failure'); END");
    assert.equal((await request(url, "PATCH", { status: "expired" }, superCookie)).status, 500);
    db.exec("DROP TRIGGER test_subscription_audit_failure");
    assert.equal(db.prepare("SELECT status FROM subscriptions WHERE id = ?").get(tenant.subscription_id).status, "suspended");
    db.exec("CREATE TRIGGER test_subscription_activity_failure BEFORE INSERT ON platform_activity WHEN NEW.event_type = 'SUBSCRIPTION_CHANGED' BEGIN SELECT RAISE(ABORT, 'test activity failure'); END");
    assert.equal((await request(url, "PATCH", { status: "expired" }, superCookie)).status, 500);
    assert.equal(db.prepare("SELECT status FROM subscriptions WHERE id = ?").get(tenant.subscription_id).status, "suspended");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM platform_audit_log WHERE subscription_id = ?").get(tenant.subscription_id).count, auditCount);
    db.exec("DROP TRIGGER test_subscription_activity_failure");
    db.exec("CREATE TRIGGER test_subscription_create_failure BEFORE INSERT ON platform_activity WHEN NEW.event_type = 'SUBSCRIPTION_CREATED' BEGIN SELECT RAISE(ABORT, 'test creation failure'); END");
    assert.equal((await request("/api/superadmin/tenants", "POST", {
      name: "Subscription Rollback", slug: "subscription-rollback", admin_name: "Rollback", admin_email: "subscription-rollback@example.test"
    }, superCookie)).status, 500);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM tenants WHERE slug = 'subscription-rollback'").get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users WHERE email = 'subscription-rollback@example.test'").get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM platform_activity WHERE workspace_slug = 'subscription-rollback'").get().count, 0);
  } finally {
    db.exec("DROP TRIGGER IF EXISTS test_subscription_audit_failure; DROP TRIGGER IF EXISTS test_subscription_activity_failure; DROP TRIGGER IF EXISTS test_subscription_create_failure");
    db.close();
  }
  assert.equal((await request(url, "PATCH", { status: "expired", renewal_date: null }, superCookie)).status, 200);
  events = await json(await request("/api/superadmin/activity?workspace_id=" + tenant.id + "&event_type=SUBSCRIPTION_CHANGED", "GET", undefined, superCookie));
  assert.equal(events.total, 3);
  assert.equal((await request(url, "PATCH", { renewal_date: today }, superCookie)).status, 200);
  const todaySummary = await json(await request("/api/superadmin/subscriptions", "GET", undefined, superCookie));
  assert.equal(todaySummary.summary.upcoming_renewals, before.summary.upcoming_renewals + 1);
});

test("manages inherited tenant features with atomic audit, activity, and forecasting enforcement", async function () {
  const superLogin = await request("/api/login", "POST", {
    email: "superadmin@example.test", password: "integration-superadmin-password-2026"
  });

  assert.equal(superLogin.status, 200);
  const superCookie = superLogin.headers.get("set-cookie").split(";")[0];
  const createA = await request("/api/superadmin/tenants", "POST", {
    name: "Feature Alpha", slug: "feature-alpha", admin_name: "Alpha Admin", admin_email: "feature-alpha@example.test"
  }, superCookie);
  const createB = await request("/api/superadmin/tenants", "POST", {
    name: "Feature Beta", slug: "feature-beta", admin_name: "Beta Admin", admin_email: "feature-beta@example.test"
  }, superCookie);
  assert.equal(createA.status, 201);
  assert.equal(createB.status, 201);
  const alpha = await json(createA);
  const beta = await json(createB);
  const alphaLogin = await request("/api/login", "POST", { email: alpha.admin_email, password: alpha.temporary_password });
  const betaLogin = await request("/api/login", "POST", { email: beta.admin_email, password: beta.temporary_password });
  assert.equal(alphaLogin.status, 200);
  assert.equal(betaLogin.status, 200);
  const alphaCookie = alphaLogin.headers.get("set-cookie").split(";")[0];
  const betaCookie = betaLogin.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/password", "POST", { current: alpha.temporary_password, next: "alpha-final-password" }, alphaCookie)).status, 200);
  assert.equal((await request("/api/password", "POST", { current: beta.temporary_password, next: "beta-final-password" }, betaCookie)).status, 200);
  const url = "/api/superadmin/tenants/" + alpha.tenant.id + "/features";
  assert.equal((await request("/api/superadmin/features")).status, 401);
  assert.equal((await request("/api/superadmin/features", "GET", undefined, alphaCookie)).status, 403);
  assert.equal((await request(url, "GET", undefined, alphaCookie)).status, 403);
  assert.equal((await request(url, "PATCH", { features: [{ code: "AI_COPILOT", enabled: true }] }, alphaCookie)).status, 403);
  assert.equal((await request(url, "PATCH", { features: [{ code: "FORECASTING", enabled: true }] }, betaCookie)).status, 403);
  assert.equal((await request("/api/superadmin/tenants/" + beta.tenant.id + "/features", "GET", undefined, alphaCookie)).status, 403);
  assert.equal((await request("/api/superadmin/tenants/999999/features", "GET", undefined, superCookie)).status, 404);
  const initial = await json(await request(url, "GET", undefined, superCookie));
  assert.equal(initial.features.length, 9);
  assert.equal(initial.history.total, 0);
  assert.equal(initial.features.find(function (item) { return item.code === "FORECASTING"; }).enabled, true);
  assert.equal(initial.features.find(function (item) { return item.code === "AI_COPILOT"; }).source, "default");
  assert.equal((await request("/api/forecast?period=month", "GET", undefined, alphaCookie)).status, 200);

  const invalidBatches = [
    { features: [] },
    { features: [{ code: "AI_COPILOT", enabled: "true" }] },
    { features: [{ code: "AI_COPILOT", enabled: true }, { code: "UNKNOWN_FEATURE", enabled: true }] },
    { features: [{ code: "AI_COPILOT", enabled: true }, { code: "AI_COPILOT", enabled: false }] }
  ];
  for (const batch of invalidBatches) {
    assert.equal((await request(url, "PATCH", batch, superCookie)).status, 400);
  }
  assert.equal((await json(await request(url, "GET", undefined, superCookie))).history.total, 0);

  const changes = { features: [
    { code: "AI_COPILOT", enabled: true },
    { code: "FORECASTING", enabled: false },
    { code: "WHATSAPP", enabled: false }
  ] };
  assert.deepEqual(await json(await request(url, "PATCH", changes, superCookie)), { updated: 3 });
  const changed = await json(await request(url, "GET", undefined, superCookie));
  assert.equal(changed.history.total, 3);
  assert.equal(changed.features.find(function (item) { return item.code === "WHATSAPP"; }).source, "override");
  assert.equal(changed.features.find(function (item) { return item.code === "FORECASTING"; }).enabled, false);
  assert.equal(changed.features.find(function (item) { return item.code === "AI_COPILOT"; }).enabled, true);
  const betaFeatures = await json(await request("/api/superadmin/tenants/" + beta.tenant.id + "/features", "GET", undefined, superCookie));
  assert.equal(betaFeatures.features.find(function (item) { return item.code === "FORECASTING"; }).enabled, true);
  assert.equal(betaFeatures.features.find(function (item) { return item.code === "AI_COPILOT"; }).enabled, false);
  const forbiddenForecast = await request("/api/forecast?period=month", "GET", undefined, alphaCookie);
  assert.equal(forbiddenForecast.status, 403);
  assert.equal((await json(forbiddenForecast)).code, "FEATURE_DISABLED");
  assert.equal((await request("/api/forecast?period=month", "GET", undefined, betaCookie)).status, 200);
  const alphaMe = await json(await request("/api/me", "GET", undefined, alphaCookie));
  assert.equal(alphaMe.config.features.FORECASTING, false);
  assert.equal(alphaMe.config.features.AI_COPILOT, true);
  const alphaProduct = await json(await request("/api/products", "POST", {
    code: "ASSISTANT", name: "Sample service", price: 100, active: true
  }, alphaCookie));
  const alphaLead = await json(await request("/api/leads", "POST", {
    company: "Assistant Example", industry: "Retail", country: "UAE", followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: alphaProduct.id, qty: 1, unit_price: 100 }]
  }, alphaCookie));
  const betaProduct = await json(await request("/api/products", "POST", { code: "BETA-ASSISTANT", name: "Beta service", price: 100 }, betaCookie));
  const betaLead = await json(await request("/api/leads", "POST", { company: "Beta Assistant Lead", followup_defer_reason: "Awaiting planning",
    lines: [{ product_id: betaProduct.id, qty: 1, unit_price: 100 }] }, betaCookie));
  const salesCreate = await request("/api/users", "POST", {
    name: "Assistant Sales", email: "assistant-sales@example.test", role: "sales", password: "assistant-test-password"
  }, alphaCookie);
  assert.equal(salesCreate.status, 201);
  const assistantSales = await json(salesCreate);
  const sessionDb = new Database(dbPath);
  const token = crypto.randomBytes(32).toString("hex");
  sessionDb.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(crypto.createHash("sha256").update(token).digest("hex"), assistantSales.id, Date.now() + 3600000);
  sessionDb.close();
  const assistantSalesCookie = "sid=" + token;
  assert.equal((await request("/api/copilot/history")).status, 401);
  assert.equal((await request("/api/copilot/history", "GET", undefined, superCookie)).status, 403);
  assert.equal((await request("/api/copilot/history", "GET", undefined, betaCookie)).status, 403);
  const commandRecord = { prompt: "Create follow-up tomorrow", intent: "create_followup", outcome: "needs_confirmation", recommendation: "overdue" };
  assert.equal((await request("/api/copilot/history", "POST", Object.assign({}, commandRecord, { prompt: "x".repeat(501) }), alphaCookie)).status, 400);
  const commandResponse = await request("/api/copilot/history", "POST", commandRecord, alphaCookie);
  assert.equal(commandResponse.status, 201);
  const commandId = (await json(commandResponse)).id;
  assert.equal((await json(await request("/api/copilot/history", "GET", undefined, assistantSalesCookie))).total, 0);
  assert.equal((await request("/api/copilot/history/" + commandId, "PATCH", { feedback: "helpful" }, assistantSalesCookie)).status, 404);
  assert.equal((await request("/api/copilot/history/" + commandId, "PATCH", { feedback: "helpful", outcome: "completed" }, alphaCookie)).status, 200);
  const commandHistory = await json(await request("/api/copilot/history", "GET", undefined, alphaCookie));
  assert.equal(commandHistory.total, 1);
  assert.equal(commandHistory.items[0].feedback, "helpful");
  assert.equal(commandHistory.items[0].outcome, "completed");
  assert.equal((await request("/api/copilot/history/" + commandId, "PATCH", { outcome: "completed" }, alphaCookie)).status, 400);
  const lowerValueLead = await json(await request("/api/leads", "POST", {
    company: "Lower Value Prospect", followup_defer_reason: "Awaiting planning", lines: [{ product_id: alphaProduct.id, qty: 1, unit_price: 50 }]
  }, alphaCookie));
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400000).toISOString().slice(0, 10);
  const monthStart = today.toISOString().slice(0, 7) + "-01";
  const tomorrow = new Date(Date.parse(today.toISOString().slice(0, 10) + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  assert.equal((await request("/api/leads/" + alphaLead.id, "PATCH", { next_followup: yesterday, expected_close_date: monthStart }, alphaCookie)).status, 200);
  const copilotDb = new Database(dbPath);
  copilotDb.prepare("UPDATE leads SET updated_at = ? WHERE id = ?").run(new Date(today.getTime() - 15 * 86400000).toISOString(), alphaLead.id);
  copilotDb.close();
  for (const insight of ["overdue", "closing_month", "high_value", "inactive"]) {
    const scoped = await json(await request("/api/leads?insight=" + insight, "GET", undefined, alphaCookie));
    assert.ok(scoped.items.some(function (lead) { return lead.id === alphaLead.id; }), insight);
    assert.ok(!scoped.items.some(function (lead) { return lead.id === betaLead.id; }), insight);
    assert.equal((await json(await request("/api/leads?insight=" + insight, "GET", undefined, assistantSalesCookie))).total, 0);
  }
  const valueRanking = await json(await request("/api/leads?insight=high_value", "GET", undefined, alphaCookie));
  assert.deepEqual(valueRanking.items.map(function (lead) { return lead.id; }), [alphaLead.id, lowerValueLead.id]);
  assert.equal((await request("/api/leads/" + lowerValueLead.id, "PATCH", {
    copilot: true, next_followup: tomorrow, expected_next_followup: null, expected_defer_reason: "stale", require_open: true
  }, alphaCookie)).status, 409);
  assert.equal((await request("/api/leads/" + lowerValueLead.id, "PATCH", {
    copilot: true, next_followup: tomorrow, expected_next_followup: null, expected_defer_reason: "Awaiting planning", require_open: true
  }, alphaCookie)).status, 200);
  assert.equal((await json(await request("/api/leads/" + lowerValueLead.id, "GET", undefined, alphaCookie))).followup_defer_reason, "");
  assert.equal((await request("/api/leads/" + alphaLead.id, "PATCH", {
    copilot: true, next_followup: tomorrow, expected_next_followup: null, expected_defer_reason: "", require_open: true
  }, alphaCookie)).status, 409);
  assert.equal((await json(await request("/api/leads/" + alphaLead.id, "GET", undefined, alphaCookie))).next_followup, yesterday);
  assert.equal((await request("/api/leads/" + alphaLead.id, "PATCH", {
    copilot: true, next_followup: monthStart, expected_next_followup: yesterday, expected_defer_reason: "", require_open: true
  }, alphaCookie)).status, 409);
  assert.equal((await request("/api/leads/" + alphaLead.id, "PATCH", {
    copilot: true, next_followup: tomorrow, expected_next_followup: yesterday, expected_defer_reason: "", require_open: true
  }, alphaCookie)).status, 200);
  const draftUrl = "/api/leads/" + alphaLead.id + "/sales-assistant";
  const draftInput = { kind: "elevator_pitch", product: "Sample service", pain_points: "manual reporting" };
  assert.equal((await request(draftUrl, "POST", draftInput)).status, 401);
  assert.equal((await request(draftUrl, "POST", draftInput, superCookie)).status, 403);
  assert.equal((await request(draftUrl, "POST", draftInput, betaCookie)).status, 403);
  assert.equal((await request(draftUrl, "POST", draftInput, assistantSalesCookie)).status, 404);
  assert.equal((await request("/api/leads/" + betaLead.id + "/sales-assistant", "POST", draftInput, alphaCookie)).status, 404);
  assert.equal((await json(await request("/api/sales-assistant/usage", "GET", undefined, assistantSalesCookie))).total, 0);
  assert.equal((await request(draftUrl, "POST", { kind: "other", product: "x", pain_points: "y" }, alphaCookie)).status, 400);
  assert.equal((await request(draftUrl, "POST", { kind: "elevator_pitch", product: "", pain_points: "y" }, alphaCookie)).status, 400);
  const pitchResponse = await request(draftUrl, "POST", draftInput, alphaCookie);
  assert.equal(pitchResponse.status, 201);
  const pitch = await json(pitchResponse);
  assert.equal(pitch.provider, "local-template");
  assert.deepEqual(pitch.outputs.map(function (item) { return item.label; }), ["30-second pitch", "60-second pitch"]);
  assert.ok(pitch.outputs[0].text.split(/\s+/).length >= 55 && pitch.outputs[0].text.split(/\s+/).length <= 85);
  assert.ok(pitch.outputs[1].text.split(/\s+/).length >= 110 && pitch.outputs[1].text.split(/\s+/).length <= 155);
  for (const kind of ["introduction_email", "followup_email", "proposal_reminder", "meeting_request", "whatsapp"]) {
    const response = await request(draftUrl, "POST", { kind: kind, product: "Sample service", pain_points: "manual reporting" }, alphaCookie);
    assert.equal(response.status, 201);
    const draft = await json(response);
    assert.ok(draft.outputs.every(function (output) { return output.text.includes("manual reporting"); }));
    if (kind === "meeting_request") assert.ok(draft.outputs.some(function (output) { return output.label === "Meeting opener"; }));
  }
  const savedLead = await json(await request("/api/leads/" + alphaLead.id, "GET", undefined, alphaCookie));
  const savedDraft = savedLead.activities.find(function (activity) { return activity.id === pitch.activity_id; });
  assert.equal(savedDraft.type, "assistant_draft");
  assert.ok(savedDraft.note.includes(pitch.outputs[0].text));
  assert.ok(savedDraft.note.includes(pitch.outputs[1].text));
  assert.equal((await json(await request("/api/sales-assistant/usage", "GET", undefined, alphaCookie))).total, 6);
  const assistantDb = new Database(dbPath);
  try {
    const before = assistantDb.prepare("SELECT COUNT(*) AS n FROM activities WHERE lead_id = ?").get(alphaLead.id).n;
    assistantDb.exec("CREATE TRIGGER test_assistant_usage_failure BEFORE INSERT ON sales_assistant_usage BEGIN SELECT RAISE(ABORT, 'test failure'); END");
    assert.equal((await request(draftUrl, "POST", draftInput, alphaCookie)).status, 500);
    assert.equal(assistantDb.prepare("SELECT COUNT(*) AS n FROM activities WHERE lead_id = ?").get(alphaLead.id).n, before);
  } finally {
    assistantDb.exec("DROP TRIGGER IF EXISTS test_assistant_usage_failure");
    assistantDb.close();
  }
  const target = await json(await request("/api/targets/" + new Date().getFullYear(), "GET", undefined, alphaCookie));
  assert.equal(target.totals.weighted_forecast, null);
  assert.ok(target.months.every(function (month) { return month.weighted_forecast === null; }));
  const savedTarget = await json(await request("/api/targets/" + new Date().getFullYear(), "PUT", { amount: 100 }, alphaCookie));
  assert.equal(savedTarget.totals.weighted_forecast, null);
  assert.equal(savedTarget.company_target, 100);
  assert.equal((await request("/api/leads", "GET", undefined, alphaCookie)).status, 200);

  const catalog = await json(await request("/api/superadmin/features", "GET", undefined, superCookie));
  const tenants = await json(await request("/api/superadmin/tenants", "GET", undefined, superCookie));
  assert.equal(catalog.find(function (item) { return item.code === "FORECASTING"; }).enabled_tenants, tenants.length - 1);
  assert.equal(catalog.find(function (item) { return item.code === "FORECASTING"; }).disabled_tenants, 1);
  assert.equal(catalog.find(function (item) { return item.code === "AI_COPILOT"; }).enabled_tenants, 1);
  assert.deepEqual(await json(await request(url, "PATCH", changes, superCookie)), { updated: 0 });
  assert.equal((await json(await request(url, "GET", undefined, superCookie))).history.total, 3);
  const events = await json(await request("/api/superadmin/activity?workspace_id=" + alpha.tenant.id + "&event_type=FEATURE_ENABLED", "GET", undefined, superCookie));
  assert.equal(events.total, 1);
  assert.equal(events.items[0].feature_code, "AI_COPILOT");
  assert.deepEqual(JSON.parse(events.items[0].metadata_json), { feature_code: "AI_COPILOT", previous_override: "default", new_override: "enabled", status: "success" });
  const historyPage = await json(await request(url + "?history_page=2&history_page_size=2", "GET", undefined, superCookie));
  assert.equal(historyPage.history.total, 3);
  assert.equal(historyPage.history.items.length, 1);
  assert.equal(historyPage.history.items[0].feature_code, "AI_COPILOT");

  assert.deepEqual(await json(await request(url, "PATCH", { features: [
    { code: "AI_COPILOT", enabled: null }, { code: "FORECASTING", enabled: null }
  ] }, superCookie)), { updated: 2 });
  assert.equal((await request("/api/copilot/history", "GET", undefined, alphaCookie)).status, 403);
  assert.equal((await request("/api/leads/" + alphaLead.id, "PATCH", {
    copilot: true, next_followup: tomorrow, expected_next_followup: tomorrow, expected_defer_reason: "", require_open: true
  }, alphaCookie)).status, 403);
  const reset = await json(await request(url, "GET", undefined, superCookie));
  assert.equal(reset.features.find(function (item) { return item.code === "AI_COPILOT"; }).enabled, false);
  assert.equal((await request(draftUrl, "POST", draftInput, alphaCookie)).status, 403);
  assert.equal((await request("/api/sales-assistant/usage", "GET", undefined, alphaCookie)).status, 403);
  assert.equal(reset.features.find(function (item) { return item.code === "FORECASTING"; }).source, "default");
  const resetAudit = reset.history.items.find(function (item) { return item.feature_code === "AI_COPILOT"; });
  assert.equal(resetAudit.action, "feature_disabled");
  assert.equal(resetAudit.previous_override, 1);
  assert.equal(resetAudit.new_override, null);
  assert.equal(resetAudit.previous_enabled, 1);
  assert.equal(resetAudit.new_enabled, 0);
  const resetEvents = await json(await request("/api/superadmin/activity?workspace_id=" + alpha.tenant.id + "&event_type=FEATURE_DISABLED", "GET", undefined, superCookie));
  const resetEvent = resetEvents.items.find(function (item) { return item.feature_code === "AI_COPILOT"; });
  assert.equal(JSON.parse(resetEvent.metadata_json).new_override, "default");
  assert.equal((await request("/api/forecast?period=month", "GET", undefined, alphaCookie)).status, 200);
  assert.equal((await json(await request("/api/me", "GET", undefined, alphaCookie))).config.features.FORECASTING, true);

  const direct = new Database(dbPath);
  try {
    direct.pragma("foreign_keys = ON");
    const featureId = direct.prepare("SELECT id FROM feature_flags WHERE code = 'WHATSAPP'").get().id;
    const actorId = direct.prepare("SELECT id FROM users WHERE role = 'superadmin'").get().id;
    const insertOverride = direct.prepare("INSERT INTO tenant_features (workspace_id, feature_flag_id, enabled, enabled_by, enabled_at) VALUES (?, ?, ?, ?, ?)");
    assert.throws(function () { insertOverride.run(alpha.tenant.id, featureId, 1, actorId, new Date().toISOString()); }, /UNIQUE constraint/);
    assert.throws(function () { insertOverride.run(999999, featureId, 1, actorId, new Date().toISOString()); }, /FOREIGN KEY constraint/);
    assert.throws(function () { insertOverride.run(beta.tenant.id, featureId, 2, actorId, new Date().toISOString()); }, /CHECK constraint/);
    const auditBefore = direct.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count;
    const activityBefore = direct.prepare("SELECT COUNT(*) AS count FROM platform_activity").get().count;
    const batch = { features: [{ code: "AI_COPILOT", enabled: true }, { code: "WHATSAPP", enabled: true }] };
    direct.exec("CREATE TRIGGER test_feature_audit_failure BEFORE INSERT ON platform_audit_log WHEN NEW.feature_code = 'WHATSAPP' BEGIN SELECT RAISE(ABORT, 'test feature audit failure'); END");
    assert.equal((await request(url, "PATCH", batch, superCookie)).status, 500);
    direct.exec("DROP TRIGGER test_feature_audit_failure");
    direct.exec("CREATE TRIGGER test_feature_activity_failure BEFORE INSERT ON platform_activity WHEN NEW.metadata_json LIKE '%WHATSAPP%' BEGIN SELECT RAISE(ABORT, 'test feature activity failure'); END");
    assert.equal((await request(url, "PATCH", batch, superCookie)).status, 500);
    direct.exec("DROP TRIGGER test_feature_activity_failure");
    assert.equal(direct.prepare("SELECT COUNT(*) AS count FROM platform_audit_log").get().count, auditBefore);
    assert.equal(direct.prepare("SELECT COUNT(*) AS count FROM platform_activity").get().count, activityBefore);
    const afterFailure = await json(await request(url, "GET", undefined, superCookie));
    assert.equal(afterFailure.features.find(function (item) { return item.code === "AI_COPILOT"; }).source, "default");
    assert.equal(afterFailure.features.find(function (item) { return item.code === "WHATSAPP"; }).override_enabled, false);
  } finally {
    direct.exec("DROP TRIGGER IF EXISTS test_feature_audit_failure; DROP TRIGGER IF EXISTS test_feature_activity_failure");
    direct.close();
  }
});

test("upgrades existing users with tenant triggers and superadmin identity intact", async function () {
  const upgradePath = path.join(tempDir, "viewer-upgrade.db");
  const source = new Database(dbPath, { readonly: true });
  await source.backup(upgradePath);
  source.close();
  const old = new Database(upgradePath);
  old.pragma("foreign_keys = OFF");
  const original = old.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().sql;
  const legacySql = original.replace(/^CREATE TABLE (?:IF NOT EXISTS )?["`]?users["`]?/i, "CREATE TABLE users_old")
    .replace(/'sales'\s*,\s*'viewer'/, "'sales'");
  assert.notEqual(legacySql, original);
  const triggers = old.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL").all();
  old.transaction(function () {
    triggers.forEach(function (trigger) { old.exec('DROP TRIGGER "' + trigger.name.replace(/"/g, '""') + '"'); });
    old.exec(legacySql);
    old.exec("INSERT INTO users_old SELECT * FROM users; DROP TABLE users; ALTER TABLE users_old RENAME TO users");
    triggers.forEach(function (trigger) { old.exec(trigger.sql); });
  })();
  old.close();
  const port = await unusedPort();
  const origin = "http://127.0.0.1:" + port;
  const processForUpgrade = spawn(process.execPath, ["server.js"], {
    cwd: root, stdio: "ignore",
    env: Object.assign({}, process.env, {
      PORT: String(port), DB_PATH: upgradePath, NODE_ENV: "test", COOKIE_SECURE: "false",
      ADMIN_EMAIL: "admin@example.test", ADMIN_PASSWORD: "integration-test-password-2026",
      SUPERADMIN_EMAIL: "superadmin@example.test", SUPERADMIN_PASSWORD: "integration-superadmin-password-2026"
    })
  });
  try {
    await waitReady(processForUpgrade, origin);
    const migrated = new Database(upgradePath, { readonly: true });
    try {
      assert.equal(migrated.prepare("SELECT tenant_id FROM users WHERE role = 'superadmin'").get().tenant_id, null);
      assert.deepEqual(migrated.pragma("foreign_key_check"), []);
      assert.ok(migrated.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'tenant_leads_boundary_insert'").get());
      assert.ok(migrated.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'platform_audit_no_update'").get());
    } finally { migrated.close(); }
  } finally {
    if (processForUpgrade.exitCode === null && processForUpgrade.signalCode === null) {
      processForUpgrade.kill();
      await once(processForUpgrade, "exit");
    }
  }
});

test("keeps company profiles and product benefits tenant-scoped", async function () {
  const request = function (url, method, body, cookie) {
    const headers = { "X-Requested-With": "fetch", "X-Forwarded-For": "203.0.113.201" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    return fetch(baseUrl + url, { method: method || "GET", headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body) });
  };
  const superLogin = await request("/api/login", "POST", {
    email: "superadmin@example.test", password: "integration-superadmin-password-2026"
  });
  const superCookie = superLogin.headers.get("set-cookie").split(";")[0];
  const created = await json(await request("/api/superadmin/tenants", "POST", {
    name: "Profile Workspace", slug: "profile-workspace",
    admin_name: "Profile Admin", admin_email: "profile-admin@example.test"
  }, superCookie));
  const login = await request("/api/login", "POST", {
    email: created.admin_email, password: created.temporary_password
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/password", "POST", {
    current: created.temporary_password, next: "profile-admin-password-2026"
  }, cookie)).status, 200);
  assert.equal((await json(await request("/api/onboarding", "GET", undefined, cookie))).status, "started");
  assert.equal((await request("/api/onboarding", "PATCH", {}, cookie)).status, 200);
  assert.equal((await request("/api/onboarding/complete", "POST", {}, cookie)).status, 409);
  const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=";
  const saved = await request("/api/company", "PATCH", {
    name: "Profile Company", website: "https://example.test", industry: "Software",
    country: "UAE", timezone: "Asia/Dubai", currency: "AED", logo: logo
  }, cookie);
  assert.equal(saved.status, 200);
  assert.equal((await json(saved)).has_logo, true);
  assert.equal((await json(await request("/api/me", "GET", undefined, cookie))).config.currency, "AED ");
  const image = await request("/api/company/logo", "GET", undefined, cookie);
  assert.equal(image.status, 200);
  assert.match(image.headers.get("content-type"), /^image\/png/);
  assert.equal((await request("/api/company", "PATCH", { currency: "AEDBAD" }, cookie)).status, 400);
  assert.equal((await request("/api/company", "PATCH", { timezone: "Not/AZone" }, cookie)).status, 400);
  assert.equal((await request("/api/company", "PATCH", { website: "http://example.test" }, cookie)).status, 400);
  assert.equal((await request("/api/company", "PATCH", { logo: "data:image/png;base64,AAAA" }, cookie)).status, 400);

  const product = await request("/api/products", "POST", {
    code: "PROFILE-PRODUCT", name: "Profile Product", benefits: "Faster setup"
  }, cookie);
  assert.equal(product.status, 201);
  const savedProduct = await json(product);
  assert.equal(savedProduct.benefits, "Faster setup");
  assert.equal((await json(await request("/api/products", "GET", undefined, cookie)))[0].benefits, "Faster setup");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Products");
  sheet.addRow(["Code", "Name", "Category", "Unit", "Price", "Benefits"]);
  sheet.addRow(["IMPORTED-1", "Imported", "Software", "unit", 12, "Saves time"]);
  sheet.addRow(["PROFILE-PRODUCT", "Duplicate", "", "", 10, ""]);
  sheet.addRow(["BAD-PRICE", "Invalid", "", "", -1, ""]);
  sheet.addRow([{ formula: "\"FORMULA\"" }, "Formula", "", "", 10, ""]);
  const upload = await fetch(baseUrl + "/api/products/import.xlsx", {
    method: "POST", headers: { "X-Requested-With": "fetch", "X-Forwarded-For": "203.0.113.201", Cookie: cookie,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    body: Buffer.from(await workbook.xlsx.writeBuffer())
  });
  assert.equal(upload.status, 200);
  const imported = await json(upload);
  assert.equal(imported.created, 1);
  assert.equal(imported.skipped, 3);
  assert.equal(imported.errors.length, 3);
  assert.equal((await json(await request("/api/products", "GET", undefined, cookie))).find(function (item) {
    return item.code === "IMPORTED-1";
  }).benefits, "Saves time");
  const inviteBody = { name: "Read Only", email: "profile-viewer@example.test", role: "viewer" };
  const firstInvite = await request("/api/invitations", "POST", inviteBody, cookie);
  assert.equal(firstInvite.status, 201);
  const firstToken = new URL((await json(firstInvite)).link).hash.slice("#invite=".length);
  const secondInvite = await request("/api/invitations", "POST", inviteBody, cookie);
  assert.equal(secondInvite.status, 201);
  const invitation = await json(secondInvite);
  assert.equal(invitation.email_delivery, "not_configured");
  const token = new URL(invitation.link).hash.slice("#invite=".length);
  assert.notEqual(firstToken, token);
  assert.equal((await request("/api/invitations/accept", "POST", { token: firstToken, password: "viewer-password-2026" })).status, 400);
  assert.equal((await request("/api/invitations/accept", "POST", { token: token, password: "short" })).status, 400);
  assert.equal((await request("/api/invitations/accept", "POST", { token: token, password: "viewer-password-2026" })).status, 200);
  assert.equal((await request("/api/invitations/accept", "POST", { token: token, password: "viewer-password-2026" })).status, 400);
  const viewer = (await json(await request("/api/users", "GET", undefined, cookie))).find(function (user) {
    return user.email === inviteBody.email;
  });
  assert.equal(viewer.role, "viewer");
  const invitationDb = new Database(dbPath, { readonly: true });
  try {
    const stored = invitationDb.prepare("SELECT token_hash FROM user_invitations WHERE email = ? AND accepted_at IS NOT NULL").get(inviteBody.email);
    assert.equal(stored.token_hash, crypto.createHash("sha256").update(token).digest("hex"));
    assert.notEqual(stored.token_hash, token);
  } finally { invitationDb.close(); }
  const leadBody = { company: "Profile Prospect", followup_defer_reason: "Awaiting planning", lines: [{ product_id: savedProduct.id, qty: 1, unit_price: 0 }] };
  assert.equal((await request("/api/leads", "POST", Object.assign({}, leadBody, { owner_id: viewer.id }), cookie)).status, 400);
  assert.equal((await request("/api/leads", "POST", leadBody, cookie)).status, 201);
  const viewerLogin = await request("/api/login", "POST", {
    email: "profile-viewer@example.test", password: "viewer-password-2026"
  });
  const viewerCookie = viewerLogin.headers.get("set-cookie").split(";")[0];
  const visible = await json(await request("/api/leads", "GET", undefined, viewerCookie));
  assert.equal(visible.items.length, 1);
  assert.equal(visible.items[0].company, "Profile Prospect");
  const viewerCommentUrl = "/api/leads/" + visible.items[0].id + "/collaboration/comments";
  assert.equal((await request(viewerCommentUrl, "POST", { kind: "comment", body: "Viewer mention", mentions: [viewer.id] }, cookie)).status, 201);
  assert.equal((await request(viewerCommentUrl, "POST", { kind: "comment", body: "Not allowed", mentions: [] }, viewerCookie)).status, 403);
  assert.equal((await json(await request("/api/collaboration/comments?q=Viewer%20mention", "GET", undefined, viewerCookie))).total, 1);
  const viewerAlert = (await json(await request("/api/collaboration/notifications", "GET", undefined, viewerCookie))).items[0];
  assert.equal(viewerAlert.kind, "mention");
  assert.equal((await request("/api/collaboration/notifications/" + viewerAlert.id + "/read", "PATCH", {}, viewerCookie)).status, 200);
  assert.equal((await request("/api/products", "POST", { code: "NOT-ALLOWED", name: "No" }, viewerCookie)).status, 403);
  assert.equal((await request("/api/company", "PATCH", { country: "Changed" }, viewerCookie)).status, 403);
  assert.equal((await request("/api/superadmin/tenants", "GET", undefined, viewerCookie)).status, 403);
  assert.equal((await request("/api/logout", "POST", {}, viewerCookie)).status, 200);
  const managerResponse = await request("/api/users", "POST", {
    name: "Registry Manager", email: "profile-manager@example.test", password: "manager-password-2026", role: "manager"
  }, cookie);
  assert.equal(managerResponse.status, 201);
  const manager = await json(managerResponse);
  const prospects = new ExcelJS.Workbook();
  const prospectSheet = prospects.addWorksheet("Customers");
  prospectSheet.addRow(["Customer ID", "Company", "Contact", "Email", "Phone", "Record Type", "Country", "Region", "City", "Postal Code", "Notes", "Active"]);
  prospectSheet.addRow(["", "Registry Prospect", "", "", "", "Suspect", "", "", "", "", "", "Yes"]);
  const prospectUpload = await fetch(baseUrl + "/api/customer-records/import.xlsx?manager_id=" + manager.id, {
    method: "POST", headers: { "X-Requested-With": "fetch", "X-Forwarded-For": "203.0.113.201", Cookie: cookie,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    body: Buffer.from(await prospects.xlsx.writeBuffer())
  });
  assert.equal(prospectUpload.status, 200);
  assert.equal((await json(prospectUpload)).created, 1);
  const csv = Buffer.from("Business Name,Email Address,Telephone\nRegistry Prospect,other@example.test,123\nCSV First,first@example.test,456\nCSV First,other@example.test,789\n,invalid@example.test,\nFresh Prospect,fresh@example.test,012345\n");
  const mapping = encodeURIComponent(JSON.stringify({ company: "Business Name", email: "Email Address", phone: "Telephone" }));
  async function guided(action, extra) {
    return fetch(baseUrl + "/api/customer-records/guided-import?action=" + action + "&manager_id=" + manager.id, {
      method: "POST", headers: Object.assign({ "X-Requested-With": "fetch", "X-Forwarded-For": "203.0.113.201", Cookie: cookie,
        "Content-Type": "text/csv", "X-Import-Mapping": mapping }, extra || {}), body: csv
    });
  }
  const columns = await guided("columns");
  assert.equal(columns.status, 200);
  assert.deepEqual((await json(columns)).headers, ["Business Name", "Email Address", "Telephone"]);
  const previewResponse = await guided("preview");
  assert.equal(previewResponse.status, 200);
  const preview = await json(previewResponse);
  assert.deepEqual(preview.rows.map(function (row) { return row.status; }), ["duplicate", "ready", "duplicate", "error", "ready"]);
  assert.equal(preview.rows[4].record.phone, "012345");
  prospectSheet.addRow(["", "CSV First", "", "first@example.test", "", "Suspect", "", "", "", "", "", "Yes"]);
  const changedRegistry = await fetch(baseUrl + "/api/customer-records/import.xlsx?manager_id=" + manager.id, {
    method: "POST", headers: { "X-Requested-With": "fetch", "X-Forwarded-For": "203.0.113.201", Cookie: cookie,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    body: Buffer.from(await prospects.xlsx.writeBuffer())
  });
  assert.equal(changedRegistry.status, 200);
  assert.equal((await guided("commit", { "X-Import-Preview": preview.fingerprint })).status, 409);
  const refreshed = await json(await guided("preview"));
  const committed = await guided("commit", { "X-Import-Preview": refreshed.fingerprint });
  assert.equal(committed.status, 200);
  assert.deepEqual(await json(committed), { created: 1, duplicates: 3, errors: 1 });
  assert.equal((await guided("commit", { "X-Import-Preview": refreshed.fingerprint })).status, 409);
  const excelColumns = await fetch(baseUrl + "/api/customer-records/guided-import?action=columns&manager_id=" + manager.id, {
    method: "POST", headers: { "X-Requested-With": "fetch", "X-Forwarded-For": "203.0.113.201", Cookie: cookie,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    body: Buffer.from(await prospects.xlsx.writeBuffer())
  });
  assert.equal(excelColumns.status, 200);
  assert.ok((await json(excelColumns)).headers.includes("Company"));
  assert.equal((await request("/api/territories", "POST", { name: "Profile Territory", country: "UAE" }, cookie)).status, 201);
  assert.equal((await request("/api/targets/" + new Date().getUTCFullYear(), "PUT", { amount: 10000 }, cookie)).status, 200);
  assert.equal((await request("/api/onboarding", "PATCH", { pipeline_confirmed: true }, cookie)).status, 200);
  const completion = await request("/api/onboarding/complete", "POST", {}, cookie);
  assert.equal(completion.status, 200);
  const completed = await json(completion);
  assert.equal(completed.status, "completed");
  assert.equal(completed.progress_percent, 100);
  assert.equal(completed.report.setup_score, 100);
  assert.equal((await json(await request("/api/onboarding", "GET", undefined, cookie))).report.completed_at, completed.report.completed_at);

  const defaultLogin = await request("/api/login", "POST", {
    email: "admin@example.test", password: "integration-test-password-2026"
  });
  const defaultCookie = defaultLogin.headers.get("set-cookie").split(";")[0];
  assert.notEqual((await json(await request("/api/company", "GET", undefined, defaultCookie))).name, "Profile Company");
  assert.equal((await request("/api/company/logo", "GET", undefined, defaultCookie)).status, 404);
  assert.equal((await request("/api/company", "GET", undefined, superCookie)).status, 403);
  assert.equal((await request("/api/company", "PATCH", { logo: null }, cookie)).status, 200);
  assert.equal((await request("/api/company/logo", "GET", undefined, cookie)).status, 404);
});

test("public subscription requests require Superadmin review and provision the requested plan once", async function () {
  const publicPlans = await requestWithHost(baseUrl, "/api/public/plans", "www.leadox.cloud");
  assert.equal(publicPlans.status, 200);
  const plans = JSON.parse(publicPlans.body);
  assert.ok(plans.some(function (plan) { return plan.code === "STARTER"; }));
  const body = { company: "Request Example", contact_name: "Customer Admin", email: "request@example.test", plan: "STARTER" };
  assert.equal((await request("/api/subscription-requests", "POST", Object.assign({}, body, { email: "invalid" }))).status, 400);
  assert.equal((await requestWithHost(baseUrl, "/api/subscription-requests", "www.leadox.cloud", "POST", body)).status, 201);
  assert.equal((await request("/api/subscription-requests", "POST", body)).status, 409);
  assert.equal((await request("/api/superadmin/subscription-requests")).status, 401);
  async function login(email, password) {
    return fetch(baseUrl + "/api/login", { method: "POST", headers: { "Content-Type": "application/json",
      "X-Requested-With": "fetch", "X-Forwarded-For": "192.0.2.177" }, body: JSON.stringify({ email: email, password: password }) });
  }
  const adminLogin = await login("admin@example.test", "integration-test-password-2026");
  const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/superadmin/subscription-requests", "GET", undefined, adminCookie)).status, 403);
  const superLogin = await login("superadmin@example.test", "integration-superadmin-password-2026");
  const superCookie = superLogin.headers.get("set-cookie").split(";")[0];
  const queue = await json(await request("/api/superadmin/subscription-requests?page=1", "GET", undefined, superCookie));
  const entry = queue.items.find(function (item) { return item.email === body.email; });
  assert.equal(entry.plan_code, "STARTER");
  const workspace = { name: body.company, slug: "request-example", admin_name: body.contact_name,
    admin_email: body.email, subscription_request_id: entry.id };
  assert.equal((await request("/api/superadmin/tenants", "POST", Object.assign({}, workspace, { admin_email: "other@example.test" }), superCookie)).status, 400);
  const approved = await request("/api/superadmin/tenants", "POST", workspace, superCookie);
  assert.equal(approved.status, 201);
  const tenant = await json(approved);
  const subscriptions = await json(await request("/api/superadmin/subscriptions?page=1&page_size=100", "GET", undefined, superCookie));
  assert.equal(subscriptions.items.find(function (item) { return item.workspace_id === tenant.tenant.id; }).plan_code, "STARTER");
  assert.equal((await request("/api/superadmin/tenants", "POST", Object.assign({}, workspace, { slug: "request-again" }), superCookie)).status, 409);
  const after = await json(await request("/api/superadmin/subscription-requests?page=1", "GET", undefined, superCookie));
  assert.ok(!after.items.some(function (item) { return item.id === entry.id; }));
  const second = Object.assign({}, body, { email: "decline@example.test" });
  assert.equal((await request("/api/subscription-requests", "POST", second)).status, 201);
  const nextQueue = await json(await request("/api/superadmin/subscription-requests?page=1", "GET", undefined, superCookie));
  const declined = nextQueue.items.find(function (item) { return item.email === second.email; });
  assert.equal((await request("/api/superadmin/subscription-requests/" + declined.id, "PATCH", { status: "declined" }, superCookie)).status, 200);
  assert.equal((await request("/api/superadmin/subscription-requests/" + declined.id, "PATCH", { status: "declined" }, superCookie)).status, 409);
  assert.equal((await request("/api/subscription-requests", "POST", second)).status, 201);
});
