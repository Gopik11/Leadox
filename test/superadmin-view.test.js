"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

class Element {
  constructor(tag, text) {
    this.nodeType = 1;
    this.tag = tag;
    this.children = [];
    this.events = {};
    this.attributes = {};
    this.text = text || "";
    this.className = "";
  }
  appendChild(child) { this.children.push(child); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.events[name] = callback; }
  replaceChildren(...children) { this.children = children; }
  get textContent() { return this.text + this.children.map(function (child) { return child.textContent; }).join(""); }
  set textContent(value) { this.text = String(value); this.children = []; }
}

function findAll(element, predicate) {
  return (predicate(element) ? [element] : []).concat(
    ...element.children.map(function (child) { return findAll(child, predicate); })
  );
}

test("mobile navigation follows role permissions and updates reminder counts", function () {
  const root = new Element("root");
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.notifications = { unread_count: 2 };
  context.S.view = "account";
  context.render();
  let mobile = findAll(root, function (node) { return node.attributes["aria-label"] === "Mobile navigation"; })[0];
  assert.deepEqual(mobile.children.map(function (node) { return node.textContent; }), ["My Day", "Leads", "Tasks", "Calendar", "More"]);
  let alerts = findAll(root, function (node) { return node.attributes["aria-label"] === "Reminders: 2 unread"; })[0];
  assert.equal(alerts.textContent, "Alerts (2)");
  context.S.notifications = { unread_count: 0 };
  context.updateNotificationsBadge();
  assert.equal(alerts.textContent, "Alerts");
  mobile.children[4].events.click();
  assert.ok(findAll(root, function (node) { return node.attributes["aria-label"] === "More navigation"; }).length);

  context.S.me = { id: 3, name: "Viewer", role: "viewer" };
  context.S.mobileMore = false;
  context.render();
  mobile = findAll(root, function (node) { return node.attributes["aria-label"] === "Mobile navigation"; })[0];
  assert.deepEqual(mobile.children.map(function (node) { return node.textContent; }), ["Dashboard", "Leads", "Follow-ups", "More"]);
  assert.equal(findAll(root, function (node) { return node.textContent === "Alerts"; }).length, 0);
});

test("workspace density persists per user and sidebar preserves role navigation", function () {
  const root = new Element("root"), stored = {};
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    localStorage: { getItem: function (key) { return stored[key] || null; },
      setItem: function (key, value) { stored[key] = value; } },
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, tenant_id: 1, name: "Sales", role: "sales" };
  context.S.view = "account";
  context.render();
  let shell = root.children[0];
  assert.match(shell.className, /density-compact/);
  const nav = findAll(root, function (node) { return node.attributes["aria-label"] === "Main navigation"; })[0];
  assert.ok(nav.textContent.includes("Leads"));
  assert.ok(!nav.textContent.includes("Users"));
  const toggle = findAll(root, function (node) { return node.attributes["aria-controls"] === "workspace-navigation"; })[0];
  toggle.events.click();
  assert.equal(toggle.attributes["aria-expanded"], "false");
  assert.match(findAll(root, function (node) { return node.attributes["aria-label"] === "Workspace navigation"; })[0].className, /collapsed/);
  const density = findAll(root, function (node) { return node.attributes["aria-label"] === "Display density"; })[0];
  density.events.change({ target: { value: "ultra" } });
  assert.equal(root.children[0], shell);
  assert.match(shell.className, /density-ultra/);
  assert.equal(stored["leadox.display-density.1.2"], "ultra");
  context.render();
  shell = root.children[0];
  assert.match(shell.className, /density-ultra/);
  context.S.me = { id: 3, tenant_id: 1, name: "Viewer", role: "viewer" };
  context.render();
  assert.match(root.children[0].className, /density-compact/);
  const viewerNav = findAll(root, function (node) { return node.attributes["aria-label"] === "Main navigation"; })[0];
  assert.ok(!viewerNav.textContent.includes("New lead"));
  assert.ok(!viewerNav.textContent.includes("Reminders"));
});

test("density storage failures are reported without disrupting the current view", function () {
  const root = new Element("root");
  const context = vm.createContext({
    URLSearchParams: URLSearchParams, console: { warn: function () {} },
    localStorage: { getItem: function () { throw new Error("blocked"); }, setItem: function () { throw new Error("blocked"); } },
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, tenant_id: 1, name: "Sales", role: "sales" };
  context.S.view = "account";
  context.render();
  const shell = root.children[0];
  assert.ok(shell.textContent.includes("Display preference is unavailable in this browser."));
  const density = findAll(root, function (node) { return node.attributes["aria-label"] === "Display density"; })[0];
  density.events.change({ target: { value: "comfortable" } });
  assert.equal(root.children[0], shell);
  assert.match(shell.className, /density-comfortable/);
  assert.ok(shell.textContent.includes("Display preference could not be saved in this browser."));
});

test("command search uses scoped sources, reports partial failure and hides forbidden shortcuts", async function () {
  const root = new Element("root"), body = new Element("body"), requests = [];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { body: body, getElementById: function () { return root; },
      createElement: function (tag) {
        const node = new Element(tag);
        node.focus = function () {};
        node.showModal = function () {};
        node.remove = function () {};
        node.close = function () { if (node.events.close) node.events.close(); };
        return node;
      }, createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url) {
      requests.push(url);
      if (url.startsWith("/api/customer-records?")) return { ok: false, status: 500, json: async function () { return { error: "Customer search unavailable" }; } };
      return { ok: true, status: 200, json: async function () { return { total: 1, items: [{ id: 7, company: "Example" }] }; } };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, tenant_id: 1, name: "Viewer", role: "viewer" };
  context.S.config = { currency: "$", features: { COLLABORATION: false } };
  context.S.products = [{ active: 1, code: "EX", name: "Example product" }];
  context.openCommandBar();
  const dialog = body.children[0];
  assert.ok(!dialog.textContent.includes("New lead"));
  assert.ok(!dialog.textContent.includes("Collaboration"));
  const input = findAll(dialog, function (node) { return node.attributes["aria-label"] === "Search leads, customers and products"; })[0];
  input.value = "Example";
  await findAll(dialog, function (node) { return node.tag === "form"; })[0].events.submit({ preventDefault: function () {} });
  assert.ok(requests.some(function (url) { return url.startsWith("/api/leads?") && url.includes("q=Example"); }));
  assert.match(dialog.textContent, /Example product/);
  assert.match(dialog.textContent, /Search failed: Customer search unavailable/);
  input.events.input();
  assert.ok(!dialog.textContent.includes("Example product"));
});

test("command search ignores results for an edited query", async function () {
  const root = new Element("root"), body = new Element("body"), pending = [];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { body: body, getElementById: function () { return root; },
      createElement: function (tag) {
        const node = new Element(tag);
        node.focus = function () {}; node.showModal = function () {}; node.remove = function () {};
        node.close = function () { if (node.events.close) node.events.close(); };
        return node;
      }, createTextNode: function (text) { return new Element("#text", text); } },
    fetch: function () { return new Promise(function (resolve) { pending.push(resolve); }); }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: {} };
  context.openCommandBar();
  const dialog = body.children[0];
  const input = findAll(dialog, function (node) { return node.attributes["aria-label"] === "Search leads, customers and products"; })[0];
  input.value = "Old query";
  const search = findAll(dialog, function (node) { return node.tag === "form"; })[0].events.submit({ preventDefault: function () {} });
  input.value = "New query"; input.events.input();
  pending.forEach(function (resolve) { resolve({ ok: true, status: 200, json: async function () {
    return { total: 1, items: [{ id: 7, company: "Old result" }] };
  } }); });
  await search;
  assert.ok(!dialog.textContent.includes("Old result"));
  dialog.events.keydown({ key: "Escape", preventDefault: function () {} });
  assert.equal(context.commandDialog, null);
});

test("My Day command summary uses capped changes and reports unavailable sources", async function () {
  const root = new Element("root");
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url) {
      if (url.endsWith("/actions")) return { ok: false, status: 500, json: async function () { return { error: "Unavailable" }; } };
      return { ok: true, status: 200, json: async function () { return { since: "2026-03-01T00:00:00Z", limit: 50, items: [
        { type: "mention", actor: "Manager", company: "Example", lead_id: 7, created_at: "2026-03-02T10:00:00Z" },
        { type: "customer_update", actor: "Sales", company: "Example", customer_record_id: 3, created_at: "2026-03-02T09:00:00Z" }
      ] }; } };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.myDay = { today: "2026-03-02", tasks: [], high_value: [], upcoming: [] };
  await context.loadCollaborationAttention();
  const changes = findAll(root, function (node) { return node.attributes["aria-label"] === "Since last login"; })[0];
  assert.match(changes.textContent, /counts in the latest 50 changes/);
  assert.match(changes.textContent, /Mentions 1/);
  assert.match(changes.textContent, /Customer updates 1/);
  assert.match(changes.textContent, /Approvals could not be loaded: Unavailable/);
  assert.match(root.textContent, /Customer updates 1/);
  context.S.threads.changes = { since: null, items: [], limit: 50 };
  context.render();
  assert.match(root.textContent, /No previous login baseline is available yet/);
});

test("responsive table labels cells and does not activate a row for nested controls", function () {
  const root = new Element("root");
  const context = vm.createContext({
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } }
  });

  test("pipeline health cell shows the deterministic recommended next action", function () {
    const root = new Element("root");
    const context = vm.createContext({
      URLSearchParams: URLSearchParams,
      document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
        createTextNode: function (text) { return new Element("#text", text); } }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
    context.S.me = { id: 2, name: "Sales", role: "sales" };
    context.S.config = { currency: "$", territory_management_enabled: false, features: {} };
    context.S.view = "leads";
    context.S.filters = { stage: "", product: "", owner: "", q: "" };
    context.S.leads = [{ id: 7, company: "Example", contact: "", lines: [], stage: "New", owner_name: "Sales",
      value: 100, expected_close_date: null, next_followup: null, opportunity_health: { score: 100, status: "Healthy",
        factors: [], recommended_next_action: "Set the expected close date." } }];
    context.S.leadsPage = 1;
    context.S.leadsTotal = 1;
    context.S.leadsPageSize = 25;
    context.S.products = [];
    context.render();
    assert.match(root.textContent, /100 · Healthy/);
    assert.match(root.textContent, /Set the expected close date/);
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  let opened = 0;
  const table = context.table(["Company", ""], [["Example", new Element("button", "Edit")]], [], function () { opened++; });
  const row = findAll(table, function (node) { return node.tag === "tr" && node.className === "click"; })[0];
  const cells = findAll(row, function (node) { return node.tag === "td"; });
  assert.equal(cells[0].attributes["data-label"], "Company");
  assert.equal(cells[1].attributes["data-label"], "Actions");
  row.events.click({ target: { closest: function () { return {}; } } });
  row.events.keydown({ target: {}, key: "Enter", preventDefault: function () {} });
  assert.equal(opened, 0);
  row.events.click({ target: { closest: function () { return null; } } });
  row.events.keydown({ target: row, key: "Enter", preventDefault: function () {} });
  assert.equal(opened, 2);
});

test("onboarding displays readiness and does not allow premature completion", async function () {
  const root = new Element("root");
  const requests = [];
  const summary = { workspace_name: "Example", plan: "Professional", status: "started", progress_percent: 14, setup_score: 14,
    steps: [{ key: "company", label: "Company profile", complete: false }] };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push([url, options.method]);
      return { ok: true, status: 200, json: async function () { return Object.assign({}, summary, { status: "in_progress" }); } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Admin", role: "admin" };
  context.S.view = "onboarding";
  context.S.onboarding = summary;
  context.render();
  assert.match(root.textContent, /Workspace: Example/);
  assert.match(root.textContent, /Progress: 14%/);
  const next = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Next"; })[0];
  await next.events.click();
  assert.match(root.textContent, /Step 2 of 7: Company profile/);
  assert.deepEqual(requests[0], ["/api/onboarding", "PATCH"]);
  context.S.onboardingStep = 6;
  context.render();
  const finish = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Complete onboarding"; })[0];
  assert.ok(Object.hasOwn(finish.attributes, "disabled"));
});

test("invitation acceptance clears the token and shows sign-in guidance", async function () {
  const root = new Element("root");
  const requests = [];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push({ url: url, body: JSON.parse(options.body) });
      return { ok: true, status: 200, json: async function () { return { ok: true }; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.inviteToken = "a".repeat(64);
  context.render();
  const inputs = findAll(root, function (node) { return node.tag === "input"; });
  inputs[0].value = "secure-test-password";
  inputs[1].value = "secure-test-password";
  await findAll(root, function (node) { return node.tag === "form"; })[0].events.submit({ preventDefault: function () {} });
  assert.equal(requests[0].url, "/api/invitations/accept");
  assert.equal(context.S.inviteToken, null);
  assert.match(root.textContent, /Invitation accepted/);
});

test("Superadmin prepares and approves a subscription request", async function () {
  const root = new Element("root");
  let created;
  const request = { id: 8, company: "Example Co", contact_name: "Customer", email: "customer@example.test",
    plan_name: "Starter", created_at: "2026-01-01" };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      let payload;
      if (url === "/api/superadmin/tenants" && options.method === "POST") {
        created = JSON.parse(options.body); payload = { admin_email: created.admin_email, temporary_password: "temporary" };
      } else if (url.startsWith("/api/superadmin/subscription-requests")) payload = { items: [], total: 0, page: 1, pages: 0 };
      else if (url === "/api/superadmin/tenants" || url === "/api/superadmin/features" || url === "/api/superadmin/plans") payload = [];
      else if (url.startsWith("/api/superadmin/activity")) payload = { items: [], page: 1, pages: 0 };
      else if (url.startsWith("/api/superadmin/subscriptions")) payload = { summary: { trial: 0, active: 0, suspended: 0, expired: 0, upcoming_renewals: 0 } };
      else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return payload; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Platform Admin", role: "superadmin" };
  context.S.subscriptionRequests = { items: [request], total: 1, page: 1, pages: 1 };
  context.render();
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Prepare approval"; })[0].events.click();
  assert.match(root.textContent, /Approving request from Example Co for the Starter plan/);
  const form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Create a workspace"); })[0];
  const inputs = findAll(form, function (node) { return node.tag === "input"; });
  inputs[1].value = "example-co";
  form.reset = function () {};
  await form.events.submit({ preventDefault: function () {} });
  assert.equal(created.subscription_request_id, 8);
  assert.equal(created.admin_email, "customer@example.test");
  assert.match(root.textContent, /Temporary password: temporary/);
});

test("guided prospect import refreshes the new-lead prospect picker", async function () {
  const root = new Element("root");
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url) {
      const result = url.includes("guided-import") ? { created: 1, duplicates: 0, errors: 0 } :
        { items: [{ id: 21, company: "Imported prospect" }], page: 1, pages: 1, total: 1 };
      return { ok: true, status: 200, json: async function () { return result; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 3, role: "manager" };
  context.S.view = "customers";
  context.S.guidedImport = { file: { name: "prospects.csv" }, mapping: {}, fingerprint: "preview" };
  await context.guidedProspectImport("commit");
  assert.equal(context.S.customerRecords[0].company, "Imported prospect");
  assert.equal(context.S.guidedImport.result.created, 1);
});

test("copilot uses scoped APIs and requires confirmation before changing a follow-up", async function () {
  const root = new Element("root");
  const requests = [];
  const lead = { id: 8, company: "Example", owner_name: "Alex", stage: "New", value: 100, next_followup: "2026-03-16" };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      requests.push({ url: url, method: options.method, body: options.body });
      return { ok: true, status: 200, json: async function () {
        if (url.startsWith("/api/leads?")) return { items: [lead], total: 1 };
        if (url === "/api/copilot/context") return { today: "2026-03-15", tomorrow: "2026-03-16" };
        if (url === "/api/copilot/history" && options.method === "GET") return { items: [], total: 0, limit: 25 };
        if (url === "/api/copilot/history" && options.method === "POST") return { id: 42 };
        return { ok: true };
      } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Alex", role: "sales" };
  context.S.config.features = { AI_COPILOT: true };
  context.S.view = "copilot";
  assert.equal(context.copilotIntent("Show overdue leads"), "overdue");
  assert.equal(context.copilotIntent("Show today's calls"), "calls");
  assert.equal(context.copilotIntent("Show opportunities closing this month"), "closing_month");
  assert.equal(context.copilotIntent("Show high-value leads"), "high_value");
  assert.equal(context.copilotIntent("Show inactive prospects"), "inactive");
  assert.equal(context.copilotIntent("Do not create follow-up tomorrow"), "unsupported");
  await context.runCopilot("Create follow-up tomorrow");
  await context.searchCopilotLeads();
  assert.equal(requests.filter(function (request) { return request.method === "PATCH" && request.url.startsWith("/api/leads/"); }).length, 0);
  const choice = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Example · Alex"; })[0];
  choice.events.click();
  assert.match(root.textContent, /replace the existing follow-up date/);
  const confirm = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Confirm follow-up"; })[0];
  await confirm.events.click();
  const update = requests.find(function (request) { return request.method === "PATCH" && request.url === "/api/leads/8"; });
  assert.equal(JSON.parse(update.body).expected_next_followup, "2026-03-16");
  assert.equal(JSON.parse(update.body).require_open, true);
  assert.match(root.textContent, /Follow-up saved for Example/);
});

test("market intelligence displays curated items and creates personal follow-ups", async function () {
  const root = new Element("root");
  const requests = [];
  const item = { id: 8, kind: "event", origin: "manual", title: "Test event", source_url: "https://example.test/event",
    industry: "Energy", country: "UAE", territory: "", product_category: "", event_date: null, bookmarked: 0 };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      requests.push({ url: url, method: options.method, body: options.body });
      return { ok: true, status: 200, json: async function () {
        if (url.startsWith("/api/market/items?")) return { items: [item], page: 1, pages: 1, total: 1 };
        if (url === "/api/market/followups") return { items: [] };
        return { id: 1 };
      } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Alex", role: "sales" };
  context.S.view = "market";
  await context.loadMarket(1);
  assert.match(root.textContent, /Test event/);
  assert.match(root.textContent, /Create lead from event/);
  const followupForm = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Save follow-up"); })[0];
  const date = findAll(followupForm, function (node) { return node.tag === "input" && node.attributes.type === "date"; })[0];
  date.value = "2026-03-16";
  await followupForm.events.submit({ preventDefault: function () {} });
  const posted = requests.find(function (request) { return request.method === "POST"; });
  assert.equal(posted.url, "/api/market/items/8/followups");
  assert.equal(JSON.parse(posted.body).due_date, "2026-03-16");
  assert.match(root.textContent, /Market follow-up created/);
});

test("coaching displays progress and saves edited personal goals", async function () {
  const root = new Element("root");
  const targets = { calls: 10, meetings: 2, followups: 5, tasks: 5, pipeline: 5 };
  const counts = { calls: 1, meetings: 0, followups: 0, tasks: 0, pipeline: 0 };
  const report = { score: 2, periods: Object.fromEntries(["day", "week", "month"].map(function (period) {
    return [period, { from: "2026-03-01", to: "2026-03-04", targets: Object.assign({}, targets), counts: counts }];
  })), ranking: [{ id: 2, name: "Alex", score: 2, rank: 1 }] };
  let saved;
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      if (options.method === "PUT") saved = JSON.parse(options.body);
      return { ok: true, status: 200, json: async function () { return report; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Alex", role: "sales" };
  context.S.view = "coaching";
  await context.loadCoaching();
  assert.match(root.textContent, /Today's productivity score2 \/ 100/);
  assert.match(root.textContent, /Sales team ranking/);
  const input = findAll(root, function (node) { return node.tag === "input" && node.attributes.type === "number"; })[0];
  input.events.input({ target: { value: "7" } });
  const form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Save personal goals"); })[0];
  await form.events.submit({ preventDefault: function () {} });
  assert.equal(saved.goals.day.calls, 7);
  assert.match(root.textContent, /Coaching goals saved/);
});

test("Superadmin overview refreshes workspace metrics and reports failed loads", async function () {
  const root = new Element("root");
  let tenants = [
    { id: 1, name: "First", slug: "first", status: "active", user_count: 2, lead_count: 4, created_at: "2026-01-01T00:00:00Z" },
    { id: 2, name: "Second", slug: "second", status: "suspended", user_count: 3, lead_count: 0, created_at: "2026-02-01T00:00:00Z" }
  ];
  let failList = false;
  let failAudit = true;
  let auditRequests = [];
  let failActivity = false;
  let activityRequests = [];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      if (options.method === "PATCH") tenants[0].status = JSON.parse(options.body).status;
      const isAudit = url.startsWith("/api/superadmin/audit-log");
      const isActivity = url.startsWith("/api/superadmin/activity");
      const isCatalog = url === "/api/superadmin/features";
      const isSubscriptions = url.startsWith("/api/superadmin/subscriptions");
      const isSubscriptionRequests = url.startsWith("/api/superadmin/subscription-requests");
      const isPlans = url === "/api/superadmin/plans";
      if (isAudit) auditRequests.push(url);
      if (isActivity) activityRequests.push(url);
      const failed = options.method === "GET" && (isAudit ? failAudit : isActivity ? failActivity : failList);
      const page = url.includes("page=2") ? 2 : 1;
      const audit = {
        items: [{ occurred_at: "2026-03-01T10:00:00Z", action: page === 1 ? "tenant_suspended" : "tenant_created",
          tenant_name: "First", tenant_slug: "first", actor_email: "platform@example.test" }],
        page: page, pages: 2, total: 2
      };
      const activity = {
        items: [{ created_at: "2026-03-01T10:00:00.000Z", description: page === 1 ? "Workspace suspended" : "Workspace created",
          workspace_name: "First", workspace_slug: "first", performed_by: 3, performed_by_role: "superadmin", status: "success" }],
        page: page, pages: 2, total: 2
      };
      return {
        ok: !failed,
        status: failed ? 500 : 200,
        json: async function () { return failed ? { error: "List unavailable" } : isSubscriptionRequests ? { items: [], total: 0, page: 1, pages: 0 } : isAudit ? audit : isActivity ? activity : isCatalog || isPlans ? [] :
          isSubscriptions ? { summary: { trial: 0, active: 2, suspended: 0, expired: 0, upcoming_renewals: 0 } } : tenants; }
      };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Platform Admin", role: "superadmin" };
  await context.initializeAuthenticatedView();
  context.render();
  assert.equal(activityRequests[0], "/api/superadmin/activity?page=1");

  function metricValues() {
    const workspaceMetrics = findAll(root, function (node) { return node.attributes["aria-label"] === "Workspace metrics"; })[0];
    return findAll(workspaceMetrics, function (node) { return node.className === "card superadmin-metric"; })
      .map(function (node) { return findAll(node, function (child) { return child.tag === "strong"; })[0].textContent; });
  }

  assert.deepEqual(metricValues(), ["2", "1", "1", "5"]);
  const firstRow = findAll(root, function (node) { return node.tag === "tr" && node.textContent.includes("First"); })[0];
  const suspend = findAll(firstRow, function (node) { return node.tag === "button"; })[0];
  await suspend.events.click();
  assert.deepEqual(metricValues(), ["2", "0", "2", "5"]);
  assert.match(root.textContent, /FirstfirstSuspended/);

  failList = true;
  await assert.rejects(context.loadTenantRecords(), /List unavailable/);
  context.render();
  assert.deepEqual(metricValues(), ["Unavailable", "Unavailable", "Unavailable", "Unavailable"]);
  assert.match(root.textContent, /Workspace data could not be loaded/);
  failList = false;
  const retry = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Retry"; })[0];
  await retry.events.click();
  assert.deepEqual(metricValues(), ["2", "0", "2", "5"]);

  const viewAudit = findAll(root, function (node) { return node.tag === "button" && node.textContent === "View audit log"; })[0];
  await viewAudit.events.click();
  assert.match(root.textContent, /Audit log could not be loaded: List unavailable/);
  failAudit = false;
  const retryAudit = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Retry audit log"; })[0];
  await retryAudit.events.click();
  assert.match(root.textContent, /First \(first\)platform@example.test/);
  const next = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Next"; })[0];
  await next.events.click();
  assert.match(root.textContent, /Page 2 of 2/);
  assert.match(root.textContent, /CreatedFirst \(first\)/);
  const reactivate = findAll(root, function (node) { return node.tag === "tr" && node.textContent.includes("Firstfirst"); })[0];
  await findAll(reactivate, function (node) { return node.tag === "button"; })[0].events.click();
  assert.match(root.textContent, /Page 1 of 2/);
  assert.equal(auditRequests.at(-1), "/api/superadmin/audit-log?page=1");

  assert.match(root.textContent, /Recent Platform Activity/);
  assert.match(root.textContent, /Workspace suspendedFirstSuperadmin #3Succeeded/);
  const dateInputs = findAll(root, function (node) { return node.tag === "input" && node.attributes.type === "date"; });
  dateInputs[0].value = "2026-03-01";
  dateInputs[1].value = "2026-03-02";
  const activitySelects = findAll(root, function (node) { return node.tag === "select"; });
  activitySelects[0].value = "2";
  activitySelects[1].value = "WORKSPACE_SUSPENDED";
  const filterForm = findAll(root, function (node) {
    return node.tag === "form" && node.textContent.includes("Apply activity filters");
  })[0];
  await filterForm.events.submit({ preventDefault: function () {} });
  assert.equal(activityRequests.at(-1), "/api/superadmin/activity?page=1&from=2026-03-01&to=2026-03-02&workspace_id=2&event_type=WORKSPACE_SUSPENDED");
  const nextActivity = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Next activity"; })[0];
  await nextActivity.events.click();
  assert.match(root.textContent, /Workspace createdFirstSuperadmin #3Succeeded/);
  assert.match(activityRequests.at(-1), /page=2/);
  failActivity = true;
  await context.loadPlatformActivity(1);
  assert.match(root.textContent, /Platform activity could not be loaded: List unavailable/);
  failActivity = false;
  const retryActivity = findAll(root, function (node) { return node.tag === "button" && node.textContent === "Retry activity"; })[0];
  await retryActivity.events.click();
  assert.match(root.textContent, /Workspace suspendedFirstSuperadmin #3Succeeded/);
});

test("a stale activity response cannot overwrite a newer page", async function () {
  const root = new Element("root");
  const pending = [];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: function () {
      return new Promise(function (resolve) { pending.push(resolve); });
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Platform Admin", role: "superadmin" };

  const first = context.loadPlatformActivity(1);
  const second = context.loadPlatformActivity(2);
  pending[1]({
    ok: true, status: 200, json: async function () {
      return { items: [], page: 2, pages: 2, total: 11 };
    }
  });
  await second;
  pending[0]({
    ok: false, status: 500, json: async function () { return { error: "Old request failed" }; }
  });
  await first;
  assert.equal(context.S.platformActivity.page, 2);
  assert.equal(context.S.platformActivityError, "");
  assert.match(root.textContent, /Page 2 of 2/);
});

test("feature panel filters the catalog and saves workspace overrides", async function () {
  const root = new Element("root");
  let saved = null;
  const features = [
    { id: 1, code: "AI_COPILOT", name: "AI Copilot", description: "Future assistant", category: "AI",
      default_enabled: false, override_enabled: null, enabled: false, source: "default", enabled_tenants: 0, disabled_tenants: 1 },
    { id: 2, code: "FORECASTING", name: "Forecasting", description: "Revenue forecasting", category: "Sales",
      default_enabled: true, override_enabled: null, enabled: true, source: "default", enabled_tenants: 1, disabled_tenants: 0 }
  ];
  const tenant = { id: 1, name: "First", slug: "first", status: "active", user_count: 2, lead_count: 0, created_at: "2026-01-01" };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      let payload;
      if (url === "/api/superadmin/tenants") payload = [tenant];
      else if (url === "/api/superadmin/features") payload = features;
      else if (url === "/api/superadmin/plans") payload = [];
      else if (url === "/api/superadmin/subscriptions?page=1") payload = { summary: { trial: 0, active: 1, suspended: 0, expired: 0, upcoming_renewals: 0 } };
      else if (url.startsWith("/api/superadmin/activity")) payload = { items: [], page: 1, pages: 0 };
      else if (url.startsWith("/api/superadmin/tenants/1/features")) {
        if (options.method === "PATCH") {
          saved = JSON.parse(options.body);
          saved.features.forEach(function (change) {
            const feature = features.find(function (item) { return item.code === change.code; });
            feature.override_enabled = change.enabled;
            feature.enabled = change.enabled === null ? feature.default_enabled : change.enabled;
            feature.source = change.enabled === null ? "default" : "override";
          });
          payload = { updated: saved.features.length };
        } else {
          payload = { workspace: tenant, features: features, history: { items: saved ? [{
            feature_code: "AI_COPILOT", previous_override: null, new_override: 1, new_enabled: 1,
            actor_email: "platform@example.test", occurred_at: "2026-01-01T00:00:00Z"
          }] : [], page: 1, pages: saved ? 1 : 0 } };
        }
      } else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return payload; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Platform Admin", role: "superadmin" };
  await context.initializeAuthenticatedView();
  assert.match(root.textContent, /AI CopilotAI_COPILOTFuture assistantAI01/);
  let panel = findAll(root, function (node) { return node.attributes["aria-label"] === "Feature management"; })[0];
  findAll(panel, function (node) { return node.tag === "select"; })[1].value = "enabled";
  let catalogForm = findAll(panel, function (node) { return node.tag === "form"; })[0];
  catalogForm.events.submit({ preventDefault: function () {} });
  panel = findAll(root, function (node) { return node.attributes["aria-label"] === "Feature management"; })[0];
  const sortedRows = findAll(panel, function (node) { return node.tag === "tbody"; })[0].children;
  assert.match(sortedRows[0].textContent, /Forecasting/);
  findAll(panel, function (node) { return node.tag === "select"; })[0].value = "Sales";
  catalogForm = findAll(panel, function (node) { return node.tag === "form"; })[0];
  catalogForm.events.submit({ preventDefault: function () {} });
  panel = findAll(root, function (node) { return node.attributes["aria-label"] === "Feature management"; })[0];
  assert.match(panel.textContent, /Forecasting/);
  assert.doesNotMatch(panel.textContent, /AI Copilot/);
  const search = findAll(root, function (node) { return node.tag === "input" && node.attributes.type === "search"; })[0];
  search.value = "copilot";
  findAll(panel, function (node) { return node.tag === "select"; })[0].value = "";
  catalogForm = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Apply feature filters"); })[0];
  catalogForm.events.submit({ preventDefault: function () {} });
  panel = findAll(root, function (node) { return node.attributes["aria-label"] === "Feature management"; })[0];
  assert.match(panel.textContent, /AI Copilot/);
  assert.doesNotMatch(panel.textContent, /Forecasting/);

  const row = findAll(root, function (node) { return node.tag === "tr" && node.textContent.includes("Firstfirst"); })[0];
  await findAll(row, function (node) { return node.tag === "button" && node.textContent === "Features"; })[0].events.click();
  const drawer = findAll(root, function (node) { return node.attributes["aria-label"] === "Workspace feature settings"; })[0];
  const aiLabel = findAll(drawer, function (node) { return node.tag === "label" && node.textContent.includes("AI Copilot"); })[0];
  const forecastLabel = findAll(drawer, function (node) { return node.tag === "label" && node.textContent.includes("Forecasting"); })[0];
  findAll(aiLabel, function (node) { return node.tag === "select"; })[0].events.change({ target: { value: "enabled" } });
  findAll(forecastLabel, function (node) { return node.tag === "select"; })[0].events.change({ target: { value: "disabled" } });
  await findAll(drawer, function (node) { return node.tag === "button" && node.textContent === "Save feature changes"; })[0].events.click();
  assert.deepEqual(saved, { features: [{ code: "AI_COPILOT", enabled: true }, { code: "FORECASTING", enabled: false }] });
  assert.match(root.textContent, /2 feature changes saved/);
  assert.match(root.textContent, /AI_COPILOT: Default → Enabled/);
});

test("subscription drawer displays history and saves workspace subscription changes", async function () {
  const root = new Element("root");
  let saved = null;
  const subscription = { id: 8, workspace_id: 1, workspace_name: "First", plan_id: 2, plan_code: "PROFESSIONAL",
    status: "active", start_date: "2026-01-01", renewal_date: null };
  const tenant = { id: 1, name: "First", slug: "first", status: "active", user_count: 2, lead_count: 0,
    created_at: "2026-01-01", subscription_id: 8, plan_name: "Professional", subscription_status: "active", renewal_date: null };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      let payload;
      if (url === "/api/superadmin/tenants") payload = [tenant];
      else if (url === "/api/superadmin/features") payload = [];
      else if (url === "/api/superadmin/plans") payload = [{ id: 1, name: "Starter", is_active: true }, { id: 2, name: "Professional", is_active: true }];
      else if (url === "/api/superadmin/subscriptions?page=1") payload = { summary: { trial: 0, active: 1, suspended: 0, expired: 0, upcoming_renewals: 0 } };
      else if (url.startsWith("/api/superadmin/activity")) payload = { items: [], page: 1, pages: 0 };
      else if (url.startsWith("/api/superadmin/subscriptions/8")) {
        if (options.method === "PATCH") {
          saved = JSON.parse(options.body);
          Object.assign(subscription, saved, { plan_code: "STARTER" });
          Object.assign(tenant, { plan_name: "Starter", subscription_status: saved.status, renewal_date: saved.renewal_date });
          payload = { updated: true };
        } else payload = { subscription: subscription, history: { items: [{ action: "subscription_created",
          occurred_at: "2026-01-01T00:00:00Z", actor_email: "System", before: null,
          after: { plan_code: "PROFESSIONAL", status: "active", start_date: "2026-01-01", renewal_date: null } }], page: 1, pages: 1 } };
      } else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return payload; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Platform Admin", role: "superadmin" };
  await context.initializeAuthenticatedView();
  assert.match(root.textContent, /Subscription Overview/);
  const row = findAll(root, function (node) { return node.tag === "tr" && node.textContent.includes("Firstfirst"); })[0];
  assert.match(row.textContent, /ProfessionalactiveNot set/);
  await findAll(row, function (node) { return node.tag === "button" && node.textContent === "Subscription"; })[0].events.click();
  const drawer = findAll(root, function (node) { return node.attributes["aria-label"] === "Workspace subscription"; })[0];
  assert.match(drawer.textContent, /Subscription history/);
  assert.match(drawer.textContent, /System/);
  const selects = findAll(drawer, function (node) { return node.tag === "select"; });
  selects[0].events.change({ target: { value: "1" } });
  selects[1].events.change({ target: { value: "trial" } });
  const dates = findAll(drawer, function (node) { return node.tag === "input" && node.attributes.type === "date"; });
  dates[1].events.change({ target: { value: "2026-12-31" } });
  await findAll(drawer, function (node) { return node.tag === "form"; })[0].events.submit({ preventDefault: function () {} });
  assert.deepEqual(saved, { plan_id: 1, status: "trial", start_date: "2026-01-01", renewal_date: "2026-12-31" });
  assert.match(root.textContent, /Subscription changes saved/);
  assert.match(root.textContent, /Startertrial2026-12-31/);
});

test("manager dashboard presents team alerts and completes a follow-up", async function () {
  const root = new Element("root");
  let completed = false;
  const conversion = { percent: 50, numerator: 1, denominator: 2 };
  const managerHealthOpportunity = { id: 7, company: "Follow-up lead", owner_name: "Team member", stage: "New", value: 100,
    expected_close_date: null, opportunity_health: { score: 40, status: "Critical",
      factors: [{ code: "missing_follow_up", label: "Missing Follow-Up", points: 10, reason: "No follow-up date is set." }],
      recommended_next_action: "Create a follow-up and set its due date this week.",
      recommended_action_code: "missing_follow_up", recommended_action_reason: "No date is set.",
      unassessed_factors: [], score_basis: "100 minus listed penalties.", data_scope_note: "Logged data only." } };
  const dashboard = {
    today: "2026-03-01", tracking_started_at: "2026-02-01T00:00:00.000Z",
    totals: { open_value: 100, weighted_pipeline: 60, won_month: 20, lost_month: 0,
      overdue: 1, due_today: 0, stalled: 1, undated: 0, closing_week: 1 },
    conversions: { lead_to_opportunity: conversion, opportunity_to_proposal: conversion, proposal_to_won: conversion },
    activity: { calls: 1, emails: 0, meetings: 0, updates: 1, completed: 0, contacted: 1 },
    team: [{ name: "Team member", active: 1, won_value: 20, opportunities: 1, win_rate: 50, completed_month: 0, overdue: 1 }],
    funnel: [{ stage: "New", count: 1, value: 100, conversion: null }],
    health: [{ category: "Critical", count: 1, value: 100 }], age: [], old_leads: [],
    opportunity_health: { total: 1, counts: { Healthy: 0, "Needs Attention": 0, "At Risk": 0, Critical: 1 }, unassessed_count: 1,
      at_risk: [managerHealthOpportunity], critical_opportunities: [managerHealthOpportunity],
      at_risk_opportunities: [], recommended_next_actions: [managerHealthOpportunity] },
    customers: { prospects: 0, customers: 0, dormant: 0, without_contact: 0, repeat_customers: 0 },
    territories: [], trends: { daily: [], weekly: [], monthly: [] }, recent: [], snapshots: [], whatsapp_enabled: false,
    followups: [{ id: 7, company: "Follow-up lead", owner_name: "Team member", stage: "New",
      next_followup: "2026-02-28", value: 100, phone: "+123456789", email: "lead@example.test", lines: [] }]
  };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      if (url === "/api/leads/7/followup-completions" && options.method === "POST") {
        assert.deepEqual(JSON.parse(options.body), { expected_followup: "2026-02-28", next_followup: "2026-03-03", followup_defer_reason: "" });
        completed = true; dashboard.followups = []; dashboard.totals.overdue = 0; dashboard.activity.completed = 1;
      } else if (url !== "/api/manager/dashboard" && url !== "/api/overview") throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return url === "/api/manager/dashboard" ? dashboard : {}; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Manager", role: "manager" };
  context.S.config = { currency: "$", features: { FORECASTING: true } };
  context.S.managerDashboard = dashboard;
  context.S.forecast = { totals: { won_revenue: 20, weighted_forecast: 60, open_pipeline_value: 100 } };
  context.render();
  assert.match(root.textContent, /Rule-based alerts, not AI predictions/);
  assert.match(root.textContent, /Worst case/);
  assert.match(root.textContent, /50% \(1\/2\)/);
  assert.match(root.textContent, /Forecast accuracy and historical actuals are unavailable/);
  assert.match(root.textContent, /Opportunity Health/);
  assert.match(root.textContent, /40 · Critical/);
  assert.match(root.textContent, /Missing Follow-Up/);
  assert.match(root.textContent, /Critical Opportunities/);
  assert.match(root.textContent, /At Risk Opportunities/);
  assert.match(root.textContent, /Recommended Next Actions/);
  assert.match(root.textContent, /Create a follow-up and set its due date this week/);
  const followup = findAll(root, function (node) { return node.attributes["aria-label"] === "Follow-up command center"; })[0];
  assert.equal(findAll(followup, function (node) { return node.tag === "a" && node.attributes.href === "tel:+123456789"; }).length, 1);
  assert.equal(findAll(followup, function (node) { return node.textContent === "WhatsApp"; }).length, 0);
  findAll(followup, function (node) { return node.attributes["aria-label"] === "Next follow-up date for Follow-up lead"; })[0].value = "2026-03-03";
  findAll(followup, function (node) { return node.attributes["aria-label"] === "Deferral reason for Follow-up lead"; })[0].value = "";
  await findAll(followup, function (node) { return node.tag === "button" && node.textContent === "Complete"; })[0].events.click();
  assert.equal(completed, true);
  assert.match(root.textContent, /Follow-up completed/);
  assert.match(root.textContent, /No follow-ups due today or overdue/);
});

test("sales My Day retains performance metrics and completes a scoped task", async function () {
  const root = new Element("root");
  let completed = false;
  const data = {
    today: "2026-03-01", whatsapp_enabled: false, high_value: [],
    tasks: [
      { key: "call:7:1", kind: "call", lead_id: 7, company: "Example", due_at: "2026-03-01T09:00:00.000Z", priority: "Normal", phone: "", email: "", value: 100 },
      { key: "followup:7:2026-02-28", kind: "followup", lead_id: 7, company: "Example", due_at: "2026-02-28", priority: "High", phone: "", email: "", value: 100 }
    ]
  };
  const overview = {
    totals: { open_value: 100, open_count: 1, won_value: 0, won_count: 0, lost_count: 0, win_rate: null },
    overdue_count: 1, kpis: { avg_deal_value: null, avg_sales_cycle_days: null, stale_open_count: 0, missing_followup_count: 0 },
    by_stage: [], by_source: [], next_followups: []
  };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      if (url === "/api/my-day/actions") {
        assert.equal(JSON.parse(options.body).key, "followup:7:2026-02-28");
        assert.equal(JSON.parse(options.body).followup_defer_reason, "Waiting for customer");
        completed = true;
        data.tasks = data.tasks.filter(function (task) { return task.kind !== "followup"; });
      } else if (url !== "/api/my-day" && url !== "/api/overview") throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return url === "/api/my-day" ? data : overview; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { FORECASTING: false } };
  context.S.myDay = data;
  context.S.overview = overview;
  context.render();
  assert.match(root.textContent, /My Day/);
  assert.match(root.textContent, /Sales Performance/);
  assert.match(root.textContent, /Open pipeline/);
  assert.match(root.textContent, /2026-03-01 09:00 UTC.*Scheduled call/);
  const overdue = findAll(root, function (node) { return node.tag === "details" && node.textContent.includes("Overdue Follow-Ups"); })[0];
  findAll(overdue, function (node) { return node.attributes["aria-label"] === "Next follow-up date for Example"; })[0].value = "";
  findAll(overdue, function (node) { return node.attributes["aria-label"] === "Deferral reason for Example"; })[0].value = "Waiting for customer";
  await findAll(overdue, function (node) { return node.tag === "button" && node.textContent === "Complete"; })[0].events.click();
  assert.equal(completed, true);
  assert.match(root.textContent, /Task completed/);
  assert.match(root.textContent, /Overdue Follow-Ups \(0\)/);
});

test("My Day shows accurate attention and productivity and saves a task note", async function () {
  const root = new Element("root");
  const requests = [];
  const health = { score: 45, status: "At Risk",
    factors: [{ code: "stalled_stage", label: "Stalled Stage", points: 15, reason: "The current stage has not changed in 16 days." }],
    recommended_next_action: "Review stage progress.", recommended_action_code: "stalled_stage",
    recommended_action_reason: "Stage has not changed.", unassessed_factors: [],
    score_basis: "100 minus the listed penalties.", data_scope_note: "Logged records only." };
  const lead = { id: 7, company: "Example", value: 100, opportunity_health: health };
  const task = { key: "assignment:7:1", kind: "assignment", lead_id: 7, company: "Example",
    due_at: "2026-03-01", created_at: "2026-02-28T10:00:00Z", priority: "Normal" };
  const myDay = { today: "2026-03-01", tasks: [task], high_value: [lead], whatsapp_enabled: false,
    attention: { inactive: [lead], missing_close: [lead], stale: [], high_value_at_risk: [lead], opportunity_health: [lead] } };
  const period = { counts: { tasks: 2, calls: 3, followups: 1, meetings: 1, pipeline: 0 },
    targets: { calls: 10, followups: 5, meetings: 2 } };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push({ url: url, body: options.body && JSON.parse(options.body) });
      return { ok: true, status: 200, json: async function () { return url === "/api/my-day" ? myDay : { ok: true }; } };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { FORECASTING: false } };
  context.S.myDay = myDay;
  context.S.coaching = { score: 45, periods: { day: period, week: period, month: period } };
  context.S.products = [{ code: "W1", name: "Widget", category: "Tools", price: 100, active: 1 }];
  context.render();
  assert.match(root.textContent, /Today's completion score: 45/);
  assert.match(root.textContent, /Tasks completed: 3.*Calls logged: 3/);
  assert.match(root.textContent, /Missing Close Dates \(1\)/);
  assert.match(root.textContent, /Pipeline At Risk \(1\)/);
  assert.match(root.textContent, /Opportunity health · top five requiring attention/);
  assert.match(root.textContent, /45 · At Risk/);
  assert.match(root.textContent, /Recently Assigned Leads \(1\)/);
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Search Product"; })[0].events.click();
  const productInput = findAll(root, function (node) { return node.attributes.placeholder === "Product name, code or category"; })[0];
  productInput.events.input({ target: { value: "widget" } });
  const productForm = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Search active products"); })[0];
  productForm.events.submit({ preventDefault: function () {} });
  assert.match(root.textContent, /W1 · Widget/);
  const assignment = findAll(root, function (node) { return node.tag === "details" && node.textContent.includes("Manager Assignments"); })[0];
  findAll(assignment, function (node) { return node.attributes["aria-label"] === "Note for Example"; })[0].events.input({ target: { value: "Contact tomorrow" } });
  await findAll(assignment, function (node) { return node.tag === "button" && node.textContent === "Add Note"; })[0].events.click();
  assert.deepEqual(requests[0], { url: "/api/leads/7/activities", body: { type: "note", note: "Contact tomorrow" } });
  assert.match(root.textContent, /Note saved/);
});

test("My Day agenda orders overdue and high-value work before other current work", function () {
  const root = new Element("root");
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 1, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: {} };
  context.S.myDay = { today: today, whatsapp_enabled: false, high_value: [{ id: 2, company: "Important", value: 100 }],
    tasks: [
      { key: "meeting:3:1", kind: "meeting", lead_id: 3, company: "Ordinary", due_at: today, priority: "Normal" },
      { key: "followup:2:today", kind: "followup", lead_id: 2, company: "Important", due_at: today, priority: "Normal" },
      { key: "followup:1:past", kind: "followup", lead_id: 1, company: "Overdue", due_at: yesterday, priority: "High" }
    ] };
  context.render();
  const agenda = findAll(root, function (node) { return node.attributes["aria-label"] === "Top five critical actions"; })[0];
  const rows = agenda.children.map(function (node) { return node.textContent; });
  assert.match(rows[0], /Overdue/);
  assert.match(rows[1], /Important/);
  assert.match(rows[2], /Ordinary/);
});

test("My Day command center limits critical items to five and reuses task actions", function () {
  const root = new Element("root");
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.myDay = {
    today: "2026-03-10", whatsapp_enabled: true, high_value: [],
    tasks: [
      { key: "followup:1:overdue", kind: "followup", lead_id: 1, company: "Overdue customer", due_at: "2026-03-09",
        priority: "High", phone: "+1 (555) 111-2222", email: "customer@example.test" },
      { key: "meeting:2:today", kind: "meeting", lead_id: 2, company: "Meeting customer", due_at: "2026-03-10T10:00:00Z",
        priority: "Normal", phone: "", email: "" },
      { key: "call:3:today", kind: "call", lead_id: 3, company: "Call customer", due_at: "2026-03-10T11:00:00Z",
        priority: "Normal", phone: "", email: "" },
      { key: "followup:4:today", kind: "followup", lead_id: 4, company: "Follow-up customer", due_at: "2026-03-10",
        priority: "Normal", phone: "", email: "" },
      { key: "call:5:today", kind: "call", lead_id: 5, company: "Second call customer", due_at: "2026-03-10T12:00:00Z",
        priority: "Normal", phone: "", email: "" },
      { key: "call:6:today", kind: "call", lead_id: 6, company: "Sixth customer", due_at: "2026-03-10T13:00:00Z",
        priority: "Normal", phone: "", email: "" }
    ],
    attention: { inactive: [], missing_close: [], stale: [], high_value_at_risk: [] },
    upcoming: [
      { key: "meeting:12:upcoming", kind: "meeting", lead_id: 12, company: "Upcoming meeting", due_at: "2026-03-11T09:00:00Z" },
      { key: "call:13:upcoming", kind: "call", lead_id: 13, company: "Upcoming call", due_at: "2026-03-12T10:00:00Z" }
    ], collaboration_actions: { total: 2, limit: 50, items: [
      { message_id: 90, thread_id: 10, lead_id: 10, author_name: "Manager", company: "Urgent customer",
        body: "Review this request", category: "action_required", priority: "urgent", status: "pending", due_at: "2026-03-10T09:00:00Z" },
      { message_id: 91, thread_id: 10, lead_id: 10, author_name: "Manager", company: "Later customer",
        body: "Review next week", category: "action_required", priority: "normal", status: "pending", due_at: "2026-03-20T09:00:00Z" }
    ] }
  };
  context.S.threads = { attention: { counts: { approvals: 1 } }, changes: {
    since: "2026-03-09T00:00:00Z", limit: 50,
    items: [{ type: "instruction", actor: "Manager", company: "Overdue customer", lead_id: 1, created_at: "2026-03-09T10:00:00Z" }]
  } };
  context.S.notifications = { unread_count: 2 };
  context.S.collaborationNotifications = { unread_count: 3 };
  context.S.notificationThreads = { unread_count: 4 };
  context.S.calendar = {
    undated_total: 1, undated_actions: [{ id: 20, company: "Missing follow-up customer" }]
  };
  context.render();
  const priorityList = findAll(root, function (node) { return node.attributes["aria-label"] === "Top five critical actions"; })[0];
  assert.equal(priorityList.children.length, 5);
  assert.equal(findAll(priorityList.children[0], function (node) { return node.tag === "li"; }).length, 1);
  assert.match(priorityList.children[0].textContent, /Urgent customer/);
  assert.ok(priorityList.textContent.includes("Overdue customer"));
  assert.ok(!priorityList.textContent.includes("Sixth customer"));
  assert.ok(!priorityList.textContent.includes("Later customer"));
  assert.ok(findAll(priorityList, function (node) { return node.tag === "button" && node.textContent === "Complete"; }).length > 0);
  assert.ok(findAll(priorityList, function (node) { return node.tag === "button" && node.textContent === "Reschedule"; }).length > 0);
  assert.ok(findAll(priorityList, function (node) { return node.attributes.href === "tel:%2B15551112222"; }).length > 0);
  assert.ok(findAll(priorityList, function (node) { return node.attributes.href === "mailto:customer%40example.test"; }).length > 0);
  assert.ok(findAll(priorityList, function (node) { return node.attributes.href === "https://wa.me/15551112222"; }).length > 0);
  assert.match(root.textContent, /1Approvals/);
  assert.match(root.textContent, /Today's actions.*Meetings.*Approvals.*Urgent items.*Overdue items/);
  assert.match(root.textContent, /Unread reminders & alerts: 9/);
  assert.match(root.textContent, /Missing Follow-Ups \(1\)/);
  assert.match(root.textContent, /Missing follow-up customer/);
  assert.match(root.textContent, /Upcoming Agenda/);
  assert.match(root.textContent, /Upcoming meeting/);
  assert.match(root.textContent, /Upcoming call/);
});

test("notification center combines sources and updates notification state", async function () {
  const root = new Element("root");
  const requests = [];
  const common = { created_at: "2026-03-31T08:00:00Z", read_at: null, pinned_at: null };
  const data = {
    "/api/notifications": { items: [Object.assign({ id: 1, kind: "missed_followup", lead_id: 7, company: "Lead" }, common)], unread_count: 1, limit: 100 },
    "/api/collaboration/notifications": { items: [Object.assign({ id: 2, kind: "mention", lead_id: 7, company: "Lead" }, common)], unread_count: 1 },
    "/api/collaboration/thread-notifications": { items: [Object.assign({ id: 3, thread_id: 8, company: "Lead" }, common)], unread_count: 1 }
  };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, opts) {
      if (opts.method === "PATCH") requests.push({ url: url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async function () { return data[url] || { ok: true }; } };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 1, role: "sales", name: "Sales" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.view = "notifications";
  await context.loadNotifications();
  assert.match(root.textContent, /Follow-up missed/);
  assert.match(root.textContent, /Mention received/);
  assert.match(root.textContent, /Conversation message/);
  const comment = findAll(root, function (node) { return node.tag === "li" && node.textContent.includes("Mention received"); })[0];
  await findAll(comment, function (node) { return node.tag === "button" && node.textContent === "Pin"; })[0].events.click();
  assert.deepEqual(requests[0], { url: "/api/collaboration/notifications/2/read", body: { action: "pin" } });
  context.S.notificationFilter = "unread";
  data["/api/collaboration/notifications"].items[0].read_at = "2026-03-31T09:00:00Z";
  await context.loadNotifications();
  assert.doesNotMatch(root.textContent, /Mention received/);
});

test("calendar modes and reminder controls use their scoped APIs", async function () {
  const root = new Element("root");
  const requests = [];
  let enabled = false;
  let read = false;
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      requests.push(url);
      if (url === "/api/notifications/preferences") enabled = JSON.parse(options.body).email_enabled;
      if (url === "/api/notifications/4/read") read = true;
      const body = url.startsWith("/api/calendar?") ? {
        events: [{ id: "event:1", lead_id: 7, type: "demo", due_at: "2026-03-31T09:00:00.000Z", all_day: false, company: "Example", owner: "Sales" }],
        undated_total: 2, undated_actions: [
          { id: 8, company: "Deferred", owner_name: "Sales", followup_defer_reason: "Waiting for customer" },
          { id: 9, company: "Legacy", owner_name: "Sales", followup_defer_reason: "" }
        ]
      } : {
        items: [{ id: 4, lead_id: 7, kind: "deferred_followup", company: "Example", stage: "New", followup_defer_reason: "Waiting for customer", created_at: "2026-03-31T08:00:00Z",
          read_at: read ? "2026-03-31T09:00:00Z" : null, email_status: "off" }],
        unread_count: read ? 0 : 1, email_enabled: enabled, smtp_configured: true, limit: 100
      };
      return { ok: true, status: 200, json: async function () { return body; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { FORECASTING: false } };
  context.S.view = "calendar";
  context.S.calendarDate = "2026-03-31";
  await context.loadCalendar();
  assert.match(requests.at(-1), /from=2026-02-23&to=2026-04-05/);
  assert.match(root.textContent, /09:00 UTC.*Demonstration.*Example/);
  assert.match(root.textContent, /Deferred: Waiting for customer/);
  assert.match(root.textContent, /Legacy.*Needs next action/);
  for (const [mode, range] of [
    ["Week", "from=2026-03-30&to=2026-04-05"],
    ["Day", "from=2026-03-31&to=2026-03-31"],
    ["Agenda", "from=2026-03-01&to=2026-03-31"]
  ]) {
    findAll(root, function (node) { return node.tag === "button" && node.textContent === mode; })[0].events.click();
    await new Promise(setImmediate);
    assert.ok(requests.at(-1).includes(range));
    assert.match(root.textContent, /Demonstration/);
  }
  context.S.view = "notifications";
  await context.loadNotifications();
  assert.match(root.textContent, /Reminders \(1\)/);
  assert.match(root.textContent, /Next action: Deferred: Waiting for customer/);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Mark read"; })[0].events.click();
  assert.equal(read, true);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Enable email reminders"; })[0].events.click();
  assert.equal(enabled, true);
  assert.match(root.textContent, /Enabled for future alerts/);
});

test("collaboration hub searches comments and marks mentions read", async function () {
  const root = new Element("root");
  const requests = [];
  let read = false;
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push({ url: url, method: options.method });
      if (options.method === "PATCH") read = true;
      const data = url.startsWith("/api/collaboration/comments") ?
        { items: [{ id: 1, lead_id: 7, company: "Example", body: "Review renewal", author_name: "Manager",
          kind: "instruction", created_at: "2026-03-01T10:00:00Z", mentioned_names: "Sales" }], total: 1, page: 1, pages: 1 } :
        { items: [{ id: 4, lead_id: 7, company: "Example", kind: "instruction", read_at: read ? "2026-03-01" : null,
          created_at: "2026-03-01T10:00:00Z" }], unread_count: read ? 0 : 1, limit: 100 };
      return { ok: true, status: 200, json: async function () { return data; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.view = "collaboration";
  await context.loadCollaborationNotifications();
  await context.loadCollaboration(1);
  assert.match(root.textContent, /Collaboration \(1\)/);
  assert.match(root.textContent, /Manager instruction.*Review renewal/);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Mark read"; })[0].events.click();
  assert.equal(read, true);
  assert.ok(requests.some(function (item) { return item.url === "/api/collaboration/notifications/4/read" && item.method === "PATCH"; }));
  const search = findAll(root, function (node) { return node.tag === "input" && node.attributes.placeholder === "Comment or company"; })[0];
  search.events.input({ target: { value: "renewal" } });
  await findAll(root, function (node) { return node.tag === "form" && findAll(node, function (child) { return child === search; }).length; })[0]
    .events.submit({ preventDefault: function () {} });
  assert.ok(requests.some(function (item) { return item.url.includes("q=renewal"); }));
});

test("customer conversations show registry visibility and send replies and mentions", async function () {
  const root = new Element("root");
  const requests = [];
  const items = [{ id: 21, customer_record_id: 7, company: "Example", body: "Please call",
    kind: "instruction", author_name: "Manager", created_at: "2026-03-01T10:00:00Z" }];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push({ url: url, method: options.method, body: options.body && JSON.parse(options.body) });
      let data;
      if (options.method === "POST") data = { id: 22 };
      else if (url.startsWith("/api/collaboration/comments?customer_record_id=")) data = { items: items, page: 1, pages: 1 };
      else if (url === "/api/customer-records/7") data = { id: 7, company: "Example" };
      else if (url === "/api/customer-records/7/collaboration/people") data = [{ id: 3, name: "Manager" }];
      else if (url === "/api/collaboration/notifications") data = { items: [], unread_count: 0 };
      else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return data; } };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.view = "collaboration";
  await context.openCustomerConversation(7);
  assert.match(root.textContent, /Customer conversation: Example/);
  assert.match(root.textContent, /manager's team/);
  const section = findAll(root, function (node) { return node.tag === "section" && node.textContent.includes("Customer conversation: Example"); })[0];
  findAll(section, function (node) { return node.tag === "button" && node.textContent === "Reply"; })[0].events.click();
  assert.match(root.textContent, /Replying to comment #21/);
  const textarea = findAll(root, function (node) { return node.tag === "textarea" && node.attributes.maxlength === "2000"; })[0];
  textarea.events.input({ target: { value: "Calling today" } });
  const mention = findAll(root, function (node) { return node.tag === "input" && node.attributes.type === "checkbox"; })[0];
  mention.events.change({ target: { checked: true } });
  const form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Customer comment"); })[0];
  await form.events.submit({ preventDefault: function () {} });
  const posted = requests.find(function (item) { return item.method === "POST"; });
  assert.equal(posted.url, "/api/customer-records/7/collaboration/comments");
  assert.deepEqual(posted.body, { kind: "comment", body: "Calling today", mentions: [3], reply_to: 21 });
});

test("private collaboration opens a conversation and searches its messages", async function () {
  const root = new Element("root"), requests = [];
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push({ url: url, method: options.method });
      let data;
      if (url.startsWith("/api/collaboration/threads?page=")) data = {
        items: [{ id: 8, title: "Deal room", company: "Example", kind: "war_room" }], page: 1, pages: 1, total: 1
      };
      else if (url === "/api/collaboration/thread-notifications") data = { items: [], unread_count: 0 };
      else if (url === "/api/collaboration/threads/8") data = {
        id: 8, title: "Deal room", company: "Example", kind: "war_room", created_by: 3, lead_id: 7, members: [{ id: 2, name: "Sales" }]
      };
      else if (url.startsWith("/api/collaboration/threads/8/messages?")) data = {
        items: [{ id: 9, author_name: "Manager", kind: "text", body: "Review pricing", created_at: "2026-03-01T10:00:00Z" }], page: 1, pages: 1
      };
      else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return data; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 2, name: "Sales", role: "sales" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.view = "collaboration";
  await context.loadThreads(1);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Deal room"; })[0].events.click();
  assert.match(root.textContent, /Review pricing/);
  const searchForm = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Search this conversation"); })[0];
  const search = findAll(searchForm, function (node) { return node.tag === "input"; })[0];
  search.events.input({ target: { value: "pricing" } });
  await searchForm.events.submit({ preventDefault: function () {} });
  assert.ok(requests.some(function (item) { return item.url.includes("/messages?q=pricing"); }));
});

test("collaboration shows unread context and explicitly copies messages to lead actions", async function () {
  const root = new Element("root"), requests = [];
  let unread = 2, actionDone = false;
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: { getElementById: function () { return root; }, createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); } },
    fetch: async function (url, options) {
      requests.push({ url: url, method: options.method, body: options.body && JSON.parse(options.body) });
      let data;
      if (options.method === "PATCH") {
        if (url.endsWith("/action")) actionDone = true;
        else if (url.endsWith("/read")) unread = 0;
        data = { ok: true };
      }
      else if (options.method === "POST") data = { id: 12 };
      else if (url === "/api/leads/7") data = { id: 7, company: "Example", owner_id: 2, next_followup: "2026-03-10", followup_defer_reason: "" };
      else if (url === "/api/collaboration/actions") data = {
        counts: { pending: actionDone ? 0 : 1, approvals: actionDone ? 0 : 1, completed: actionDone ? 1 : 0, overdue: actionDone ? 0 : 1 },
        items: [{ message_id: 9, thread_id: 8, author_name: "Sales", company: "Example", body: "Call tomorrow",
          category: "approval_required", priority: "urgent", status: actionDone ? "approved" : "waiting", due_at: "2000-01-01T10:00:00.000Z" }], limit: 50 };
      else if (url === "/api/collaboration/since-login") data = { since: "2026-03-01T00:00:00Z",
        items: [{ type: "message", actor: "Sales", company: "Example", subject: "Deal room", thread_id: 8, created_at: "2026-03-01T10:00:00Z" }], limit: 50 };
      else if (url.startsWith("/api/collaboration/threads?page=")) data = {
        items: [{ id: 8, title: "Deal room", company: "Example", kind: "war_room", unread_count: unread,
          latest: { author_name: "Sales", body: "Call tomorrow" } }], page: 1, pages: 1, total: 1 };
      else if (url === "/api/collaboration/thread-notifications") data = { items: [], unread_count: unread };
      else if (url === "/api/collaboration/threads/8") data = {
        id: 8, title: "Deal room", company: "Example", kind: "war_room", created_by: 3, lead_id: 7,
        members: [{ id: 3, name: "Manager" }, { id: 2, name: "Sales", action_eligible: true }] };
      else if (url.startsWith("/api/collaboration/threads/8/messages?")) data = {
        items: [{ id: 9, author_id: 2, author_name: "Sales", kind: "text", body: "Call tomorrow", created_at: "2026-03-01T10:00:00Z" },
          { id: 10, author_id: 3, author_name: "Manager", kind: "text", body: "Please review", created_at: "2026-03-01T10:01:00Z", receipts: { read: 1, total: 1 } }], page: 1, pages: 1 };
      else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return data; } };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 3, name: "Manager", role: "manager" };
  context.S.config = { currency: "$", features: { COLLABORATION: true } };
  context.S.view = "collaboration";
  await context.loadThreads(1);
  await context.loadCollaborationAttention();
  assert.match(root.textContent, /2 unread/);
  assert.match(root.textContent, /Sales: Call tomorrow/);
  assert.match(root.textContent, /1 approvals/);
  assert.match(root.textContent, /Overdue/);
  assert.match(root.textContent, /waiting/);
  assert.match(root.textContent, /Message · Sales · Example/);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Approve"; })[0].events.click();
  assert.ok(requests.some(function (item) { return item.url === "/api/collaboration/threads/8/messages/9/action" && item.body.status === "approved"; }));
  assert.match(root.textContent, /1 completed actions/);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Deal room"; })[0].events.click();
  assert.match(root.textContent, /Read 1\/1/);
  const quickReply = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Quick reply"); })[0];
  assert.ok(quickReply);
  assert.equal(findAll(root, function (node) {
    return node.tag === "details" && findAll(node, function (child) { return child === quickReply; }).length;
  }).length, 0);
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Create request"; })[0].events.click();
  let requestForm = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Create request from message"); })[0];
  const selects = findAll(requestForm, function (node) { return node.tag === "select"; });
  selects[0].events.change({ target: { value: "approval_required" } });
  selects[1].events.change({ target: { value: "urgent" } });
  selects[2].events.change({ target: { value: "2" } });
  await requestForm.events.submit({ preventDefault: function () {} });
  assert.deepEqual(requests.find(function (item) { return item.url === "/api/collaboration/threads/8/messages" && item.method === "POST"; }).body,
    { body: "Call tomorrow", action: { category: "approval_required", priority: "urgent", assignee_id: 2 } });
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Assign instruction"; })[0].events.click();
  assert.match(root.textContent, /other authorized lead users can see it/);
  let form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Assign instruction to lead owner"); })[0];
  await form.events.submit({ preventDefault: function () {} });
  assert.deepEqual(requests.find(function (item) { return item.url === "/api/leads/7/collaboration/comments"; }).body,
    { kind: "instruction", body: "Call tomorrow", mentions: [], reply_to: null });
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Create activity"; })[0].events.click();
  form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Create lead activity"); })[0];
  await form.events.submit({ preventDefault: function () {} });
  assert.deepEqual(requests.find(function (item) { return item.url === "/api/leads/7/activities"; }).body, { type: "note", note: "Call tomorrow" });
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Schedule meeting"; })[0].events.click();
  form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Schedule meeting from message"); })[0];
  findAll(form, function (node) { return node.tag === "input" && node.attributes.type === "datetime-local"; })[0]
    .events.input({ target: { value: "2099-01-01T10:00" } });
  await form.events.submit({ preventDefault: function () {} });
  assert.deepEqual(requests.find(function (item) { return item.url === "/api/leads/7/my-day-events"; }).body,
    { kind: "meeting", due_at: "2099-01-01T10:00", source_thread_id: 8, source_message_id: 9 });
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Create follow-up"; })[0].events.click();
  form = findAll(root, function (node) { return node.tag === "form" && node.textContent.includes("Create follow-up from message"); })[0];
  assert.match(form.textContent, /Current: 2026-03-10/);
  findAll(form, function (node) { return node.tag === "input" && node.attributes.type === "date"; })[0]
    .events.input({ target: { value: "2026-03-12" } });
  await form.events.submit({ preventDefault: function () {} });
  assert.deepEqual(requests.find(function (item) { return item.url === "/api/leads/7" && item.method === "PATCH"; }).body,
    { collaboration_followup: { thread_id: 8, message_id: 9, owner_id: 2, expected_followup: "2026-03-10", expected_defer_reason: "", due_date: "2026-03-12" } });
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Mark conversation read"; })[0].events.click();
  assert.ok(requests.some(function (item) { return item.url === "/api/collaboration/threads/8/read" && item.method === "PATCH"; }));
  assert.doesNotMatch(root.textContent, /2 unread/);
});

test("sales can select a recommended prospect and review duplicate warnings", async function () {
  const root = new Element("root");
  const prospect = { id: 8, manager_id: 3, company: "Example Corp", contact: "Alex", email: "alex@example.test", phone: "555-0101",
    industry: "Aerospace", website: "https://example.test", country: "US", city: "Seattle", record_type: "Suspect", estimated_value: 2500 };
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url) {
      let data;
      if (url.includes("recommendation=value")) data = { items: [prospect] };
      else if (url.includes("recommendation=")) data = { items: [] };
      else if (url === "/api/customer-records/8/history") data = { leads: [{ id: 4 }], activities: [{ created_at: "2026-03-01T10:00:00Z", type: "call", note: "Conversation" }] };
      else if (url.startsWith("/api/leads/duplicates?")) data = { matches: [{ company: "Example Corp", owner_name: "Sales", reasons: ["company"] }], truncated: false };
      else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, json: async function () { return data; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 9, name: "Sales", role: "sales", manager_id: 3 };
  context.S.products = [{ id: 1, code: "P", name: "Product", active: true, price: 100, unit: "unit" }];
  context.S.config = { currency: "$", max_discount: 0.15, features: {}, territory_management_enabled: true };
  await context.openForm(null);
  const prospectButton = findAll(root, function (node) { return node.tag === "button" && node.textContent.includes("Example Corp"); })[0];
  assert.ok(prospectButton, "sales must see their manager's recommendations");
  prospectButton.events.click();
  await new Promise(setImmediate);
  assert.equal(context.S.form.customer_record_id, 8);
  assert.equal(context.S.form.industry, "Aerospace");
  assert.equal(context.S.form.website, "https://example.test");
  assert.equal(context.S.form.city, "Seattle");
  assert.match(root.textContent, /Relationship history.*Conversation/);
  assert.match(root.textContent, /Convert prospect to lead/);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Check for duplicates"; })[0].events.click();
  assert.match(root.textContent, /Potential duplicates.*Example Corp.*company/);
});

test("floating assistant selects a lead and saves a local draft", async function () {
  const root = new Element("root");
  let flag = "enabled";
  let saved = null;
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function (url, options) {
      let data;
      if (url === "/api/sales-assistant/usage") data = { total: saved ? 1 : 0 };
      else if (url.startsWith("/api/leads?")) data = { items: [{ id: 8, company: "Example", owner_name: "Sales" }] };
      else if (url === "/api/leads/8") data = { id: 8, company: "Example", industry: "Retail", stage: "New", country: "US", lines: [{ product_name: "Service" }] };
      else if (url === "/api/leads/8/sales-assistant") { saved = JSON.parse(options.body); data = { outputs: [{ label: "WhatsApp draft", text: "Hello Example" }] }; }
      else throw new Error("Unexpected request " + url);
      return { ok: true, status: 200, headers: { get: function (name) { return name === "X-LeadOx-AI-Copilot" ? flag : null; } },
        json: async function () { return data; } };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { id: 3, name: "Sales", email: "sales@example.test", role: "sales" };
  context.S.config = { currency: "$", features: { AI_COPILOT: true } };
  context.S.view = "account";
  context.render();
  findAll(root, function (node) { return node.tag === "button" && node.textContent === "Sales Assistant"; })[0].events.click();
  await new Promise(setImmediate);
  assert.match(root.textContent, /Local templates, not AI-generated/);
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Search leads"; })[0].events.click();
  await findAll(root, function (node) { return node.tag === "button" && node.textContent === "Example · Sales"; })[0].events.click();
  const panel = findAll(root, function (node) { return node.attributes.id === "sales-assistant-panel"; })[0];
  const selects = findAll(panel, function (node) { return node.tag === "select"; });
  selects[0].events.change({ target: { value: "whatsapp" } });
  findAll(panel, function (node) { return node.tag === "textarea"; })[0].events.input({ target: { value: "slow reporting" } });
  await findAll(panel, function (node) { return node.tag === "form"; })[0].events.submit({ preventDefault: function () {} });
  assert.equal(saved.kind, "whatsapp");
  assert.equal(saved.product, "Service");
  assert.equal(saved.pain_points, "slow reporting");
  assert.match(root.textContent, /WhatsApp draftHello Example/);
  assert.match(root.textContent, /Drafts generated for accessible leads: 1/);
  flag = "disabled";
  await context.api("GET", "/api/sales-assistant/usage");
  assert.doesNotMatch(root.textContent, /Sales Assistant/);
  assert.equal(context.S.assistant, null);
});

test("forecasting is removed from tenant views when the server disables it", async function () {
  const root = new Element("root");
  const context = vm.createContext({
    URLSearchParams: URLSearchParams,
    document: {
      getElementById: function () { return root; },
      createElement: function (tag) { return new Element(tag); },
      createTextNode: function (text) { return new Element("#text", text); }
    },
    fetch: async function () {
      return {
        ok: false, status: 403,
        headers: { get: function () { return "disabled"; } },
        json: async function () { return { code: "FEATURE_DISABLED", feature: "FORECASTING", error: "Forecasting is not enabled" }; }
      };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ""), context);
  context.S.me = { name: "Tenant admin", role: "admin" };
  context.S.config = { currency: "$", features: { FORECASTING: true } };
  context.S.targetSummary = {
    year: 2026, annual_target: 100, weight_source: "equal",
    totals: { actual: 50, weighted_forecast: 80 },
    months: [{ month: 1, target: 100, actual: 50, weighted_forecast: 80, attainment: 50 }]
  };
  assert.equal(await context.loadForecast(), null);
  assert.equal(context.S.config.features.FORECASTING, false);
  const summary = context.targetSummaryView();
  assert.match(summary.textContent, /Annual target/);
  assert.doesNotMatch(summary.textContent, /Weighted forecast/);
});
