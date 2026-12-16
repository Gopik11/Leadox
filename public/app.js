"use strict";

var STAGES = ["New", "Contacted", "Qualified", "Proposal", "Negotiation", "Won", "Lost"];
var OPEN = ["New", "Contacted", "Qualified", "Proposal", "Negotiation"];
var STAGE_GUIDANCE = {
  New: "Capture the opportunity and plan the first outreach.",
  Contacted: "Record the conversation and agree on a next step.",
  Qualified: "Confirm the need, fit, decision process, and timing.",
  Proposal: "Share a tailored solution and commercial proposal.",
  Negotiation: "Resolve open questions and agree on final terms.",
  Won: "Record the successful close and prepare the handoff.",
  Lost: "Close the opportunity and record why it did not convert."
};
var SOURCES = ["Website", "Referral", "LinkedIn", "Event", "Cold outreach", "Other"];
var ACTIVITY_TYPES = ["call", "email", "meeting", "note", "task"];

var S = {
  me: null, config: { currency: "$", max_discount: 0.15, territory_management_enabled: false },
  products: [], leads: [], leadsTotal: 0, leadsPage: 1, leadsPageSize: 25,
  followups: [], followupsTotal: 0, followupsPage: 1, overview: null, forecast: null, forecastPeriod: "month", users: [], teamUsers: [],
  managerDashboard: null, managerDashboardError: "", managerDashboardLoading: false, managerFollowupSaving: null, managerSnapshotSaving: false,
  myDay: null, myDayError: "", myDayLoading: false, myDaySaving: false, myDayNotes: {},
  myDaySearchOpen: false, myDaySearch: "", myDaySearchResults: null, myDayProductSearchOpen: false, myDayProductSearch: "", myDayProductResults: null,
  calendar: null, calendarError: "", calendarLoading: false, calendarView: "month",
  calendarDate: new Date().toISOString().slice(0, 10),
  notifications: null, notificationsError: "", notificationsLoading: false, notificationsSaving: false,
  notificationThreads: null, notificationThreadsError: "", notificationFilter: "all",
  density: "compact", densityKey: "", densityError: "", sidebarCollapsed: false,
  collaboration: { items: [], total: 0, page: 1, pages: 0, query: "", error: "", loading: false },
  collaborationNotifications: null, collaborationNotificationsError: "", collaborationLead: null, customerCollaboration: null,
  threads: null,
  managerTeamSort: "revenue",
  territories: [], targetSummary: null, targetYear: new Date().getFullYear(), targetForm: null, territoryForm: null,
  customerRecords: [], customerData: null, customerPage: 1, customerSearch: "", registryManagerId: null,
  registryFile: null, registryImportResult: null,
  guidedImport: null,
  company: null,
  inviteToken: null, inviteForm: null, invitationResult: null,
  productImportFile: null, productImportResult: null,
  onboarding: null, onboardingStep: 0,
  assistant: null, copilot: null,
  coaching: null, coachingError: "", coachingLoading: false, coachingSaving: false, coachingGoals: null,
  market: null, marketFollowups: [], marketError: "", marketLoading: false, marketSaving: false, marketPage: 1,
  marketFilters: { kind: "", industry: "", country: "", territory: "", product_category: "", bookmarked: false },
  marketDraft: { kind: "news", title: "", summary: "", source_url: "", industry: "", country: "", territory: "", product_category: "", event_date: "" },
  tenantRecords: [], tenantRecordsLoaded: false, tenantCreated: null,
  subscriptionRequests: null, subscriptionRequestsError: "", subscriptionRequestsLoading: false,
  selectedSubscriptionRequest: null, tenantRequestDraft: null,
  auditLogOpen: false, auditLog: null, auditLogPage: 1, auditLogLoading: false, auditLogError: "",
  platformActivity: null, platformActivityPage: 1, platformActivityLoading: false, platformActivityError: "",
  platformActivityFilters: { from: "", to: "", workspace_id: "", event_type: "" },
  featureCatalog: null, featureCatalogLoading: false, featureCatalogError: "",
  featureFilters: { search: "", category: "", sort: "name" },
  featureWorkspace: null, featureWorkspaceId: null, featureWorkspacePage: 1, featureWorkspaceLoading: false,
  featureWorkspaceError: "", featureDraft: null, featureSaving: false, featureMessage: "",
  subscriptionOverview: null, subscriptionPlans: [], subscriptionOverviewLoading: false, subscriptionOverviewError: "",
  subscriptionWorkspace: null, subscriptionWorkspaceId: null, subscriptionWorkspacePage: 1,
  subscriptionWorkspaceLoading: false, subscriptionWorkspaceError: "", subscriptionDraft: null,
  subscriptionSaving: false, subscriptionMessage: "",
  view: "dashboard", mobileMore: false, mobileTaskFocus: false, filters: { stage: "", product: "", owner: "", q: "" },
  form: null, pform: null, uform: null, report: null, rfrom: "", rto: "",
  msg: "", err: ""
};
var root = document.getElementById("root");
var actWrap = null;
var searchTimer = null;
var customerSearchTimer = null;
var customerSearchVersion = 0;
var auditLogVersion = 0;
var platformActivityVersion = 0;
var featureCatalogVersion = 0;
var featureWorkspaceVersion = 0;
var featureSaveVersion = 0;
var subscriptionOverviewVersion = 0;
var subscriptionWorkspaceVersion = 0;
var subscriptionSaveVersion = 0;
var managerDashboardVersion = 0;
var myDayVersion = 0;
var calendarVersion = 0;
var notificationsVersion = 0;
var coachingVersion = 0;
var marketVersion = 0;
var marketSaveVersion = 0;
var notificationsBadge = null;
var mobileNotificationsBadge = null;
var myDayAlertSummary = null;
var collaborationBadge = null;
var collaborationVersion = 0;
var collaborationNotificationsVersion = 0;
var commandDialog = null;
var commandUser = null;
var commandFeatures = "";
var PLATFORM_ACTIVITY_EVENTS = [
  ["WORKSPACE_CREATED", "Workspace created"],
  ["WORKSPACE_SUSPENDED", "Workspace suspended"],
  ["WORKSPACE_REACTIVATED", "Workspace reactivated"],
  ["TENANT_ADMIN_CREATED", "Tenant admin created"],
  ["TENANT_ADMIN_LOGIN", "Tenant admin logged in"],
  ["FEATURE_ENABLED", "Feature enabled"],
  ["FEATURE_DISABLED", "Feature disabled"],
  ["SUBSCRIPTION_CREATED", "Subscription created"],
  ["SUBSCRIPTION_CHANGED", "Subscription changed"],
  ["SUBSCRIPTION_RENEWED", "Subscription renewed"],
  ["SUBSCRIPTION_SUSPENDED", "Subscription suspended"]
];

// ---------- helpers ----------
function add(n, kid) {
  if (kid === null || kid === undefined || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach(function (k) { add(n, k); }); return; }
  if (kid.nodeType) n.appendChild(kid); else n.appendChild(document.createTextNode(String(kid)));
}

function el(tag, attrs) {
  var n = document.createElement(tag);
  var after = null;
  var kids = Array.prototype.slice.call(arguments, 2);
  Object.keys(attrs || {}).forEach(function (k) {
    var v = attrs[k];
    if (v === null || v === undefined || v === false) return;
    if (k === "class") n.className = v;
    else if (k.indexOf("on") === 0) n.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value") after = v;
    else if (k === "checked") n.checked = true;
    else if (v === true) n.setAttribute(k, "");
    else n.setAttribute(k, v);
  });
  add(n, kids);
  if (after !== null) n.value = after;
  return n;
}

function label(text, input) { return el("label", {}, el("span", {}, text), input); }
function money(n) { return S.config.currency + Math.round(n || 0).toLocaleString("en-US"); }
function roleName(role) {
  if (role === "superadmin") return "Superadmin";
  if (role === "admin") return "Admin";
  if (role === "manager") return "Sales Manager";
  if (role === "viewer") return "Read Only";
  return "Sales Executive";
}
function canAssignLeads() { return S.me.role === "admin" || S.me.role === "manager"; }
function loadDensityPreference() {
  var key = "leadox.display-density." + S.me.tenant_id + "." + S.me.id;
  if (S.densityKey === key) return;
  S.densityKey = key; S.density = "compact"; S.densityError = "";
  try {
    if (typeof localStorage === "undefined") {
      S.densityError = "Display preference is unavailable in this browser.";
      return;
    }
    var saved = localStorage.getItem(key);
    if (["comfortable", "compact", "ultra"].indexOf(saved) !== -1) S.density = saved;
  } catch (error) {
    S.densityError = "Display preference is unavailable in this browser.";
    console.warn("Could not read display preference:", error);
  }
}
function isOpen(l) { return OPEN.indexOf(l.stage) >= 0; }
function sum(a) { return a.reduce(function (s, l) { return s + l.value; }, 0); }
function productById(id) { return S.products.filter(function (p) { return p.id === Number(id); })[0]; }
function pct(v) { return v === null || v === undefined ? "n/a" : v + "%"; }

function todayStr() {
  var d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function daysUntil(s) { return Math.round((Date.parse(s) - Date.parse(todayStr())) / 86400000); }
function dueTag(l) {
  if (!l.next_followup) return isOpen(l) ? (l.followup_defer_reason ? "Deferred: " + l.followup_defer_reason : "Needs next action") : "No date";
  if (isOpen(l)) {
    var d = daysUntil(l.next_followup);
    if (d < 0) return el("span", {}, l.next_followup + " ", el("span", { class: "tag late" }, "overdue"));
    if (d === 0) return el("span", {}, l.next_followup + " ", el("span", { class: "tag today" }, "today"));
  }
  return l.next_followup;
}

function opportunityHealthBadge(health) {
  if (!health) return "Not scored";
  var statusClass = health.status.toLowerCase().replace(/\s+/g, "-");
  var reasons = health.factors.map(function (factor) { return factor.label + ": " + factor.reason; }).join("; ");
  return el("span", { class: "tag opportunity-health-badge health-" + statusClass,
    title: reasons || "No scored risk factors. Score may have unassessed signals." },
  health.score + " · " + health.status);
}

function opportunityHealthCell(health) {
  if (!health) return "Not scored";
  return el("div", { class: "opportunity-health-cell" },
    opportunityHealthBadge(health),
    el("small", { class: "opportunity-health-recommendation" }, health.recommended_next_action));
}

function opportunityHealthPanel(lead) {
  var health = lead && lead.opportunity_health;
  if (!health) return null;
  return el("section", { class: "card opportunity-health-panel", "aria-label": "Opportunity health" },
    el("div", { class: "opportunity-health-heading" },
      el("h3", {}, "Opportunity Health"),
      el("strong", {}, health.score + " / 100"),
      opportunityHealthBadge(health)),
    el("p", { class: "muted" }, "Rule-based score. " + health.score_basis),
    health.factors.length ? el("ul", { class: "opportunity-health-factors" }, health.factors.map(function (factor) {
      return el("li", {}, el("strong", {}, factor.label + " (−" + factor.points + ")"), ": " + factor.reason);
    })) : el("p", {}, "No risk factors found in the assessed records."),
    el("p", {}, el("strong", {}, "Recommended next action: "), health.recommended_next_action),
    el("p", { class: "muted" }, health.recommended_action_reason),
    health.unassessed_factors.length ? el("details", {}, el("summary", {}, "Unassessed signals (" + health.unassessed_factors.length + ")"),
      el("ul", {}, health.unassessed_factors.map(function (factor) {
        return el("li", {}, factor.reason);
      }))) : null,
    el("p", { class: "muted" }, health.data_scope_note));
}

function opportunityHealthList(title, rows, ariaLabel) {
  return el("section", { class: "card opportunity-health-list", "aria-label": ariaLabel || title },
    el("h3", {}, title),
    el("p", { class: "muted" }, "Explainable rule-based health; only logged activity and visible scheduled actions are assessed."),
    rows && rows.length ? el("ul", {}, rows.map(function (lead) {
      var health = lead.opportunity_health;
      return el("li", {},
        el("div", { class: "opportunity-health-heading" },
          el("button", { type: "button", onClick: function () { return openMyDayLead(lead.id); } }, lead.company),
          opportunityHealthBadge(health)),
        el("p", {}, health.factors.length ?
          health.factors.slice(0, 2).map(function (factor) { return factor.label + ": " + factor.reason; }).join(" · ") :
          "No scored risk factors in the assessed records."),
        el("small", {}, "Next: " + health.recommended_next_action),
        health.recommended_action_reason ? el("small", { class: "opportunity-health-recommendation-reason" },
          health.recommended_action_reason) : null);
    })) : el("p", {}, "None."));
}

function options(list, selected) {
  return list.map(function (o) {
    var v = typeof o === "string" ? o : o.value;
    var t = typeof o === "string" ? o : o.label;
    return el("option", { value: v }, t);
  });
}

function table(cols, rows, rightCols, onRow) {
  rightCols = rightCols || [];
  var head = el("tr", { role: "row" }, cols.map(function (c, i) { return el("th", { scope: "col", role: "columnheader", class: rightCols.indexOf(i) >= 0 ? "r" : "" }, c); }));
  var body = rows.map(function (r, ri) {
    var activate = function () { onRow(ri); };
    var tr = el("tr", {
      class: onRow ? "click" : "",
      role: "row",
      tabindex: onRow ? "0" : null,
      "aria-label": onRow ? "Open " + (typeof r[0] === "string" ? r[0] : "record") : null,
      onKeydown: onRow ? function (e) {
        if (e.target === tr && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); activate(); }
      } : null
    }, r.map(function (c, i) { return el("td", { role: "cell", class: rightCols.indexOf(i) >= 0 ? "r" : "", "data-label": cols[i] || "Actions" }, c); }));
    if (onRow) tr.addEventListener("click", function (event) {
      if (event.target && event.target.closest && event.target.closest("a, button, input, select, textarea")) return;
      activate();
    });
    return tr;
  });
  return el("div", { class: "table-wrap" }, el("table", { role: "table" }, el("thead", { role: "rowgroup" }, head), el("tbody", { role: "rowgroup" }, body)));
}

function barRow(name, value, max, text) {
  var fill = el("div", { class: "fill" });
  fill.style.width = (max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0) + "%";
  return el("div", { class: "bar-row" }, el("span", {}, name), el("div", { class: "track" }, fill), el("span", {}, text));
}

async function api(method, url, body) {
  var res = await fetch(url, {
    method: method,
    headers: { "Content-Type": "application/json", "X-Requested-With": "fetch" },
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin"
  });
  var forecasting = res.headers && res.headers.get("X-LeadOx-Forecasting");
  if (S.me && S.me.role !== "superadmin" && (forecasting === "enabled" || forecasting === "disabled")) {
    if (!S.config.features) S.config.features = {};
    var enabled = forecasting === "enabled";
    if (S.config.features.FORECASTING !== enabled) S.forecast = null;
    S.config.features.FORECASTING = enabled;
  }
  var copilot = res.headers && res.headers.get("X-LeadOx-AI-Copilot");
  if (S.me && S.me.role !== "superadmin" && (copilot === "enabled" || copilot === "disabled")) {
    if (!S.config.features) S.config.features = {};
    var changed = S.config.features.AI_COPILOT !== (copilot === "enabled");
    S.config.features.AI_COPILOT = copilot === "enabled";
    if (copilot === "disabled") {
      S.assistant = null; S.copilot = null;
      if (S.view === "copilot") S.view = "dashboard";
    }
    var collaboration = res.headers && res.headers.get("X-LeadOx-Collaboration");
    if (S.me && (collaboration === "enabled" || collaboration === "disabled")) {
      if (!S.config.features) S.config.features = {};
      var collaborationChanged = S.config.features.COLLABORATION !== (collaboration === "enabled");
      S.config.features.COLLABORATION = collaboration === "enabled";
      if (collaboration === "disabled") {
        S.collaborationLead = null; S.customerCollaboration = null; S.collaborationNotifications = null; S.notificationThreads = null; S.threads = null;
        if (S.view === "collaboration") S.view = "dashboard";
      }
      if (collaborationChanged) render();
    }
    if (changed) render();
  }
  var data = await res.json().catch(function () { return {}; });
  if (res.status === 401 && url !== "/api/login" && url !== "/api/me") {
    coachingVersion++; marketVersion++; marketSaveVersion++; S.coaching = null; S.coachingGoals = null; S.coachingSaving = false;
    S.market = null; S.marketFollowups = []; S.marketError = ""; S.marketSaving = false;
    S.marketFilters = { kind: "", industry: "", country: "", territory: "", product_category: "", bookmarked: false };
    S.marketDraft = { kind: "news", title: "", summary: "", source_url: "", industry: "", country: "", territory: "", product_category: "", event_date: "" };
    S.me = null; S.assistant = null; S.copilot = null; S.invitationResult = null; S.inviteForm = null;
    S.company = null; S.companyLogoChange = undefined; S.guidedImport = null; S.productImportFile = null;
    collaborationVersion++; collaborationNotificationsVersion++; S.collaborationLead = null; S.customerCollaboration = null; S.collaborationNotifications = null;
    S.notificationThreads = null; S.threads = null;
    S.collaboration = { items: [], total: 0, page: 1, pages: 0, query: "", error: "", loading: false };
    S.onboarding = null; S.err = "Please sign in again"; render();
  }
  if (!res.ok) {
    var e = new Error(data.error || "Request failed");
    e.data = data;
    e.status = res.status;
    throw e;
  }
  return data;
}

async function loadLeadPage(page) {
  var f = S.filters;
  var params = new URLSearchParams({
    page: String(page || 1),
    page_size: String(S.leadsPageSize),
    q: f.q,
    stage: f.stage,
    product: f.product,
    owner: f.owner
  });
  var data = await api("GET", "/api/leads?" + params.toString());
  S.leads = data.items;
  S.leadsTotal = data.total;
  S.leadsPage = data.page;
}

async function loadFollowupPage(page) {
  var params = new URLSearchParams({ page: String(page || 1), page_size: "25", open_only: "true", sort: "followup" });
  var data = await api("GET", "/api/leads?" + params.toString());
  S.followups = data.items;
  S.followupsTotal = data.total;
  S.followupsPage = data.page;
}

function forecastingEnabled() { return Boolean(S.config.features && S.config.features.FORECASTING); }

async function loadForecast() {
  if (!forecastingEnabled()) return null;
  try { return await api("GET", "/api/forecast?period=" + encodeURIComponent(S.forecastPeriod)); }
  catch (error) {
    if (error.data && error.data.code === "FEATURE_DISABLED" && error.data.feature === "FORECASTING") return null;
    throw error;
  }
}

async function loadAll() {
  var r = await Promise.all([
    api("GET", "/api/products"),
    api("GET", "/api/overview"),
    api("GET", "/api/leads?page=1&page_size=" + S.leadsPageSize),
    loadForecast(),
    api("GET", "/api/targets/" + S.targetYear)
  ]);
  S.products = r[0];
  S.overview = r[1];
  S.leads = r[2].items;
  S.leadsTotal = r[2].total;
  S.leadsPage = r[2].page;
  S.forecast = r[3];
  S.targetSummary = r[4];
  if (S.me.role === "admin") S.users = await api("GET", "/api/users");
  if (S.me.role === "manager") S.teamUsers = await api("GET", "/api/team");
  if (S.config.territory_management_enabled) S.territories = await api("GET", "/api/territories");
  var customerData = await api("GET", "/api/customer-records?active_only=true&page=1&page_size=100");
  S.customerRecords = customerData.items;
  if (S.me.role === "manager") await loadManagerDashboard();
  if (S.me.role === "sales") {
    await loadMyDay();
    loadCalendar();
    if (S.config.features && S.config.features.COLLABORATION) loadCollaborationAttention();
    await loadCoaching();
  }
  if (S.me.role !== "viewer") await loadNotifications();
  if (S.config.features && S.config.features.COLLABORATION) await loadCollaborationNotifications();
  if (S.me.role === "admin") {
    var firstManager = S.users.filter(function (user) { return user.role === "manager" && user.active; })[0];
    S.registryManagerId = firstManager ? firstManager.id : null;
  }
}

async function loadMyDay() {
  var version = ++myDayVersion;
  S.myDayLoading = true; S.myDayError = "";
  try {
    var data = await api("GET", "/api/my-day");
    if (version !== myDayVersion) return;
    S.myDay = data;
  } catch (error) {
    if (version !== myDayVersion) return;
    S.myDay = null; S.myDayError = error.message;
  }
  S.myDayLoading = false;
  render();
  if (S.mobileTaskFocus && S.view === "dashboard") scrollMyDayTasks();
}

function scrollMyDayTasks() {
  var target = document.getElementById("my-day-tasks");
  if (target && target.scrollIntoView) {
    if (target.tagName === "DETAILS") target.open = true;
    S.mobileTaskFocus = false;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function myDayAction(task, action, due, nextDate, reason) {
  if (S.myDaySaving) return;
  S.myDaySaving = true; S.err = ""; render();
  var succeeded = false;
  try {
    await api("POST", "/api/my-day/actions", { key: task.key, action: action, due_at: due,
      next_followup: nextDate, followup_defer_reason: reason });
    S.overview = await api("GET", "/api/overview");
    await loadMyDay();
    await loadCoaching();
    if (S.view === "dashboard") {
      await loadCalendar();
      await loadNotifications();
    }
    S.msg = action === "complete" ? "Task completed." : "Task rescheduled.";
    succeeded = true;
  } catch (error) { S.err = error.message; }
  S.myDaySaving = false; render();
  return succeeded;
}

async function openMyDayLead(id) {
  try { await openForm(await api("GET", "/api/leads/" + id)); }
  catch (error) { S.err = error.message; render(); }
}

async function addMyDayNote(task) {
  if (S.myDaySaving) return;
  var note = (S.myDayNotes[task.key] || "").trim();
  if (!note) { S.err = "Enter a note before saving."; render(); return; }
  var user = S.me;
  S.myDaySaving = true; S.err = ""; render();
  try {
    await api("POST", "/api/leads/" + task.lead_id + "/activities", { type: "note", note: note });
    if (S.me !== user) return;
    delete S.myDayNotes[task.key];
    S.msg = "Note saved.";
    await loadMyDay();
  } catch (error) { if (S.me === user) S.err = error.message; }
  finally { if (S.me === user) { S.myDaySaving = false; render(); } }
}

function calendarRange() {
  var d = new Date(S.calendarDate + "T00:00:00Z");
  var start = new Date(d.getTime()), end = new Date(d.getTime());
  if (S.calendarView === "week") start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (S.calendarView === "month" || S.calendarView === "agenda") {
    start.setUTCDate(1);
    if (S.calendarView === "month") start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  }
  end = new Date(start.getTime());
  if (S.calendarView === "week") end.setUTCDate(end.getUTCDate() + 6);
  if (S.calendarView === "month") end.setUTCDate(end.getUTCDate() + 41);
  if (S.calendarView === "agenda") { end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0); }
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

async function loadCalendar() {
  var version = ++calendarVersion;
  var range = calendarRange();
  S.calendarLoading = true; S.calendarError = ""; S.calendar = null; render();
  try {
    var data = await api("GET", "/api/calendar?from=" + range.from + "&to=" + range.to);
    if (version !== calendarVersion) return;
    S.calendar = data;
  } catch (error) {
    if (version !== calendarVersion) return;
    S.calendarError = error.message;
  }
  S.calendarLoading = false; render();
}

function unreadAlertSummary() {
  if (!S.notifications) return S.notificationsError ? "Unread reminders unavailable" : "Loading unread reminders...";
  var count = S.notifications.unread_count;
  if (!(S.config.features && S.config.features.COLLABORATION)) return "Unread reminders: " + count;
  if (S.collaborationNotificationsError || S.notificationThreadsError) {
    return "Unread reminders: " + count + " · collaboration alert count unavailable";
  }
  if (!S.collaborationNotifications || !S.notificationThreads) {
    return "Unread reminders: " + count + " · collaboration alert count loading";
  }
  return "Unread reminders & alerts: " + (count + S.collaborationNotifications.unread_count + S.notificationThreads.unread_count);
}

function updateNotificationsBadge() {
  var count = (S.notifications ? S.notifications.unread_count : 0) +
    (S.collaborationNotifications ? S.collaborationNotifications.unread_count : 0) +
    (S.notificationThreads ? S.notificationThreads.unread_count : 0);
  var error = S.notificationsError || S.collaborationNotificationsError || S.notificationThreadsError;
  if (notificationsBadge) notificationsBadge.textContent = "Reminders" + (error ? " (!)" : count ? " (" + count + ")" : "");
  if (mobileNotificationsBadge) {
    mobileNotificationsBadge.textContent = "Alerts" + (error ? " (!)" : count ? " (" + count + ")" : "");
    mobileNotificationsBadge.setAttribute("aria-label", error ? "Some notifications unavailable" : "Reminders" + (count ? ": " + count + " unread" : ""));
  }
  if (myDayAlertSummary) myDayAlertSummary.textContent = unreadAlertSummary();
  updateCollaborationBadge();
}

async function loadNotifications() {
  var version = ++notificationsVersion, user = S.me;
  S.notificationsLoading = true; S.notificationsError = "";
  try {
    var data = await api("GET", "/api/notifications");
    if (version !== notificationsVersion || S.me !== user) return;
    S.notifications = data;
  } catch (error) {
    if (version !== notificationsVersion || S.me !== user) return;
    S.notifications = null; S.notificationsError = error.message;
  }
  if (S.config.features && S.config.features.COLLABORATION) {
    var sources = await Promise.allSettled([
      api("GET", "/api/collaboration/notifications"),
      api("GET", "/api/collaboration/thread-notifications")
    ]);
    if (version !== notificationsVersion || S.me !== user) return;
    S.collaborationNotifications = sources[0].status === "fulfilled" ? sources[0].value : null;
    S.collaborationNotificationsError = sources[0].status === "rejected" ? sources[0].reason.message : "";
    S.notificationThreads = sources[1].status === "fulfilled" ? sources[1].value : null;
    S.notificationThreadsError = sources[1].status === "rejected" ? sources[1].reason.message : "";
  } else {
    S.collaborationNotifications = null; S.notificationThreads = null;
    S.collaborationNotificationsError = ""; S.notificationThreadsError = "";
  }
  S.notificationsLoading = false;
  if (S.view === "notifications") render(); else updateNotificationsBadge();
}

async function updateReminderPreference(enabled) {
  if (S.notificationsSaving) return;
  S.notificationsSaving = true; S.err = ""; render();
  try {
    await api("PATCH", "/api/notifications/preferences", { email_enabled: enabled });
    await loadNotifications();
    S.msg = enabled ? "Email reminders enabled for future alerts." : "Email reminders disabled.";
  } catch (error) { S.err = error.message; }
  S.notificationsSaving = false; render();
}

async function updateNotification(source, id, action) {
  if (S.notificationsSaving) return;
  S.notificationsSaving = true; S.err = ""; render();
  try {
    var prefix = source === "comment" ? "/api/collaboration/notifications/" :
      source === "thread" ? "/api/collaboration/thread-notifications/" : "/api/notifications/";
    await api("PATCH", prefix + id + "/read", { action: action });
    await loadNotifications();
  } catch (error) { S.err = error.message; }
  S.notificationsSaving = false; render();
}

async function loadManagerDashboard() {
  var version = ++managerDashboardVersion;
  S.managerDashboardLoading = true; S.managerDashboardError = "";
  try {
    var data = await api("GET", "/api/manager/dashboard");
    if (version !== managerDashboardVersion) return;
    S.managerDashboard = data;
  } catch (error) {
    if (version !== managerDashboardVersion) return;
    S.managerDashboard = null; S.managerDashboardError = error.message;
  }
  S.managerDashboardLoading = false;
  render();
}

async function completeManagerFollowup(lead, nextDate, reason) {
  if (S.managerFollowupSaving !== null) return;
  S.managerFollowupSaving = lead.id; S.err = ""; render();
  try {
    await api("POST", "/api/leads/" + lead.id + "/followup-completions", {
      expected_followup: lead.next_followup, next_followup: nextDate, followup_defer_reason: reason
    });
    await Promise.all([loadManagerDashboard(), api("GET", "/api/overview").then(function (data) { S.overview = data; })]);
    S.msg = "Follow-up completed and next action recorded.";
  } catch (error) { S.err = error.message; }
  S.managerFollowupSaving = null; render();
}

async function captureManagerForecast() {
  if (S.managerSnapshotSaving) return;
  S.managerSnapshotSaving = true; S.err = ""; render();
  try {
    await api("POST", "/api/manager/forecast-snapshots", { period: S.forecastPeriod });
    await loadManagerDashboard();
    S.msg = "Forecast snapshot recorded.";
  } catch (error) { S.err = error.message; }
  S.managerSnapshotSaving = false; render();
}

async function boot() {
  document.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k" &&
        S.me && S.me.role !== "superadmin" && !S.me.must_change_password) {
      event.preventDefault();
      openCommandBar();
    }
  });
  setInterval(function () {
    if (S.me && S.me.role !== "superadmin" && S.me.role !== "viewer" && !S.me.must_change_password) loadNotifications();
    if (S.me && S.me.role !== "superadmin" && !S.me.must_change_password && S.config.features && S.config.features.COLLABORATION) loadCollaborationNotifications();
  }, 60000);
  var inviteMatch = /^#invite=([a-f0-9]{64})$/.exec(window.location.hash);
  if (inviteMatch) {
    S.inviteToken = inviteMatch[1];
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    render();
    return;
  }
  try {
    var r = await api("GET", "/api/me");
    S.me = r.user; S.config = r.config;
  } catch (e) {
    if (e.status !== 401) S.err = "Could not connect to the server: " + e.message;
    render();
    return;
  }
  try { await initializeAuthenticatedView(); }
  catch (e) { S.err = "Signed in, but data could not be loaded: " + e.message; }
  render();
}

async function initializeAuthenticatedView() {
  if (S.me.must_change_password) {
    S.view = "change-password";
    return;
  }
  if (S.me.role === "superadmin") {
    S.view = "tenants";
    await Promise.all([loadTenantRecords(), loadPlatformActivity(1), loadFeatureCatalog(), loadSubscriptionOverview(), loadSubscriptionRequests(1)]);
    return;
  }
  S.view = "dashboard";
  await loadAll();
  if (S.me.role === "admin") {
    S.onboarding = await api("GET", "/api/onboarding");
    if (S.onboarding.status === "started" || S.onboarding.status === "in_progress") S.view = "onboarding";
  }
}

async function loadSubscriptionOverview() {
  var version = ++subscriptionOverviewVersion;
  S.subscriptionOverviewLoading = true; S.subscriptionOverviewError = "";
  try {
    var results = await Promise.all([api("GET", "/api/superadmin/subscriptions?page=1"), api("GET", "/api/superadmin/plans")]);
    if (version !== subscriptionOverviewVersion) return;
    S.subscriptionOverview = results[0]; S.subscriptionPlans = results[1];
  } catch (error) {
    if (version !== subscriptionOverviewVersion) return;
    S.subscriptionOverview = null; S.subscriptionPlans = []; S.subscriptionOverviewError = error.message;
  }
  S.subscriptionOverviewLoading = false;
  render();
}

async function loadSubscriptionWorkspace(id, page, resetDraft) {
  var version = ++subscriptionWorkspaceVersion;
  S.subscriptionWorkspaceId = id; S.subscriptionWorkspacePage = page;
  S.subscriptionWorkspaceLoading = true; S.subscriptionWorkspaceError = "";
  if (resetDraft) S.subscriptionDraft = null;
  render();
  try {
    var result = await api("GET", "/api/superadmin/subscriptions/" + id + "?history_page=" + page);
    if (version !== subscriptionWorkspaceVersion) return;
    S.subscriptionWorkspace = result;
    if (!S.subscriptionDraft) {
      var subscription = result.subscription;
      S.subscriptionDraft = { plan_id: subscription.plan_id, status: subscription.status,
        start_date: subscription.start_date, renewal_date: subscription.renewal_date || "" };
    }
  } catch (error) {
    if (version !== subscriptionWorkspaceVersion) return;
    S.subscriptionWorkspace = null; S.subscriptionWorkspaceError = error.message;
  }
  S.subscriptionWorkspaceLoading = false;
  render();
}

async function saveSubscriptionWorkspace() {
  if (S.subscriptionSaving || !S.subscriptionWorkspace || !S.subscriptionDraft) return;
  var id = S.subscriptionWorkspaceId;
  var version = ++subscriptionSaveVersion;
  var draft = S.subscriptionDraft;
  S.subscriptionSaving = true; S.subscriptionWorkspaceError = ""; S.subscriptionMessage = "";
  render();
  try {
    var result = await api("PATCH", "/api/superadmin/subscriptions/" + id, {
      plan_id: Number(draft.plan_id), status: draft.status,
      start_date: draft.start_date, renewal_date: draft.renewal_date || null
    });
    if (version !== subscriptionSaveVersion || S.subscriptionWorkspaceId !== id) return;
    S.subscriptionMessage = result.updated ? "Subscription changes saved." : "No subscription changes to save.";
    await Promise.all([loadSubscriptionWorkspace(id, 1, true), loadSubscriptionOverview(), loadTenantRecords(),
      loadPlatformActivity(1), S.auditLogOpen ? loadAuditLog(1) : Promise.resolve()]);
  } catch (error) {
    if (version === subscriptionSaveVersion && S.subscriptionWorkspaceId === id) S.subscriptionWorkspaceError = error.message;
  } finally {
    if (version === subscriptionSaveVersion) { S.subscriptionSaving = false; render(); }
  }
}

async function loadFeatureCatalog() {
  var version = ++featureCatalogVersion;
  S.featureCatalogLoading = true; S.featureCatalogError = "";
  try {
    var result = await api("GET", "/api/superadmin/features");
    if (version !== featureCatalogVersion) return;
    S.featureCatalog = result;
  } catch (error) {
    if (version !== featureCatalogVersion) return;
    S.featureCatalog = null; S.featureCatalogError = error.message;
  }
  S.featureCatalogLoading = false;
  render();
}

async function loadFeatureWorkspace(id, page, resetDraft) {
  var version = ++featureWorkspaceVersion;
  S.featureWorkspaceId = id; S.featureWorkspacePage = page;
  S.featureWorkspaceLoading = true; S.featureWorkspaceError = "";
  if (resetDraft) S.featureDraft = null;
  render();
  try {
    var result = await api("GET", "/api/superadmin/tenants/" + id + "/features?history_page=" + page);
    if (version !== featureWorkspaceVersion) return;
    S.featureWorkspace = result;
    if (!S.featureDraft) S.featureDraft = {};
    result.features.forEach(function (feature) {
      if (!Object.prototype.hasOwnProperty.call(S.featureDraft, feature.code)) S.featureDraft[feature.code] = feature.override_enabled;
    });
  } catch (error) {
    if (version !== featureWorkspaceVersion) return;
    S.featureWorkspace = null; S.featureWorkspaceError = error.message;
  }
  S.featureWorkspaceLoading = false;
  render();
}

async function saveFeatureWorkspace() {
  if (S.featureSaving || !S.featureWorkspace) return;
  var id = S.featureWorkspaceId;
  var changes = S.featureWorkspace.features.filter(function (feature) {
    return S.featureDraft[feature.code] !== feature.override_enabled;
  }).map(function (feature) { return { code: feature.code, enabled: S.featureDraft[feature.code] }; });
  if (!changes.length) { S.featureMessage = "No feature changes to save."; render(); return; }
  var version = ++featureSaveVersion;
  S.featureSaving = true; S.featureWorkspaceError = ""; S.featureMessage = "";
  render();
  try {
    var result = await api("PATCH", "/api/superadmin/tenants/" + id + "/features", { features: changes });
    if (version !== featureSaveVersion || S.featureWorkspaceId !== id) return;
    S.featureMessage = result.updated + (result.updated === 1 ? " feature change saved." : " feature changes saved.");
    await Promise.all([loadFeatureWorkspace(id, 1, true), loadFeatureCatalog(), loadPlatformActivity(1),
      S.auditLogOpen ? loadAuditLog(1) : Promise.resolve()]);
  } catch (error) {
    if (version === featureSaveVersion && S.featureWorkspaceId === id) S.featureWorkspaceError = error.message;
  } finally {
    if (version === featureSaveVersion) {
      S.featureSaving = false;
      render();
    }
  }
}

async function loadPlatformActivity(page) {
  var version = ++platformActivityVersion;
  S.platformActivityPage = page;
  S.platformActivityLoading = true;
  S.platformActivityError = "";
  S.platformActivity = null;
  render();
  var params = new URLSearchParams({ page: String(page) });
  Object.keys(S.platformActivityFilters).forEach(function (key) {
    if (S.platformActivityFilters[key]) params.set(key, S.platformActivityFilters[key]);
  });
  try {
    var result = await api("GET", "/api/superadmin/activity?" + params.toString());
    if (version !== platformActivityVersion) return;
    S.platformActivity = result;
  } catch (error) {
    if (version !== platformActivityVersion) return;
    S.platformActivityError = error.message;
  }
  S.platformActivityLoading = false;
  render();
}

async function loadTenantRecords() {
  S.tenantRecordsLoaded = false;
  S.tenantRecords = await api("GET", "/api/superadmin/tenants");
  S.tenantRecordsLoaded = true;
}

async function loadSubscriptionRequests(page) {
  S.subscriptionRequestsLoading = true;
  S.subscriptionRequestsError = "";
  try { S.subscriptionRequests = await api("GET", "/api/superadmin/subscription-requests?page=" + page); }
  catch (error) { S.subscriptionRequests = null; S.subscriptionRequestsError = error.message; }
  S.subscriptionRequestsLoading = false;
  render();
}

async function loadAuditLog(page) {
  var version = ++auditLogVersion;
  S.auditLogPage = page;
  S.auditLogLoading = true;
  S.auditLogError = "";
  S.auditLog = null;
  render();
  try {
    var result = await api("GET", "/api/superadmin/audit-log?page=" + page);
    if (version !== auditLogVersion) return;
    S.auditLog = result;
  } catch (error) {
    if (version !== auditLogVersion) return;
    S.auditLogError = error.message;
  }
  S.auditLogLoading = false;
  render();
}

async function refreshSuperadminData() {
  var requests = [loadTenantRecords(), loadPlatformActivity(1), loadFeatureCatalog(), loadSubscriptionOverview()];
  if (S.auditLogOpen) requests.push(loadAuditLog(1));
  await Promise.all(requests);
}

function render() {
  if (commandDialog && (S.me !== commandUser || !S.me || S.me.must_change_password ||
      JSON.stringify(S.config.features || {}) !== commandFeatures)) commandDialog.close();
  if (S.inviteToken) root.replaceChildren(acceptInvitationView());
  else if (!S.me) root.replaceChildren(loginView());
  else if (S.me.must_change_password) root.replaceChildren(changePasswordView());
  else if (S.me.role === "superadmin") root.replaceChildren(superadminView());
  else root.replaceChildren(appView());
}

async function loadCoaching() {
  var version = ++coachingVersion;
  S.coachingLoading = true; S.coachingError = ""; render();
  try {
    var data = await api("GET", "/api/coaching");
    if (version !== coachingVersion) return;
    S.coaching = data;
    S.coachingGoals = {};
    ["day", "week", "month"].forEach(function (period) { S.coachingGoals[period] = Object.assign({}, data.periods[period].targets); });
  } catch (error) {
    if (version !== coachingVersion) return;
    S.coaching = null; S.coachingError = error.message;
  }
  S.coachingLoading = false; render();
}

async function saveCoachingGoals(event) {
  event.preventDefault();
  if (S.coachingSaving) return;
  var version = coachingVersion;
  S.coachingSaving = true; S.coachingError = ""; render();
  try {
    var result = await api("PUT", "/api/coaching/goals", { goals: S.coachingGoals });
    if (version !== coachingVersion) return;
    S.coaching = result;
    S.msg = "Coaching goals saved.";
  } catch (error) {
    if (version !== coachingVersion) return;
    S.coachingError = error.message;
  }
  S.coachingSaving = false; render();
}

async function loadMarket(page) {
  var version = ++marketVersion, filters = S.marketFilters, query = new URLSearchParams({ page: String(page || 1) });
  ["kind", "industry", "country", "territory", "product_category"].forEach(function (key) { if (filters[key]) query.set(key, filters[key]); });
  if (filters.bookmarked) query.set("bookmarked", "true");
  S.marketLoading = true; S.marketError = ""; render();
  try {
    var results = await Promise.all([api("GET", "/api/market/items?" + query.toString()), api("GET", "/api/market/followups")]);
    if (version !== marketVersion) return;
    S.market = results[0]; S.marketFollowups = results[1].items; S.marketPage = results[0].page;
  } catch (error) {
    if (version !== marketVersion) return;
    S.market = null; S.marketError = error.message;
  }
  S.marketLoading = false; render();
}

async function marketAction(method, url, body, message) {
  if (S.marketSaving) return;
  var version = marketVersion, saveVersion = ++marketSaveVersion;
  S.marketSaving = true; S.marketError = ""; render();
  try {
    await api(method, url, body);
    if (version !== marketVersion) return;
    S.msg = message;
    await loadMarket(S.marketPage);
    return true;
  } catch (error) {
    if (version !== marketVersion) return;
    S.marketError = error.message;
  } finally {
    if (saveVersion === marketSaveVersion) { S.marketSaving = false; render(); }
  }
}

async function marketLead(item) {
  var pending = openForm(null);
  if (S.view !== "form" || !S.form || S.form.id) return;
  S.form.market_item_id = item.id;
  S.form.source = "Event"; S.form.industry = item.industry; S.form.country = item.country;
  S.form.note = "Market event: " + item.title + "\n" + item.source_url;
  S.msg = "Add the prospect's company and details before saving.";
  render();
  await pending;
}

var COPILOT_COMMANDS = {
  overdue: "Show overdue leads", calls: "Show today's calls",
  closing_month: "Show opportunities closing this month", create_followup: "Create follow-up tomorrow",
  high_value: "Show high-value leads", inactive: "Show inactive prospects"
};
function copilotState() {
  if (!S.copilot) S.copilot = { prompt: "", query: "", matches: [], searched: false, pending: null,
    result: null, history: null, error: "", busy: false, recommendation: "" };
  return S.copilot;
}
function copilotIntent(prompt) {
  var text = prompt.toLowerCase().trim().replace(/[?!.,]+$/g, "").replace(/\s+/g, " ");
  if (/^(show|list|display)( me)? (my |the )?overdue (leads|follow-ups|followups)$/.test(text) ||
      /^which leads are overdue$/.test(text)) return "overdue";
  if (/^(show|list|display)( me)? (my |the )?(today's|todays|today) (calls|scheduled calls)$/.test(text) ||
      /^(what|which) calls (do i have|are scheduled) today$/.test(text)) return "calls";
  if (/^(show|list|display)( me)? (my |the )?(opportunities|leads|deals) closing this month$/.test(text) ||
      /^which (opportunities|leads|deals) (are )?closing this month$/.test(text)) return "closing_month";
  if (/^(create|schedule|set) (a )?(follow-up|followup|follow up) (for )?tomorrow$/.test(text)) return "create_followup";
  if (/^(show|list|display)( me)? (my |the )?high[- ]value (leads|opportunities|deals)$/.test(text)) return "high_value";
  if (/^(show|list|display)( me)? (my |the )?(inactive|stale) (prospects|leads|opportunities)$/.test(text)) return "inactive";
  return "unsupported";
}
async function loadCopilotHistory() {
  var c = copilotState();
  try {
    var history = await api("GET", "/api/copilot/history");
    if (S.copilot === c) { c.history = history; render(); }
  } catch (error) {
    if (S.copilot === c) { c.error = "History could not be loaded: " + error.message; render(); }
  }
}
async function runCopilot(prompt) {
  var c = copilotState();
  if (c.busy) return;
  prompt = String(prompt || "").trim();
  if (!prompt || prompt.length > 500) { c.error = "Enter a command of up to 500 characters."; render(); return; }
  var intent = copilotIntent(prompt);
  var recommendation = intent === "overdue" || intent === "inactive" ? "create_followup" : "overdue";
  var outcome = intent === "unsupported" ? "unsupported" : intent === "create_followup" ? "needs_confirmation" : "shown";
  c.prompt = prompt; c.error = ""; c.result = null; c.pending = null; c.matches = []; c.searched = false;
  c.recommendation = recommendation; c.busy = true; render();
  try {
    if (intent === "create_followup") {
      var scheduleContext = await api("GET", "/api/copilot/context");
      if (S.copilot !== c) return;
      var record = await api("POST", "/api/copilot/history", { prompt: prompt, intent: intent, outcome: outcome, recommendation: recommendation });
      if (S.copilot !== c) return;
      c.pending = { recordId: record.id, lead: null, due: scheduleContext.tomorrow };
      c.result = { message: "Choose an open lead, then review and confirm the follow-up date." };
    } else {
      if (intent === "unsupported") {
        c.result = { message: "I can only handle the commands listed below. No action was taken." };
      } else if (intent === "calls") {
        var callContext = await api("GET", "/api/copilot/context");
        if (S.copilot !== c) return;
        var today = callContext.today;
        var calendar = await api("GET", "/api/calendar?from=" + today + "&to=" + today);
        if (S.copilot !== c) return;
        c.result = { message: "Scheduled calls for today (UTC).", calls: calendar.events.filter(function (event) { return event.type === "call"; }) };
      } else {
        var list = await api("GET", "/api/leads?" + new URLSearchParams({ insight: intent, page_size: "20", page: "1",
          sort: intent === "overdue" ? "followup" : "updated" }).toString());
        if (S.copilot !== c) return;
        var descriptions = { overdue: "Open leads with a follow-up before today (UTC).",
          closing_month: "Open leads expected to close this calendar month (UTC).",
          high_value: "Open leads with positive value, ranked by value.",
          inactive: "Open leads not updated in the last 14 days." };
        c.result = { message: descriptions[intent], leads: list.items, total: list.total };
      }
      await api("POST", "/api/copilot/history", { prompt: prompt, intent: intent, outcome: outcome, recommendation: recommendation });
    }
    if (S.copilot === c) await loadCopilotHistory();
  } catch (error) {
    if (S.copilot !== c) return;
    c.error = (c.result ? "Results may be shown, but history could not be saved: " : "Command could not be completed: ") + error.message;
    if (!c.result && intent !== "create_followup") {
      try {
        await api("POST", "/api/copilot/history", { prompt: prompt, intent: intent, outcome: "failed", recommendation: recommendation });
        if (S.copilot === c) await loadCopilotHistory();
      } catch (historyError) {
        if (S.copilot === c) c.error += " History could not be saved: " + historyError.message;
      }
    }
  } finally { if (S.copilot === c) { c.busy = false; render(); } }
}
async function searchCopilotLeads() {
  var c = copilotState();
  if (c.busy || !c.pending) return;
  c.busy = true; c.error = ""; render();
  try {
    var result = await api("GET", "/api/leads?" + new URLSearchParams({ q: c.query, open_only: "true", page: "1", page_size: "20" }).toString());
    if (S.copilot === c) { c.matches = result.items; c.searched = true; c.matchTotal = result.total; }
  } catch (error) { if (S.copilot === c) c.error = error.message; }
  finally { if (S.copilot === c) { c.busy = false; render(); } }
}
async function confirmCopilotFollowup() {
  var c = copilotState(), pending = c.pending;
  if (c.busy || !pending || !pending.lead) return;
  c.busy = true; c.error = ""; render();
  var saved = false;
  try {
    await api("PATCH", "/api/leads/" + pending.lead.id, { copilot: true, next_followup: pending.due,
      expected_next_followup: pending.lead.next_followup || null,
      expected_defer_reason: pending.lead.followup_defer_reason || "", require_open: true });
    saved = true;
    if (S.copilot !== c) return;
    c.pending = null; c.result = { message: "Follow-up saved for " + pending.lead.company + " on " + pending.due + " UTC. No message was sent." };
    await api("PATCH", "/api/copilot/history/" + pending.recordId, { outcome: "completed" });
    if (S.copilot === c) await loadCopilotHistory();
  } catch (error) {
    if (S.copilot !== c) return;
    c.error = saved ? "Follow-up was saved, but its history could not be updated: " + error.message :
      "Follow-up was not saved: " + error.message + " Search again or rerun the command.";
    if (!saved) { c.pending.lead = null; c.searched = false; c.matches = []; }
  } finally { if (S.copilot === c) { c.busy = false; render(); } }
}
async function copilotFeedback(id, feedback) {
  var c = copilotState();
  if (c.busy) return;
  c.busy = true; c.error = ""; render();
  try {
    await api("PATCH", "/api/copilot/history/" + id, { feedback: feedback });
    if (S.copilot === c) await loadCopilotHistory();
  } catch (error) { if (S.copilot === c) c.error = "Feedback could not be saved: " + error.message; }
  finally { if (S.copilot === c) { c.busy = false; render(); } }
}

function go(view) {
  if (view !== "dashboard") S.mobileTaskFocus = false;
  S.view = view; S.mobileMore = false; S.msg = ""; S.err = ""; S.form = null; S.pform = null; S.uform = null;
  S.inviteForm = null; S.invitationResult = null;
  S.productImportFile = null; S.productImportResult = null;
  S.guidedImport = null;
  S.targetForm = null; S.territoryForm = null;
  S.registryImportResult = null; S.registryFile = null;
  render();
  if (view === "reports") loadReport();
  if (view === "dashboard" && S.me.role === "manager") loadManagerDashboard();
  if (view === "dashboard" && S.me.role === "sales") {
    loadMyDay();
    loadCalendar();
    if (S.config.features && S.config.features.COLLABORATION) loadCollaborationAttention();
  }
  if (view === "calendar") loadCalendar();
  if (view === "notifications") loadNotifications();
  if (view === "collaboration") { loadCollaboration(1); loadThreads(1); loadCollaborationAttention(); }
  if (view === "coaching") loadCoaching();
  if (view === "market") loadMarket(1);
  if (view === "copilot") loadCopilotHistory();
  if (view === "followups") {
    loadFollowupPage(1).then(render).catch(function (e) { S.err = e.message; render(); });
  }
  if (view === "customers") loadCustomerRegistryPage(1);
  if (view === "company") loadCompany();
  if (view === "onboarding") loadOnboarding();
}

async function logout() {
  try {
    await api("POST", "/api/logout");
    auditLogVersion++; platformActivityVersion++; featureCatalogVersion++; featureWorkspaceVersion++; featureSaveVersion++;
    subscriptionOverviewVersion++; subscriptionWorkspaceVersion++; subscriptionSaveVersion++;
    managerDashboardVersion++; myDayVersion++; calendarVersion++; notificationsVersion++; coachingVersion++; marketVersion++; marketSaveVersion++;
    collaborationVersion++; collaborationNotificationsVersion++;
    S.collaborationLead = null; S.customerCollaboration = null; S.collaborationNotifications = null;
    S.threads = null;
    S.collaboration = { items: [], total: 0, page: 1, pages: 0, query: "", error: "", loading: false };
    S.me = null; S.company = null; S.companyLogoChange = undefined; S.inviteForm = null; S.invitationResult = null;
    S.productImportFile = null; S.productImportResult = null; S.onboarding = null; S.onboardingStep = 0;
    S.guidedImport = null;
    S.err = ""; S.auditLogOpen = false; S.auditLog = null;
    S.auditLogError = ""; S.tenantCreated = null; S.platformActivity = null;
    S.platformActivityError = ""; S.platformActivityFilters = { from: "", to: "", workspace_id: "", event_type: "" };
    S.featureCatalog = null; S.featureWorkspace = null; S.featureWorkspaceId = null; S.featureDraft = null; S.featureSaving = false;
    S.featureFilters = { search: "", category: "", sort: "name" }; S.featureMessage = "";
    S.subscriptionOverview = null; S.subscriptionPlans = []; S.subscriptionWorkspace = null; S.subscriptionWorkspaceId = null;
    S.subscriptionDraft = null; S.subscriptionSaving = false; S.subscriptionMessage = "";
    S.managerDashboard = null; S.managerDashboardError = ""; S.managerFollowupSaving = null; S.managerSnapshotSaving = false;
    S.myDay = null; S.myDayError = ""; S.myDaySaving = false; S.myDayNotes = {};
    S.myDaySearchOpen = false; S.myDaySearch = ""; S.myDaySearchResults = null;
    S.myDayProductSearchOpen = false; S.myDayProductSearch = ""; S.myDayProductResults = null;
    S.calendar = null; S.calendarError = ""; S.notifications = null; S.notificationsError = ""; S.notificationsSaving = false;
    S.notificationThreads = null; S.notificationThreadsError = ""; S.notificationFilter = "all"; S.collaborationNotificationsError = "";
    S.assistant = null; S.copilot = null;
    S.coaching = null; S.coachingGoals = null; S.coachingError = ""; S.coachingSaving = false;
    S.market = null; S.marketFollowups = []; S.marketError = ""; S.marketSaving = false;
    S.marketFilters = { kind: "", industry: "", country: "", territory: "", product_category: "", bookmarked: false };
    S.marketDraft = { kind: "news", title: "", summary: "", source_url: "", industry: "", country: "", territory: "", product_category: "", event_date: "" };
    render();
  } catch (e) {
    S.err = "Could not sign out: " + e.message;
    render();
  }
}

// ---------- login and shell ----------
function acceptInvitationView() {
  var password = el("input", { type: "password", required: true, minlength: "10", maxlength: "200", autocomplete: "new-password" });
  var confirmation = el("input", { type: "password", required: true, minlength: "10", maxlength: "200", autocomplete: "new-password" });
  return el("div", { class: "center" }, el("form", { class: "login", onSubmit: async function (event) {
    event.preventDefault();
    if (password.value !== confirmation.value) { S.err = "The passwords do not match"; render(); return; }
    try {
      await api("POST", "/api/invitations/accept", { token: S.inviteToken, password: password.value });
      S.inviteToken = null; S.me = null; S.err = ""; S.msg = "Invitation accepted. Sign in with your email and new password.";
    } catch (error) { S.err = error.message; }
    render();
  } }, el("h1", {}, "Accept your invitation"),
    el("p", {}, "Choose a password for your LeadOx account."),
    label("New password (at least 10 characters)", password), label("Confirm password", confirmation),
    S.err ? el("p", { class: "error", role: "alert" }, S.err) : null,
    el("button", { type: "submit", class: "primary" }, "Accept invitation"),
    el("button", { type: "button", onClick: function () { S.inviteToken = null; S.err = ""; render(); } }, "Back to sign in")));
}

function loginView() {
  var email = el("input", { type: "email", required: true, autocomplete: "username" });
  var pw = el("input", { type: "password", required: true, autocomplete: "current-password" });
  var form = el("form", {
    class: "login",
    onSubmit: async function (e) {
      e.preventDefault();
      try {
        var r = await api("POST", "/api/login", { email: email.value, password: pw.value });
        S.me = r.user; S.config = r.config; S.err = "";
        await initializeAuthenticatedView();
      } catch (x) { S.err = x.message; }
      render();
    }
  },
    el("h1", {}, "LeadOx"),
    label("Email", email), label("Password", pw),
    S.msg ? el("p", { class: "notice" }, S.msg) : null,
    S.err ? el("p", { class: "error" }, S.err) : null,
    el("button", { type: "submit", class: "primary" }, "Sign in"));
  return el("div", { class: "center" }, form);
}

function changePasswordView() {
  var current = el("input", { type: "password", required: true, autocomplete: "current-password" });
  var next = el("input", { type: "password", required: true, minlength: "10", autocomplete: "new-password" });
  var confirm = el("input", { type: "password", required: true, minlength: "10", autocomplete: "new-password" });
  return el("div", { class: "center" }, el("form", {
    class: "login",
    onSubmit: async function (event) {
      event.preventDefault();
      if (next.value !== confirm.value) { S.err = "The new passwords do not match"; render(); return; }
      try {
        await api("POST", "/api/password", { current: current.value, next: next.value });
        S.me.must_change_password = false;
        S.err = "";
        S.msg = "Password updated";
        await initializeAuthenticatedView();
      } catch (error) { S.err = error.message; }
      render();
    }
  },
    el("h1", {}, "Set a new password"),
    el("p", {}, "Your temporary password must be replaced before you can use LeadOx."),
    label("Temporary password", current),
    label("New password (at least 10 characters)", next),
    label("Confirm new password", confirm),
    S.err ? el("p", { class: "error" }, S.err) : null,
    el("button", { type: "submit", class: "primary" }, "Update password")));
}

function platformActivityView() {
  var filters = S.platformActivityFilters;
  var from = el("input", { type: "date", value: filters.from });
  var to = el("input", { type: "date", value: filters.to });
  var workspace = el("select", { value: filters.workspace_id },
    el("option", { value: "" }, "All workspaces"),
    S.tenantRecords.map(function (tenant) { return el("option", { value: String(tenant.id) }, tenant.name); }));
  var eventType = el("select", { value: filters.event_type },
    el("option", { value: "" }, "All events"),
    PLATFORM_ACTIVITY_EVENTS.map(function (event) { return el("option", { value: event[0] }, event[1]); }));
  var filterForm = el("form", { onSubmit: function (event) {
    event.preventDefault();
    S.platformActivityFilters = { from: from.value, to: to.value, workspace_id: workspace.value, event_type: eventType.value };
    return loadPlatformActivity(1);
  } },
    el("div", { class: "grid" }, label("From (UTC)", from), label("To (UTC)", to),
      label("Workspace", workspace), label("Event", eventType)),
    el("button", { type: "submit" }, "Apply activity filters"));
  var activity = S.platformActivity;
  return el("section", { class: "card platform-activity", "aria-label": "Recent platform activity" },
    el("h2", {}, "Recent Platform Activity"),
    el("p", { class: "platform-activity-intro" }, "Platform events recorded since this feature was enabled. Times are UTC."),
    filterForm,
    S.platformActivityLoading ? el("p", {}, "Loading platform activity...") : null,
    S.platformActivityError ? el("div", {},
      el("p", { class: "error" }, "Platform activity could not be loaded: " + S.platformActivityError),
      el("button", { onClick: function () { return loadPlatformActivity(S.platformActivityPage); } }, "Retry activity")) : null,
    activity && !activity.items.length ? el("p", {}, "No platform activity found.") : null,
    activity && activity.items.length ? el("ol", { class: "platform-timeline" },
      activity.items.map(function (item) {
        var actor = item.performed_by_role === "superadmin" ? "Superadmin" :
          item.performed_by_role === "admin" ? "Tenant admin" : item.performed_by_role;
        var workspaceName = item.workspace_name || item.workspace_slug || "Platform";
        return el("li", {},
          el("time", { datetime: item.created_at }, item.created_at.slice(0, 19).replace("T", " ") + " UTC"),
          el("div", { class: "platform-timeline-detail" },
            el("strong", {}, item.description),
            el("span", {}, workspaceName + (item.feature_code ? " · " + item.feature_code : "")),
            el("small", {}, actor + (item.performed_by === null ? "" : " #" + item.performed_by))),
          el("span", { class: "platform-activity-status platform-activity-status-" + item.status },
            item.status === "success" ? "Succeeded" : item.status === "failure" ? "Failed" : item.status === "pending" ? "Pending" : item.status));
      })) : null,
    activity ? el("div", { class: "platform-activity-pages" },
      el("button", { disabled: activity.page <= 1, onClick: function () { return loadPlatformActivity(activity.page - 1); } }, "Previous activity"),
      el("span", {}, "Page " + activity.page + " of " + Math.max(1, activity.pages)),
      el("button", { disabled: activity.page >= activity.pages, onClick: function () { return loadPlatformActivity(activity.page + 1); } }, "Next activity"),
      el("button", { onClick: function () { return loadPlatformActivity(activity.page); } }, "Refresh activity")) : null);
}

function featureCatalogView() {
  var filters = S.featureFilters;
  var search = el("input", { type: "search", value: filters.search, placeholder: "Feature name or code" });
  var categories = Array.from(new Set((S.featureCatalog || []).map(function (feature) { return feature.category; }))).sort();
  var category = el("select", { value: filters.category }, el("option", { value: "" }, "All categories"),
    categories.map(function (item) { return el("option", { value: item }, item); }));
  var sort = el("select", { value: filters.sort }, options([
    { value: "name", label: "Feature name" }, { value: "category", label: "Category" },
    { value: "enabled", label: "Most enabled tenants" }, { value: "disabled", label: "Most disabled tenants" }
  ]));
  var filtered = (S.featureCatalog || []).filter(function (feature) {
    var query = filters.search.trim().toLowerCase();
    return (!filters.category || feature.category === filters.category) &&
      (!query || (feature.name + " " + feature.code + " " + feature.description).toLowerCase().indexOf(query) >= 0);
  }).sort(function (a, b) {
    if (filters.sort === "enabled") return b.enabled_tenants - a.enabled_tenants || a.name.localeCompare(b.name);
    if (filters.sort === "disabled") return b.disabled_tenants - a.disabled_tenants || a.name.localeCompare(b.name);
    if (filters.sort === "category") return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });
  return el("section", { class: "card", "aria-label": "Feature management" },
    el("h2", {}, "Feature Management"),
    el("p", { class: "muted" }, "Counts include suspended workspaces. Settings do not install future features. Manage overrides from a workspace's Features action."),
    el("form", { onSubmit: function (event) {
      event.preventDefault();
      S.featureFilters = { search: search.value, category: category.value, sort: sort.value };
      render();
    } },
      el("div", { class: "grid" }, label("Search features", search), label("Feature category", category), label("Sort features", sort)),
      el("button", { type: "submit" }, "Apply feature filters")),
    S.featureCatalogLoading ? el("p", {}, "Loading features...") : null,
    S.featureCatalogError ? el("div", {}, el("p", { class: "error" }, "Features could not be loaded: " + S.featureCatalogError),
      el("button", { onClick: loadFeatureCatalog }, "Retry features")) : null,
    S.featureCatalog && !filtered.length ? el("p", {}, "No features match these filters.") : null,
    S.featureCatalog && filtered.length ? table(["Feature", "Category", "Enabled tenants", "Disabled tenants"],
      filtered.map(function (feature) {
        return [el("div", { class: "tenant-identity" }, el("strong", {}, feature.name), el("span", {}, feature.code), el("span", {}, feature.description)),
          feature.category, String(feature.enabled_tenants), String(feature.disabled_tenants)];
      }), [2, 3]) : null);
}

function featureWorkspaceView() {
  if (S.featureWorkspaceId === null) return null;
  var data = S.featureWorkspace;
  function overrideText(value) { return value === null ? "Default" : value ? "Enabled" : "Disabled"; }
  return el("aside", { class: "feature-drawer", "aria-label": "Workspace feature settings" },
    el("div", { class: "feature-drawer-heading" },
      el("h2", {}, data ? "Features: " + data.workspace.name : "Workspace features"),
      el("button", { disabled: S.featureSaving, onClick: function () {
        featureWorkspaceVersion++; S.featureWorkspaceId = null; S.featureWorkspace = null;
        S.featureDraft = null; S.featureMessage = ""; render();
      } }, "Close features")),
    el("p", {}, "Overrides take precedence over the system default. Changes are saved together; enabling a future feature does not install it."),
    S.featureWorkspaceLoading ? el("p", {}, "Loading workspace features...") : null,
    S.featureWorkspaceError ? el("div", {}, el("p", { class: "error" }, "Feature settings: " + S.featureWorkspaceError),
      !data ? el("button", { onClick: function () { return loadFeatureWorkspace(S.featureWorkspaceId, S.featureWorkspacePage, !S.featureDraft); } }, "Retry workspace features") : null) : null,
    S.featureMessage ? el("p", { class: "notice" }, S.featureMessage) : null,
    data && S.featureDraft ? el("div", {},
      data.features.map(function (feature) {
        var current = S.featureDraft[feature.code];
        var selector = el("select", {
          value: current === null ? "default" : current ? "enabled" : "disabled",
          disabled: S.featureSaving,
          onChange: function (event) {
            S.featureDraft[feature.code] = event.target.value === "default" ? null : event.target.value === "enabled";
          }
        },
          el("option", { value: "default" }, "Use default (" + (feature.default_enabled ? "enabled" : "disabled") + ")"),
          el("option", { value: "enabled" }, "Enabled"),
          el("option", { value: "disabled" }, "Disabled"));
        return el("div", { class: "feature-drawer-item" },
          label(feature.name + " (" + feature.code + ")", selector),
          el("small", {}, feature.description),
          el("small", {}, "Current: " + (feature.enabled ? "Enabled" : "Disabled") + " · " + feature.source));
      }),
      el("button", { class: "primary", disabled: S.featureSaving || S.featureWorkspaceLoading, onClick: saveFeatureWorkspace },
        S.featureSaving ? "Saving..." : "Save feature changes"),
      el("h3", {}, "Activation history"),
      data.history.items.length ? el("ol", { class: "feature-history" }, data.history.items.map(function (entry) {
        return el("li", {},
          el("strong", {}, entry.feature_code + ": " + overrideText(entry.previous_override) + " → " + overrideText(entry.new_override)),
          el("small", {}, entry.occurred_at + " · " + entry.actor_email + " · Effective: " + (entry.new_enabled ? "Enabled" : "Disabled")));
      })) : el("p", {}, "No feature changes recorded for this workspace."),
      el("div", { class: "platform-activity-pages" },
        el("button", { disabled: data.history.page <= 1 || S.featureSaving || S.featureWorkspaceLoading, onClick: function () {
          return loadFeatureWorkspace(S.featureWorkspaceId, data.history.page - 1, false);
        } }, "Previous feature history"),
        el("span", {}, "Page " + data.history.page + " of " + Math.max(1, data.history.pages)),
        el("button", { disabled: data.history.page >= data.history.pages || S.featureSaving || S.featureWorkspaceLoading, onClick: function () {
          return loadFeatureWorkspace(S.featureWorkspaceId, data.history.page + 1, false);
        } }, "Next feature history"))) : null);
}

function subscriptionOverviewView() {
  var overview = S.subscriptionOverview;
  var summary = overview && overview.summary;
  var metrics = summary ? [
    ["Trial accounts", summary.trial], ["Active accounts", summary.active],
    ["Suspended accounts", summary.suspended], ["Expired accounts", summary.expired],
    ["Upcoming renewals", summary.upcoming_renewals]
  ] : [];
  return el("section", { class: "card", "aria-label": "Subscription overview" },
    el("h2", {}, "Subscription Overview"),
    el("p", { class: "muted" }, "Renewals include all statuses from today through 30 days ahead (UTC). Subscription status does not change workspace access."),
    S.subscriptionOverviewLoading ? el("p", {}, "Loading subscriptions...") : null,
    S.subscriptionOverviewError ? el("div", {},
      el("p", { class: "error" }, "Subscriptions could not be loaded: " + S.subscriptionOverviewError),
      el("button", { onClick: loadSubscriptionOverview }, "Retry subscriptions")) : null,
    summary ? el("div", { class: "superadmin-metrics" }, metrics.map(function (metric) {
      return el("div", { class: "card superadmin-metric" }, el("span", {}, metric[0]), el("strong", {}, String(metric[1])));
    })) : null);
}

function subscriptionWorkspaceView() {
  if (S.subscriptionWorkspaceId === null) return null;
  var data = S.subscriptionWorkspace;
  var draft = S.subscriptionDraft;
  function snapshotText(snapshot) {
    return snapshot ? snapshot.plan_code + " · " + snapshot.status + " · Start " + snapshot.start_date +
      " · Renewal " + (snapshot.renewal_date || "Not set") : "None";
  }
  return el("aside", { class: "feature-drawer", "aria-label": "Workspace subscription" },
    el("div", { class: "feature-drawer-heading" },
      el("h2", {}, data ? "Subscription: " + data.subscription.workspace_name : "Workspace subscription"),
      el("button", { disabled: S.subscriptionSaving, onClick: function () {
        subscriptionWorkspaceVersion++; S.subscriptionWorkspaceId = null; S.subscriptionWorkspace = null;
        S.subscriptionDraft = null; S.subscriptionMessage = ""; render();
      } }, "Close subscription")),
    el("p", {}, "Changes are administrative records only; billing and automatic access changes are not enabled."),
    S.subscriptionWorkspaceLoading ? el("p", {}, "Loading subscription...") : null,
    S.subscriptionWorkspaceError ? el("div", {}, el("p", { class: "error" }, "Subscription: " + S.subscriptionWorkspaceError),
      !data ? el("button", { onClick: function () { return loadSubscriptionWorkspace(S.subscriptionWorkspaceId, S.subscriptionWorkspacePage, !S.subscriptionDraft); } }, "Retry workspace subscription") : null) : null,
    S.subscriptionMessage ? el("p", { class: "notice" }, S.subscriptionMessage) : null,
    data && draft ? el("form", { onSubmit: function (event) { event.preventDefault(); return saveSubscriptionWorkspace(); } },
      label("Plan", el("select", { value: String(draft.plan_id), disabled: S.subscriptionSaving || !S.subscriptionPlans.length,
        onChange: function (event) { draft.plan_id = Number(event.target.value); } },
        S.subscriptionPlans.filter(function (plan) { return plan.is_active; }).map(function (plan) {
          return el("option", { value: String(plan.id) }, plan.name);
        }))),
      label("Subscription status", el("select", { value: draft.status, disabled: S.subscriptionSaving,
        onChange: function (event) { draft.status = event.target.value; } },
        options([{ value: "trial", label: "Trial" }, { value: "active", label: "Active" },
          { value: "suspended", label: "Suspended" }, { value: "expired", label: "Expired" }]))),
      label("Start date (UTC)", el("input", { type: "date", required: true, value: draft.start_date, disabled: S.subscriptionSaving,
        onChange: function (event) { draft.start_date = event.target.value; } })),
      label("Renewal date (UTC)", el("input", { type: "date", value: draft.renewal_date, disabled: S.subscriptionSaving,
        onChange: function (event) { draft.renewal_date = event.target.value; } })),
      !S.subscriptionPlans.length ? el("p", { class: "error" }, "Plans are unavailable. Retry subscription overview before saving.") : null,
      el("button", { type: "submit", class: "primary", disabled: S.subscriptionSaving || S.subscriptionWorkspaceLoading || !S.subscriptionPlans.length },
        S.subscriptionSaving ? "Saving..." : "Save subscription"),
      el("h3", {}, "Subscription history"),
      data.history.items.length ? el("ol", { class: "feature-history" }, data.history.items.map(function (entry) {
        return el("li", {}, el("strong", {}, entry.action === "subscription_created" ? "Subscription created" : "Subscription changed"),
          el("small", {}, entry.occurred_at + " · " + entry.actor_email),
          el("small", {}, snapshotText(entry.before) + " → " + snapshotText(entry.after)));
      })) : el("p", {}, "No subscription history recorded."),
      el("div", { class: "platform-activity-pages" },
        el("button", { type: "button", disabled: data.history.page <= 1 || S.subscriptionSaving || S.subscriptionWorkspaceLoading, onClick: function () {
          return loadSubscriptionWorkspace(S.subscriptionWorkspaceId, data.history.page - 1, false);
        } }, "Previous subscription history"),
        el("span", {}, "Page " + data.history.page + " of " + Math.max(1, data.history.pages)),
        el("button", { type: "button", disabled: data.history.page >= data.history.pages || S.subscriptionSaving || S.subscriptionWorkspaceLoading, onClick: function () {
          return loadSubscriptionWorkspace(S.subscriptionWorkspaceId, data.history.page + 1, false);
        } }, "Next subscription history"))) : null);
}

function superadminView() {
  var selected = S.selectedSubscriptionRequest;
  var draft = S.tenantRequestDraft;
  function remember(key, event) { if (draft) draft[key] = event.target.value; }
  var name = el("input", { required: true, maxlength: "120", autocomplete: "organization", value: draft ? draft.name : "",
    onInput: function (event) { remember("name", event); } });
  var slug = el("input", { required: true, minlength: "3", maxlength: "40", pattern: "[a-z0-9]+(-[a-z0-9]+)*", placeholder: "acme-sales",
    value: draft ? draft.slug : "", onInput: function (event) { remember("slug", event); } });
  var adminName = el("input", { required: true, maxlength: "100", autocomplete: "name", value: draft ? draft.admin_name : "",
    onInput: function (event) { remember("admin_name", event); } });
  var adminEmail = el("input", { type: "email", required: true, maxlength: "200", autocomplete: "email",
    value: draft ? draft.admin_email : "", readonly: Boolean(selected) });
  var form = el("form", {
    class: "card", id: "create-workspace",
    onSubmit: async function (event) {
      event.preventDefault();
      S.err = "";
      S.tenantCreated = null;
      try {
        var body = {
          name: name.value, slug: slug.value, admin_name: adminName.value, admin_email: adminEmail.value
        };
        if (selected) body.subscription_request_id = selected.id;
        S.tenantCreated = await api("POST", "/api/superadmin/tenants", body);
        S.selectedSubscriptionRequest = null; S.tenantRequestDraft = null;
        if (selected) await loadSubscriptionRequests(1);
        await refreshSuperadminData();
        form.reset();
      } catch (error) { S.err = error.message; }
      render();
    }
  },
    el("h2", {}, "Create a workspace"),
    selected ? el("p", { class: "notice" }, "Approving request from " + selected.company + " for the " + selected.plan_name + " plan.") : null,
    selected ? el("button", { type: "button", onClick: function () { S.selectedSubscriptionRequest = null; S.tenantRequestDraft = null; render(); } }, "Cancel request approval") : null,
    el("p", {}, "LeadOx creates an isolated tenant admin account and generates a one-time temporary password."),
    el("div", { class: "grid" },
      label("Workspace name", name),
      label("Workspace slug", slug),
      label("Tenant admin name", adminName),
      label("Tenant admin email", adminEmail)),
    el("button", { type: "submit", class: "primary" }, "Create workspace"));
  var rows = S.tenantRecords.map(function (tenant) {
    var statusButton = el("button", {
      class: tenant.status === "active" ? "danger" : "primary",
      onClick: async function () {
        try {
          await api("PATCH", "/api/superadmin/tenants/" + tenant.id, {
            status: tenant.status === "active" ? "suspended" : "active"
          });
          await refreshSuperadminData();
          S.err = "";
        } catch (error) { S.err = error.message; }
        render();
      }
    }, tenant.status === "active" ? "Suspend" : "Reactivate");
    return [
      el("div", { class: "tenant-identity" }, el("strong", {}, tenant.name), el("span", {}, tenant.slug)),
      el("span", { class: "tenant-status tenant-status-" + tenant.status }, tenant.status === "active" ? "Active" : "Suspended"),
      String(tenant.user_count), String(tenant.lead_count),
      tenant.plan_name || "Unavailable", tenant.subscription_status || "Unavailable", tenant.renewal_date || "Not set",
      tenant.created_at ? tenant.created_at.slice(0, 10) : "—",
      statusButton,
      el("button", { disabled: S.featureSaving || S.subscriptionSaving, onClick: function () {
        subscriptionWorkspaceVersion++; S.subscriptionWorkspaceId = null; S.subscriptionWorkspace = null; S.subscriptionDraft = null;
        S.featureWorkspace = null; S.featureMessage = "";
        return loadFeatureWorkspace(tenant.id, 1, true);
      } }, "Features"),
      el("button", { disabled: S.subscriptionSaving || S.featureSaving || !tenant.subscription_id, onClick: function () {
        featureWorkspaceVersion++; S.featureWorkspaceId = null; S.featureWorkspace = null; S.featureDraft = null;
        S.subscriptionWorkspace = null; S.subscriptionMessage = "";
        return loadSubscriptionWorkspace(tenant.subscription_id, 1, true);
      } }, "Subscription")
    ];
  });
  var activeCount = S.tenantRecords.filter(function (tenant) { return tenant.status === "active"; }).length;
  var suspendedCount = S.tenantRecords.filter(function (tenant) { return tenant.status === "suspended"; }).length;
  var userCount = S.tenantRecords.reduce(function (total, tenant) { return total + tenant.user_count; }, 0);
  var metrics = [
    ["Total workspaces", S.tenantRecords.length],
    ["Active workspaces", activeCount],
    ["Suspended workspaces", suspendedCount],
    ["Total users", userCount]
  ];
  return el("div", {},
    el("header", {},
      el("strong", {}, "LeadOx Superadmin"),
      el("span", { class: "grow" }),
      el("span", {}, S.me.name + " (" + roleName(S.me.role) + ")"),
      el("button", { class: "quiet", onClick: logout }, "Sign out")),
    el("main", {},
      S.msg ? el("p", { class: "notice" }, S.msg) : null,
      S.err ? el("p", { class: "error" }, S.err) : null,
      S.tenantCreated ? el("section", { class: "card notice" },
        el("h2", {}, "Workspace created"),
        el("p", {}, "Share this temporary credential with the tenant admin now. It will not be shown again."),
        el("p", { class: "superadmin-credential" }, "Email: " + S.tenantCreated.admin_email),
        el("p", { class: "superadmin-credential" }, "Temporary password: " + S.tenantCreated.temporary_password)) : null,
      el("div", { class: "superadmin-heading" },
        el("h1", {}, "Workspace overview"),
        el("p", {}, "Manage your LeadOx workspaces and their access.")),
      el("section", { class: "superadmin-metrics", "aria-label": "Workspace metrics" },
        metrics.map(function (metric) {
          return el("div", { class: "card superadmin-metric" },
            el("span", {}, metric[0]),
            el("strong", {}, S.tenantRecordsLoaded ? metric[1].toLocaleString() : "Unavailable"),
            metric[0] === "Total users" ? el("small", {}, "Includes inactive users") : null);
        })),
      subscriptionOverviewView(),
      el("section", { class: "card", "aria-label": "Subscription requests" },
        el("h2", {}, "Subscription requests"),
        el("p", {}, "Review customer requests. Approving creates a workspace and assigns the requested plan; share the temporary credentials securely."),
        S.subscriptionRequestsLoading ? el("p", {}, "Loading requests...") : null,
        S.subscriptionRequestsError ? el("p", { class: "error" }, "Requests could not be loaded: " + S.subscriptionRequestsError) : null,
        el("button", { type: "button", onClick: function () { return loadSubscriptionRequests(1); } }, "Refresh requests"),
        S.subscriptionRequests && !S.subscriptionRequests.items.length ? el("p", {}, "No pending requests on this page.") : null,
        S.subscriptionRequests && S.subscriptionRequests.items.length ? table(["Company", "Contact", "Email", "Plan", "Requested (UTC)", "Actions"],
          S.subscriptionRequests.items.map(function (request) {
            return [request.company, request.contact_name, request.email, request.plan_name, request.created_at,
              el("div", { class: "row" },
                el("button", { type: "button", onClick: function () {
                  S.selectedSubscriptionRequest = request;
                  S.tenantRequestDraft = { name: request.company, slug: "", admin_name: request.contact_name, admin_email: request.email };
                  S.err = ""; render();
                  var target = document.getElementById("create-workspace");
                  if (target && target.scrollIntoView) target.scrollIntoView({ behavior: "smooth", block: "start" });
                } }, "Prepare approval"),
                el("button", { type: "button", onClick: async function () {
                  try {
                    await api("PATCH", "/api/superadmin/subscription-requests/" + request.id, { status: "declined" });
                    if (S.selectedSubscriptionRequest && S.selectedSubscriptionRequest.id === request.id) {
                      S.selectedSubscriptionRequest = null; S.tenantRequestDraft = null;
                    }
                    await loadSubscriptionRequests(1); S.err = "";
                  } catch (error) { S.err = error.message; }
                  render();
                } }, "Decline"))];
          })) : null,
        S.subscriptionRequests ? el("div", { class: "row" },
          el("button", { type: "button", disabled: S.subscriptionRequests.page <= 1, onClick: function () { return loadSubscriptionRequests(S.subscriptionRequests.page - 1); } }, "Previous requests"),
          el("span", {}, S.subscriptionRequests.total + " pending · Page " + S.subscriptionRequests.page + " of " + Math.max(1, S.subscriptionRequests.pages)),
          el("button", { type: "button", disabled: S.subscriptionRequests.page >= S.subscriptionRequests.pages, onClick: function () { return loadSubscriptionRequests(S.subscriptionRequests.page + 1); } }, "Next requests")) : null),
      platformActivityView(),
      featureCatalogView(),
      el("section", { class: "card tenant-list" },
        el("div", { class: "tenant-list-heading" },
          el("div", {}, el("h2", {}, "Tenant workspaces"),
            el("p", {}, "Review workspace status and access."))),
        !S.tenantRecordsLoaded ? el("div", { class: "tenant-empty" },
          el("p", {}, "Workspace data could not be loaded."),
          el("button", { onClick: async function () {
            try { await loadTenantRecords(); S.err = ""; }
            catch (error) { S.err = error.message; }
            render();
          } }, "Retry")) :
          rows.length ? table(["Workspace", "Status", "Users", "Leads", "Plan", "Subscription status", "Renewal date", "Created (UTC)", "Action", "Features", "Subscription"], rows, [2, 3]) :
            el("p", { class: "tenant-empty" }, "No workspaces available.")),
      form,
      el("section", { class: "card" },
        el("h2", {}, "Platform audit log"),
        el("p", {}, "Workspace, feature, and subscription changes, recorded from the time each capability was enabled."),
        !S.auditLogOpen ? el("button", { onClick: function () {
          S.auditLogOpen = true;
          return loadAuditLog(1);
        } }, "View audit log") :
          el("div", {},
            el("button", { onClick: function () { auditLogVersion++; S.auditLogOpen = false; S.auditLog = null; render(); } }, "Close audit log"),
            S.auditLogLoading ? el("p", {}, "Loading audit log...") : null,
            S.auditLogError ? el("div", {},
              el("p", { class: "error" }, "Audit log could not be loaded: " + S.auditLogError),
              el("button", { onClick: function () { return loadAuditLog(S.auditLogPage); } }, "Retry audit log")) : null,
            S.auditLog && !S.auditLog.items.length ? el("p", {}, "No audit events on this page.") : null,
            S.auditLog && S.auditLog.items.length ? table(["Time (UTC)", "Action", "Workspace", "Actor"], S.auditLog.items.map(function (entry) {
              var labels = { tenant_created: "Created", tenant_suspended: "Suspended", tenant_reactivated: "Reactivated",
                feature_enabled: "Feature enabled", feature_disabled: "Feature disabled",
                subscription_created: "Subscription created", subscription_changed: "Subscription changed" };
              return [entry.occurred_at, (labels[entry.action] || entry.action) + (entry.feature_code ? " (" + entry.feature_code + ")" : ""),
                entry.tenant_name + " (" + entry.tenant_slug + ")", entry.actor_email];
            })) : null,
            S.auditLog ? el("div", {},
              el("button", { disabled: S.auditLog.page <= 1, onClick: function () { return loadAuditLog(S.auditLog.page - 1); } }, "Previous"),
              el("span", {}, " Page " + S.auditLog.page + " of " + Math.max(1, S.auditLog.pages) + " "),
              el("button", { disabled: S.auditLog.page >= S.auditLog.pages, onClick: function () { return loadAuditLog(S.auditLog.page + 1); } }, "Next"),
              el("button", { onClick: function () { return loadAuditLog(S.auditLog.page); } }, "Refresh")) : null))),
      featureWorkspaceView(), subscriptionWorkspaceView());
}

function workspaceNavigationItems() {
  var items = [["dashboard", "Dashboard"], ["leads", "Leads"], ["followups", "Follow-ups"], ["products", "Product master"]];
  if (S.me.role !== "viewer") items.push(["calendar", "Calendar"], ["notifications", "Reminders"], ["coaching", "Coaching"], ["market", "Market Intelligence"]);
  if (S.me.role !== "viewer" && S.config.features && S.config.features.AI_COPILOT) items.push(["copilot", "Sales Copilot"]);
  if (S.config.features && S.config.features.COLLABORATION) items.push(["collaboration", "Collaboration"]);
  if (S.me.role === "admin") {
    items.push(["reports", "Reports"], ["targets", "Targets"], ["users", "Users"], ["company", "Company profile"], ["onboarding", "Setup"]);
    if (S.config.territory_management_enabled) items.push(["territories", "Territories"]);
  }
  if (S.me.role === "manager") items.push(["reports", "Reports"], ["team", "Team"]);
  if (S.me.role === "viewer") items.push(["reports", "Reports"], ["customers", "Suspects & customers"]);
  if (S.me.role === "admin" || S.me.role === "manager") items.push(["customers", "Suspects & customers"]);
  return items;
}

function openCommandBar() {
  if (commandDialog) return;
  var user = S.me, version = 0, dialog, results = el("div", { class: "command-results", "aria-live": "polite" });
  var input = el("input", { type: "search", placeholder: "Search leads, customers and products",
    "aria-label": "Search leads, customers and products", onInput: function () { version++; results.replaceChildren(); } });
  function run(action) {
    dialog.close();
    action();
  }
  var shortcuts = el("div", { class: "command-shortcuts" },
    S.me.role !== "viewer" ? el("button", { type: "button", onClick: function () { run(function () { openForm(null); }); } }, "New lead") : null,
    workspaceNavigationItems().map(function (item) {
      return el("button", { type: "button", onClick: function () { run(function () { go(item[0]); }); } }, item[1]);
    }));
  var form = el("form", { onSubmit: async function (event) {
    event.preventDefault();
    var query = input.value.trim(), request = ++version;
    if (!query) { results.replaceChildren(el("p", { class: "error" }, "Enter a search term.")); return; }
    results.replaceChildren(el("p", {}, "Searching..."));
    var searches = await Promise.allSettled([
      api("GET", "/api/leads?" + new URLSearchParams({ q: query, page: "1", page_size: "5" }).toString()),
      api("GET", "/api/customer-records?" + new URLSearchParams({ q: query, active_only: "true", page: "1", page_size: "5" }).toString())
    ]);
    if (commandDialog !== dialog || S.me !== user || request !== version) return;
    var products = S.products.filter(function (product) {
      return product.active && [product.name, product.code, product.category].some(function (value) {
        return String(value || "").toLowerCase().includes(query.toLowerCase());
      });
    });
    function searchGroup(title, result, renderItem) {
      return el("section", {}, el("h3", {}, title),
        result.status === "rejected" ? el("p", { class: "error" }, "Search failed: " + result.reason.message) :
          el("div", {}, el("small", {}, result.value.total + " matches; showing up to 5."),
            result.value.items.length ? el("ul", {}, result.value.items.map(renderItem)) : el("p", {}, "No matches.")));
    }
    results.replaceChildren(
      searchGroup("Leads and opportunities", searches[0], function (lead) {
        return el("li", {}, el("button", { type: "button", onClick: function () {
          run(function () { openMyDayLead(lead.id); });
        } }, lead.company + (lead.contact ? " · " + lead.contact : "")));
      }),
      searchGroup("Active customers", searches[1], function (customer) {
        return el("li", {}, customer.company + (customer.contact ? " · " + customer.contact : ""),
          S.config.features && S.config.features.COLLABORATION ? el("button", { type: "button", onClick: function () {
            run(function () { openCustomerConversation(customer.id); });
          } }, "Discuss") : null);
      }),
      el("section", {}, el("h3", {}, "Active products"), el("small", {}, products.length + " matches; showing up to 5."),
        products.length ? el("ul", {}, products.slice(0, 5).map(function (product) {
          return el("li", {}, product.code + " · " + product.name);
        })) : el("p", {}, "No matches.")));
  } }, input, el("button", { type: "submit", class: "primary" }, "Search"));
  dialog = el("dialog", { class: "command-dialog", "aria-label": "Search and quick actions",
    onKeydown: function (event) { if (event.key === "Escape") { event.preventDefault(); dialog.close(); } },
    onClose: function () { if (commandDialog === dialog) { commandDialog = null; commandUser = null; } dialog.remove(); } },
    el("div", { class: "command-header" }, el("h2", {}, "Search and quick actions"),
      el("button", { type: "button", onClick: function () { dialog.close(); }, "aria-label": "Close search" }, "Close")),
    form, el("p", { class: "muted" }, "Search accessible leads, active customers and active products. Shortcuts open existing screens."),
    results, el("h3", {}, "Quick actions and navigation"), shortcuts);
  commandDialog = dialog; commandUser = user; commandFeatures = JSON.stringify(S.config.features || {});
  document.body.appendChild(dialog);
  dialog.showModal();
  input.focus();
}

function appView() {
  loadDensityPreference();
  var items = workspaceNavigationItems();
  var nav = el("nav", { class: "desktop-navigation", "aria-label": "Main navigation" }, items.map(function (it) {
    var button = el("button", { type: "button", class: S.view === it[0] ? "nav active" : "nav",
      "aria-current": S.view === it[0] ? "page" : null, onClick: function () { go(it[0]); } }, it[1]);
    if (it[0] === "notifications") { notificationsBadge = button; updateNotificationsBadge(); }
    if (it[0] === "collaboration") { collaborationBadge = button; updateCollaborationBadge(); }
    return button;
  }));
  mobileNotificationsBadge = S.me.role !== "viewer" ? el("button", { type: "button", onClick: function () { go("notifications"); } }, "Alerts") : null;
  updateNotificationsBadge();
  var shell, densitySelects = [], densityErrors = [];
  function densityControl(className) {
    var status = el("span", { class: "density-error", role: "status" }, S.densityError);
    var select = el("select", { "aria-label": "Display density", value: S.density, onChange: function (event) {
      S.density = event.target.value;
      shell.className = "workspace-shell density-" + S.density;
      densitySelects.forEach(function (input) { input.value = S.density; });
      try {
        localStorage.setItem(S.densityKey, S.density);
        S.densityError = "";
      } catch (error) {
        S.densityError = "Display preference could not be saved in this browser.";
        console.warn("Could not save display preference:", error);
      }
      densityErrors.forEach(function (message) { message.textContent = S.densityError; });
    } }, options([{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" },
      { value: "ultra", label: "Ultra compact" }]));
    densitySelects.push(select); densityErrors.push(status);
    return el("div", { class: "density-control " + className }, label("Display density", select), status);
  }
  var sidebar;
  var toggle = el("button", { type: "button", class: "sidebar-toggle", "aria-controls": "workspace-navigation",
    "aria-expanded": S.sidebarCollapsed ? "false" : "true", onClick: function () {
      S.sidebarCollapsed = !S.sidebarCollapsed;
      sidebar.className = "workspace-sidebar" + (S.sidebarCollapsed ? " collapsed" : "");
      toggle.setAttribute("aria-expanded", S.sidebarCollapsed ? "false" : "true");
      toggle.textContent = S.sidebarCollapsed ? "Show navigation" : "Hide navigation";
    } }, S.sidebarCollapsed ? "Show navigation" : "Hide navigation");
  sidebar = el("aside", { class: "workspace-sidebar" + (S.sidebarCollapsed ? " collapsed" : ""), "aria-label": "Workspace navigation" },
    toggle, el("div", { id: "workspace-navigation", class: "sidebar-content" }, nav));
  var head = el("header", { class: "app-header" },
    el("strong", { class: "workspace-brand" }, "LeadOx"),
    el("span", { class: "workspace-subtitle" }, "Sales workspace"), el("span", { class: "grow" }),
    el("button", { type: "button", class: "desktop-control command-launch", onClick: openCommandBar }, "Search · Ctrl+K"),
    densityControl("desktop-density"),
    S.me.role !== "viewer" ? el("button", { class: "primary desktop-control", onClick: function () { openForm(null); } }, "New lead") : null,
    el("button", { class: "quiet desktop-control", onClick: function () { go("account"); } }, S.me.name + " (" + roleName(S.me.role) + ")"),
    el("button", { class: "quiet desktop-control", onClick: logout }, "Sign out"),
    el("div", { class: "mobile-app-actions" },
      el("button", { type: "button", onClick: openCommandBar }, "Search"),
      mobileNotificationsBadge,
      el("button", { type: "button", onClick: function () { go("account"); } }, "Profile")));
  var more = S.mobileMore ? el("section", { class: "mobile-more", "aria-label": "More navigation" },
    densityControl("mobile-density"),
    items.map(function (it) {
      return el("button", { type: "button", class: S.view === it[0] ? "nav active" : "nav",
        onClick: function () { go(it[0]); } }, it[1]);
    }),
    S.me.role !== "viewer" ? el("button", { type: "button", onClick: function () { S.mobileMore = false; openForm(null); } }, "New lead") : null,
    el("button", { type: "button", onClick: logout }, "Sign out")) : null;
  var bottom = [["dashboard", S.me.role === "sales" ? "My Day" : "Dashboard"], ["leads", "Leads"]];
  if (S.me.role === "sales") bottom.push(["tasks", "Tasks"]);
  else bottom.push(["followups", "Follow-ups"]);
  if (S.me.role !== "viewer") bottom.push(["calendar", "Calendar"]);
  var mobileNav = el("nav", { class: "mobile-bottom-nav", "aria-label": "Mobile navigation" },
    bottom.map(function (it) {
      var active = it[0] === S.view || (it[0] === "dashboard" && S.view === "dashboard");
      return el("button", { type: "button", class: active ? "active" : "",
        "aria-current": active ? "page" : null, onClick: function () {
          if (it[0] !== "tasks") return go(it[0]);
          S.mobileTaskFocus = true;
          go("dashboard");
          scrollMyDayTasks();
        } }, it[1]);
    }),
    el("button", { type: "button", "aria-expanded": S.mobileMore ? "true" : "false",
      "aria-controls": S.mobileMore ? "mobile-more-menu" : null, onClick: function () { S.mobileMore = !S.mobileMore; render(); } }, "More"));
  if (more) more.id = "mobile-more-menu";
  var main = el("main", {},
    S.msg ? el("p", { class: "notice" }, S.msg) : null,
    S.err ? el("p", { class: "error" }, S.err) : null,
    viewBody());
  shell = el("div", { class: "workspace-shell density-" + S.density }, head,
    el("div", { class: "workspace-layout" }, sidebar, main), more, mobileNav,
    S.me.role !== "viewer" && S.config.features && S.config.features.AI_COPILOT ? salesAssistantWidget() : null);
  return shell;
}

function salesAssistantWidget() {
  var a = S.assistant || (S.assistant = { open: false, query: "", matches: [], lead: null, kind: "elevator_pitch",
    company: "", industry: "", product: "", country: "", stage: "New", pain_points: "", outputs: [], usage: null, error: "", busy: false });
  async function refreshUsage() {
    try {
      var usage = await api("GET", "/api/sales-assistant/usage");
      if (S.assistant === a) { a.usage = usage.total; render(); }
    } catch (error) {
      if (S.assistant === a) { a.error = "Usage could not be loaded: " + error.message; render(); }
    }
  }
  async function chooseLead(id) {
    a.busy = true; a.error = ""; render();
    try {
      var lead = await api("GET", "/api/leads/" + id);
      if (S.assistant !== a) return;
      a.lead = lead;
      a.company = lead.company; a.industry = lead.industry || ""; a.country = lead.country || "";
      a.stage = lead.stage; a.product = lead.lines && lead.lines.length ? lead.lines[0].product_name : "";
      a.pain_points = ""; a.outputs = []; a.matches = []; a.searched = false;
    } catch (error) { if (S.assistant === a) a.error = error.message; }
    if (S.assistant === a) { a.busy = false; render(); }
  }
  async function search() {
    if (a.busy) return;
    a.busy = true; a.error = ""; render();
    try {
      var result = await api("GET", "/api/leads?" + new URLSearchParams({ q: a.query, page: "1", page_size: "20" }).toString());
      if (S.assistant === a) { a.matches = result.items; a.searched = true; }
    } catch (error) { if (S.assistant === a) a.error = error.message; }
    if (S.assistant === a) { a.busy = false; render(); }
  }
  async function generate(event) {
    event.preventDefault();
    if (a.busy || !a.lead) return;
    a.busy = true; a.error = ""; a.outputs = []; render();
    try {
      var result = await api("POST", "/api/leads/" + a.lead.id + "/sales-assistant", {
        kind: a.kind, company: a.company, industry: a.industry, product: a.product,
        country: a.country, stage: a.stage, pain_points: a.pain_points
      });
      if (S.assistant !== a) return;
      a.outputs = result.outputs;
      try {
        var usage = await api("GET", "/api/sales-assistant/usage");
        if (S.assistant !== a) return;
        a.usage = usage.total;
        if (S.form && S.form.id === a.lead.id) {
          var updated = await api("GET", "/api/leads/" + a.lead.id);
          if (S.assistant !== a) return;
          if (S.form && S.form.id === a.lead.id) S.form.activities = updated.activities;
        }
      } catch (error) { if (S.assistant === a) a.error = "Draft saved, but refresh failed: " + error.message; }
    } catch (error) { if (S.assistant === a) a.error = error.message; }
    if (S.assistant === a) { a.busy = false; render(); }
  }
  function input(title, key, required, max) {
    return label(title, el("input", { type: "text", value: a[key], required: required, maxlength: String(max),
      onInput: function (event) { a[key] = event.target.value; } }));
  }
  var launch = el("button", { class: "primary assistant-launch", type: "button", "aria-expanded": String(a.open),
    "aria-controls": "sales-assistant-panel", onClick: function () {
      a.open = !a.open; render();
      if (a.open) {
        refreshUsage();
        if (S.form && S.form.id && (!a.lead || a.lead.id !== S.form.id)) chooseLead(S.form.id);
      }
    } }, a.open ? "Close Sales Assistant" : "Sales Assistant");
  if (!a.open) return el("div", { class: "assistant-widget" }, launch);
  return el("div", { class: "assistant-widget" },
    el("section", { class: "assistant-panel card", id: "sales-assistant-panel", "aria-label": "Sales Assistant" },
      el("h2", {}, "Sales Assistant"),
      el("p", { class: "muted" }, "Local templates, not AI-generated. Review and edit before using. Nothing is sent."),
      a.usage !== null ? el("p", {}, "Drafts generated for accessible leads: " + a.usage) : null,
      a.error ? el("p", { class: "error", role: "alert" }, a.error) : null,
      label("Find a lead", el("input", { type: "search", value: a.query, placeholder: "Company or contact",
        onInput: function (event) { a.query = event.target.value; } })),
      el("button", { type: "button", disabled: a.busy, onClick: search }, "Search leads"),
      a.searched ? el("div", { class: "assistant-results" }, a.matches.length ? a.matches.map(function (lead) {
        return el("button", { type: "button", disabled: a.busy, onClick: function () { return chooseLead(lead.id); } },
          lead.company + " · " + lead.owner_name);
      }) : el("p", {}, "No accessible leads found.")) : null,
      a.lead ? el("form", { onSubmit: generate },
        el("p", {}, "Selected lead: ", el("strong", {}, a.lead.company)),
        label("Draft type", el("select", { value: a.kind, onChange: function (event) { a.kind = event.target.value; } }, options([
          { value: "elevator_pitch", label: "Elevator pitch" },
          { value: "introduction_email", label: "Introduction email" },
          { value: "followup_email", label: "Follow-up email" },
          { value: "proposal_reminder", label: "Proposal reminder" },
          { value: "meeting_request", label: "Meeting request" },
          { value: "whatsapp", label: "WhatsApp message" }
        ]))),
        input("Company", "company", true, 200), input("Industry", "industry", false, 200),
        input("Product", "product", true, 200), input("Country", "country", false, 100),
        label("Lead stage", el("select", { value: a.stage, onChange: function (event) { a.stage = event.target.value; } }, options(STAGES))),
        label("Pain points", el("textarea", { rows: "3", required: true, maxlength: "500",
          onInput: function (event) { a.pain_points = event.target.value; } }, a.pain_points)),
        el("button", { type: "submit", class: "primary", disabled: a.busy }, a.busy ? "Generating..." : "Generate and save draft")) :
        el("p", {}, "Select a saved lead to create a draft and store it in its activity history."),
      a.outputs.length ? el("div", { class: "assistant-output" }, a.outputs.map(function (output) {
        return el("section", {}, el("h3", {}, output.label), el("p", {}, output.text));
      })) : null),
    launch);
}

function viewBody() {
  switch (S.view) {
    case "leads": return leadsView();
    case "followups": return followupsView();
    case "calendar": return calendarView();
    case "notifications": return notificationsView();
    case "collaboration": return collaborationView();
    case "coaching": return coachingView();
    case "market": return marketView();
    case "copilot": return copilotView();
    case "form": return formView();
    case "lead-readonly": return readonlyLeadView();
    case "products": return productsView();
    case "company": return companyView();
    case "onboarding": return onboardingView();
    case "reports": return reportsView();
    case "users": return usersView();
    case "targets": return targetsView();
    case "territories": return territoriesView();
    case "customers": return customerRegistryView();
    case "team": return teamView();
    case "account": return accountView();
    default: return dashboardView();
  }
}

function openStageLeads(stage) {
  S.filters = { stage: stage || "", product: "", owner: "", q: "" };
  S.leadsPage = 1;
  S.view = "leads";
  S.msg = "";
  S.err = "";
  render();
  refreshLeadList(1);
}

async function changeForecastPeriod(period) {
  S.forecastPeriod = period;
  S.forecast = null;
  render();
  try {
    S.forecast = await loadForecast();
    S.err = "";
  } catch (e) { S.err = e.message; }
  render();
}

function forecastView(metric) {
  if (!S.forecast) return el("section", { class: "card" }, el("h3", {}, "Revenue forecast"), el("p", {}, "Reload the page to load the forecast."));
  var f = S.forecast;
  var t = f.totals;
  return el("section", { class: "card forecast-section", "aria-label": "Revenue forecast" },
    el("div", { class: "pipeline-header" },
      el("div", {},
        el("h3", {}, "Revenue forecast"),
        el("p", { class: "muted" }, "Weighted open opportunities expected to close from " + f.period.from + " to " + f.period.to + ".")),
      label("Forecast period", el("select", {
        value: S.forecastPeriod,
        onChange: function (e) { changeForecastPeriod(e.target.value); }
      }, options([{ value: "month", label: "This month" }, { value: "quarter", label: "This quarter" }])))),
    el("div", { class: "grid" },
      metric(money(t.weighted_forecast), "Weighted forecast"),
      metric(money(t.open_pipeline_value), "Dated open pipeline", t.open_opportunities + " opportunities"),
      metric(money(t.won_revenue), "Won revenue", t.won_deals + " deals in period")),
    el("div", { class: "forecast-notes" },
      el("p", {}, el("strong", {}, "Needs close date: "), t.undated_count + " open leads · " + money(t.undated_value) + " not included in the forecast."),
      el("p", {}, el("strong", {}, "Past expected close date: "), t.overdue_close_date_count + " open leads · " + money(t.overdue_close_date_value) + " need a date review."),
      el("p", { class: "muted" }, "Starting probabilities: New 10%, Contacted 20%, Qualified 40%, Proposal 60%, Negotiation 80%. Treat these as estimates and recalibrate as you collect outcomes.")),
    el("h4", {}, "Weighted forecast by stage"),
    table(["Open stage", "Leads", "Pipeline value", "Probability", "Weighted value"],
      f.by_stage.map(function (row) {
        return [row.stage, String(row.count), money(row.value), row.probability + "%", money(row.weighted_value)];
      }), [1, 2, 3, 4], function (i) { openStageLeads(f.by_stage[i].stage); }),
    f.opportunity_health ? el("div", {},
      el("h4", {}, "Opportunity health in this forecast period"),
      el("div", { class: "grid" },
        metric(String(f.opportunity_health.counts.Healthy), "Healthy"),
        metric(String(f.opportunity_health.counts["Needs Attention"]), "Needs Attention"),
        metric(String(f.opportunity_health.counts["At Risk"]), "At Risk"),
        metric(String(f.opportunity_health.counts.Critical), "Critical")),
      el("p", { class: "muted" }, f.opportunity_health.unassessed_count +
        " opportunities have at least one signal that cannot be assessed from available records."),
      opportunityHealthList("Highest health risks in the forecast", f.opportunity_health.at_risk,
        "Forecast opportunity health")) : null);
}

// ---------- dashboard ----------
function targetSummaryView() {
  var plan = S.targetSummary;
  if (!plan) return null;
  var actual = plan.totals.actual;
  var target = plan.annual_target;
  var attainment = target > 0 ? Math.round(actual / target * 100) : null;
  var showForecast = forecastingEnabled() && plan.totals.weighted_forecast !== null;
  var columns = ["Month", "Target", "Won"].concat(showForecast ? ["Weighted forecast"] : [], ["Attainment"]);
  return el("section", { class: "card", "aria-label": "Annual sales target" },
    el("div", { class: "pipeline-header" },
      el("div", {}, el("h3", {}, plan.year + " sales target"),
        el("p", { class: "muted" }, "Targets follow your role scope. Monthly allocation uses " +
          (plan.weight_source === "manual" ? "admin-adjusted weights." :
            plan.weight_source === "equal" ? "equal monthly weights because there is no won-revenue history." :
              "the previous three years of won revenue, with a small equal-month smoothing factor."))),
      S.me.role === "admin" ? el("button", { type: "button", onClick: function () { go("targets"); } }, "Manage target") : null),
    el("div", { class: "grid" },
      el("div", { class: "metric" }, el("strong", {}, money(target)), el("span", {}, "Annual target")),
      el("div", { class: "metric" }, el("strong", {}, money(actual)), el("span", {}, "Won revenue")),
      el("div", { class: "metric" }, el("strong", {}, attainment === null ? "n/a" : attainment + "%"), el("span", {}, "Target attainment")),
      showForecast ? el("div", { class: "metric" }, el("strong", {}, money(plan.totals.weighted_forecast)), el("span", {}, "Weighted forecast for year")) : null),
    table(columns,
      plan.months.map(function (month) {
        return [
          new Date(plan.year, month.month - 1, 1).toLocaleString("en-US", { month: "long" }),
          money(month.target), money(month.actual)
        ].concat(showForecast ? [money(month.weighted_forecast)] : [], [
          month.attainment === null ? "n/a" : Math.round(month.attainment) + "%"
        ]);
      }), [1, 2, 3, 4]));
}

function dashboardView() {
  if (S.me.role === "manager") return managerDashboardView();
  if (S.me.role === "sales") return el("div", {},
    myDayView(),
    el("details", { class: "card sales-performance" }, el("summary", {}, "Sales Performance"), performanceDashboardView()));
  return performanceDashboardView();
}

function performanceDashboardView() {
  var d = S.overview;
  if (!d) return el("p", {}, "Loading dashboard...");
  var t = d.totals;
  var metric = function (v, t, d) { return el("div", { class: "card metric" }, el("strong", {}, v), el("span", {}, t + (d ? " - " + d : ""))); };
  var openStages = d.by_stage.filter(function (x) { return OPEN.indexOf(x.stage) >= 0; });
  var maxValue = Math.max.apply(null, openStages.map(function (x) { return x.value; }).concat([1]));
  var maxSource = Math.max.apply(null, d.by_source.map(function (x) { return x.count; }).concat([1]));
  var stageRows = Object.create(null);
  d.by_stage.forEach(function (x) { stageRows[x.stage] = x; });
  var pipelineCards = STAGES.map(function (stage, index) {
    var row = stageRows[stage] || { count: 0, value: 0 };
    var isOutcome = stage === "Won" || stage === "Lost";
    return el("button", {
      type: "button",
      class: "pipeline-stage" + (stage === "Won" ? " pipeline-won" : stage === "Lost" ? " pipeline-lost" : ""),
      "aria-label": "View " + row.count + " leads in " + stage,
      onClick: function () { openStageLeads(stage); }
    },
      el("span", { class: "pipeline-position" }, isOutcome ? "Outcome" : "Step " + (index + 1) + " of " + OPEN.length),
      el("strong", { class: "pipeline-title" }, stage),
      el("span", { class: "pipeline-guidance" }, STAGE_GUIDANCE[stage]),
      el("span", { class: "pipeline-count" }, row.count + (row.count === 1 ? " lead" : " leads")),
      el("span", { class: "pipeline-value" }, money(row.value)));
  });
  return el("div", {},
    el("h2", {}, S.me.role === "admin" ? "Dashboard: all leads" : S.me.role === "manager" ? "Dashboard: my team" : "Dashboard: my leads"),
    el("h3", {}, "KPIs at a glance"),
    el("div", { class: "grid" },
      metric(money(t.open_value), "Open pipeline", t.open_count + " leads"),
      metric(money(t.won_value), "Won", t.won_count + " deals"),
      metric(pct(t.win_rate), "Win rate", t.won_count + " won, " + t.lost_count + " lost"),
      metric(String(d.overdue_count), "Overdue follow-ups", ""),
      metric(d.kpis.avg_deal_value === null ? "n/a" : money(d.kpis.avg_deal_value), "Average won deal"),
      metric(d.kpis.avg_sales_cycle_days === null ? "n/a" : Math.round(d.kpis.avg_sales_cycle_days) + " days", "Average sales cycle"),
      metric(String(d.kpis.stale_open_count), "Stale open leads", "not updated in 14+ days"),
      metric(String(d.kpis.missing_followup_count), "No next follow-up", "open leads")),
    forecastingEnabled() ? forecastView(metric) : null,
    targetSummaryView(),
    el("section", { class: "card pipeline-section", "aria-label": "Sales pipeline stages" },
      el("div", { class: "pipeline-header" },
        el("div", {}, el("h3", {}, "Sales pipeline"),
          el("p", { class: "muted" }, "Select a stage to review its leads. Won and Lost are closing outcomes.")),
        el("button", { type: "button", onClick: function () { openStageLeads(""); } }, "View all leads")),
      el("div", { class: "pipeline-board" }, pipelineCards)),
    el("div", { class: "grid" },
      el("div", { class: "card" }, el("h3", {}, "Open pipeline by stage"),
        openStages.map(function (x) { return barRow(x.stage, x.value, maxValue, money(x.value)); })),
      el("div", { class: "card" }, el("h3", {}, "Leads by source"),
        d.by_source.map(function (x) { return barRow(x.source, x.count, maxSource, String(x.count)); }))),
    el("div", { class: "card" }, el("h3", {}, "Next follow-ups"),
      d.next_followups.length ? table(["Date", "Company", "Stage", "Value"],
        d.next_followups.map(function (l) { return [dueTag(l), l.company, l.stage, money(l.value)]; }), [3],
        function (i) { openForm(d.next_followups[i]); }) : el("p", {}, "No open follow-ups.")));
}

function calendarView() {
  var labels = { followup: "Follow-up", closing: "Expected close", call: "Call",
    meeting: "Meeting", demo: "Demonstration", proposal: "Proposal review", assignment: "Manager assignment",
    meeting_review: "Meeting follow-up", stage_review: "Stage review", instruction_review: "Instruction review", market_followup: "Market follow-up",
    collaboration_action: "Collaboration action" };
  function move(direction) {
    var date = new Date(S.calendarDate + "T00:00:00Z");
    if (S.calendarView === "month" || S.calendarView === "agenda") {
      date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() + direction);
    } else date.setUTCDate(date.getUTCDate() + direction * (S.calendarView === "week" ? 7 : 1));
    S.calendarDate = date.toISOString().slice(0, 10); loadCalendar();
  }
  var range = calendarRange();
  var picker = el("input", { type: "date", value: S.calendarDate, onChange: function (event) {
    if (event.target.value) { S.calendarDate = event.target.value; loadCalendar(); }
  } });
  var controls = el("div", { class: "row" }, label("Date (UTC)", picker),
    el("button", { onClick: function () { move(-1); } }, "Previous"),
    el("button", { onClick: function () { S.calendarDate = new Date().toISOString().slice(0, 10); loadCalendar(); } }, "Today"),
    el("button", { onClick: function () { move(1); } }, "Next"));
  var modes = el("div", { class: "calendar-modes" }, ["day", "week", "month", "agenda"].map(function (mode) {
    return el("button", { class: S.calendarView === mode ? "primary" : "", onClick: function () {
      S.calendarView = mode; loadCalendar();
    } }, mode.charAt(0).toUpperCase() + mode.slice(1));
  }));
  var content = null;
  if (S.calendar) {
    var byDate = Object.create(null);
    S.calendar.events.forEach(function (event) {
      var date = event.due_at.slice(0, 10);
      if (!byDate[date]) byDate[date] = [];
      byDate[date].push(event);
    });
    function eventNode(event) {
      var time = event.all_day ? "All day" : event.due_at.slice(11, 16) + " UTC";
      if (event.type === "collaboration_action" && event.action) return collaborationActionRow(event.action);
      var isOwnedEvent = S.me.role === "sales" && event.id.indexOf("event:") === 0;
      var due = isOwnedEvent ? el("input", { type: event.all_day ? "date" : "datetime-local",
        "aria-label": "Reschedule " + labels[event.type] + " for " + event.company }) : null;
      var key = isOwnedEvent ? event.type + ":" + event.lead_id + ":" + event.id.slice(6) : "";
      return el("li", {}, el("button", { class: "calendar-event", onClick: function () {
        return event.type === "market_followup" ? go("market") : openMyDayLead(event.lead_id);
      } },
        time + " · " + labels[event.type] + " · " + event.company + " (" + event.owner + ")"),
      isOwnedEvent ? el("details", {}, el("summary", {}, "Event actions"),
        el("button", { disabled: S.myDaySaving, onClick: async function () {
          if (await myDayAction({ key: key }, "complete")) await loadCalendar();
        } }, "Complete"),
        due, el("button", { disabled: S.myDaySaving, onClick: async function () {
          if (await myDayAction({ key: key }, "reschedule", due.value)) await loadCalendar();
        } }, "Reschedule")) : null);
    }
    if (S.calendarView === "month" || S.calendarView === "week") {
      var start = new Date(range.from + "T00:00:00Z");
      var days = S.calendarView === "month" ? 42 : 7;
      content = el("div", { class: "calendar-grid", "aria-label": S.calendarView + " calendar" },
        Array.from({ length: days }, function (_, index) {
          var day = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10);
          return el("section", { class: "calendar-day" }, el("strong", {}, day),
            byDate[day] ? el("ul", {}, byDate[day].map(eventNode)) : null);
        }));
    } else {
      content = S.calendar.events.length ? el("ol", { class: "calendar-agenda" }, S.calendar.events.map(function (event) {
        return el("li", {}, el("strong", {}, event.due_at.slice(0, 10)), el("ul", {}, eventNode(event)));
      })) : el("p", {}, "No events in this period.");
    }
  }
  return el("div", {}, el("h2", {}, "Calendar"),
    el("p", { class: "muted" }, "UTC · visibility follows your existing lead permissions. Date-only events are all day."),
    S.me.role !== "viewer" ? el("button", { type: "button", onClick: function () {
      go("leads"); S.msg = "Select a lead and use My Day scheduling to create an event."; render();
    } }, "Schedule event from a lead") : null,
    el("div", { class: "card" }, controls, modes, el("p", {}, range.from + " to " + range.to),
      S.calendarLoading ? el("p", {}, "Loading calendar...") : null,
      S.calendarError ? el("div", {}, el("p", { class: "error" }, "Calendar could not be loaded: " + S.calendarError),
        el("button", { onClick: loadCalendar }, "Retry calendar")) : null,
      S.calendar && S.calendar.collaboration_total > S.calendar.collaboration_limit ?
        el("p", { class: "muted" }, "Showing " + S.calendar.collaboration_limit + " of " + S.calendar.collaboration_total + " collaboration actions in this period.") : null, content),
    S.calendar && S.calendar.undated_actions ? el("section", { class: "card" }, el("h3", {}, "Undated next actions to review"),
      el("p", {}, S.calendar.undated_total + " open leads without a dated follow-up; showing up to 100. No dates have been assumed."),
      S.calendar.undated_actions.length ? el("ul", {}, S.calendar.undated_actions.map(function (lead) {
        return el("li", {}, el("button", { onClick: function () { return openMyDayLead(lead.id); } }, lead.company),
          " · " + lead.owner_name + " · " + (lead.followup_defer_reason ? "Deferred: " + lead.followup_defer_reason : "Needs next action"));
      })) : el("p", {}, "No undated next actions.")) : null);
}

function updateCollaborationBadge() {
  if (!collaborationBadge) return;
  var count = (S.collaborationNotifications ? S.collaborationNotifications.unread_count : 0) +
    (S.notificationThreads ? S.notificationThreads.unread_count : 0);
  collaborationBadge.textContent = "Collaboration" + (S.collaborationNotificationsError || S.notificationThreadsError ? " (!)" : count ? " (" + count + ")" : "");
}

async function loadCollaborationNotifications() {
  var version = ++collaborationNotificationsVersion;
  var user = S.me;
  try {
    var data = await api("GET", "/api/collaboration/notifications");
    if (version !== collaborationNotificationsVersion || S.me !== user) return;
    S.collaborationNotifications = data; S.collaborationNotificationsError = "";
  } catch (error) {
    if (version !== collaborationNotificationsVersion || S.me !== user) return;
    S.collaborationNotifications = null; S.collaborationNotificationsError = error.message;
  }
  if (S.view === "collaboration") render(); else updateCollaborationBadge();
}

async function loadCollaboration(page) {
  var state = S.collaboration, version = ++collaborationVersion, user = S.me;
  state.loading = true; state.error = ""; render();
  try {
    var params = new URLSearchParams({ q: state.query, page: String(page || 1) });
    var data = await api("GET", "/api/collaboration/comments?" + params.toString());
    if (version !== collaborationVersion || S.me !== user || S.collaboration !== state) return;
    state.items = data.items; state.total = data.total; state.page = data.page; state.pages = data.pages;
  } catch (error) {
    if (version !== collaborationVersion || S.me !== user || S.collaboration !== state) return;
    state.error = error.message; state.items = [];
  }
  state.loading = false;
  if (S.view === "collaboration") render();
}

async function loadCollaborationLead(id, page) {
  var state = S.collaborationLead;
  if (!state || state.id !== id) {
    state = { id: id, items: [], people: [], page: 1, pages: 0, draft: "", kind: "comment", mentions: [], error: "", loading: false, saving: false, version: 0 };
    S.collaborationLead = state;
  }
  var version = ++state.version;
  state.loading = true; state.error = "";
  try {
    var results = await Promise.all([
      api("GET", "/api/collaboration/comments?lead_id=" + id + "&page=" + (page || 1)),
      S.me.role === "viewer" ? Promise.resolve([]) : api("GET", "/api/leads/" + id + "/collaboration/people")
    ]);
    if (S.collaborationLead !== state || state.version !== version) return;
    state.items = results[0].items; state.page = results[0].page; state.pages = results[0].pages; state.people = results[1];
  } catch (error) {
    if (S.collaborationLead !== state || state.version !== version) return;
    state.error = error.message; state.items = [];
  }
  state.loading = false;
  if ((S.form && S.form.id === id && S.view === "form") || (S.readonlyLead && S.readonlyLead.id === id && S.view === "lead-readonly")) render();
}

function collaborationItems(items, onReply) {
  return items.length ? el("ul", { class: "collaboration-list" }, items.map(function (item) {
    return el("li", {}, el("div", { class: "collaboration-meta" },
      el("strong", {}, item.kind === "instruction" ? "Manager instruction" : "Comment"),
      " · " + item.author_name + " · " + item.created_at.slice(0, 16).replace("T", " ") + " UTC"),
    item.deleted_lead || item.deleted_customer ? el("span", {}, item.company + " (deleted record)") :
      el("button", { class: "quiet", onClick: function () {
        return item.customer_record_id ? openCustomerConversation(item.customer_record_id) : openMyDayLead(item.lead_id);
      } }, item.company),
    item.reply_to ? el("small", {}, "Reply to comment #" + item.reply_to) : null,
    el("p", { class: "collaboration-text" }, item.body),
    item.mentioned_names ? el("small", {}, "Mentions: " + item.mentioned_names) : null,
    onReply && S.me.role !== "viewer" ? el("button", { type: "button", onClick: function () { onReply(item); } }, "Reply") : null);
  })) : el("p", {}, "No comments found.");
}

async function openCustomerConversation(id, page) {
  if (S.view !== "collaboration") go("collaboration");
  var state = S.customerCollaboration;
  if (!state || state.id !== id) {
    state = { id: id, items: [], people: [], page: 1, pages: 0, draft: "", kind: "comment", mentions: [], replyTo: null, error: "", loading: false, saving: false, version: 0 };
    S.customerCollaboration = state;
  }
  var version = ++state.version, user = S.me;
  state.loading = true; state.error = ""; render();
  try {
    var results = await Promise.all([
      api("GET", "/api/collaboration/comments?customer_record_id=" + id + "&page=" + (page || 1)),
      api("GET", "/api/customer-records/" + id),
      user.role === "viewer" ? Promise.resolve([]) : api("GET", "/api/customer-records/" + id + "/collaboration/people")
    ]);
    if (S.customerCollaboration !== state || S.me !== user || version !== state.version) return;
    state.items = results[0].items; state.page = results[0].page; state.pages = results[0].pages;
    state.customer = results[1]; state.people = results[2];
  } catch (error) {
    if (S.customerCollaboration !== state || S.me !== user || version !== state.version) return;
    state.error = error.message; state.items = [];
  }
  state.loading = false;
  if (S.view === "collaboration") render();
}

function customerConversationView() {
  var state = S.customerCollaboration;
  if (!state) return null;
  var composer = S.me.role === "viewer" || !state.customer ? null : el("form", { onSubmit: async function (event) {
    event.preventDefault();
    if (state.saving) return;
    state.saving = true; state.error = ""; render();
    try {
      await api("POST", "/api/customer-records/" + state.id + "/collaboration/comments",
        { kind: state.kind, body: state.draft, mentions: state.mentions, reply_to: state.replyTo });
      if (S.customerCollaboration !== state) return;
      state.draft = ""; state.mentions = []; state.kind = "comment"; state.replyTo = null;
      await openCustomerConversation(state.id, 1);
      await loadCollaborationNotifications();
    } catch (error) { if (S.customerCollaboration === state) state.error = error.message; }
    finally { state.saving = false; if (S.customerCollaboration === state) render(); }
  } },
  S.me.role === "manager" || S.me.role === "admin" ? label("Message type", el("select", { value: state.kind,
    onChange: function (event) { state.kind = event.target.value; } }, options([
      { value: "comment", label: "Comment" }, { value: "instruction", label: "Manager instruction" }
    ]))) : null,
  state.replyTo ? el("p", {}, "Replying to comment #" + state.replyTo, " ",
    el("button", { type: "button", onClick: function () { state.replyTo = null; render(); } }, "Cancel reply")) : null,
  label("Customer comment", el("textarea", { rows: "3", maxlength: "2000", value: state.draft,
    onInput: function (event) { state.draft = event.target.value; } })),
  state.people.length ? el("fieldset", { class: "collaboration-mentions" }, el("legend", {}, "Mention users"),
    state.people.map(function (person) {
      return label("@" + person.name, el("input", { type: "checkbox", checked: state.mentions.includes(person.id),
        onChange: function (event) { state.mentions = event.target.checked ? state.mentions.concat([person.id]) :
          state.mentions.filter(function (id) { return id !== person.id; }); } }));
    })) : null,
  el("button", { type: "submit", disabled: state.saving }, "Post"));
  return el("section", { class: "card" }, el("h3", {}, "Customer conversation" + (state.customer ? ": " + state.customer.company : "")),
    el("p", { class: "muted" }, "Visible to everyone who can access this customer registry record, including the manager's team."),
    composer, state.error ? el("p", { class: "error" }, state.error) : null,
    state.loading ? el("p", {}, "Loading...") : collaborationItems(state.items, function (item) { state.replyTo = item.id; render(); }),
    el("button", { disabled: state.page <= 1, onClick: function () { return openCustomerConversation(state.id, state.page - 1); } }, "Previous"),
    el("span", {}, " Page " + state.page + " of " + Math.max(1, state.pages) + " "),
    el("button", { disabled: state.page >= state.pages, onClick: function () { return openCustomerConversation(state.id, state.page + 1); } }, "Next"));
}

function threadState() {
  if (!S.threads) S.threads = { items: [], page: 1, pages: 0, total: 0, selected: null, messages: [],
    messagePage: 1, messagePages: 0, query: "", leadQuery: "", leads: [], people: [], recipients: [],
    lead: null, kind: "direct", title: "", draft: "", transcript: "", file: null, summary: null,
    notifications: [], action: null, creating: false, voiceOpen: false, membersOpen: false, error: "", busy: false, version: 0,
    messageType: "information", messagePriority: "normal", assignee: "", dueAt: "",
    attention: null, attentionError: "", changes: null, changesError: "", attentionLoading: false, attentionVersion: 0 };
  return S.threads;
}

async function loadCollaborationAttention() {
  var t = threadState(), user = S.me, version = ++t.attentionVersion;
  t.attentionLoading = true;
  var results = await Promise.allSettled([api("GET", "/api/collaboration/actions"), api("GET", "/api/collaboration/since-login")]);
  if (S.threads !== t || S.me !== user || version !== t.attentionVersion) return;
  t.attention = results[0].status === "fulfilled" ? results[0].value : null;
  t.attentionError = results[0].status === "rejected" ? results[0].reason.message : "";
  t.changes = results[1].status === "fulfilled" ? results[1].value : null;
  t.changesError = results[1].status === "rejected" ? results[1].reason.message : "";
  t.attentionLoading = false;
  if (S.view === "collaboration" || (S.view === "dashboard" && S.me.role === "sales")) render();
}

function collaborationType(type) {
  return ({ information: "Information", action_required: "Action required", approval_required: "Approval required",
    follow_up_required: "Follow-up required", escalation: "Escalation" })[type] || type;
}

async function resolveCollaborationAction(item, status) {
  return updateCollaborationAction(item, { status: status });
}

async function updateCollaborationAction(item, body) {
  if (S.actionBusy) return;
  S.actionBusy = true; S.err = "";
  try {
    await api("PATCH", "/api/collaboration/threads/" + item.thread_id + "/messages/" + item.message_id + "/action", body);
    if (S.view === "collaboration") {
      await loadCollaborationAttention();
      var t = threadState();
      if (t.selected && t.selected.id === item.thread_id) await openThread(item.thread_id, t.messagePage);
    } else if (S.view === "calendar") await loadCalendar();
    else if (S.view === "dashboard") {
      await loadMyDay();
      await loadCollaborationAttention();
      await loadNotifications();
    }
    else if (S.view === "form" && S.form && S.form.id === item.lead_id) {
      var lead = await api("GET", "/api/leads/" + item.lead_id);
      S.form.collaboration_actions = lead.collaboration_actions;
    } else if (S.view === "lead-readonly" && S.readonlyLead && S.readonlyLead.id === item.lead_id) {
      S.readonlyLead = await api("GET", "/api/leads/" + item.lead_id);
    }
  } catch (error) { S.err = error.message; }
  finally { S.actionBusy = false; render(); }
}

function activeCollaborationStatus(status) {
  return ["pending", "in_progress", "waiting", "escalated"].indexOf(status) !== -1;
}

function collaborationSchedule(item) {
  var priority = el("select", { "aria-label": "Action priority", value: item.priority },
    options(["urgent", "high", "normal", "information"]));
  var due = el("input", { type: "datetime-local", "aria-label": "Action due time (UTC)", value: item.due_at ? item.due_at.slice(0, 16) : "" });
  var reminder = el("input", { type: "datetime-local", "aria-label": "Action reminder time (UTC)", value: item.reminder_at ? item.reminder_at.slice(0, 16) : "" });
  return el("details", {}, el("summary", {}, "Edit schedule"),
    label("Priority", priority), label("Due date and time (UTC)", due), label("Reminder time (UTC)", reminder),
    el("button", { type: "button", disabled: S.actionBusy, onClick: function () {
      return updateCollaborationAction(item, { expected_version: item.version,
        schedule: { priority: priority.value, due_at: due.value || null, reminder_at: reminder.value || null } });
    } }, "Save schedule"));
}

function collaborationActionRow(item, listItem) {
  var active = activeCollaborationStatus(item.status), today = new Date().toISOString().slice(0, 10);
  var tomorrow = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  var overdue = active && item.due_at && item.due_at < new Date().toISOString();
  var dueLabel = !item.due_at ? "No due date" : overdue ? "Overdue" :
    item.due_at.slice(0, 10) === today ? "Due today" : item.due_at.slice(0, 10) === tomorrow ? "Due tomorrow" : "Upcoming";
  return el(listItem === false ? "div" : "li", { class: "collaboration-action-item" },
    el("div", {}, el("strong", {}, item.author_name + " · " + collaborationType(item.category)),
      " · " + item.company + " ", el("span", { class: "tag" + (item.priority === "urgent" || overdue ? " late" : " today") }, item.priority),
      active ? el("span", { class: "tag status-" + item.status + (overdue ? " late" : "") }, dueLabel + " · " + item.status.replace(/_/g, " ")) : null,
      item.due_at ? el("small", {}, " Due " + item.due_at.slice(0, 16).replace("T", " ") + " UTC") : null,
      el("p", { class: "collaboration-text" }, item.body)),
    active ? el("div", { class: "collaboration-toolbar" },
      el("button", { type: "button", onClick: function () { go("collaboration"); threadState().query = ""; return openThread(item.thread_id, 1); } }, "Open conversation"),
      item.category === "approval_required" ?
        [el("button", { type: "button", disabled: S.actionBusy, onClick: function () { return resolveCollaborationAction(item, "approved"); } }, "Approve"),
          el("button", { type: "button", disabled: S.actionBusy, onClick: function () { return resolveCollaborationAction(item, "rejected"); } }, "Reject")] :
        [el("button", { type: "button", disabled: S.actionBusy, onClick: function () { return resolveCollaborationAction(item, "completed"); } }, "Mark action complete"),
          el("button", { type: "button", disabled: S.actionBusy, onClick: function () { return resolveCollaborationAction(item, "rejected"); } }, "Reject")],
      el("details", {}, el("summary", {}, "Change status"),
        ["pending", "in_progress", "waiting", "escalated"].filter(function (status) { return status !== item.status; }).map(function (status) {
          return el("button", { type: "button", disabled: S.actionBusy, onClick: function () { return resolveCollaborationAction(item, status); } }, status.replace(/_/g, " "));
        })),
      collaborationSchedule(item)) :
      el("small", { class: "tag status-" + item.status }, item.status + (item.resolved_at ? " · " + item.resolved_at.slice(0, 16).replace("T", " ") + " UTC" : "")));
}

function collaborationActionSection(data, title) {
  return el("section", { class: "card", "aria-label": title }, el("h3", {}, title + " (" + data.total + ")"),
    data.total > data.limit ? el("p", { class: "muted" }, "Showing the first " + data.limit + " actions.") : null,
    data.items.length ? el("ul", { class: "collaboration-list collaboration-action-list" }, data.items.map(function (item) {
      return collaborationActionRow(item);
    })) :
      el("p", {}, "No active actions."));
}

function collaborationChangeRow(t, item) {
  var labels = { message: "Message", mention: "Mention", instruction: "Manager instruction", assignment: "Assignment",
    opportunity_update: "Opportunity stage", lead_update: "Lead update", customer_update: "Customer update",
    task_assigned: "Action assigned", approval: "Approval", announcement: "Announcement" };
  return el("li", {}, el("strong", {}, labels[item.type]), " · " + (item.actor || "Unknown user") + " · " + item.company +
    (item.subject ? " · " + item.subject : "") + " · " + item.created_at.slice(0, 16).replace("T", " ") + " UTC ",
    el("button", { onClick: function () {
      if (item.thread_id) {
        if (S.view !== "collaboration") go("collaboration");
        t.query = ""; return openThread(item.thread_id, 1);
      }
      return item.customer_record_id ? openCustomerConversation(item.customer_record_id) : openMyDayLead(item.lead_id);
    } }, "Open"));
}

function collaborationAttentionView(t, notifications) {
  var info = t.attention, changes = t.changes, kinds = notifications && notifications.unread_kinds;
  return el("section", { class: "card collaboration-attention", "aria-label": "Action Center" },
    el("h3", {}, "Action Center"),
    el("div", { class: "collaboration-overview" },
      el("span", { class: "tag" }, S.notificationThreads ? S.notificationThreads.unread_count + " unread messages" : "Unread messages unavailable"),
      el("span", { class: "tag" }, kinds ? kinds.mentions + " unread mentions" : "Mentions unavailable"),
      el("span", { class: "tag today" }, kinds ? kinds.instructions + " unread manager requests" : "Manager requests unavailable"),
      el("span", { class: "tag today" }, info ? info.counts.approvals + " approvals" : "Approvals unavailable"),
      el("span", { class: "tag" }, info ? info.counts.pending + " pending actions" : "Pending actions unavailable"),
      el("span", { class: "tag late" }, info ? info.counts.overdue + " overdue" : "Overdue unavailable"),
      el("span", { class: "tag" }, S.notificationThreads ? (S.notificationThreads.unread_announcements || 0) + " unread announcements" : "Announcements unavailable"),
      el("span", { class: "tag" }, info ? info.counts.completed + " completed actions" : "Completed actions unavailable")),
    S.notificationThreads && S.notificationThreads.items ? S.notificationThreads.items.filter(function (item) {
      return item.kind === "broadcast" && !item.read_at;
    }).slice(0, 3).map(function (item) {
      return el("p", {}, el("strong", {}, "Announcement · " + item.author_name + " · " + item.company + " "),
        el("button", { type: "button", onClick: function () { t.query = ""; return openThread(item.thread_id, 1); } }, item.title));
    }) : null,
    t.attentionError ? el("p", { class: "error" }, "Actions could not be loaded: " + t.attentionError) : null,
    t.changesError ? el("p", { class: "error" }, "Changes could not be loaded: " + t.changesError) : null,
    el("button", { onClick: loadCollaborationAttention }, "Refresh action center"),
    info && info.items.some(function (item) { return activeCollaborationStatus(item.status); }) ?
      el("ul", { class: "collaboration-list collaboration-action-list" },
        info.items.filter(function (item) { return activeCollaborationStatus(item.status); }).slice(0, 5).map(collaborationActionRow)) :
      info ? el("p", {}, "No pending message actions.") : null,
    info && info.items.filter(function (item) { return activeCollaborationStatus(item.status); }).length > 5 ?
      el("details", {}, el("summary", {}, "More pending actions"),
        el("ul", { class: "collaboration-list" }, info.items.filter(function (item) { return activeCollaborationStatus(item.status); }).slice(5).map(collaborationActionRow))) : null,
    info ? el("details", {}, el("summary", {}, "Resolved actions"),
      el("ul", { class: "collaboration-list" }, info.items.filter(function (item) { return !activeCollaborationStatus(item.status); }).map(collaborationActionRow)),
      el("small", {}, "Showing up to " + info.limit + " resolved actions, including rejections; pending actions are also limited to " + info.limit + ".")) : null,
    changes && changes.since && changes.items.length ? el("div", {},
      el("strong", {}, "Recent changes since last login"),
      el("ul", { class: "collaboration-list collaboration-changes" }, changes.items.slice(0, 2).map(function (item) {
        return collaborationChangeRow(t, item);
      }))) : null,
    el("details", {}, el("summary", {}, "Changes since last login"),
      changes ? (!changes.since ? el("p", {}, "No previous login baseline is available yet.") :
        el("div", {}, el("p", { class: "muted" }, "Since " + changes.since.slice(0, 16).replace("T", " ") + " UTC · up to " + changes.limit + " changes"),
          changes.items.length ? el("ul", { class: "collaboration-list" }, changes.items.map(function (item) {
            return collaborationChangeRow(t, item);
          })) : el("p", {}, "No available changes."))) : el("p", {}, t.changesError ? "Changes unavailable." : "Loading changes...")));
}

async function loadThreads(page) {
  var t = threadState(), user = S.me;
  try {
    var results = await Promise.all([
      api("GET", "/api/collaboration/threads?page=" + (page || 1)),
      api("GET", "/api/collaboration/thread-notifications")
    ]);
    if (S.threads !== t || S.me !== user) return;
    t.items = results[0].items; t.page = results[0].page; t.pages = results[0].pages; t.total = results[0].total;
    t.notifications = results[1].items; S.notificationThreads = results[1]; S.notificationThreadsError = "";
    updateNotificationsBadge(); t.error = "";
  } catch (error) {
    if (S.threads === t && S.me === user) {
      t.error = error.message; S.notificationThreads = null; S.notificationThreadsError = error.message; updateNotificationsBadge();
    }
  }
  if (S.threads === t && S.view === "collaboration") render();
}

async function openThread(id, page) {
  var t = threadState(), version = ++t.version, user = S.me;
  try {
    var results = await Promise.all([
      api("GET", "/api/collaboration/threads/" + id),
      api("GET", "/api/collaboration/threads/" + id + "/messages?" + new URLSearchParams({ q: t.query, page: String(page || 1) }).toString())
    ]);
    if (S.threads !== t || S.me !== user || version !== t.version) return;
    if (!t.selected || t.selected.id !== id) {
      t.people = []; t.recipients = []; t.lead = null; t.draft = ""; t.file = null; t.transcript = ""; t.action = null;
      t.messageType = "information"; t.messagePriority = "normal"; t.assignee = ""; t.dueAt = "";
    }
    t.selected = results[0]; t.messages = results[1].items; t.messagePage = results[1].page;
    t.messagePages = results[1].pages; t.summary = null; t.error = "";
  } catch (error) { if (S.threads === t && S.me === user && version === t.version) { t.selected = null; t.error = error.message; } }
  if (S.threads === t && S.view === "collaboration") render();
}

async function findThreadLead() {
  var t = threadState();
  try {
    var result = await api("GET", "/api/leads?" + new URLSearchParams({ q: t.leadQuery, page: "1", page_size: "20" }).toString());
    if (S.threads !== t) return;
    t.leads = result.items; t.error = "";
  } catch (error) { if (S.threads === t) t.error = error.message; }
  if (S.threads === t) render();
}

async function selectThreadLead(lead) {
  var t = threadState();
  t.lead = lead; t.people = []; t.recipients = []; t.selected = null; t.error = ""; render();
  try {
    var people = await api("GET", "/api/leads/" + lead.id + "/collaboration/people");
    if (S.threads !== t || t.lead !== lead) return;
    t.people = people;
  } catch (error) { if (S.threads === t && t.lead === lead) t.error = error.message; }
  if (S.threads === t && t.lead === lead) render();
}

function threadPeople(t) {
  return t.people.length ? el("fieldset", { class: "collaboration-mentions" }, el("legend", {}, "Participants with lead access"),
    t.people.map(function (person) {
      return label(person.name + " (" + person.role + ")", el("input", { type: "checkbox", checked: t.recipients.includes(person.id),
        onChange: function (event) {
          t.recipients = event.target.checked ? t.recipients.concat([person.id]) : t.recipients.filter(function (id) { return id !== person.id; });
        } }));
    })) : el("p", { class: "muted" }, "No eligible participants loaded.");
}

async function threadAction(t, action) {
  if (t.busy) return;
  t.busy = true; t.error = ""; render();
  try { await action(); }
  catch (error) { if (S.threads === t) t.error = error.message; }
  finally { if (S.threads === t) { t.busy = false; if (S.view === "collaboration") render(); } }
}

function collaborationThreadsView() {
  var t = threadState(), selected = t.selected;
  var create = S.me.role === "viewer" ? null : el("div", {},
    el("h4", {}, "Start a private conversation"),
    el("form", { class: "row", onSubmit: function (event) { event.preventDefault(); return findThreadLead(); } },
      label("Find lead or opportunity", el("input", { type: "search", value: t.leadQuery, onInput: function (e) { t.leadQuery = e.target.value; } })),
      el("button", { type: "submit" }, "Find")),
    t.leads.length ? el("div", { class: "row" }, t.leads.map(function (lead) {
      return el("button", { onClick: function () { return selectThreadLead(lead); } }, lead.company);
    })) : null,
    t.lead ? el("form", { onSubmit: function (event) {
      event.preventDefault();
      return threadAction(t, async function () {
        var result = await api("POST", "/api/collaboration/threads", { lead_id: t.lead.id, kind: t.kind,
          title: t.title, body: t.draft, recipients: t.recipients });
        t.lead = null; t.recipients = []; t.draft = ""; t.title = ""; t.query = ""; t.creating = false;
        await loadThreads(1); await openThread(result.id, 1);
      });
    } },
    el("p", {}, "Linked to: " + t.lead.company),
    label("Type", el("select", { value: t.kind, onChange: function (e) { t.kind = e.target.value; } },
      options([{ value: "direct", label: "Direct message (one recipient)" }, { value: "channel", label: "Team channel" },
        { value: "war_room", label: "Opportunity war room" }].concat(["admin", "manager"].includes(S.me.role) ?
        [{ value: "broadcast", label: "Broadcast (no replies)" }] : [])))),
    label("Title", el("input", { value: t.title, maxlength: "120", required: true, onInput: function (e) { t.title = e.target.value; } })),
    label("First message", el("textarea", { value: t.draft, maxlength: "2000", required: true, onInput: function (e) { t.draft = e.target.value; } })),
    threadPeople(t), el("p", { class: "muted" }, "Managers may broadcast only to eligible direct reports. Members see messages sent during their membership."),
    el("button", { type: "submit", disabled: t.busy }, "Create")) : null);
  var conversation = !selected ? el("div", { class: "collaboration-empty" }, "Select a conversation to view and reply.") : el("div", { class: "collaboration-conversation" },
    el("h4", {}, selected.title + " · " + selected.company),
    el("p", { class: "muted" }, selected.kind.replace("_", " ") + " · Members: " + selected.members.map(function (member) { return member.name; }).join(", ")),
    el("div", { class: "collaboration-toolbar" },
      el("button", { disabled: t.busy, onClick: function () { return threadAction(t, async function () {
        await api("PATCH", "/api/collaboration/threads/" + selected.id + "/read", {});
        await loadThreads(t.page); await openThread(selected.id, t.messagePage);
      }); } }, "Mark conversation read"),
      el("button", { onClick: function () { return openMyDayLead(selected.lead_id); } }, "Open lead / follow-up"),
      S.me.role === "sales" ? el("button", { onClick: function () { go("dashboard"); } }, "Tasks in My Day") : null),
    S.me.role !== "viewer" && selected.kind !== "broadcast" ? el("form", { onSubmit: function (event) {
      event.preventDefault(); return threadAction(t, async function () {
        var metadata = { category: t.messageType, priority: t.messagePriority };
        if (t.messageType !== "information") { metadata.assignee_id = Number(t.assignee); if (t.dueAt) metadata.due_at = t.dueAt; }
        await api("POST", "/api/collaboration/threads/" + selected.id + "/messages", { body: t.draft, action: metadata });
        t.draft = ""; t.messageType = "information"; t.messagePriority = "normal"; t.assignee = ""; t.dueAt = "";
        await openThread(selected.id, 1); await loadThreads(t.page); await loadCollaborationAttention();
      });
    } },
      label("Quick reply", el("textarea", { value: t.draft, maxlength: "2000", required: true, rows: "2",
        onInput: function (e) { t.draft = e.target.value; } })),
      el("div", { class: "collaboration-message-options" },
        label("Message type", el("select", { value: t.messageType, onChange: function (e) { t.messageType = e.target.value; render(); } },
          options(["information", "action_required", "approval_required", "follow_up_required", "escalation"].map(function (type) {
            return { value: type, label: collaborationType(type) };
          })))),
        label("Priority", el("select", { value: t.messagePriority, onChange: function (e) { t.messagePriority = e.target.value; } },
          options([{ value: "urgent", label: "Urgent" }, { value: "high", label: "High" },
            { value: "normal", label: "Normal" }, { value: "information", label: "Information" }]))),
        t.messageType !== "information" ? label("Assigned recipient", el("select", { value: t.assignee, required: true,
          onChange: function (e) { t.assignee = e.target.value; } }, options([{ value: "", label: "Select recipient" }].concat(
            selected.members.filter(function (member) { return member.id !== S.me.id && member.action_eligible; })
              .map(function (member) { return { value: String(member.id), label: member.name }; }))))) : null,
        t.messageType !== "information" ? label("Due date and time (UTC, optional)", el("input", { type: "datetime-local", value: t.dueAt,
          onInput: function (e) { t.dueAt = e.target.value; } })) : null),
      el("button", { type: "submit", disabled: t.busy }, "Send")) : null,
    el("form", { class: "row", onSubmit: function (event) { event.preventDefault(); return openThread(selected.id, 1); } },
      label("Search this conversation", el("input", { type: "search", value: t.query, onInput: function (e) { t.query = e.target.value; } })),
      el("button", { type: "submit" }, "Search messages")),
    t.messages.length ? el("ul", { class: "collaboration-list collaboration-messages" }, t.messages.map(function (message) {
      return el("li", { class: message.author_id === S.me.id ? "message-outgoing" : "message-incoming" },
        el("strong", {}, message.author_name), " · " + message.created_at.slice(0, 16).replace("T", " ") + " UTC",
        message.category ? el("div", {}, el("span", { class: "tag" }, collaborationType(message.category)),
          " ", el("span", { class: "tag" + (message.priority === "urgent" ? " late" : "") }, message.priority),
          message.assignee_name ? " · Assigned: " + message.assignee_name + " · " + message.action_status : "",
          message.due_at ? " · Due " + message.due_at.slice(0, 16).replace("T", " ") + " UTC" : "",
          activeCollaborationStatus(message.action_status) && (message.author_id === S.me.id || message.assignee_id === S.me.id) ?
            collaborationSchedule({ message_id: message.id, thread_id: selected.id, priority: message.priority, due_at: message.due_at,
              reminder_at: message.reminder_at, version: message.version }) : null) : null,
        message.receipts && message.receipts.total ? el("small", {}, " · Read " + message.receipts.read + "/" + message.receipts.total) : null,
        message.kind === "voice" ? el("p", {}, "Sender-provided transcript:") : null,
        el("p", { class: "collaboration-text" }, message.body),
        message.kind === "voice" ? (message.audio_expires_at > new Date().toISOString() ?
          el("audio", { controls: true, preload: "none", src: "/api/collaboration/threads/" + selected.id + "/voice/" + message.id }) :
          el("small", {}, "Audio expired; transcript and audit metadata retained.")) : null,
        S.me.role !== "viewer" ? el("div", { class: "collaboration-message-actions" },
          el("button", { onClick: function () {
            t.action = { kind: "activity", text: message.body.slice(0, 1000), truncated: message.body.length > 1000, messageId: message.id }; render();
          } }, "Create activity"),
          ["admin", "manager"].includes(S.me.role) ? el("button", { onClick: function () {
            t.action = { kind: "instruction", text: message.body, messageId: message.id }; render();
          } }, "Assign instruction") : null,
          ["admin", "manager"].includes(S.me.role) && selected.kind !== "broadcast" ? el("button", { onClick: function () {
            t.action = { kind: "request", text: message.body, messageId: message.id, category: "action_required",
              priority: "normal", assignee: "", dueAt: "" }; render();
          } }, "Create request") : null,
          ["admin", "manager"].includes(S.me.role) ? el("button", { onClick: function () {
            t.action = { kind: "meeting", messageId: message.id, dueAt: "" }; render();
          } }, "Schedule meeting") : null,
          el("button", { onClick: function () { return threadAction(t, async function () {
            var lead = await api("GET", "/api/leads/" + selected.lead_id);
            if (t.selected && t.selected.id === selected.id) t.action = { kind: "followup", messageId: message.id, lead: lead, dueAt: "" };
          }); } }, "Create follow-up")) : null);
    })) : el("p", {}, "No visible messages."),
    t.action ? el("form", { class: "collaboration-action", onSubmit: function (event) {
      event.preventDefault(); return threadAction(t, async function () {
        var action = t.action;
        if (action.kind === "activity") await api("POST", "/api/leads/" + selected.lead_id + "/activities", { type: "note", note: action.text });
        else if (action.kind === "instruction") await api("POST", "/api/leads/" + selected.lead_id + "/collaboration/comments",
          { kind: "instruction", body: action.text, mentions: [], reply_to: null });
        else if (action.kind === "meeting") {
          await api("POST", "/api/leads/" + selected.lead_id + "/my-day-events",
            { kind: "meeting", due_at: action.dueAt, source_thread_id: selected.id, source_message_id: action.messageId });
        } else if (action.kind === "followup") {
          await api("PATCH", "/api/leads/" + selected.lead_id, { collaboration_followup: {
            thread_id: selected.id, message_id: action.messageId, owner_id: action.lead.owner_id,
            expected_followup: action.lead.next_followup || null, expected_defer_reason: action.lead.followup_defer_reason || "", due_date: action.dueAt
          } });
        } else {
          var metadata = { category: action.category, priority: action.priority, assignee_id: Number(action.assignee) };
          if (action.dueAt) metadata.due_at = action.dueAt;
          await api("POST", "/api/collaboration/threads/" + selected.id + "/messages", { body: action.text, action: metadata });
        }
        t.action = null;
        if (action.kind === "request") {
          S.msg = "Request sent in this conversation."; await openThread(selected.id, 1); await loadThreads(t.page); await loadCollaborationAttention();
        } else S.msg = action.kind === "activity" ? "Activity saved." : action.kind === "meeting" ?
          "Meeting scheduled for the lead owner. No invitation was sent." : action.kind === "followup" ?
            "Follow-up saved for the lead owner." : "Instruction saved; eligible lead owners receive a review task.";
      });
    } },
      el("strong", {}, t.action.kind === "activity" ? "Create lead activity" :
        t.action.kind === "instruction" ? "Assign instruction to lead owner" :
          t.action.kind === "meeting" ? "Schedule meeting from message" : t.action.kind === "followup" ?
            "Create follow-up from message" : "Create request from message"),
      el("p", { class: "muted" }, t.action.kind === "followup" ?
        "This replaces the lead's current follow-up or deferral. Current: " +
          (t.action.lead.next_followup || (t.action.lead.followup_defer_reason ? "Deferred: " + t.action.lead.followup_defer_reason : "No date")) +
          ". The private message text is not copied." : t.action.kind === "meeting" ?
        "Schedules a meeting for the lead's Sales Executive owner. Message text stays private; no invitation is sent." :
        t.action.kind === "request" ?
        "This sends an editable copy of message #" + t.action.messageId + " to current conversation members as a new request." :
        "This copies text from private message #" + t.action.messageId + " to the lead record, where other authorized lead users can see it. Review before saving."),
      t.action.truncated ? el("p", { class: "error" }, "Only the first 1,000 characters were copied; review and edit before saving.") : null,
      t.action.kind === "followup" ? label("Follow-up date (UTC)", el("input", { type: "date", required: true, value: t.action.dueAt,
        onInput: function (e) { t.action.dueAt = e.target.value; } })) :
      t.action.kind !== "meeting" ? label("Text to copy", el("textarea", { value: t.action.text, maxlength: t.action.kind === "activity" ? "1000" : "2000", required: true,
        onInput: function (e) { t.action.text = e.target.value; } })) :
        label("Meeting date and time (UTC)", el("input", { type: "datetime-local", required: true, value: t.action.dueAt,
          onInput: function (e) { t.action.dueAt = e.target.value; } })),
      t.action.kind === "request" ? el("div", { class: "collaboration-message-options" },
        label("Request type", el("select", { value: t.action.category, onChange: function (e) { t.action.category = e.target.value; } },
          options(["action_required", "approval_required", "follow_up_required", "escalation"].map(function (type) {
            return { value: type, label: collaborationType(type) };
          })))),
        label("Priority", el("select", { value: t.action.priority, onChange: function (e) { t.action.priority = e.target.value; } },
          options([{ value: "urgent", label: "Urgent" }, { value: "high", label: "High" },
            { value: "normal", label: "Normal" }, { value: "information", label: "Information" }]))),
        label("Assigned recipient", el("select", { value: t.action.assignee, required: true, onChange: function (e) { t.action.assignee = e.target.value; } },
          options([{ value: "", label: "Select recipient" }].concat(selected.members.filter(function (member) {
            return member.id !== S.me.id && member.action_eligible;
          }).map(function (member) { return { value: String(member.id), label: member.name }; }))))),
        label("Due date and time (UTC, optional)", el("input", { type: "datetime-local", value: t.action.dueAt,
          onInput: function (e) { t.action.dueAt = e.target.value; } }))) : null,
      el("button", { type: "submit", disabled: t.busy }, t.action.kind === "request" ? "Send request" :
        t.action.kind === "meeting" ? "Schedule" : t.action.kind === "followup" ? "Save follow-up" : "Save to lead"),
      el("button", { type: "button", onClick: function () { t.action = null; render(); } }, "Cancel")) : null,
    el("div", { class: "row" },
      el("button", { disabled: t.messagePage <= 1, onClick: function () { return openThread(selected.id, t.messagePage - 1); } }, "Previous messages"),
      el("span", {}, "Page " + t.messagePage + " of " + Math.max(1, t.messagePages)),
      el("button", { disabled: t.messagePage >= t.messagePages, onClick: function () { return openThread(selected.id, t.messagePage + 1); } }, "Next messages")),
    el("button", { onClick: function () { return threadAction(t, async function () {
      t.summary = await api("GET", "/api/collaboration/threads/" + selected.id + "/summary");
    }); } }, "Show local extractive summary"),
    t.summary ? el("div", {}, el("p", { class: "muted" }, "Recent excerpts only; not AI-generated or a transcription."),
      el("ul", {}, t.summary.excerpts.map(function (item) { return el("li", {}, item.author_name + ": " + item.body); }))) : null,
    S.me.role !== "viewer" && selected.kind !== "broadcast" ? el("div", {},
      el("details", { open: t.voiceOpen, onToggle: function (event) { t.voiceOpen = event.target.open; } }, el("summary", {}, "Send voice note"),
      el("form", { onSubmit: function (event) { event.preventDefault(); return threadAction(t, async function () {
        if (!t.file || t.file.size > 5 * 1024 * 1024) throw new Error("Choose a recording up to 5 MB.");
        var data = await new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () { resolve(String(reader.result).split(",")[1]); };
          reader.onerror = function () { reject(new Error("Could not read the recording.")); };
          reader.readAsDataURL(t.file);
        });
        await api("POST", "/api/collaboration/threads/" + selected.id + "/voice",
          { type: t.file.type.split(";")[0], data: data, transcript: t.transcript });
        t.file = null; t.transcript = ""; await openThread(selected.id, 1); await loadThreads(t.page);
      }); } },
      label("Choose voice recording (up to 5 MB)", el("input", { type: "file", accept: "audio/webm,audio/ogg,audio/mp4", capture: "user",
        onChange: function (e) { t.file = e.target.files[0] || null; } })),
      label("Searchable transcript (required)", el("textarea", { value: t.transcript, maxlength: "2000", required: true,
        onInput: function (e) { t.transcript = e.target.value; } })),
      el("p", { class: "muted" }, "Audio is retained for 90 days. The supplied transcript is not automatically verified."),
      el("button", { type: "submit", disabled: t.busy }, "Send voice note")))) : null,
    selected.created_by === S.me.id && ["channel", "war_room"].includes(selected.kind) ? el("details", {
      open: t.membersOpen, onToggle: function (event) { t.membersOpen = event.target.open; } },
      el("summary", {}, "Manage members"),
      el("button", { onClick: function () { return threadAction(t, async function () {
        t.people = await api("GET", "/api/leads/" + selected.lead_id + "/collaboration/people");
        t.recipients = [];
      }); } }, "Load eligible people"),
      threadPeople(t),
      el("button", { disabled: t.busy, onClick: function () { return threadAction(t, async function () {
        await api("POST", "/api/collaboration/threads/" + selected.id + "/members", { recipients: t.recipients });
        t.recipients = []; await openThread(selected.id, 1);
      }); } }, "Add selected members"),
      selected.members.filter(function (member) { return member.id !== S.me.id; }).map(function (member) {
        return el("button", { disabled: t.busy, onClick: function () { return threadAction(t, async function () {
          await api("POST", "/api/collaboration/threads/" + selected.id + "/remove-member", { user_id: member.id });
          await openThread(selected.id, 1);
        }); } }, "Remove " + member.name);
      })) : null,
    el("button", { disabled: t.busy, onClick: function () { return threadAction(t, async function () {
      await api("POST", "/api/collaboration/threads/" + selected.id + "/leave", {});
      t.selected = null; t.messages = []; await loadThreads(1);
    }); } }, "Leave conversation"));
  return el("section", { class: "card collaboration-private" }, el("h3", {}, "Private collaboration"),
    t.error ? el("p", { class: "error" }, t.error) : null,
    el("div", { class: "collaboration-layout" },
      el("aside", { class: "collaboration-sidebar", "aria-label": "Conversations" },
        el("button", { onClick: function () { return loadThreads(t.page); } }, "Refresh private conversations"),
        t.items.map(function (item) { return el("div", { class: "collaboration-thread" },
          el("button", { class: selected && selected.id === item.id ? "thread-active" : "", onClick: function () { t.query = ""; return openThread(item.id, 1); } }, item.title),
          item.unread_count ? el("span", { class: "tag today" }, item.unread_count + " unread") : null,
          el("small", {}, item.company + " · " + item.kind.replace("_", " ")),
          item.latest ? el("small", { class: "thread-preview" }, item.latest.author_name + ": " + item.latest.body) : null);
        }),
        el("div", { class: "collaboration-toolbar" }, el("button", { disabled: t.page <= 1, onClick: function () { return loadThreads(t.page - 1); } }, "Previous"),
          el("span", {}, t.page + " / " + Math.max(1, t.pages)),
          el("button", { disabled: t.page >= t.pages, onClick: function () { return loadThreads(t.page + 1); } }, "Next")),
        create ? el("details", { open: t.creating, onToggle: function (event) { t.creating = event.target.open; } },
          el("summary", {}, "Start a conversation"), create) : null),
      conversation));
}

function collaborationView() {
  var state = S.collaboration, notifications = S.collaborationNotifications, t = threadState();
  var search = el("input", { type: "search", value: state.query, placeholder: "Comment or company",
    onInput: function (event) { state.query = event.target.value; } });
  return el("div", { class: "collaboration-hub" }, el("h2", {}, "Collaboration Hub"),
    collaborationAttentionView(t, notifications),
    el("div", { class: "collaboration-overview" },
      el("span", { class: "tag" }, notifications ? notifications.unread_count + " unread mentions / instructions" : "Record alerts unavailable"),
      el("span", { class: "tag" }, S.notificationThreads ? S.notificationThreads.unread_count + " unread private messages" : "Private alerts unavailable"),
      S.me.role === "sales" ? el("button", { onClick: function () { go("dashboard"); } }, "Review overdue work in My Day") : null),
    el("details", { class: "card collaboration-alerts", open: !!(notifications && notifications.unread_count) },
      el("summary", {}, "Mentions and manager instructions"),
      S.collaborationNotificationsError ? el("p", { class: "error" }, "Notifications could not be loaded: " + S.collaborationNotificationsError) : null,
      el("button", { onClick: loadCollaborationNotifications }, "Refresh notifications"),
      notifications && notifications.items.length ? el("ul", { class: "collaboration-list" }, notifications.items.map(function (item) {
        return el("li", {}, el("span", { class: item.kind === "instruction" ? "tag today" : "tag" },
          item.kind === "instruction" ? "Manager instruction" : "Mention"), " · " + (item.author_name || "Colleague") + " · ",
          el("button", { class: "quiet", onClick: function () {
            return item.customer_record_id ? openCustomerConversation(item.customer_record_id) : openMyDayLead(item.lead_id);
          } }, item.company),
          " · " + item.created_at.slice(0, 16).replace("T", " ") + " UTC ",
          item.read_at ? "Read" : el("button", { onClick: async function () {
            try { await api("PATCH", "/api/collaboration/notifications/" + item.id + "/read", {}); await loadCollaborationNotifications(); }
            catch (error) { S.collaborationNotificationsError = error.message; render(); }
          } }, "Mark read"));
      })) : notifications ? el("p", {}, "No notifications.") : null,
      notifications ? el("small", {}, "Showing up to " + notifications.limit + " notifications.") : null),
    customerConversationView(),
    collaborationThreadsView(),
    el("details", { class: "card", open: state.searchOpen, onToggle: function (event) { state.searchOpen = event.target.open; } }, el("summary", {}, "Search record conversations"),
      el("h3", {}, "Search conversations"),
      el("form", { class: "row", onSubmit: function (event) { event.preventDefault(); return loadCollaboration(1); } },
        label("Search comments", search), el("button", { type: "submit" }, "Search")),
      state.loading ? el("p", {}, "Loading conversations...") : null,
      state.error ? el("p", { class: "error" }, state.error) : collaborationItems(state.items),
      el("div", { class: "row" }, el("button", { disabled: state.page <= 1, onClick: function () { return loadCollaboration(state.page - 1); } }, "Previous"),
        el("span", {}, state.total + " comments · page " + state.page + " of " + Math.max(1, state.pages)),
        el("button", { disabled: state.page >= state.pages, onClick: function () { return loadCollaboration(state.page + 1); } }, "Next"))));
}

function collaborationLeadView(id) {
  var state = S.collaborationLead;
  if (!state || state.id !== id) return el("section", { class: "card" }, el("h3", {}, "Collaboration"), el("p", {}, "Loading..."));
  var canInstruct = S.me.role === "admin" || S.me.role === "manager";
  var composer = S.me.role === "viewer" ? null : el("form", { onSubmit: async function (event) {
    event.preventDefault();
    if (state.saving) return;
    state.saving = true; state.error = ""; render();
    try {
      await api("POST", "/api/leads/" + id + "/collaboration/comments", { kind: state.kind, body: state.draft, mentions: state.mentions, reply_to: state.replyTo || null });
      if (S.collaborationLead !== state) return;
      state.draft = ""; state.mentions = []; state.kind = "comment"; state.replyTo = null;
      await loadCollaborationLead(id, 1);
      loadCollaborationNotifications();
    } catch (error) { if (S.collaborationLead === state) state.error = error.message; }
    finally { state.saving = false; if (S.collaborationLead === state) render(); }
  } },
  canInstruct ? label("Message type", el("select", { value: state.kind, onChange: function (event) { state.kind = event.target.value; } },
    options([{ value: "comment", label: "Comment" }, { value: "instruction", label: "Manager instruction" }]))) : null,
  state.replyTo ? el("p", {}, "Replying to comment #" + state.replyTo, " ",
    el("button", { type: "button", onClick: function () { state.replyTo = null; render(); } }, "Cancel reply")) : null,
  label("Comment", el("textarea", { rows: "3", maxlength: "2000", value: state.draft, onInput: function (event) { state.draft = event.target.value; } })),
  state.people.length ? el("fieldset", { class: "collaboration-mentions" }, el("legend", {}, "Mention users"),
    state.people.map(function (person) {
      return label("@" + person.name, el("input", { type: "checkbox", checked: state.mentions.includes(person.id), onChange: function (event) {
        state.mentions = event.target.checked ? state.mentions.concat([person.id]) : state.mentions.filter(function (id) { return id !== person.id; });
      } }));
    })) : null,
  el("button", { type: "submit", disabled: state.saving }, state.saving ? "Posting..." : "Post"));
  return el("section", { class: "card" }, el("h3", {}, "Collaboration"),
    el("p", { class: "muted" }, "Visible to everyone who can access this lead. Comments are retained as audit history."),
    el("button", { onClick: async function () {
      go("collaboration");
      if (S.me.role === "viewer") return;
      try {
        var lead = await api("GET", "/api/leads/" + id);
        if (S.view === "collaboration") await selectThreadLead(lead);
      } catch (error) { threadState().error = error.message; if (S.view === "collaboration") render(); }
    } }, "Open private collaboration"),
    composer, state.error ? el("p", { class: "error" }, state.error) : null,
    state.loading ? el("p", {}, "Loading...") : collaborationItems(state.items, function (item) { state.replyTo = item.id; render(); }),
    el("div", { class: "row" }, el("button", { disabled: state.page <= 1, onClick: function () { return loadCollaborationLead(id, state.page - 1); } }, "Previous"),
      el("span", {}, "Page " + state.page + " of " + Math.max(1, state.pages)),
      el("button", { disabled: state.page >= state.pages, onClick: function () { return loadCollaborationLead(id, state.page + 1); } }, "Next")));
}

function notificationsView() {
  var labels = { not_contacted: "Customer not contacted", proposal: "Proposal pending", missed_followup: "Follow-up missed",
    closing: "Expected close approaching", inactive: "Deal inactive", deferred_followup: "Follow-up deferred",
    missing_next_action: "Next action needed", manager_closing: "High-value opportunity closing soon",
    due_followup: "Follow-up due today", lead_assigned: "Lead assigned", meeting_created: "Meeting or demonstration created",
    instruction: "Manager instruction", mention: "Mention received", collaboration_action: "Action reminder" };
  var data = S.notifications;
  var items = [];
  if (data) data.items.forEach(function (item) { items.push({ source: "reminder", item: item }); });
  if (S.collaborationNotifications) S.collaborationNotifications.items.forEach(function (item) { items.push({ source: "comment", item: item }); });
  if (S.notificationThreads) S.notificationThreads.items.forEach(function (item) { items.push({ source: "thread", item: item }); });
  items = items.filter(function (entry) {
    return S.notificationFilter === "all" || (S.notificationFilter === "unread" ? !entry.item.read_at : Boolean(entry.item.pinned_at));
  }).sort(function (a, b) {
    var priority = { urgent: 0, high: 1, normal: 2, information: 3 };
    return (a.item.pinned_at ? 0 : 1) - (b.item.pinned_at ? 0 : 1) ||
      priority[a.item.priority || "normal"] - priority[b.item.priority || "normal"] || b.item.created_at.localeCompare(a.item.created_at);
  });
  return el("div", {}, el("h2", {}, "Notification Center"),
    el("p", { class: "muted" }, "Reminders and accessible collaboration alerts. Emails contain no customer details."),
    S.notificationsError ? el("div", { class: "card" }, el("p", { class: "error" }, "Reminders could not be loaded: " + S.notificationsError),
      el("button", { onClick: loadNotifications }, "Retry reminders")) : null,
    S.collaborationNotificationsError ? el("p", { class: "error" }, "Mentions could not be loaded: " + S.collaborationNotificationsError) : null,
    S.notificationThreadsError ? el("p", { class: "error" }, "Conversation alerts could not be loaded: " + S.notificationThreadsError) : null,
    S.notificationsLoading && !data ? el("p", {}, "Loading reminders...") : null,
    data ? el("section", { class: "card" }, el("h3", {}, "Email reminders"),
      el("p", {}, data.smtp_configured ? (data.email_enabled ? "Enabled for future alerts." : "Disabled.") : "Email delivery is not configured by the administrator."),
      el("button", { disabled: S.notificationsSaving || (!data.smtp_configured && !data.email_enabled),
        onClick: function () { return updateReminderPreference(!data.email_enabled); } },
      data.email_enabled ? "Disable email reminders" : "Enable email reminders"),
      el("p", { class: "muted" }, "In-app reminders remain available. No WhatsApp notifications or calendar integrations are active.")) : null,
    el("section", { class: "card" }, el("div", { class: "row" }, el("h3", {}, "Active notifications"),
      el("button", { onClick: loadNotifications }, "Refresh notifications")),
      label("Filter notifications", el("select", { value: S.notificationFilter, onChange: function (event) {
        S.notificationFilter = event.target.value; render();
      } }, options([{ value: "all", label: "All" }, { value: "unread", label: "Unread" }, { value: "pinned", label: "Pinned" }]))),
      el("p", { class: "muted" }, "Each source shows up to 100 accessible alerts. Dismissing an alert does not complete its task."),
      items.length ? el("ul", { class: "reminder-list" }, items.map(function (entry) {
        var item = entry.item, source = entry.source;
        return el("li", {}, el("div", {}, el("strong", {}, source === "thread" ? "Conversation message" : labels[item.kind] || item.kind),
          source === "thread" ? el("span", { class: "tag" + (item.priority === "urgent" ? " late" : "") }, item.priority || "normal") : null,
          " · ", el("button", { class: "quiet", onClick: function () {
            if (source === "thread") { go("collaboration"); return openThread(item.thread_id); }
            if (item.customer_record_id) return openCustomerConversation(item.customer_record_id);
            return openMyDayLead(item.lead_id);
          } }, item.company || item.title),
          source === "reminder" && item.kind === "collaboration_action" ?
            el("div", {}, collaborationType(item.action_category) + " · " + item.action_priority + " · " + item.action_body) :
            source === "reminder" ? el("div", {}, "Next action: ", dueTag(item)) : null,
          el("small", {}, item.created_at.slice(0, 16).replace("T", " ") + " UTC" + (item.email_status ? " · Email: " + item.email_status : ""))),
        el("div", { class: "my-day-actions" },
          item.read_at ? el("span", {}, "Read") : el("button", { disabled: S.notificationsSaving,
            onClick: function () { return updateNotification(source, item.id, "read"); } }, "Mark read"),
          el("button", { disabled: S.notificationsSaving, onClick: function () {
            return updateNotification(source, item.id, item.pinned_at ? "unpin" : "pin");
          } }, item.pinned_at ? "Unpin" : "Pin"),
          el("button", { disabled: S.notificationsSaving, onClick: function () {
            return updateNotification(source, item.id, "dismiss");
          } }, "Dismiss")));
      })) : el("p", {}, "No matching notifications.")));
}

function copilotView() {
  var c = copilotState(), result = c.result;
  var prompt = el("textarea", { rows: "2", maxlength: "500", placeholder: "Try: Show overdue leads",
    onInput: function (event) { c.prompt = event.target.value; } }, c.prompt);
  var results = null;
  if (result) {
    results = el("section", { class: "card copilot-result", "aria-live": "polite" },
      el("p", {}, el("strong", {}, "You: "), c.prompt), el("p", {}, el("strong", {}, "Copilot: "), result.message),
      result.leads ? el("div", {},
        el("p", {}, "Showing " + result.leads.length + " of " + result.total + " accessible leads."),
        result.leads.length ? el("ul", {}, result.leads.map(function (lead) {
          return el("li", {}, el("button", { class: "quiet", onClick: function () { return openMyDayLead(lead.id); } }, lead.company),
            " · " + lead.stage + " · " + money(lead.value) +
            (lead.next_followup ? " · Follow-up " + lead.next_followup : "") +
            (lead.expected_close_date ? " · Expected close " + lead.expected_close_date : ""));
        })) : el("p", {}, "No matching leads.")) : null,
      result.calls ? (result.calls.length ? el("ul", {}, result.calls.map(function (event) {
        return el("li", {}, el("button", { class: "quiet", onClick: function () { return openMyDayLead(event.lead_id); } }, event.company),
          " · " + (event.all_day ? "All day" : event.due_at.slice(11, 16) + " UTC") + " · " + event.owner);
      })) : el("p", {}, "No scheduled calls today.")) : null);
  }
  var pending = c.pending;
  var choose = pending ? el("section", { class: "card" }, el("h3", {}, "Choose a lead"),
    label("Search open leads", el("input", { type: "search", value: c.query, placeholder: "Company or contact",
      onInput: function (event) { c.query = event.target.value; } })),
    el("button", { disabled: c.busy, onClick: searchCopilotLeads }, "Search open leads"),
    c.searched ? el("div", {}, el("p", {}, "Showing " + c.matches.length + " of " + c.matchTotal + " accessible open leads."),
      c.matches.length ? el("div", { class: "assistant-results" }, c.matches.map(function (lead) {
        return el("button", { disabled: c.busy, onClick: function () { pending.lead = lead; render(); } },
          lead.company + " · " + lead.owner_name);
      })) : el("p", {}, "No matching open leads.")) : null,
    pending.lead ? el("div", { class: "copilot-confirm" }, el("h4", {}, "Review change"),
      el("p", {}, "Lead: " + pending.lead.company),
      el("p", {}, "Existing follow-up: " + (pending.lead.next_followup || "none") + ". New follow-up: " + pending.due + " UTC."),
      pending.lead.followup_defer_reason ? el("p", {}, "This will replace the deferral: " + pending.lead.followup_defer_reason) : null,
      pending.lead.next_followup ? el("p", {}, "This will replace the existing follow-up date.") : null,
      el("button", { class: "primary", disabled: c.busy, onClick: confirmCopilotFollowup }, "Confirm follow-up")) : null,
    el("button", { disabled: c.busy, onClick: function () { c.pending = null; render(); } }, "Cancel")) : null;
  return el("div", { class: "copilot" }, el("h2", {}, "Sales Copilot"),
    el("p", { class: "copilot-intro" }, "Local command matching, not an AI model. Prompts are stored in your private history; do not enter sensitive information."),
    c.error ? el("p", { class: "error", role: "alert" }, c.error) : null,
    el("form", { class: "card", onSubmit: function (event) { event.preventDefault(); return runCopilot(c.prompt); } },
      label("Ask Sales Copilot", prompt), el("button", { class: "primary", type: "submit", disabled: c.busy }, c.busy ? "Working..." : "Send")),
    results, choose,
    c.recommendation ? el("div", { class: "card" }, el("strong", {}, "Suggested next step: "),
      el("button", { disabled: c.busy, onClick: function () { return runCopilot(COPILOT_COMMANDS[c.recommendation]); } }, COPILOT_COMMANDS[c.recommendation])) : null,
    el("details", { class: "card", open: true }, el("summary", {}, "Supported commands"),
      el("div", { class: "copilot-suggestions" }, Object.keys(COPILOT_COMMANDS).map(function (intent) {
        return el("button", { disabled: c.busy, onClick: function () { return runCopilot(COPILOT_COMMANDS[intent]); } }, COPILOT_COMMANDS[intent]);
      }))),
    el("details", { class: "card" }, el("summary", {}, "Prompt history and feedback"),
      c.history ? el("div", {}, el("p", {}, c.history.total + " recorded prompts. Showing the latest " + c.history.limit + "."),
        c.history.by_intent && c.history.by_intent.length ? el("p", {}, "Usage: " + c.history.by_intent.map(function (row) {
          return (COPILOT_COMMANDS[row.intent] || "Unsupported") + " " + row.count;
        }).join(" · ")) : null,
        c.history.items.length ? el("ul", { class: "copilot-history" }, c.history.items.map(function (item) {
          return el("li", {}, el("strong", {}, item.prompt),
            el("small", {}, item.created_at.slice(0, 16).replace("T", " ") + " UTC · " + item.outcome +
              (item.feedback ? " · " + item.feedback.replace("_", " ") : "")),
            item.recommendation ? el("small", {}, "Suggested: " + (COPILOT_COMMANDS[item.recommendation] || item.recommendation)) : null,
            el("button", { disabled: c.busy, onClick: function () { return copilotFeedback(item.id, "helpful"); } }, "Helpful"),
            el("button", { disabled: c.busy, onClick: function () { return copilotFeedback(item.id, "not_helpful"); } }, "Not helpful"));
        })) : el("p", {}, "No prompts recorded yet.")) : el("p", {}, "History has not loaded.")));
}

function marketView() {
  var kinds = [{ value: "news", label: "Industry news" }, { value: "event", label: "Events" },
    { value: "conference", label: "Conferences" }, { value: "exhibition", label: "Exhibitions" },
    { value: "tender", label: "Government tenders" }, { value: "procurement", label: "Procurement opportunities" }];
  var sources = [
    { title: "GITEX", kind: "exhibition", source_url: "https://www.gitex.com/" },
    { title: "Big 5 Global", kind: "exhibition", source_url: "https://www.big5global.com/" },
    { title: "ADIPEC", kind: "conference", source_url: "https://www.adipec.com/" },
    { title: "Arab Health / WHX Dubai", kind: "exhibition", source_url: "https://www.arabhealthonline.com/" },
    { title: "UAE federal procurement portal", kind: "tender", source_url: "https://procurement.gov.ae/page.aspx/ar/usr/login" }
  ];
  var draft = S.marketDraft, filters = S.marketFilters, data = S.market;
  function field(state, key, title, type, required) {
    return label(title, el("input", { type: type || "text", value: state[key], required: required || null,
      onInput: function (event) { state[key] = event.target.value; } }));
  }
  var kindSelect = el("select", { value: draft.kind, onChange: function (event) { draft.kind = event.target.value; } }, options(kinds));
  var create = el("form", { onSubmit: async function (event) {
    event.preventDefault();
    var saved = await marketAction("POST", "/api/market/items", draft, "Market item added to your workspace.");
    if (saved) {
      S.marketDraft = { kind: "news", title: "", summary: "", source_url: "", industry: "", country: "", territory: "", product_category: "", event_date: "" };
      render();
    }
  } }, el("div", { class: "market-fields" }, label("Type", kindSelect), field(draft, "title", "Title", "text", true),
    field(draft, "source_url", "HTTPS source URL", "url", true), field(draft, "summary", "Summary"),
    field(draft, "industry", "Industry"), field(draft, "country", "Country"), field(draft, "territory", "Territory"),
    field(draft, "product_category", "Product category"), field(draft, "event_date", "Event or deadline date", "date")),
    el("button", { type: "submit", class: "primary", disabled: S.marketSaving }, "Add market item"));
  var filterForm = el("form", { onSubmit: function (event) { event.preventDefault(); loadMarket(1); } },
    el("div", { class: "market-fields" }, label("Type", el("select", { value: filters.kind,
      onChange: function (event) { filters.kind = event.target.value; } }, options([{ value: "", label: "All types" }].concat(kinds)))),
    field(filters, "industry", "Industry"), field(filters, "country", "Country"),
    field(filters, "territory", "Territory"), field(filters, "product_category", "Product category")),
    el("label", { class: "market-checkbox" }, el("input", { type: "checkbox", checked: filters.bookmarked,
      onChange: function (event) { filters.bookmarked = event.target.checked; } }), " Bookmarked only"),
    el("button", { type: "submit", disabled: S.marketLoading }, "Apply filters"),
    el("p", { class: "muted" }, "Text filters match whole values, ignoring case."));
  function itemCard(item) {
    var date = el("input", { type: "date", required: true, "aria-label": "Follow-up date for " + item.title });
    var note = el("input", { type: "text", maxlength: "500", placeholder: "Optional note", "aria-label": "Follow-up note for " + item.title });
    var labelText = kinds.filter(function (kind) { return kind.value === item.kind; })[0];
    return el("article", { class: "card market-item" },
      el("h3", {}, item.title), el("p", { class: "muted" }, (labelText ? labelText.label : item.kind) +
        (item.origin === "manual" ? " · Manually curated" : " · Source: " + item.origin) +
        (item.event_date ? " · Date: " + item.event_date : "")),
      item.summary ? el("p", {}, item.summary) : null,
      el("p", {}, [item.industry, item.country, item.territory, item.product_category].filter(Boolean).join(" · ") || "No classification provided"),
      el("a", { href: item.source_url, target: "_blank", rel: "noopener noreferrer" }, "Open source"),
      el("div", { class: "market-actions" },
        el("button", { disabled: S.marketSaving, onClick: function () {
          return marketAction(item.bookmarked ? "DELETE" : "PUT", "/api/market/items/" + item.id + "/bookmark", undefined,
            item.bookmarked ? "Bookmark removed." : "Bookmarked.");
        } }, item.bookmarked ? "Remove bookmark" : "Bookmark"),
        el("button", { onClick: async function () {
          try {
            if (!navigator.clipboard) throw new Error("Clipboard unavailable; open the source and copy its address.");
            await navigator.clipboard.writeText(item.source_url); S.msg = "Source link copied."; S.marketError = "";
          } catch (error) { S.marketError = "Could not copy link: " + error.message; }
          render();
        } }, "Copy link to share"),
        ["event", "conference", "exhibition"].includes(item.kind) ? el("button", { onClick: function () { return marketLead(item); } }, "Create lead from event") : null),
      el("details", {}, el("summary", {}, "Create follow-up"), el("form", { onSubmit: function (event) {
        event.preventDefault();
        return marketAction("POST", "/api/market/items/" + item.id + "/followups",
          { due_date: date.value, note: note.value }, "Market follow-up created.");
      } }, el("div", { class: "market-fields" }, label("Due date (UTC)", date), label("Note", note)),
      el("button", { type: "submit", disabled: S.marketSaving }, "Save follow-up"))));
  }
  return el("div", { class: "market" }, el("h2", {}, "Market Intelligence Center"),
    el("p", { class: "market-intro" }, "Workspace-curated intelligence. No live feed is connected; verify dates and details at the source."),
    S.marketError ? el("div", { class: "card", role: "alert" }, el("p", { class: "error" }, S.marketError),
      !data ? el("button", { onClick: function () { loadMarket(S.marketPage); } }, "Retry") : null) : null,
    el("details", { class: "card" }, el("summary", {}, "UAE source shortcuts"),
      el("p", {}, "These links are starting points, not verified upcoming events or tender announcements. Procurement access may require registration."),
      el("ul", {}, sources.map(function (source) {
        return el("li", {}, el("a", { href: source.source_url, target: "_blank", rel: "noopener noreferrer" }, source.title), " ",
          el("button", { onClick: function () {
            S.marketDraft = { kind: source.kind, title: source.title, summary: "", source_url: source.source_url,
              industry: "", country: "United Arab Emirates", territory: "", product_category: "", event_date: "" };
            S.marketError = ""; S.msg = "Source copied into the add form; verify and add details."; render();
          } }, "Use source"));
      }))),
    el("details", { class: "card", open: true }, el("summary", {}, "Add market intelligence"), create),
    el("section", { class: "card" }, el("h3", {}, "Filter intelligence"), filterForm),
    el("section", { class: "card" }, el("h3", {}, "My market follow-ups"),
      S.marketFollowups.length ? el("ul", { class: "market-followups" }, S.marketFollowups.map(function (followup) {
        return el("li", {}, el("span", {}, followup.due_date + " · " + followup.title + (followup.note ? " · " + followup.note : "")),
          el("button", { disabled: S.marketSaving, onClick: function () {
            return marketAction("PATCH", "/api/market/followups/" + followup.id, {}, "Market follow-up completed.");
          } }, "Complete"));
      })) : el("p", {}, "No open market follow-ups."),
      el("p", { class: "muted" }, "Showing up to 100. Follow-ups also appear on your calendar; no notification is sent.")),
    el("h3", {}, "Workspace intelligence"), S.marketLoading ? el("p", {}, "Loading intelligence...") : null,
    data && data.items.length ? data.items.map(itemCard) : data ? el("p", {}, "No matching items. Add one or adjust your filters.") : null,
    data && data.pages > 1 ? el("div", { class: "market-actions" },
      el("button", { disabled: data.page <= 1, onClick: function () { loadMarket(data.page - 1); } }, "Previous"),
      el("span", {}, "Page " + data.page + " of " + data.pages),
      el("button", { disabled: data.page >= data.pages, onClick: function () { loadMarket(data.page + 1); } }, "Next")) : null);
}

function coachingView() {
  var metrics = { calls: "Calls made", meetings: "Meetings", followups: "Follow-ups", tasks: "Tasks completed", pipeline: "Pipeline activity" };
  var periodNames = { day: "Today", week: "This week", month: "This month" };
  var dailyTips = ["Choose one meaningful next step for every active conversation.", "Start with the conversations that need your attention most.",
    "Close each conversation by agreeing on a clear next step.", "Listen for the customer's priorities before suggesting a solution."];
  var tips = [
    ["Sales tip of the day", dailyTips[Math.floor(Date.now() / 86400000) % dailyTips.length]],
    ["Cold calling tip", "Ask permission to share a brief reason for your call."],
    ["Negotiation tip", "Explore the customer's priorities before discussing concessions."],
    ["Objection handling tip", "Clarify the concern in your own words before responding."],
    ["Closing tip", "Agree on the decision process and the next step together."]
  ];
  var data = S.coaching;
  var error = S.coachingError ? el("div", { class: "card" }, el("p", { class: "error", role: "alert" }, S.coachingError),
    !data ? el("button", { onClick: loadCoaching }, "Retry") : null) : null;
  if (!data) return el("div", {}, el("h2", {}, "Sales Coaching Center"), error,
    S.coachingLoading ? el("p", {}, "Loading coaching...") : null);
  var daily = data.periods.day;
  var achievements = Object.keys(metrics).filter(function (metric) { return daily.counts[metric] >= daily.targets[metric]; });
  var goalEditor = el("form", { onSubmit: saveCoachingGoals },
    ["day", "week", "month"].map(function (period) {
      return el("fieldset", { class: "coaching-goal-fields" }, el("legend", {}, periodNames[period]),
        Object.keys(metrics).map(function (metric) {
          return label(metrics[metric], el("input", { type: "number", min: "1", max: "10000", step: "1", required: true,
            value: S.coachingGoals[period][metric], onInput: function (event) {
              S.coachingGoals[period][metric] = event.target.value === "" ? "" : Number(event.target.value);
            } }));
        }));
    }),
    el("button", { type: "submit", class: "primary", disabled: S.coachingSaving }, S.coachingSaving ? "Saving..." : "Save personal goals"));
  return el("div", { class: "coaching" }, el("h2", {}, "Sales Coaching Center"),
    el("p", { class: "coaching-intro" }, "Build momentum one conversation at a time. Progress resets on UTC calendar boundaries."),
    error,
    el("section", { class: "card coaching-score" }, el("div", {}, el("h3", {}, "Today's productivity score"),
      el("strong", {}, data.score + " / 100"), el("p", {}, "Progress toward your own daily goals, not an employee evaluation.")),
      el("progress", { value: data.score, max: "100", "aria-label": "Today's productivity score" })),
    el("section", {}, el("h3", {}, "Today's activity"),
      el("div", { class: "coaching-metrics" }, Object.keys(metrics).map(function (metric) {
        return el("div", { class: "card coaching-metric" }, el("span", {}, metrics[metric]),
          el("strong", {}, String(daily.counts[metric])), el("small", {}, "Goal " + daily.targets[metric]));
      }))),
    el("div", { class: "coaching-columns" },
      el("section", { class: "card" }, el("h3", {}, "Your goals"),
        ["day", "week", "month"].map(function (period) {
          var progress = data.periods[period];
          return el("div", { class: "coaching-period" }, el("h4", {}, periodNames[period]),
            el("small", {}, progress.from + " to " + progress.to + " UTC"),
            el("ul", {}, Object.keys(metrics).map(function (metric) {
              return el("li", {}, el("span", {}, metrics[metric]), el("strong", {}, progress.counts[metric] + " / " + progress.targets[metric]));
            })));
        }),
        el("details", {}, el("summary", {}, "Edit personal goals"), el("p", {}, "Set whole-number targets from 1 to 10,000."), goalEditor)),
      el("div", {}, el("section", { class: "card" }, el("h3", {}, "Achievements today"),
        achievements.length ? el("ul", {}, achievements.map(function (metric) { return el("li", {}, metrics[metric] + " goal reached"); })) :
          el("p", {}, "Your first goal is within reach. Each completed activity moves you forward.")),
      el("section", { class: "card" }, el("h3", {}, "Sales team ranking"),
        el("p", {}, "Scores reflect each person's own goals, so they are not directly comparable."),
        data.ranking.length ? el("ol", { class: "coaching-ranking" }, data.ranking.map(function (member) {
          return el("li", {}, el("span", {}, "#" + member.rank + " " + member.name + (member.id === S.me.id ? " (you)" : "")),
            el("strong", {}, member.score + " / 100"));
        })) : el("p", {}, "No active sales executives in this team."),
        el("p", { class: "muted" }, "Executives see their manager's team; managers see their direct team; admins see their workspace. Only aggregate scores are shared.")))),
    el("section", { class: "card" }, el("h3", {}, "Coaching tips"),
      el("div", { class: "coaching-tips" }, tips.map(function (tip) { return el("div", {}, el("h4", {}, tip[0]), el("p", {}, tip[1])); }))),
    el("details", { class: "card" }, el("summary", {}, "How progress is calculated"),
      el("p", {}, "Each of the five daily metrics contributes up to 20 points based on your personal target. Weekly goals start Monday. Calls and meetings are logged activities; follow-ups are completed follow-ups; tasks are My Day completions other than follow-ups; pipeline activity is lead creation and updates."),
      el("p", {}, "Only activity on currently accessible leads is included. Team scores count activity on leads currently owned by each executive. Drafts and scheduled activities are not completed work.")));
}

function myDayView() {
  var d = S.myDay;
  var labels = { followup: "Follow-up", call: "Scheduled call", meeting: "Meeting", demo: "Demonstration",
    proposal: "Proposal follow-up", closing: "Closing opportunity", inactivity: "Lead without activity", assignment: "Manager assignment",
    meeting_review: "Meeting follow-up", stage_review: "Stage review", instruction_review: "Instruction review" };
  function quick(intent) {
    go("leads");
    S.msg = intent === "call" ? "Select a lead, then log a call in Activity." :
      intent === "meeting" ? "Select a lead, then schedule a meeting in My Day scheduling." :
      "Select a lead and set its next follow-up date.";
    render();
  }
  var customerSearch = el("input", { type: "search", value: S.myDaySearch, placeholder: "Customer or contact",
    onInput: function (event) { S.myDaySearch = event.target.value; } });
  var searchForm = S.myDaySearchOpen ? el("form", { onSubmit: async function (event) {
    event.preventDefault();
    try {
      S.myDaySearchResults = await api("GET", "/api/customer-records?active_only=true&page=1&page_size=25&q=" + encodeURIComponent(S.myDaySearch));
      S.err = "";
    } catch (error) { S.myDaySearchResults = null; S.err = error.message; }
    render();
  } }, label("Search your manager's customer registry", customerSearch), el("button", { type: "submit" }, "Search"),
  S.myDaySearchResults ? el("div", {},
    el("p", {}, S.myDaySearchResults.total + " results; showing up to 25."),
    S.myDaySearchResults.items.length ? table(["Customer", "Contact", "Email", "Phone", "Conversation"], S.myDaySearchResults.items.map(function (record) {
      return [record.company, record.contact || "—", record.email || "—", record.phone || "—",
        S.config.features && S.config.features.COLLABORATION ? el("button", { type: "button", onClick: function () { return openCustomerConversation(record.id); } }, "Discuss") : ""];
    })) : el("p", {}, "No matching customers.")) : null) : null;
  var productSearch = el("input", { type: "search", value: S.myDayProductSearch, placeholder: "Product name, code or category",
    onInput: function (event) { S.myDayProductSearch = event.target.value; } });
  var productSearchForm = S.myDayProductSearchOpen ? el("form", { onSubmit: function (event) {
    event.preventDefault();
    var query = S.myDayProductSearch.trim().toLowerCase();
    if (!query) { S.err = "Enter a product name, code or category."; render(); return; }
    S.myDayProductResults = S.products.filter(function (product) {
      return product.active && [product.name, product.code, product.category].some(function (value) {
        return String(value || "").toLowerCase().includes(query);
      });
    });
    S.err = ""; render();
  } }, label("Search active products", productSearch), el("button", { type: "submit" }, "Search products"),
  S.myDayProductResults ? (S.myDayProductResults.length ? el("ul", {}, S.myDayProductResults.map(function (product) {
    return el("li", {}, product.code + " · " + product.name + " · " + money(product.price));
  })) : el("p", {}, "No matching active products.")) : null) : null;
  function dateText(due) {
    return due.length > 10 ? due.slice(0, 16).replace("T", " ") + " UTC" : due + " (time not set)";
  }
  function taskRow(task) {
    var timed = task.kind === "call" || task.kind === "meeting" || task.kind === "demo";
    var due = el("input", { type: timed ? "datetime-local" : "date", "aria-label": "Reschedule " + labels[task.kind] + " for " + task.company });
    var nextDate = el("input", { type: "date", "aria-label": "Next follow-up date for " + task.company });
    var reason = el("input", { type: "text", maxlength: "1000", placeholder: "Reason to defer",
      "aria-label": "Deferral reason for " + task.company });
    var phone = (task.phone || "").replace(/[^0-9+]/g, "");
    var whatsapp = (task.phone || "").replace(/\D/g, "");
    var actions = el("div", { class: "my-day-actions" },
      el("button", { type: "button", onClick: function () { return openMyDayLead(task.lead_id); } }, "Open"),
      phone ? el("a", { href: "tel:" + encodeURIComponent(phone) }, "Call") : null,
      d.whatsapp_enabled && whatsapp ? el("a", { href: "https://wa.me/" + whatsapp, target: "_blank", rel: "noopener noreferrer" }, "WhatsApp") : null,
      task.email ? el("a", { href: "mailto:" + encodeURIComponent(task.email) }, "Email") : null,
      task.kind === "followup" ? el("span", {}, "After completion, enter either a next date or a deferral reason: ", nextDate, reason) : null,
      el("button", { type: "button", disabled: S.myDaySaving, onClick: function () {
        return myDayAction(task, "complete", undefined, task.kind === "followup" ? nextDate.value : undefined,
          task.kind === "followup" ? reason.value : undefined);
      } }, "Complete"),
      due,
      el("button", { type: "button", disabled: S.myDaySaving, onClick: function () { return myDayAction(task, "reschedule", due.value); } }, "Reschedule"),
      el("input", { type: "text", maxlength: "1000", value: S.myDayNotes[task.key] || "", placeholder: "Add a note",
        "aria-label": "Note for " + task.company, onInput: function (event) { S.myDayNotes[task.key] = event.target.value; } }),
      el("button", { type: "button", disabled: S.myDaySaving, onClick: function () { return addMyDayNote(task); } }, "Add Note"));
    return [task.priority, task.company, dateText(task.due_at), labels[task.kind], actions];
  }
  if (!d) return el("section", { class: "card" }, el("h2", {}, "My Day"),
    S.myDayError ? el("div", {}, el("p", { class: "error" }, "My Day could not be loaded: " + S.myDayError),
      el("button", { onClick: loadMyDay }, "Retry")) : el("p", {}, "Loading My Day..."));
  var recentStart = new Date(Date.parse(d.today + "T00:00:00Z") - 6 * 86400000).toISOString().slice(0, 10);
  var highIds = new Set(d.high_value.filter(function (lead) { return lead.value > 0; }).map(function (lead) { return lead.id; }));
  var groups = [
    ["Overdue Follow-Ups", d.tasks.filter(function (t) { return t.kind === "followup" && t.due_at.slice(0, 10) < d.today; })],
    ["Today's Follow-Ups", d.tasks.filter(function (t) { return t.kind === "followup" && t.due_at.slice(0, 10) === d.today; })],
    ["Today's Calls and Overdue Calls", d.tasks.filter(function (t) { return t.kind === "call"; })],
    ["Today's Meetings and Overdue Meetings", d.tasks.filter(function (t) { return t.kind === "meeting"; })],
    ["Demonstrations", d.tasks.filter(function (t) { return t.kind === "demo"; })],
    ["Proposal Follow-Ups", d.tasks.filter(function (t) { return t.kind === "proposal"; })],
    ["Closing Opportunities", d.tasks.filter(function (t) { return t.kind === "closing"; })],
    ["Lead Inactivity", d.tasks.filter(function (t) { return t.kind === "inactivity"; })],
    ["Manager Assignments", d.tasks.filter(function (t) { return t.kind === "assignment"; })],
    ["High Priority Opportunities", d.tasks.filter(function (t) { return highIds.has(t.lead_id) && t.due_at.slice(0, 10) <= d.today; })],
    ["Recently Assigned Leads", d.tasks.filter(function (t) {
      return t.kind === "assignment" && t.created_at && t.created_at.slice(0, 10) >= recentStart && t.created_at.slice(0, 10) <= d.today;
    })],
    ["Meeting Follow-Ups", d.tasks.filter(function (t) { return t.kind === "meeting_review"; })],
    ["Stage Reviews", d.tasks.filter(function (t) { return t.kind === "stage_review"; })],
    ["Manager Instructions", d.tasks.filter(function (t) { return t.kind === "instruction_review"; })]
  ];
  var agenda = d.tasks.filter(function (t) { return t.due_at.slice(0, 10) <= d.today; }).sort(function (a, b) {
    var kinds = { followup: 0, meeting: 1, assignment: 2 };
    return (a.due_at.slice(0, 10) < d.today ? 0 : 1) - (b.due_at.slice(0, 10) < d.today ? 0 : 1) ||
      (highIds.has(a.lead_id) ? 0 : 1) - (highIds.has(b.lead_id) ? 0 : 1) ||
      (kinds[a.kind] === undefined ? 3 : kinds[a.kind]) - (kinds[b.kind] === undefined ? 3 : kinds[b.kind]) ||
      a.due_at.localeCompare(b.due_at) || a.key.localeCompare(b.key);
  });
  var attention = d.attention;
  var upcoming = d.upcoming || [];
  var missingFollowups = S.calendar ? S.calendar.undated_actions : null;
  var collaborationEnabled = S.config.features && S.config.features.COLLABORATION;
  var thread = collaborationEnabled ? S.threads : null;
  var changes = thread && thread.changes;
  var counts = thread && thread.attention && thread.attention.counts;
  var currentUtc = new Date().toISOString();
  function isOverdue(item) {
    var due = item.due_at || "", day = due.slice(0, 10);
    return day && (day < d.today || (day === d.today && due.length > 10 && due < currentUtc));
  }
  var activeActions = d.collaboration_actions ? d.collaboration_actions.items.filter(function (item) {
    return activeCollaborationStatus(item.status);
  }) : [];
  var upcomingEnd = new Date(Date.parse(d.today + "T00:00:00Z") + 6 * 86400000).toISOString().slice(0, 10);
  var upcomingAgenda = upcoming.map(function (item) {
    return { kind: item.kind, lead_id: item.lead_id, company: item.company, due_at: item.due_at };
  }).concat(activeActions.filter(function (item) {
    var day = (item.due_at || "").slice(0, 10);
    return day > d.today && day <= upcomingEnd;
  }).map(function (item) {
    return { kind: "collaboration_action", lead_id: item.lead_id, thread_id: item.thread_id,
      company: item.company, due_at: item.due_at, category: item.category };
  })).sort(function (a, b) {
    return a.due_at.localeCompare(b.due_at) || a.company.localeCompare(b.company);
  });
  var urgentActionCount = activeActions.filter(function (item) {
    return item.priority === "urgent" || item.status === "escalated";
  }).length;
  var todayActionCount = d.tasks.filter(function (item) {
    return item.due_at.slice(0, 10) === d.today;
  }).length + activeActions.filter(function (item) {
    return item.due_at && item.due_at.slice(0, 10) === d.today;
  }).length;
  var todayMeetingCount = d.tasks.filter(function (item) {
    return item.kind === "meeting" && item.due_at.slice(0, 10) === d.today;
  }).length;
  var overdueTaskCount = agenda.filter(isOverdue).length;
  var overdueActionCount = activeActions.filter(isOverdue).length;
  var criticalItems = agenda.map(function (item) { return { kind: "task", item: item }; }).concat(
    activeActions.map(function (item) { return { kind: "collaboration", item: item }; }));
  function criticalRank(entry) {
    var item = entry.item, day = item.due_at ? item.due_at.slice(0, 10) : "";
    var overdue = isOverdue(item);
    if (entry.kind === "collaboration" && (item.priority === "urgent" || item.status === "escalated")) return 0;
    if (overdue) return 1;
    if (highIds.has(item.lead_id)) return 2;
    if (item.priority === "high" || item.priority === "High") return 3;
    if (day === d.today) return 4;
    if (item.priority === "medium" || item.priority === "Medium") return 5;
    return 6;
  }
  criticalItems.sort(function (a, b) {
    return criticalRank(a) - criticalRank(b) ||
      ((a.item.due_at || "9999").localeCompare(b.item.due_at || "9999")) ||
      a.item.company.localeCompare(b.item.company);
  });
  var recentKinds = [
    ["Messages", ["message", "announcement"]], ["Mentions", ["mention"]],
    ["Assignments", ["assignment", "task_assigned", "instruction"]],
    ["Customer updates", ["customer_update"]], ["Opportunity updates", ["opportunity_update", "lead_update"]]
  ];
  function pipelineInsight(title, rows, total, unavailableMessage) {
    if (rows === null) return el("section", { class: "pipeline-insight" }, el("h4", {}, title + " (—)"),
      el("p", { class: unavailableMessage && S.calendarError ? "error" : "muted" },
        unavailableMessage || "Loading pipeline data..."),
      unavailableMessage && S.calendarError ? el("button", { type: "button", onClick: loadCalendar }, "Retry calendar data") : null);
    var count = total === undefined ? rows.length : total;
    function row(lead) {
      return el("li", {}, el("button", { type: "button", onClick: function () { return openMyDayLead(lead.id); } }, lead.company),
        Number.isFinite(lead.value) ? " · " + money(lead.value) : null,
        lead.opportunity_health ? " · " : null,
        lead.opportunity_health ? opportunityHealthBadge(lead.opportunity_health) : null);
    }
    return el("section", { class: "pipeline-insight" }, el("h4", {}, title + " (" + count + ")"),
      rows.length ? el("ul", { class: "pipeline-lead-list" }, rows.slice(0, 3).map(row)) : el("p", {}, "None."),
      rows.length > 3 ? el("details", {}, el("summary", {}, "Show " + (rows.length - 3) + " more"),
        el("ul", { class: "pipeline-lead-list" }, rows.slice(3).map(row))) : null,
      count > rows.length ? el("p", { class: "muted" }, "Showing " + rows.length + " of " + count + " open leads.") : null);
  }
  var productivity = S.coaching ? el("div", {},
    el("p", {}, "Today's completion score: " + S.coaching.score + " / 100"),
    ["day", "week", "month"].map(function (period) {
      var p = S.coaching.periods[period];
      return el("section", {}, el("h4", {}, period === "day" ? "Daily progress" : period === "week" ? "Weekly progress" : "Monthly progress"),
        el("p", {}, "Tasks completed: " + (p.counts.tasks + p.counts.followups) +
          " · Calls logged: " + p.counts.calls + " / " + p.targets.calls +
          " · Follow-ups closed: " + p.counts.followups + " / " + p.targets.followups +
          " · Meetings logged: " + p.counts.meetings + " / " + p.targets.meetings));
    }),
    el("p", { class: "muted" }, "The score uses five daily personal goals, including pipeline activity. Calls and meetings count logged activities, not scheduled or completed reminders.")) :
    S.coachingError ? el("p", { class: "error" }, "Productivity could not be loaded: " + S.coachingError) : el("p", {}, "Loading productivity...");
  return el("div", { class: "my-day" },
    el("h2", {}, "My Day"),
    el("section", { class: "attention-strip", "aria-label": "My Day at a glance" },
      el("div", { class: "attention-tile" }, el("strong", {}, todayActionCount), el("span", {}, "Today's actions")),
      el("div", { class: "attention-tile" }, el("strong", {}, todayMeetingCount), el("span", {}, "Meetings")),
      el("div", { class: "attention-tile" }, el("strong", {}, counts ? counts.approvals : collaborationEnabled ? "—" : "N/A"), el("span", {}, "Approvals")),
      el("div", { class: "attention-tile" }, el("strong", {}, collaborationEnabled ? urgentActionCount : "N/A"), el("span", {}, "Urgent items")),
      el("div", { class: "attention-tile" }, el("strong", {}, overdueTaskCount + overdueActionCount), el("span", {}, "Overdue items"))),
    el("section", { class: "card command-priorities", "aria-label": "Today's actions" },
      el("h3", {}, "Today's Actions"),
      el("p", { class: "muted" }, "What to do now · up to five priorities. Overdue and urgent work comes first; dates and scheduled times are UTC."),
      myDayAlertSummary = el("p", { class: "muted my-day-alert-summary", "aria-live": "polite" }, unreadAlertSummary()),
      criticalItems.length ? el("ol", { class: "command-agenda critical-list", "aria-label": "Top five critical actions" },
        criticalItems.slice(0, 5).map(function (entry) {
          if (entry.kind === "collaboration") return el("li", { class: "critical-item critical-collaboration" },
            collaborationActionRow(entry.item, false));
          var task = entry.item, fields = taskRow(task), overdue = isOverdue(task);
          return el("li", { class: "critical-item" },
            el("div", { class: "critical-item-heading" },
              el("span", { class: "tag" + (overdue ? " late" : task.priority === "High" ? " today" : "") },
                overdue ? "Overdue" : task.priority),
              el("strong", {}, labels[task.kind]),
              el("button", { type: "button", onClick: function () { return openMyDayLead(task.lead_id); } }, task.company),
              el("span", { class: "critical-due" }, dateText(task.due_at))),
            fields[4]);
        })) : el("p", {}, "No urgent, overdue, or due-today actions."),
      d.collaboration_actions ? el("details", {}, el("summary", {}, "All assigned collaboration actions (" + d.collaboration_actions.total + ")"),
        collaborationActionSection(d.collaboration_actions, "Your collaboration actions")) : null),
    collaborationEnabled ? el("section", { class: "card since-login", "aria-label": "Since last login" },
      el("h3", {}, "Since last login"),
      thread && thread.changesError ? el("p", { class: "error" }, "Changes could not be loaded: " + thread.changesError) :
        !changes ? el("p", {}, "Loading changes...") :
        !changes.since ? el("p", {}, "No previous login baseline is available yet.") :
        el("div", {}, el("p", { class: "muted" }, "Since " + changes.since.slice(0, 16).replace("T", " ") +
          " UTC · counts in the latest " + changes.limit + " changes"),
          el("div", { class: "change-counts" }, recentKinds.map(function (kind) {
            return el("span", { class: "tag" }, kind[0] + " " + changes.items.filter(function (item) { return kind[1].indexOf(item.type) !== -1; }).length);
          })),
          changes.items.length ? el("ul", { class: "collaboration-list collaboration-changes" },
            changes.items.slice(0, 3).map(function (item) { return collaborationChangeRow(thread, item); })) :
            el("p", {}, "No available changes."),
          changes.items.length > 3 ? el("button", { type: "button", onClick: function () { go("collaboration"); } }, "View all available changes") : null),
      thread && thread.attentionError ? el("p", { class: "error" }, "Approvals could not be loaded: " + thread.attentionError) : null,
      thread && (thread.changesError || thread.attentionError) ?
        el("button", { type: "button", onClick: loadCollaborationAttention }, "Retry updates") : null) : null,
    el("section", { class: "card pipeline-overview", "aria-label": "Pipeline at risk" },
      el("h3", {}, "Pipeline At Risk"),
      el("p", { class: "muted" }, "Rule-based opportunity health uses logged activity, follow-ups, stage history, close dates, scheduled tasks, and visible escalations."),
      el("div", { class: "pipeline-overview-grid" },
        pipelineInsight("Pipeline At Risk", attention ? attention.high_value_at_risk : [], undefined),
        pipelineInsight("High Value Deals", d.high_value),
        pipelineInsight("Missing Follow-Ups", missingFollowups,
          S.calendar ? S.calendar.undated_total : null,
          S.calendarError ? "Calendar data unavailable: " + S.calendarError : "Loading follow-up coverage..."),
        pipelineInsight("Missing Close Dates", attention ? attention.missing_close : [])),
      attention && attention.opportunity_health ?
        opportunityHealthList("Opportunity health · top five requiring attention", attention.opportunity_health,
          "Opportunity health requiring attention") : null,
      attention ? el("details", { class: "pipeline-activity-details" }, el("summary", {}, "Activity aging · 7+ days (" +
        attention.inactive.length + ") · 14+ days (" + attention.stale.length + ")"),
        pipelineInsight("No recent activity · 7+ days", attention.inactive),
        pipelineInsight("Stale opportunities · 14+ days", attention.stale)) : null),
    el("section", { class: "card upcoming-agenda", "aria-label": "Upcoming agenda" },
      el("h3", {}, "Upcoming Agenda"),
      el("p", { class: "muted" }, "Scheduled meetings, calls and tasks in the next six UTC dates."),
      upcomingAgenda.length ? el("ol", { class: "upcoming-agenda-list" }, upcomingAgenda.slice(0, 6).map(function (item) {
        return el("li", {}, el("span", { class: "tag" }, item.kind === "collaboration_action" ?
          collaborationType(item.category) : labels[item.kind] || item.kind),
          el("span", {}, dateText(item.due_at)),
          el("button", { type: "button", onClick: function () {
            if (item.thread_id) { go("collaboration"); return openThread(item.thread_id); }
            return openMyDayLead(item.lead_id);
          } }, item.company));
      }), upcomingAgenda.length > 6 ? el("details", {}, el("summary", {}, "View " + (upcomingAgenda.length - 6) + " more"),
        el("ol", {}, upcomingAgenda.slice(6).map(function (item) { return el("li", {},
          (item.kind === "collaboration_action" ? collaborationType(item.category) : labels[item.kind] || item.kind) +
            " · " + dateText(item.due_at) + " · ",
          el("button", { type: "button", onClick: function () {
            if (item.thread_id) { go("collaboration"); return openThread(item.thread_id); }
            return openMyDayLead(item.lead_id);
          } }, item.company)); }))) : null) :
        el("p", {}, "No meetings, calls or tasks scheduled in the next six UTC dates."),
      agenda.length ? el("details", {}, el("summary", {}, "All due today and overdue tasks (" + agenda.length + ")"),
        el("ol", {}, agenda.map(function (item) { return el("li", {},
          dateText(item.due_at) + " · " + (labels[item.kind] || item.kind) + " · ",
          el("button", { type: "button", onClick: function () { return openMyDayLead(item.lead_id); } }, item.company)); }))) : null),
    el("details", { id: "my-day-tasks", class: "card", "aria-label": "Today's tasks" },
      el("summary", {}, "All task groups (" + d.tasks.length + ")"),
      el("p", { class: "muted" }, "Call, email and WhatsApp open external applications; they do not log activity or send invitations."),
      groups.map(function (group) {
        return el("details", { open: group[1].length > 0 },
          el("summary", {}, group[0] + " (" + group[1].length + ")"),
          group[1].length ? table(["Priority", "Customer", "Due (UTC)", "Action", "Quick actions"], group[1].map(taskRow)) : el("p", {}, "None."));
      })),
    el("section", { class: "card", "aria-label": "Quick actions" }, el("h3", {}, "Quick Actions"),
      el("div", { class: "my-day-actions" },
        el("button", { onClick: function () { openForm(null); } }, "Create Lead"),
        el("button", { onClick: function () { quick("call"); } }, "Log Call"),
        el("button", { onClick: function () { quick("followup"); } }, "Schedule Follow-Up"),
        el("button", { onClick: function () { quick("meeting"); } }, "Create Meeting"),
        el("button", { onClick: function () { S.myDaySearchOpen = !S.myDaySearchOpen; render(); } }, "Search Customer"),
        el("button", { onClick: function () { S.myDayProductSearchOpen = !S.myDayProductSearchOpen; render(); } }, "Search Product")),
      searchForm, productSearchForm),
    el("section", { class: "card", "aria-label": "Productivity" }, el("h3", {}, "Productivity"), productivity));
}

function managerDashboardView() {
  var d = S.managerDashboard;
  if (!d) return el("div", {},
    el("h2", {}, "Sales command center"),
    S.managerDashboardLoading ? el("p", {}, "Loading team dashboard...") : null,
    S.managerDashboardError ? el("div", {}, el("p", { class: "error" }, "Team dashboard could not be loaded: " + S.managerDashboardError),
      el("button", { onClick: loadManagerDashboard }, "Retry dashboard")) : null);
  var metric = function (value, title, detail) {
    return el("div", { class: "card metric" }, el("strong", {}, value), el("span", {}, title),
      detail ? el("small", { class: "manager-metric-detail" }, detail) : null);
  };
  var totals = d.totals;
  var forecast = forecastingEnabled() ? S.forecast : null;
  var conv = d.conversions;
  var active = d.team.filter(function (member) { return member.active; }).length;
  var team = d.team.slice().sort(function (a, b) {
    var key = S.managerTeamSort === "opportunities" ? "opportunities" :
      S.managerTeamSort === "win_rate" ? "win_rate" : S.managerTeamSort === "completed" ? "completed_month" : "won_value";
    if (a[key] === null) return b[key] === null ? a.name.localeCompare(b.name) : 1;
    if (b[key] === null) return -1;
    return b[key] - a[key] || a.name.localeCompare(b.name);
  });
  var followupRows = d.followups.map(function (lead) {
    var phone = String(lead.phone || "").replace(/[^\d+]/g, "");
    var whatsapp = String(lead.phone || "").replace(/\D/g, "");
    var nextDate = el("input", { type: "date", "aria-label": "Next follow-up date for " + lead.company });
    var reason = el("input", { type: "text", maxlength: "1000", placeholder: "Reason to defer",
      "aria-label": "Deferral reason for " + lead.company });
    var actions = el("div", { class: "manager-quick-actions" },
      phone && /^\+?\d+$/.test(phone) ? el("a", { class: "btn", href: "tel:" + phone }, "Call") : null,
      lead.email ? el("a", { class: "btn", href: "mailto:" + encodeURIComponent(lead.email) }, "Email") : null,
      d.whatsapp_enabled && /^\d{8,15}$/.test(whatsapp) ? el("a", { class: "btn", href: "https://wa.me/" + whatsapp,
        target: "_blank", rel: "noopener noreferrer" }, "WhatsApp") : null,
      el("button", { type: "button", onClick: function () { return openForm(lead); } }, "Schedule / edit"),
      el("span", {}, "After completion, enter either a next date or a deferral reason: ", nextDate, reason),
      el("button", { type: "button", disabled: S.managerFollowupSaving !== null,
        onClick: function () { return completeManagerFollowup(lead, nextDate.value, reason.value); } },
        S.managerFollowupSaving === lead.id ? "Saving..." : "Complete"));
    var due = lead.next_followup < d.today ? el("span", {}, lead.next_followup + " ", el("span", { class: "tag late" }, "overdue")) :
      el("span", {}, lead.next_followup + " ", el("span", { class: "tag today" }, "today"));
    return [due, lead.company, lead.owner_name, money(lead.value), actions];
  });
  function categoryRows(categories, names) {
    return names.map(function (name) {
      var row = categories.filter(function (item) { return item.category === name; })[0] || { count: 0, value: 0 };
      return [name, String(row.count), money(row.value)];
    });
  }
  function conversionText(value) { return pct(value.percent) + " (" + value.numerator + "/" + value.denominator + ")"; }
  function trendRows(rows) {
    return rows.length ? table(["Period (UTC)", "Activity", "Recorded"], rows.map(function (row) {
      return [row.period, row.type, String(row.count)];
    }), [2]) : el("p", {}, "No recorded activities in this period.");
  }
  return el("div", { class: "manager-dashboard" },
    el("h2", {}, "Sales command center: my team"),
    el("p", { class: "muted" }, "Team-scoped operational data. Dates and reporting periods use UTC."),
    el("section", { class: "card manager-alerts", "aria-label": "Action required" },
      el("h3", {}, "Action required"),
      el("p", {}, "Rule-based alerts, not AI predictions."),
      el("div", { class: "grid" },
        metric(String(totals.overdue), "Overdue follow-ups"),
        metric(String(totals.stalled), "Stalled 14+ days", "No lead update or logged activity"),
        metric(String(totals.undated), "Open leads without close dates"),
        metric(String(totals.closing_week), "Scheduled to close in 7 days", "Not a likelihood prediction")),
      el("button", { onClick: function () { go("followups"); } }, "Review follow-ups")),
    el("h3", {}, "Executive sales overview"),
    el("div", { class: "grid" },
      metric(money(totals.open_value), "Open pipeline"),
      forecastingEnabled() ? metric(money(totals.weighted_pipeline), "Weighted open pipeline") : null,
      forecast ? metric(money(forecast.totals.won_revenue + forecast.totals.weighted_forecast), "Likely forecast", S.forecastPeriod) : null,
      metric(money(totals.won_month), "Won revenue this month"),
      metric(money(totals.lost_month), "Lost revenue this month")),
    el("div", { class: "grid" },
      metric(conversionText(conv.lead_to_opportunity), "Lead to qualified"),
      metric(conversionText(conv.opportunity_to_proposal), "Qualified to proposal"),
      metric(conversionText(conv.proposal_to_won), "Proposal to won"),
      metric(String(d.activity.calls), "Calls logged this month"),
      metric(String(d.activity.emails), "Emails logged this month"),
      metric(String(d.activity.meetings), "Meetings logged this month"),
      metric(String(d.activity.updates), "Lead updates logged this month"),
      metric(String(d.activity.completed), "Follow-ups completed this month"),
      metric(String(d.activity.contacted), "Leads contacted this month"),
      metric(String(active), "Active sales users"),
      metric(String(d.team.length - active), "Inactive sales users"),
      metric(String(totals.overdue), "Overdue follow-ups")),
    el("p", { class: "muted" }, "Conversion cohorts include only leads created since tracking began " + d.tracking_started_at.slice(0, 10) + "; " +
      "stages must be recorded in order. Cohorts use current team ownership and exclude deleted leads."),
    forecast ? el("section", { class: "card", "aria-label": "Forecast scenarios" },
      el("h3", {}, "Revenue forecast scenarios"),
      el("p", {}, "For this " + S.forecastPeriod + ": booked wins plus open leads with expected close dates in the remaining period. Estimates, not predictions."),
      el("div", { class: "grid" },
        metric(money(forecast.totals.won_revenue), "Worst case", "Won revenue only"),
        metric(money(forecast.totals.won_revenue + forecast.totals.weighted_forecast), "Likely", "Won plus weighted pipeline"),
        metric(money(forecast.totals.won_revenue + forecast.totals.open_pipeline_value), "Best case", "Won plus dated pipeline")),
      label("Forecast period", el("select", { value: S.forecastPeriod, onChange: function (event) { return changeForecastPeriod(event.target.value); } },
        options([{ value: "month", label: "This month" }, { value: "quarter", label: "This quarter" }]))),
      el("button", { disabled: S.managerSnapshotSaving, onClick: captureManagerForecast },
        S.managerSnapshotSaving ? "Recording..." : "Record forecast snapshot"),
      el("p", {}, "Forecast accuracy and historical actuals are unavailable until reliable period-end outcomes can be recorded."),
      d.snapshots.length ? table(["Captured (UTC)", "Period", "Worst", "Likely", "Best"], d.snapshots.map(function (snapshot) {
        return [snapshot.captured_at, snapshot.period_from + " to " + snapshot.period_to, money(snapshot.won_value),
          money(snapshot.won_value + snapshot.weighted_value), money(snapshot.won_value + snapshot.pipeline_value)];
      }), [2, 3, 4]) : el("p", {}, "No forecast snapshots recorded.")) : null,
    el("div", { class: "grid" },
      el("section", { class: "card", "aria-label": "Sales funnel" }, el("h3", {}, "Sales funnel"),
        el("p", {}, "Current stage counts and value; conversion uses tracked lead histories."),
        table(["Stage", "Current", "Value", "Tracked conversion"], d.funnel.map(function (row) {
          return [row.stage, String(row.count), money(row.value), row.conversion ? conversionText(row.conversion) : "n/a"];
        }), [1, 2, 3])),
      el("section", { class: "card", "aria-label": "Activity recency" }, el("h3", {}, "Activity recency"),
        el("p", {}, "Activity recency only: under 7 days; at risk: 7–under 14; critical: 14+ days since the latest update or logged activity."),
        table(["Health", "Leads", "Value", "Share"], categoryRows(d.health, ["Healthy", "At risk", "Critical"]).map(function (row) {
          var total = d.health.reduce(function (sum, item) { return sum + item.count; }, 0);
          return row.concat(total ? Math.round(Number(row[1]) * 100 / total) + "%" : "n/a");
        }), [1, 2, 3])),
      d.territories ? el("section", { class: "card", "aria-label": "Territory performance" },
        el("h3", {}, "Territory performance"), el("p", {}, "Team leads only; ranked by won revenue."),
        d.territories.length ? table(["Territory", "Pipeline", "Won", "Win rate"], d.territories.map(function (row) {
          return [row.name, money(row.pipeline), money(row.won), pct(row.win_rate)];
        }), [1, 2, 3]) : el("p", {}, "No team territories yet.")) : null),
    d.opportunity_health ? el("section", { class: "card", "aria-label": "Rule-based opportunity health" },
      el("h3", {}, "Opportunity Health"),
      el("p", { class: "muted" }, d.opportunity_health.total + " active opportunities assessed · " +
        d.opportunity_health.unassessed_count + " have at least one unassessed signal."),
      el("div", { class: "grid" },
        metric(String(d.opportunity_health.counts.Healthy), "Healthy"),
        metric(String(d.opportunity_health.counts["Needs Attention"]), "Needs Attention"),
        metric(String(d.opportunity_health.counts["At Risk"]), "At Risk"),
        metric(String(d.opportunity_health.counts.Critical), "Critical")),
      opportunityHealthList("Critical Opportunities", d.opportunity_health.critical_opportunities,
        "Critical opportunities"),
      opportunityHealthList("At Risk Opportunities", d.opportunity_health.at_risk_opportunities,
        "At risk opportunities"),
      opportunityHealthList("Recommended Next Actions", d.opportunity_health.recommended_next_actions,
        "Recommended next actions")) : null,
    el("section", { class: "card", "aria-label": "Team performance" },
      el("h3", {}, "Team performance"),
      el("p", {}, "Won revenue and lead counts are all-time. Completed follow-ups are this month. Needs attention means at least one overdue follow-up."),
      label("Rank team by", el("select", { value: S.managerTeamSort, onChange: function (event) { S.managerTeamSort = event.target.value; render(); } },
        options([{ value: "revenue", label: "Won revenue" }, { value: "opportunities", label: "Lead count" },
          { value: "win_rate", label: "Win rate" }, { value: "completed", label: "Follow-ups completed" }]))),
      team.length ? table(["Team member", "Status", "Won", "Leads", "Win rate", "Completed this month", "Overdue"], team.map(function (member) {
        return [member.name, member.active ? "Active" : "Inactive", money(member.won_value), String(member.opportunities),
          pct(member.win_rate), String(member.completed_month), member.overdue ? String(member.overdue) + " · Needs attention" : "0"];
      }), [2, 3, 4, 5, 6]) : el("p", {}, "No sales users assigned to your team."),
      el("p", { class: "muted" }, "Productivity scores are deferred until a scoring methodology is agreed.")),
    el("section", { class: "card", "aria-label": "Follow-up command center" },
      el("h3", {}, "Follow-up command center"),
      el("p", {}, totals.due_today + " due today · " + totals.overdue + " overdue. Showing up to 10 due or overdue leads, oldest first; higher value first on the same date."),
      followupRows.length ? table(["Due", "Lead", "Owner", "Value", "Quick actions"], followupRows, [3]) :
        el("p", {}, "No follow-ups due today or overdue."),
      el("p", { class: "muted" }, "Call, email and WhatsApp open external apps and do not record activity automatically. Schedule / edit opens the lead; no meeting invitation is sent.")),
    el("div", { class: "grid" },
      el("section", { class: "card", "aria-label": "Lead aging" }, el("h3", {}, "Lead aging"),
        table(["Age", "Open leads", "Value"], categoryRows(d.age, ["0–7 days", "8–15 days", "16–30 days", "31+ days"]), [1, 2]),
        el("h4", {}, "Highest-value leads aged 31+ days"),
        d.old_leads.length ? table(["Lead", "Value"], d.old_leads.map(function (lead) { return [lead.company, money(lead.value)]; }), [1]) :
          el("p", {}, "No open leads aged 31+ days.")),
      el("section", { class: "card", "aria-label": "Customer and prospect insights" }, el("h3", {}, "Customer and prospect insights"),
        el("p", {}, "Current active registry classifications, owned by your team."),
        el("ul", {},
          el("li", {}, d.customers.prospects + " current suspects added this month"),
          el("li", {}, d.customers.customers + " current customers added this month"),
          el("li", {}, d.customers.dormant + " customers without logged contact in 90+ days"),
          el("li", {}, d.customers.without_contact + " customers without logged contact"),
          el("li", {}, d.customers.repeat_customers + " registry records linked to 2+ team leads")))),
    el("details", { class: "card" }, el("summary", {}, "Activity trends and recent activity"),
      el("p", {}, "Counts are logged activities for leads currently in your team; task entries are not necessarily completed follow-ups."),
      el("h4", {}, "Daily · last 7 days"), trendRows(d.trends.daily),
      el("h4", {}, "Weekly · last 56 days"), trendRows(d.trends.weekly),
      el("h4", {}, "Monthly · last 6 months"), trendRows(d.trends.monthly),
      el("h4", {}, "Recent activity"),
      d.recent.length ? table(["Time (UTC)", "Activity", "Lead", "Actor"], d.recent.map(function (row) {
        return [row.created_at, row.type, row.company, row.actor];
      })) : el("p", {}, "No team activity recorded.")),
    targetSummaryView());
}

// ---------- leads list ----------
function filteredLeads() {
  return S.leads;
}

function refreshLeadList(page) {
  loadLeadPage(page).then(render).catch(function (e) { S.err = e.message; render(); });
}

function leadsTable() {
  var list = filteredLeads();
  if (!list.length) return el("p", {}, "No leads match these filters.");
  var columns = ["Company", "Contact", "Products", "Stage", "Health", "Owner"];
  if (S.config.territory_management_enabled) columns.push("Territory");
  columns.push("Value", "Expected close", "Next follow-up", "Quick actions");
  var leadTable = table(columns, list.map(function (l) {
    var row = [l.company, l.contact, l.lines.map(function (x) { return x.product_name + " x" + x.qty; }).join(", "),
      l.stage, opportunityHealthCell(l.opportunity_health), l.owner_name];
    if (S.config.territory_management_enabled) row.push(l.territory_name || "-");
    var phone = (l.phone || "").replace(/[^0-9+]/g, "");
    var whatsapp = (l.phone || "").replace(/\D/g, "");
    var whatsappEnabled = (S.myDay && S.myDay.whatsapp_enabled) || (S.managerDashboard && S.managerDashboard.whatsapp_enabled);
    row.push(money(l.value), l.expected_close_date || "Not set", dueTag(l),
      el("div", { class: "mobile-lead-actions" },
        /^\+?\d+$/.test(phone) ? el("a", { class: "btn", href: "tel:" + encodeURIComponent(phone) }, "Call") : null,
        whatsappEnabled && /^\d{8,15}$/.test(whatsapp) ? el("a", { class: "btn", href: "https://wa.me/" + whatsapp,
          target: "_blank", rel: "noopener noreferrer" }, "WhatsApp") : null,
        el("button", { type: "button", onClick: function () { return openForm(l); } }, S.me.role === "viewer" ? "Open" : "Edit")));
    return row;
  }), [S.config.territory_management_enabled ? 7 : 6], function (i) { openForm(list[i]); });
  leadTable.className += " lead-table";
  return leadTable;
}

function leadsView() {
  var wrap = el("div", {}, leadsTable());
  var f = S.filters;
  var sel = function (key, title, opts) {
    return label(title, el("select", {
      value: f[key],
      onChange: function (e) { f[key] = e.target.value; refreshLeadList(1); }
    }, opts));
  };
  var q = el("input", { type: "text", value: f.q, placeholder: "Company, contact, phone, email, location or note", onInput: function (e) {
    f.q = e.target.value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { refreshLeadList(1); }, 250);
  } });
  var prodOpts = [{ value: "", label: "All products" }].concat(S.products.map(function (p) { return { value: String(p.id), label: p.name }; }));
  var ownerList = S.me.role === "admin" ? S.users : S.teamUsers;
  var ownerOpts = [{ value: "", label: "All owners" }].concat(ownerList.map(function (u) { return { value: String(u.id), label: u.name }; }));
  return el("div", {}, el("h2", {}, "Leads"),
    el("div", { class: "row card" },
      sel("stage", "Stage", options([{ value: "", label: "All stages" }].concat(STAGES))),
      sel("product", "Product", options(prodOpts)),
      canAssignLeads() ? sel("owner", "Owner", options(ownerOpts)) : null,
      label("Search", q),
      el("a", { class: "btn", href: "/api/export/leads.csv" }, "Export CSV")),
    wrap,
    el("div", { class: "row pagination" },
      el("button", { disabled: S.leadsPage <= 1, onClick: function () { refreshLeadList(S.leadsPage - 1); } }, "Previous"),
      el("span", {}, S.leadsTotal + " leads - page " + S.leadsPage + " of " + Math.max(1, Math.ceil(S.leadsTotal / S.leadsPageSize))),
      el("button", { disabled: S.leadsPage >= Math.ceil(S.leadsTotal / S.leadsPageSize), onClick: function () { refreshLeadList(S.leadsPage + 1); } }, "Next")));
}

function followupsView() {
  var list = S.followups;
  var pages = Math.max(1, Math.ceil(S.followupsTotal / 25));
  return el("div", {}, el("h2", {}, "Follow-ups"),
    list.length ? table(["Due", "Company", "Contact", "Stage", "Owner", "Value", "Expected close", "Note"],
      list.map(function (l) { return [dueTag(l), l.company, l.contact, l.stage, l.owner_name, money(l.value), l.expected_close_date || "Not set", l.note]; }), [5],
      function (i) { openForm(list[i]); }) : el("p", {}, "No open leads."),
    S.followupsTotal > 25 ? el("div", { class: "row pagination" },
      el("button", { disabled: S.followupsPage <= 1, onClick: function () {
        loadFollowupPage(S.followupsPage - 1).then(render).catch(function (e) { S.err = e.message; render(); });
      } }, "Previous"),
      el("span", {}, S.followupsTotal + " open leads - page " + S.followupsPage + " of " + pages),
      el("button", { disabled: S.followupsPage >= pages, onClick: function () {
        loadFollowupPage(S.followupsPage + 1).then(render).catch(function (e) { S.err = e.message; render(); });
      } }, "Next")) : null);
}

// ---------- lead form ----------
function addLine() {
  var p = S.products.filter(function (x) { return x.active; })[0];
  S.form.lines.push({ product_id: p ? p.id : "", qty: 1, unit_price: p ? p.price : 0 });
}

async function loadProspectRecommendations(form) {
  var owner = S.me.role === "admin" ? S.users.filter(function (user) { return user.id === Number(form.owner_id); })[0] : null;
  var managerId = owner && (owner.role === "manager" ? owner.id : owner.role === "sales" ? owner.manager_id : null);
  var suffix = managerId ? "&manager_id=" + managerId : "";
  var version = (form.recommendationVersion || 0) + 1;
  form.recommendationVersion = version;
  try {
    var recommendations = await Promise.all(["recent", "value", "unassigned"].map(function (kind) {
      return api("GET", "/api/customer-records?recommendation=" + kind + "&page_size=5" + suffix);
    }));
    if (S.view === "form" && S.form === form && form.recommendationVersion === version) { form.recommendations = recommendations; render(); }
  } catch (error) {
    if (S.view === "form" && S.form === form && form.recommendationVersion === version) { S.err = "Prospect recommendations could not be loaded: " + error.message; render(); }
  }
}

async function openForm(lead) {
  S.err = ""; S.msg = "";
  if (S.me.role === "viewer") {
    if (!lead) return;
    try { S.readonlyLead = await api("GET", "/api/leads/" + lead.id); S.view = "lead-readonly"; }
    catch (error) { S.err = error.message; }
    render();
    if (S.view === "lead-readonly" && S.config.features && S.config.features.COLLABORATION) loadCollaborationLead(lead.id, 1);
    return;
  }
  if (lead) {
    S.form = {
      id: lead.id, company: lead.company, contact: lead.contact, email: lead.email, phone: lead.phone, industry: lead.industry || "", website: lead.website || "",
      source: lead.source, stage: lead.stage, owner_id: lead.owner_id, next_followup: lead.next_followup || "",
      followup_defer_reason: lead.followup_defer_reason || "",
      expected_close_date: lead.expected_close_date || "",
      country: lead.country || "", region: lead.region || "", city: lead.city || "", postal_code: lead.postal_code || "",
      customer_record_id: lead.customer_record_id || "", customer_record_company: lead.customer_record_company || "",
      note: lead.note, lost_reason: lead.lost_reason,
      lines: lead.lines.map(function (x) { return { product_id: x.product_id, qty: x.qty, unit_price: x.unit_price }; }),
      activities: [],
      opportunity_health: lead.opportunity_health || null
    };
    S.collaborationLead = null;
    S.view = "form"; render();
    if (S.config.features && S.config.features.COLLABORATION) loadCollaborationLead(lead.id, 1);
    try {
      var d = await api("GET", "/api/leads/" + lead.id);
      if (S.form && S.form.id === lead.id) {
        S.form.activities = d.activities; S.form.collaboration_actions = d.collaboration_actions;
        S.form.opportunity_health = d.opportunity_health;
        if (S.view === "form") render();
      }
    } catch (e) { S.err = "Lead details could not be loaded: " + e.message; render(); }
  } else {
    S.form = { id: null, company: "", contact: "", email: "", phone: "", industry: "", website: "", source: "Website", stage: "New", owner_id: S.me.id, next_followup: "", followup_defer_reason: "", expected_close_date: "", country: "", region: "", city: "", postal_code: "", customer_record_id: "", customer_record_company: "", note: "", lost_reason: "", lines: [], activities: [], recommendations: null, history: null, duplicates: null };
    addLine();
    S.view = "form"; render();
    await loadProspectRecommendations(S.form);
  }
}

function readonlyLeadView() {
  var lead = S.readonlyLead;
  if (!lead) return el("p", {}, "Lead unavailable.");
  return el("div", {}, el("h2", {}, lead.company),
    el("p", {}, "Read-only lead details"),
    el("p", {}, "Contact: " + (lead.contact || "-") + " | Email: " + (lead.email || "-") + " | Phone: " + (lead.phone || "-")),
    el("p", {}, "Stage: " + lead.stage + " | Owner: " + lead.owner_name + " | Value: " + money(lead.value)),
    opportunityHealthPanel(lead),
    el("p", {}, "Next action: ", dueTag(lead), " | Expected close: " + (lead.expected_close_date || "Not set")),
    lead.collaboration_actions ? collaborationActionSection(lead.collaboration_actions, "Your collaboration actions") : null,
    el("p", {}, lead.note || ""),
    S.config.features && S.config.features.COLLABORATION ? collaborationLeadView(lead.id) : null,
    el("h3", {}, "Activity"),
    lead.activities.length ? table(["When", "Type", "User", "Note"], lead.activities.map(function (activity) {
      return [activity.created_at, activity.type, activity.user_name, activity.note];
    })) : el("p", {}, "No activity recorded."),
    el("button", { type: "button", onClick: function () { go("leads"); } }, "Back to leads"));
}

async function submitLead(body) {
  var f = S.form;
  try {
    if (f.id) await api("PATCH", "/api/leads/" + f.id, body);
    else await api("POST", "/api/leads", body);
    await loadLeadPage(f.id ? S.leadsPage : 1);
    S.overview = await api("GET", "/api/overview");
    S.forecast = await loadForecast();
    S.msg = "Lead saved"; S.err = ""; S.view = "leads"; S.form = null;
  } catch (e) {
    if (e.data && e.data.duplicate && !body.force && confirm(e.message + "\n\nSave it anyway?")) {
      body.force = true;
      return submitLead(body);
    }
    S.err = e.message;
  }
  render();
}

function saveLead() {
  var f = S.form;
  var body = {
    company: f.company, contact: f.contact, email: f.email, phone: f.phone, industry: f.industry, website: f.website, source: f.source,
    stage: f.stage, next_followup: f.next_followup, followup_defer_reason: f.followup_defer_reason || "", expected_close_date: f.expected_close_date, note: f.note, lost_reason: f.lost_reason,
    lines: f.lines.map(function (l) { return { product_id: Number(l.product_id), qty: Number(l.qty), unit_price: Number(l.unit_price) }; })
  };
  if (S.config.territory_management_enabled || f.customer_record_id) {
    body.country = f.country;
    body.region = f.region;
    body.city = f.city;
    body.postal_code = f.postal_code;
  }
  body.customer_record_id = f.customer_record_id ? Number(f.customer_record_id) : null;
  if (f.market_item_id) body.market_item_id = f.market_item_id;
  if (canAssignLeads()) body.owner_id = Number(f.owner_id);
  submitLead(body);
}

async function deleteLead() {
  if (!confirm("Delete this lead and its history? This cannot be undone.")) return;
  try {
    await api("DELETE", "/api/leads/" + S.form.id);
    await loadLeadPage(S.leadsPage);
    if (!S.leads.length && S.leadsPage > 1) await loadLeadPage(S.leadsPage - 1);
    S.overview = await api("GET", "/api/overview");
    S.forecast = await loadForecast();
    S.msg = "Lead deleted"; S.view = "leads"; S.form = null;
  } catch (e) { S.err = e.message; }
  render();
}

function activitiesNode() {
  var type = el("select", {}, options(ACTIVITY_TYPES));
  var note = el("input", { type: "text", placeholder: "What happened?" });
  var btn = el("button", {
    type: "button", class: "primary",
    onClick: async function () {
      if (!note.value.trim()) return;
      try {
        await api("POST", "/api/leads/" + S.form.id + "/activities", { type: type.value, note: note.value });
        var d = await api("GET", "/api/leads/" + S.form.id);
        S.form.activities = d.activities;
        S.form.opportunity_health = d.opportunity_health;
        actWrap.replaceChildren(activitiesNode());
      } catch (e) { alert(e.message); }
    }
  }, "Add");
  var items = S.form.activities.map(function (a) {
    return el("li", {}, el("strong", {}, a.type === "assistant_draft" ? "Assistant draft" : a.type), " ",
      el("span", { class: a.type === "assistant_draft" ? "assistant-draft-text" : "" }, a.note), " ",
      el("small", {}, a.user_name + ", " + a.created_at.slice(0, 16).replace("T", " ")));
  });
  return el("div", {}, el("h3", {}, "Activity"), el("div", { class: "row" }, type, note, btn), el("ul", { class: "timeline" }, items));
}

function myDayScheduleForm(lead) {
  var kind = el("select", {}, options([
    { value: "call", label: "Scheduled call" },
    { value: "meeting", label: "Meeting" },
    { value: "demo", label: "Demonstration" },
    { value: "proposal", label: "Proposal sent" }
  ]));
  var date = el("input", { type: "date", "aria-label": "Date (UTC)", required: true });
  var time = el("input", { type: "time", "aria-label": "Time (UTC)" });
  var errorText = el("p", { class: "error", "aria-live": "polite" });
  var submit = el("button", { type: "submit" }, "Save schedule");
  var saving = false;
  return el("form", { class: "card", onSubmit: async function (event) {
    event.preventDefault();
    if (saving) return;
    saving = true; submit.disabled = true;
    try {
      var body = kind.value === "proposal" ? { kind: "proposal", sent_date: date.value } :
        { kind: kind.value, due_at: date.value + "T" + time.value };
      var result = await api("POST", "/api/leads/" + lead.id + "/my-day-events", body);
      if (S.form !== lead) return;
      lead.activities.unshift({ type: "note", note: result.note, created_at: result.created_at, user_name: S.me.name });
      S.err = ""; S.msg = kind.value === "proposal" ? "Proposal sent date recorded; follow-up is due in 3 days." :
        "Scheduled in UTC. No invitation has been sent.";
      render();
    } catch (error) { errorText.textContent = error.message; }
    finally { saving = false; submit.disabled = false; }
  } }, el("h3", {}, "My Day scheduling"),
    el("p", { class: "muted" }, "Record a scheduled call, meeting or demonstration, or when a proposal was actually sent. Times are UTC; no invitation is sent."),
    el("div", { class: "row" }, label("Type", kind), label("Date (UTC)", date), label("Time (UTC; scheduled events)", time),
      submit), errorText);
}

function formView() {
  var f = S.form;
  var admin = S.me.role === "admin";
  var canAssign = canAssignLeads();
  var text = function (title, key, type) {
    return label(title, el("input", {
      type: type || "text",
      value: f[key] == null ? "" : f[key],
      onInput: function (e) {
        f[key] = e.target.value;
        if (["country", "region", "city", "postal_code"].indexOf(key) >= 0) f.territorySuggestion = null;
        if (["company", "email", "phone"].indexOf(key) >= 0 && f.duplicates) { f.duplicates = null; duplicateResults.replaceChildren(); }
      }
    }));
  };
  var pick = function (title, key, opts, rerender) {
    return label(title, el("select", { value: String(f[key]), onChange: function (e) {
      f[key] = e.target.value;
      if (key === "owner_id" && !f.id) { f.recommendations = null; loadProspectRecommendations(f); }
      if (rerender) render();
    } }, options(opts)));
  };

  var totalEl = el("strong", {}, "");
  var warnEl = el("p", { class: "error" }, "");
  var lineEls = [];
  function refresh() {
    var t = 0, warns = [];
    f.lines.forEach(function (l, i) {
      var q = Number(l.qty) || 0, p = Number(l.unit_price) || 0;
      t += q * p;
      lineEls[i].textContent = money(q * p);
      var prod = productById(l.product_id);
      if (prod && !admin && p < prod.price * (1 - S.config.max_discount) - 0.005) {
        warns.push(prod.name + " is more than " + Math.round(S.config.max_discount * 100) + "% below list price, so an admin must approve it.");
      }
    });
    totalEl.textContent = money(t);
    warnEl.textContent = warns.join(" ");
  }

  var lineRows = f.lines.map(function (l, i) {
    var totalSpan = el("span", {});
    lineEls.push(totalSpan);
    var prodOpts = S.products.filter(function (p) { return p.active || p.id === Number(l.product_id); }).map(function (p) {
      return { value: String(p.id), label: p.code + " - " + p.name + (p.active ? "" : " (inactive)") + " - list " + money(p.price) + " per " + p.unit };
    });
    return el("div", { class: "line-row" },
      el("select", {
        value: String(l.product_id),
        onChange: function (e) {
          l.product_id = Number(e.target.value);
          var p = productById(l.product_id);
          if (p) l.unit_price = p.price;
          render();
        }
      }, options(prodOpts)),
      el("input", { type: "number", min: "0", step: "any", value: String(l.qty), onInput: function (e) { l.qty = e.target.value; refresh(); } }),
      el("input", { type: "number", min: "0", step: "any", value: String(l.unit_price), onInput: function (e) { l.unit_price = e.target.value; refresh(); } }),
      totalSpan,
      el("button", { type: "button", class: "danger", onClick: function () { f.lines.splice(i, 1); render(); } }, "x"));
  });

  actWrap = el("div", {});
  if (f.id) actWrap.appendChild(activitiesNode());

  var ownersList = admin ? S.users : S.me.role === "sales" ? [S.me] : S.teamUsers;
  var owners = ownersList.filter(function (u) { return u.active && u.role !== "viewer"; }).map(function (u) { return { value: String(u.id), label: u.name }; });
  function recordsForCurrentOwner(records) {
    var leadOwner = ownersList.filter(function (owner) { return owner.id === Number(f.owner_id); })[0];
    var registryManagerId = leadOwner && leadOwner.role === "manager"
      ? leadOwner.id
      : leadOwner && leadOwner.role === "sales" ? leadOwner.manager_id : null;
    return records.filter(function (record) {
      return leadOwner && leadOwner.role === "admin" || (registryManagerId && record.manager_id === registryManagerId);
    });
  }
  var visibleCustomerRecords = recordsForCurrentOwner(S.customerRecords);
  var customerSelect = el("select", {});
  async function selectProspect(record) {
    f.customer_record_id = record.id;
    f.customer_record_company = record.company;
    ["company", "contact", "email", "phone", "country", "region", "city", "postal_code", "industry", "website"].forEach(function (key) {
      f[key] = record[key] || "";
    });
    f.duplicates = null;
    f.history = null;
    if (!S.customerRecords.some(function (item) { return item.id === record.id; })) S.customerRecords.push(record);
    render();
    try {
      var history = await api("GET", "/api/customer-records/" + record.id + "/history");
      if (S.view === "form" && S.form === f && Number(f.customer_record_id) === record.id) { f.history = history; render(); }
    } catch (error) {
      if (S.view === "form" && S.form === f && Number(f.customer_record_id) === record.id) { S.err = "Prospect history could not be loaded: " + error.message; render(); }
    }
  }
  function refreshCustomerSelect() {
    var listed = visibleCustomerRecords.map(function (record) {
      return {
        value: String(record.id),
        label: record.company + " (" + record.record_type + ")" + (record.contact ? " - " + record.contact : "")
      };
    });
    if (f.customer_record_id && !listed.some(function (record) { return record.value === String(f.customer_record_id); })) {
      listed.push({
        value: String(f.customer_record_id),
        label: (f.customer_record_company || "Previously linked customer") + " (not in this owner's available list)"
      });
    }
    customerSelect.replaceChildren.apply(customerSelect, options([{ value: "", label: "No linked customer" }].concat(listed)));
    customerSelect.value = f.customer_record_id ? String(f.customer_record_id) : "";
  }
  refreshCustomerSelect();
  var customerSearch = el("input", {
    type: "search",
    value: f.customerSearch || "",
    placeholder: "Search the manager's suspect and customer list",
    onInput: function (e) {
      if (customerSearchTimer) clearTimeout(customerSearchTimer);
      var query = e.target.value;
      f.customerSearch = query;
      var version = ++customerSearchVersion;
      customerSearchTimer = setTimeout(async function () {
        var params = new URLSearchParams({ q: query, active_only: "true", page: "1", page_size: "100" });
        try {
          var owner = ownersList.filter(function (item) { return item.id === Number(f.owner_id); })[0];
          var managerId = owner && (owner.role === "manager" ? owner.id : owner.role === "sales" ? owner.manager_id : null);
          if (admin && managerId) params.set("manager_id", String(managerId));
          var result = await api("GET", "/api/customer-records?" + params.toString());
          if (version !== customerSearchVersion || S.view !== "form" || S.form !== f) return;
          S.customerRecords = result.items;
          visibleCustomerRecords = recordsForCurrentOwner(S.customerRecords);
          refreshCustomerSelect();
        } catch (e) {
          if (version === customerSearchVersion && S.view === "form" && S.form === f) {
            S.err = e.message;
            render();
          }
        }
      }, 250);
    }
  });
  var customerPicker = label("Prospect / customer record", customerSelect);
  customerSelect.addEventListener("change", function (e) {
    f.customer_record_id = e.target.value || "";
    var record = S.customerRecords.filter(function (item) { return item.id === Number(f.customer_record_id); })[0];
    if (record) {
      selectProspect(record);
      return;
    } else if (!f.customer_record_id) {
      f.customer_record_company = "";
      f.history = null;
    }
    render();
  });
  var customerRegistryFields = el("div", { class: "customer-picker" },
    customerPicker,
    label("Search Manager Prospect Database", customerSearch),
    f.customer_record_id && !visibleCustomerRecords.some(function (record) { return record.id === Number(f.customer_record_id); })
      ? el("p", { class: "error" }, "This record is not available to the selected lead owner. Choose another record or select No linked customer.")
      : null,
    el("p", { class: "muted" }, "Search company, contact, email, phone, industry or country. Selecting a record copies its details and links the reusable prospect to this lead."),
    f.history ? el("div", {},
      el("strong", {}, "Relationship history"),
      el("p", {}, f.history.leads.length + " recent accessible linked leads; " + f.history.activities.length + " recent activities."),
      f.history.activities.map(function (activity) { return el("p", {}, activity.created_at.slice(0, 10) + " · " + activity.type + " · " + activity.note); })) : null);
  var recommendationFields = !f.id && f.recommendations ? el("div", { class: "card" },
    el("h3", {}, "Prospect recommendations"),
    ["Recently contacted prospects", "High-value prospects", "Unassigned prospects"].map(function (title, i) {
      var rows = recordsForCurrentOwner(f.recommendations[i].items);
      return el("section", {}, el("strong", {}, title),
        rows.length ? rows.map(function (record) {
          return el("button", { type: "button", onClick: function () { selectProspect(record); } },
            record.company + (i === 1 ? " · " + money(record.estimated_value) : i === 0 ? " · " + record.last_contact.slice(0, 10) : ""));
        }) : el("p", { class: "muted" }, "None available."));
    })) : null;
  var duplicateResults = el("div", { "aria-live": "polite" });
  if (f.duplicates) {
    duplicateResults.appendChild(el("p", {}, f.duplicates.matches.length ? "Potential duplicates in your accessible leads and prospects:" : "No potential duplicates found."));
    f.duplicates.matches.forEach(function (match) {
      duplicateResults.appendChild(el("p", {}, match.company + " · " + (match.type || "lead") + " · " + match.owner_name + " · " + match.reasons.join(", ")));
    });
    if (f.duplicates.truncated) duplicateResults.appendChild(el("p", {}, "Results are limited; further matches may exist."));
  }
  var duplicateCheck = !f.id ? el("div", { class: "card" },
    el("button", { type: "button", onClick: async function () {
      try {
        var params = new URLSearchParams({ company: f.company, email: f.email, phone: f.phone, customer_record_id: String(f.customer_record_id || "") }).toString();
        var result = await api("GET", "/api/leads/duplicates?" + params);
        if (S.view === "form" && S.form === f && new URLSearchParams({ company: f.company, email: f.email, phone: f.phone, customer_record_id: String(f.customer_record_id || "") }).toString() === params) { f.duplicates = result; render(); }
      } catch (error) { S.err = "Duplicate check failed: " + error.message; render(); }
    } }, "Check for duplicates"), duplicateResults) : null;
  var locationFields = S.config.territory_management_enabled
    ? [text("Country", "country"), text("State / region", "region"), text("City", "city"), text("Postal code", "postal_code")]
    : [];
  var territoryHelp = S.config.territory_management_enabled && canAssign
    ? el("div", { class: "territory-suggestion" },
      el("button", {
        type: "button",
        onClick: async function () {
          try {
            f.territorySuggestion = await api("POST", "/api/territories/suggest", {
              country: f.country, region: f.region, city: f.city, postal_code: f.postal_code
            });
            S.err = "";
          } catch (e) { S.err = e.message; }
          render();
        }
      }, "Suggest territory and owner"),
      f.territorySuggestion ? el("span", {},
        f.territorySuggestion.territory ? "Territory: " + f.territorySuggestion.territory.name + ". " : "",
        f.territorySuggestion.reason,
        f.territorySuggestion.owner ? el("button", {
          type: "button",
          onClick: function () { f.owner_id = f.territorySuggestion.owner.id; render(); }
        }, "Use " + f.territorySuggestion.owner.name) : null) : null)
    : null;
  var node = el("div", {},
    el("h2", {}, f.id ? "Edit lead" : "New lead"),
    f.id ? opportunityHealthPanel(f) : null,
    f.id && f.collaboration_actions ? collaborationActionSection(f.collaboration_actions, "Your collaboration actions") : null,
    el("div", { class: "card" },
      el("div", { class: "grid" },
        text("Company", "company"), text("Contact", "contact"), text("Email", "email", "email"), text("Phone", "phone"),
        text("Industry", "industry"), text("Website", "website"),
        pick("Source", "source", SOURCES), pick("Stage", "stage", STAGES, true),
        canAssign ? pick("Owner", "owner_id", owners, true) : null,
        customerRegistryFields,
        text("Next follow-up", "next_followup", "date"), text("Deferral reason (if no date)", "followup_defer_reason"),
        text("Expected close date", "expected_close_date", "date"),
        locationFields),
      el("p", { class: "muted" }, "Open leads require either a follow-up date or a deferral reason, not both. Clear the other field when changing your choice."),
      f.id && isOpen(f) && !f.next_followup && !f.followup_defer_reason
        ? el("p", { class: "error" }, "Needs next action: add a follow-up date or document why it is deferred before saving.") : null,
      territoryHelp,
      el("div", { class: "stage-guidance", "aria-live": "polite" },
        el("strong", {}, f.stage),
        el("span", {}, STAGE_GUIDANCE[f.stage])),
      f.stage === "Lost" ? text("Why was it lost?", "lost_reason") : null,
      label("Notes", el("textarea", { rows: "3", onInput: function (e) { f.note = e.target.value; } }, f.note))),
    recommendationFields,
    duplicateCheck,
    el("div", { class: "card" },
      el("h3", {}, "Products"),
      lineRows,
      el("button", { type: "button", onClick: function () { addLine(); render(); } }, "Add product line"),
      warnEl,
      el("p", {}, "Deal value: ", totalEl)),
    el("div", { class: "row" },
      el("button", { class: "primary", onClick: saveLead }, !f.id && f.customer_record_id ? "Convert prospect to lead" : "Save lead"),
      el("button", { onClick: function () { go("leads"); } }, "Cancel"),
      f.id && admin ? el("button", { class: "danger", onClick: deleteLead }, "Delete lead") : null),
    f.id && isOpen(f) ? myDayScheduleForm(f) : null,
    f.id && S.config.features && S.config.features.COLLABORATION ? collaborationLeadView(f.id) : null,
    f.id ? el("div", { class: "card" }, actWrap) : null);
  refresh();
  return node;
}

// ---------- product master ----------
async function loadOnboarding() {
  var user = S.me;
  try {
    var onboarding = await api("GET", "/api/onboarding");
    if (S.me !== user || S.view !== "onboarding") return;
    S.onboarding = onboarding; S.err = "";
  } catch (error) {
    if (S.me !== user || S.view !== "onboarding") return;
    S.err = "Setup progress could not be loaded: " + error.message;
  }
  render();
}

async function onboardingAction(method, path, body) {
  try { S.onboarding = await api(method, path, body); S.err = ""; }
  catch (error) { S.err = error.message; }
  render();
}

function onboardingView() {
  var data = S.onboarding;
  if (!data) return el("div", {}, el("p", {}, "Setup progress is unavailable."),
    el("button", { type: "button", onClick: loadOnboarding }, "Retry"));
  var titles = ["Welcome", "Company profile", "Products", "Team setup", "Prospect import", "Sales process", "Go live"];
  var step = Math.max(0, Math.min(6, S.onboardingStep));
  var content;
  if (step === 0) content = el("div", {},
    el("p", {}, "Workspace: " + data.workspace_name),
    el("p", {}, "Plan: " + (data.plan || "Unavailable")),
    el("p", {}, "Estimated setup target: 20 minutes. Actual time depends on your team and data."),
    el("p", {}, "Complete the required readiness items to finish setup. You can return to this page at any time."));
  else if (step === 1) content = el("div", {},
    el("p", {}, "Set your company name, industry, country, timezone and currency. Website and logo are optional."),
    el("button", { type: "button", onClick: function () { go("company"); } }, "Open company profile"));
  else if (step === 2) content = el("div", {},
    el("p", {}, "Add an active product or import the Excel product template. Categories and benefits are available in the product master."),
    el("button", { type: "button", onClick: function () { go("products"); } }, "Open product master"));
  else if (step === 3) content = el("div", {},
    el("p", {}, "Invite a team member or add a user. An invitation counts while it is active and unexpired."),
    el("button", { type: "button", onClick: function () { go("users"); } }, "Open team setup"));
  else if (step === 4) content = el("div", {},
    el("p", {}, "Import prospects into a Sales Manager's existing registry with Excel or CSV. A manager must exist first."),
    el("p", {}, "Map columns, review duplicate and invalid rows, then confirm the import."),
    el("button", { type: "button", onClick: function () { go("customers"); } }, "Open prospect registry"));
  else if (step === 5) content = el("div", {},
    el("p", {}, "Default pipeline: " + STAGES.join(" → ")),
    el("button", { type: "button", disabled: data.status === "completed", onClick: function () {
      return onboardingAction("PATCH", "/api/onboarding", { pipeline_confirmed: true });
    } }, "Confirm default pipeline"),
    S.config.territory_management_enabled ? el("button", { type: "button", onClick: function () { go("territories"); } }, "Set territories") :
      el("p", {}, "Territory management is disabled; it is not required for setup."),
    el("button", { type: "button", onClick: function () { go("targets"); } }, "Set annual target"));
  else content = el("div", {},
    el("h3", {}, "Readiness checklist"),
    el("ul", {}, data.steps.map(function (item) {
      return el("li", {}, item.label + ": " + (item.required === false ? "Not required" : item.complete ? "Complete" : "Not complete"));
    })),
    el("p", {}, "Setup score: " + data.setup_score + "/100 (equal weight per required item)."),
    data.report ? el("section", { class: "card" }, el("h3", {}, "Completion report"),
      el("p", {}, "Workspace: " + data.report.workspace_name + " | Plan: " + (data.report.plan || "Unavailable")),
      el("p", {}, "Started: " + data.report.started_at + " | Completed: " + data.report.completed_at),
      el("p", {}, "Score at completion: " + data.report.setup_score + "/100")) :
      el("button", { type: "button", class: "primary", disabled: data.status === "not_started" || data.progress_percent !== 100,
        onClick: function () { return onboardingAction("POST", "/api/onboarding/complete", {}); } }, "Complete onboarding"));
  return el("div", {}, el("h2", {}, "Tenant onboarding"),
    el("p", {}, "Status: " + data.status.replace("_", " ") + " | Progress: " + data.progress_percent + "%"),
    el("progress", { value: String(data.progress_percent), max: "100", "aria-label": "Setup progress" }),
    el("section", { class: "card" }, el("h3", {}, "Step " + (step + 1) + " of 7: " + titles[step]), content),
    el("div", { class: "row" },
      el("button", { type: "button", disabled: step === 0, onClick: function () { S.onboardingStep--; render(); } }, "Previous"),
      el("button", { type: "button", disabled: step === 6, onClick: async function () {
        try {
          if (data.status === "not_started") S.onboarding = await api("POST", "/api/onboarding/start", {});
          if (S.onboarding.status !== "completed") S.onboarding = await api("PATCH", "/api/onboarding", {});
          S.onboardingStep++; S.err = "";
        } catch (error) { S.err = error.message; }
        render();
      } }, "Next")));
}

async function loadCompany() {
  var user = S.me;
  try {
    var company = await api("GET", "/api/company");
    if (S.me !== user || S.view !== "company") return;
    S.company = company;
    S.companyLogoChange = undefined;
    S.err = "";
  } catch (error) {
    if (S.me !== user || S.view !== "company") return;
    S.err = "Company profile could not be loaded: " + error.message;
  }
  render();
}

function companyView() {
  if (!S.company) return el("p", {}, "Company profile is unavailable.");
  var company = S.company;
  function input(title, key, type) {
    return label(title, el("input", { type: type || "text", value: company[key] || "",
      onInput: function (event) { company[key] = event.target.value; } }));
  }
  var file = el("input", { type: "file", accept: "image/png,image/jpeg", onChange: function (event) {
    var selected = event.target.files[0];
    if (!selected) return;
    if (selected.size > 100 * 1024 || ["image/png", "image/jpeg"].indexOf(selected.type) < 0) {
      S.err = "Choose a PNG or JPEG under 100 KB.";
      render();
      return;
    }
    var reader = new FileReader();
    reader.onload = function () { if (S.company === company && S.view === "company") { S.companyLogoChange = reader.result; S.err = ""; render(); } };
    reader.onerror = function () { if (S.company === company && S.view === "company") { S.err = "The logo could not be read."; render(); } };
    reader.readAsDataURL(selected);
  } });
  return el("div", {},
    el("h2", {}, "Company profile"),
    el("form", { class: "card", onSubmit: async function (event) {
      event.preventDefault();
      var body = { name: company.name, website: company.website, industry: company.industry,
        country: company.country, timezone: company.timezone, currency: company.currency };
      if (S.companyLogoChange !== undefined) body.logo = S.companyLogoChange;
      try {
        S.company = await api("PATCH", "/api/company", body);
        S.companyLogoChange = undefined;
        var session = await api("GET", "/api/me");
        S.me = session.user; S.config = session.config;
        S.msg = "Company profile saved"; S.err = "";
      } catch (error) { S.err = error.message; S.msg = ""; }
      render();
    } },
      el("div", { class: "grid" }, input("Company name", "name"), input("Website (HTTPS)", "website", "url"),
        input("Industry", "industry"), input("Country", "country"),
        input("Timezone (IANA, for example Asia/Dubai)", "timezone"),
        input("Currency (ISO code, for example AED)", "currency")),
      el("p", { class: "muted" }, "Currency changes the displayed label; it does not convert amounts. Calendar and reporting periods remain in UTC."),
      company.has_logo && S.companyLogoChange === undefined ? el("img", { src: "/api/company/logo?v=" + Date.now(), alt: "Company logo", width: "120" }) : null,
      label("Company logo (PNG or JPEG, max 100 KB)", file),
      company.has_logo || S.companyLogoChange ? el("button", { type: "button", onClick: function () { S.companyLogoChange = null; render(); } }, "Remove logo") : null,
      el("button", { type: "submit", class: "primary" }, "Save profile")));
}

async function saveProduct() {
  var p = S.pform;
  var body = { code: p.code, name: p.name, category: p.category, benefits: p.benefits, unit: p.unit, price: Number(p.price), active: !!p.active };
  try {
    if (p.id) await api("PATCH", "/api/products/" + p.id, body);
    else await api("POST", "/api/products", body);
    S.products = await api("GET", "/api/products");
    S.overview = await api("GET", "/api/overview");
    S.pform = null; S.msg = "Product saved"; S.err = "";
  } catch (e) { S.err = e.message; }
  render();
}

async function uploadProductWorkbook() {
  if (!S.productImportFile) { S.err = "Choose a product workbook."; render(); return; }
  try {
    var response = await fetch("/api/products/import.xlsx", {
      method: "POST", credentials: "same-origin", body: S.productImportFile,
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "X-Requested-With": "fetch" }
    });
    var result = await response.json();
    if (!response.ok) throw new Error(result.error || "Product import failed");
    S.productImportResult = result;
    S.productImportFile = null;
    S.products = await api("GET", "/api/products");
    S.msg = "Product import finished"; S.err = "";
  } catch (error) { S.err = error.message; S.msg = ""; }
  render();
}

function productsView() {
  var admin = S.me.role === "admin";
  var productStats = Object.create(null);
  (S.overview ? S.overview.product_stats : []).forEach(function (item) { productStats[item.product_id] = item; });
  var rows = S.products.map(function (p) {
    var stats = productStats[p.id] || { leads: 0, open_value: 0 };
    var r = [p.code, p.name, p.category, money(p.price), p.unit, p.active ? "Active" : "Inactive", String(stats.leads), money(stats.open_value)];
    if (admin) r.push(el("button", { onClick: function () { S.pform = { id: p.id, code: p.code, name: p.name, category: p.category, benefits: p.benefits || "", unit: p.unit, price: p.price, active: !!p.active }; render(); } }, "Edit"));
    return r;
  });
  var cols = ["Code", "Product", "Category", "List price", "Unit", "Status", "Leads", "Open pipeline"];
  if (admin) cols.push("");
  var form = null;
  if (admin && S.pform) {
    var p = S.pform;
    var inp = function (title, key, type) {
      return label(title, el("input", { type: type || "text", value: p[key] == null ? "" : String(p[key]), step: type === "number" ? "any" : null, onInput: function (e) { p[key] = e.target.value; } }));
    };
    form = el("div", { class: "card" }, el("h3", {}, p.id ? "Edit product" : "New product"),
      el("div", { class: "grid" }, inp("Code", "code"), inp("Name", "name"), inp("Category", "category"), inp("Unit (license, day...)", "unit"), inp("List price", "price", "number")),
      label("Product benefits", el("textarea", { rows: "3", maxlength: "2000", onInput: function (e) { p.benefits = e.target.value; } }, p.benefits || "")),
      label("Active (can be chosen on new leads)", el("input", { type: "checkbox", checked: p.active, onChange: function (e) { p.active = e.target.checked; } })),
      el("div", { class: "row" }, el("button", { class: "primary", onClick: saveProduct }, "Save product"), el("button", { onClick: function () { S.pform = null; render(); } }, "Cancel")));
  }
  return el("div", {},
    el("h2", {}, "Product master"),
    el("p", {}, admin ? "Add and edit the products sales users can choose on leads." : "Only admins can change the product master."),
    admin ? el("section", { class: "card" },
      el("h3", {}, "Import products"),
      el("p", {}, "New codes are added; existing or duplicate codes are skipped. Maximum 5 MB and 5,000 rows."),
      el("a", { class: "btn", href: "/api/products/template.xlsx", download: "product-template.xlsx" }, "Download Excel template"),
      label("Product workbook", el("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        onChange: function (event) { S.productImportFile = event.target.files[0] || null; } })),
      el("button", { type: "button", onClick: uploadProductWorkbook }, "Import products"),
      S.productImportResult ? el("div", {},
        el("p", {}, S.productImportResult.created + " added; " + S.productImportResult.skipped + " skipped."),
        S.productImportResult.errors.length ? table(["Row", "Issue"], S.productImportResult.errors.map(function (error) {
          return [String(error.row), error.message];
        })) : null) : null) : null,
    admin && !S.pform ? el("p", {}, el("button", { class: "primary", onClick: function () { S.pform = { id: null, code: "", name: "", category: "", benefits: "", unit: "unit", price: 0, active: true }; render(); } }, "Add product")) : null,
    form,
    S.products.length ? table(cols, rows, [3, 6, 7]) : el("p", {}, "No products yet."));
}

// ---------- reports ----------
async function loadReport() {
  try {
    S.report = await api("GET", "/api/reports?from=" + encodeURIComponent(S.rfrom) + "&to=" + encodeURIComponent(S.rto));
    S.err = "";
  } catch (e) { S.err = e.message; }
  render();
}

function reportsView() {
  var r = S.report;
  var out = [el("h2", {}, "Reports"),
    el("div", { class: "row card" },
      label("Created from", el("input", { type: "date", value: S.rfrom, onInput: function (e) { S.rfrom = e.target.value; } })),
      label("Created to", el("input", { type: "date", value: S.rto, onInput: function (e) { S.rto = e.target.value; } })),
      el("button", { class: "primary", onClick: loadReport }, "Run report"),
      el("a", { class: "btn", href: "/api/export/leads.csv" }, "Export all leads (CSV)"))];
  if (!r) return el("div", {}, out);
  var t = r.totals;
  var metric = function (v, name) { return el("div", { class: "card metric" }, el("strong", {}, v), el("span", {}, name)); };
  var maxOwner = Math.max.apply(null, r.by_owner.map(function (x) { return x.open_value + x.won_value; }).concat([1]));
  var maxFun = Math.max.apply(null, r.funnel.map(function (x) { return x.count; }).concat([1]));
  out.push(
    el("div", { class: "grid" },
      metric(String(t.leads), "Leads in range"), metric(money(t.open_value), "Open pipeline"), metric(money(t.won_value), "Won value"),
      metric(pct(t.win_rate), "Win rate"), metric(t.avg_deal === null ? "n/a" : money(t.avg_deal), "Average deal"),
      metric(t.avg_cycle_days === null ? "n/a" : Math.round(t.avg_cycle_days) + " days", "Average sales cycle")),
    el("div", { class: "card" }, el("h3", {}, "Pipeline by owner"),
      table(["Owner", "Leads", "Open value", "Won value", "Win rate"],
        r.by_owner.map(function (x) { return [x.owner, String(x.leads), money(x.open_value), money(x.won_value), pct(x.win_rate)]; }), [1, 2, 3, 4]),
      r.by_owner.map(function (x) { return barRow(x.owner, x.open_value + x.won_value, maxOwner, money(x.open_value + x.won_value)); })),
    el("div", { class: "card" }, el("h3", {}, "Results by product"),
      r.by_product.length ? table(["Product", "Leads", "Units", "Open value", "Won value"],
        r.by_product.map(function (x) { return [x.code + " - " + x.name, String(x.leads), String(x.units), money(x.open_value), money(x.won_value)]; }), [1, 2, 3, 4]) : el("p", {}, "No product lines in this range.")),
    el("div", { class: "card" }, el("h3", {}, "Funnel"),
      r.funnel.map(function (x) { return barRow(x.stage, x.count, maxFun, x.count + " (" + money(x.value) + ")"); })),
    el("div", { class: "card" }, el("h3", {}, "Lead sources"),
      table(["Source", "Leads", "Won value"], r.by_source.map(function (x) { return [x.source, String(x.leads), money(x.won_value)]; }), [1, 2])),
    r.lost_reasons.length ? el("div", { class: "card" }, el("h3", {}, "Lost reasons"),
      table(["Reason", "Leads", "Value"], r.lost_reasons.map(function (x) { return [x.reason, String(x.leads), money(x.value)]; }), [1, 2])) : null,
    r.monthly_won.length ? el("div", { class: "card" }, el("h3", {}, "Won by month"),
      table(["Month", "Deals", "Value"], r.monthly_won.map(function (x) { return [x.month, String(x.deals), money(x.value)]; }), [1, 2])) : null);
  return el("div", {}, out);
}

// ---------- suspect and customer registry ----------
async function loadCustomerRegistryPage(page) {
  if (S.me.role === "admin" && !S.registryManagerId) {
    S.customerData = { items: [], total: 0, page: 1, pages: 0 };
    render();
    return;
  }
  var params = new URLSearchParams({
    page: String(page || 1),
    page_size: "100",
    active_only: "false",
    q: S.customerSearch
  });
  if (S.me.role === "admin") params.set("manager_id", String(S.registryManagerId));
  try {
    S.customerData = await api("GET", "/api/customer-records?" + params.toString());
    S.customerPage = S.customerData.page;
    S.err = "";
  } catch (e) { S.err = e.message; }
  render();
}

async function uploadCustomerWorkbook() {
  if (!S.registryFile) {
    S.err = "Choose an .xlsx workbook to upload.";
    render();
    return;
  }
  if (S.me.role === "admin" && !S.registryManagerId) {
    S.err = "Select a Sales Manager before importing.";
    render();
    return;
  }
  var query = S.me.role === "admin" ? "?manager_id=" + encodeURIComponent(S.registryManagerId) : "";
  try {
    var response = await fetch("/api/customer-records/import.xlsx" + query, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "X-Requested-With": "fetch"
      },
      body: S.registryFile,
      credentials: "same-origin"
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "Customer-list upload failed");
    S.registryImportResult = data;
    S.registryFile = null;
    S.customerRecords = (await api("GET", "/api/customer-records?active_only=true&page=1&page_size=100")).items;
    S.msg = "Import finished: " + data.created + " added, " + data.updated + " updated, " + data.skipped + " skipped";
    S.err = "";
    await loadCustomerRegistryPage(S.customerPage);
  } catch (e) {
    S.err = e.message;
    S.msg = "";
    render();
  }
}

async function guidedProspectImport(action) {
  var state = S.guidedImport;
  var manager = S.me.role === "admin" ? S.registryManagerId : S.me.id;
  if (!state || !state.file || !manager) { S.err = "Choose a manager and an Excel or CSV file."; render(); return; }
  var isCsv = /\.csv$/i.test(state.file.name);
  if (!isCsv && !/\.xlsx$/i.test(state.file.name)) { S.err = "Choose an .xlsx or .csv file."; render(); return; }
  var headers = { "Content-Type": isCsv ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "X-Requested-With": "fetch" };
  if (action !== "columns") headers["X-Import-Mapping"] = encodeURIComponent(JSON.stringify(state.mapping));
  if (action === "commit") headers["X-Import-Preview"] = state.fingerprint;
  state.busy = true; S.err = ""; render();
  try {
    var response = await fetch("/api/customer-records/guided-import?action=" + action + "&manager_id=" + encodeURIComponent(manager), {
      method: "POST", credentials: "same-origin", headers: headers, body: state.file
    });
    var result = await response.json();
    if (S.guidedImport !== state) return;
    if (!response.ok) throw new Error(result.error || "Prospect import failed");
    if (action === "columns") {
      state.headers = result.headers;
      state.mapping = {};
      result.fields.forEach(function (field) {
        var normalize = function (value) { return value.toLowerCase().replace(/[^a-z0-9]/g, ""); };
        state.mapping[field] = state.headers.find(function (header) { return normalize(header) === normalize(field); }) || "";
      });
    } else if (action === "preview") {
      state.preview = result.rows;
      state.fingerprint = result.fingerprint;
    } else {
      state.result = result;
      state.preview = null;
      state.fingerprint = null;
      S.msg = "Prospect import finished";
      await loadCustomerRegistryPage(1);
      try {
        S.customerRecords = (await api("GET", "/api/customer-records?active_only=true&page=1&page_size=100")).items;
      } catch (error) {
        S.err = "Prospects were imported, but the lead picker could not be refreshed: " + error.message;
      }
    }
  } catch (error) {
    if (S.guidedImport === state) { S.err = error.message; S.msg = ""; }
  }
  if (S.guidedImport === state) { state.busy = false; render(); }
}

function customerRegistryView() {
  if (S.me.role === "viewer") {
    if (!S.customerData) return el("p", {}, "Loading customer list...");
    var viewerSearch = el("input", { type: "search", value: S.customerSearch });
    return el("div", {}, el("h2", {}, "Suspects & customers"),
      el("p", {}, "Read-only workspace registry."),
      label("Search list", viewerSearch),
      el("button", { type: "button", onClick: function () { S.customerSearch = viewerSearch.value; loadCustomerRegistryPage(1); } }, "Search"),
      table(["Company", "Contact", "Email", "Phone", "Manager", "Type"], S.customerData.items.map(function (record) {
        return [record.company, record.contact, record.email, record.phone, record.manager_name, record.record_type];
      })),
      el("button", { type: "button", disabled: S.customerPage <= 1, onClick: function () { loadCustomerRegistryPage(S.customerPage - 1); } }, "Previous"),
      el("span", {}, " Page " + S.customerPage + " of " + Math.max(1, S.customerData.pages || 0) + " "),
      el("button", { type: "button", disabled: S.customerPage >= (S.customerData.pages || 0), onClick: function () { loadCustomerRegistryPage(S.customerPage + 1); } }, "Next"));
  }
  if (S.me.role !== "admin" && S.me.role !== "manager") return el("p", { class: "error" }, "Managers and admins only");
  if (!S.customerData) return el("p", {}, "Loading customer list...");
  var managers = S.me.role === "admin"
    ? S.users.filter(function (user) { return user.role === "manager" && user.active; })
    : [];
  var selectedManager = S.me.role === "admin"
    ? managers.filter(function (manager) { return manager.id === Number(S.registryManagerId); })[0]
    : S.me;
  var templateUrl = selectedManager
    ? "/api/customer-records/template.xlsx" + (S.me.role === "admin" ? "?manager_id=" + encodeURIComponent(selectedManager.id) : "")
    : null;
  var search = el("input", { type: "search", value: S.customerSearch, placeholder: "Company, contact, email, phone or city" });
  var managerPicker = S.me.role === "admin"
    ? label("Sales Manager", el("select", {
      value: S.registryManagerId == null ? "" : String(S.registryManagerId),
      onChange: function (e) {
        S.registryManagerId = e.target.value ? Number(e.target.value) : null;
        S.customerData = null;
        S.registryImportResult = null;
        S.registryFile = null;
        S.guidedImport = null;
        S.customerSearch = "";
        loadCustomerRegistryPage(1);
      }
    }, options([{ value: "", label: "Select a manager" }].concat(managers.map(function (manager) {
      return { value: String(manager.id), label: manager.name };
    })))))
    : null;
  var importButton = null;
  var uploadFile = el("input", {
    type: "file",
    accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    onChange: function (e) {
      S.registryFile = e.target.files[0] || null;
      if (importButton) importButton.disabled = !selectedManager || !S.registryFile;
    }
  });
  var rows = S.customerData.items.map(function (record) {
    return [String(record.id), record.company, record.contact || "-", record.email || "-", record.phone || "-",
      record.record_type, record.active ? "Active" : "Inactive", String(record.linked_leads)];
  });
  var pages = Math.max(1, S.customerData.pages || 1);
  var resultView = S.registryImportResult
    ? el("div", { class: "card" },
      el("h3", {}, "Import results"),
      el("p", {}, S.registryImportResult.created + " added · " + S.registryImportResult.updated + " updated · " +
        S.registryImportResult.skipped + " skipped (omitted rows were preserved)"),
      S.registryImportResult.errors.length
        ? table(["Workbook row", "Issue"], S.registryImportResult.errors.map(function (error) {
          return [String(error.row), error.message];
        }))
        : el("p", { class: "notice" }, "All non-empty rows were imported successfully.")) : null;
  var guided = S.guidedImport;
  var guidedView = el("section", { class: "card" },
    el("h3", {}, "Guided prospect import"),
    el("p", {}, "Choose an Excel or UTF-8 CSV file, map its columns, and review before adding prospects. Existing matches and invalid rows are skipped; existing records are not changed."),
    label("File (.xlsx or .csv, max 5 MB)", el("input", { type: "file", accept: ".xlsx,.csv",
      onChange: function (event) {
        var selected = event.target.files[0];
        S.guidedImport = selected ? { file: selected, headers: null, mapping: {}, preview: null, fingerprint: null, busy: false } : null;
        render();
      } })),
    guided ? el("p", {}, "Selected: " + guided.file.name) : null,
    el("button", { type: "button", disabled: !selectedManager || !guided || guided.busy, onClick: function () { return guidedProspectImport("columns"); } }, "Read columns"),
    guided && guided.headers ? el("div", {},
      el("h4", {}, "Map columns"),
      el("div", { class: "grid" }, ["company", "contact", "email", "phone", "industry", "website", "country", "region", "city", "postal_code", "notes"].map(function (field) {
        return label(field === "company" ? "Company (required)" : field.replace("_", " "),
          el("select", { value: guided.mapping[field] || "", onChange: function (event) {
            guided.mapping[field] = event.target.value; guided.preview = null; guided.fingerprint = null;
            render();
          } }, options([{ value: "", label: "Not mapped" }].concat(guided.headers.map(function (header) {
            return { value: header, label: header };
          })))));
      })),
      el("button", { type: "button", disabled: guided.busy, onClick: function () { return guidedProspectImport("preview"); } }, "Preview import")) : null,
    guided && guided.preview ? el("div", {},
      el("h4", {}, "Preview (" + guided.preview.length + " rows)"),
      el("p", {}, "Ready: " + guided.preview.filter(function (row) { return row.status === "ready"; }).length +
        " | Duplicates: " + guided.preview.filter(function (row) { return row.status === "duplicate"; }).length +
        " | Errors: " + guided.preview.filter(function (row) { return row.status === "error"; }).length +
        (guided.preview.length > 50 ? ". Showing the first 50 rows." : "")),
      table(["Row", "Company", "Contact", "Email", "Phone", "Status", "Reason"], guided.preview.slice(0, 50).map(function (row) {
        return [String(row.row), row.record.company || "", row.record.contact || "", row.record.email || "", row.record.phone || "", row.status, row.reason];
      })),
      el("button", { type: "button", class: "primary", disabled: guided.busy || !guided.preview.some(function (row) { return row.status === "ready"; }),
        onClick: function () { return guidedProspectImport("commit"); } }, "Import ready rows")) : null,
    guided && guided.result ? el("p", { class: "notice" }, guided.result.created + " added, " + guided.result.duplicates +
      " duplicates skipped, " + guided.result.errors + " invalid rows skipped.") : null);
  importButton = el("button", {
    type: "button",
    class: "primary",
    disabled: !selectedManager || !S.registryFile,
    onClick: uploadCustomerWorkbook
  }, "Import list");
  return el("div", {},
    el("h2", {}, "Suspects & customers"),
    el("p", {}, "Maintain a manager-owned list of prospective and existing customers. Managers and their direct Sales Executives can use active records when creating leads. Excel uploads merge rows by Customer ID (or match new rows by email, phone, then company/contact); records omitted from an upload are not deleted."),
    managerPicker ? el("section", { class: "card" }, managerPicker) : null,
    guidedView,
    el("section", { class: "card" },
      templateUrl
        ? el("a", { class: "btn", href: templateUrl, download: "customer-registry.xlsx" }, "Download Excel list / template")
        : null,
      label("Upload updated Excel workbook (.xlsx; max 5 MB)", uploadFile),
      importButton,
      el("p", { class: "muted" }, "Keep the downloaded column headers unchanged. Use Customer ID to edit existing rows; leave it blank for new records. Set Active to No to deactivate without deleting.")),
    resultView,
    el("div", { class: "row card" },
      label("Search list", search),
      el("button", { type: "button", onClick: function () { S.customerSearch = search.value; loadCustomerRegistryPage(1); } }, "Search")),
    table(["Customer ID", "Company", "Contact", "Email", "Phone", "Type", "Status", "Linked leads"], rows, [0, 7]),
    el("div", { class: "row pagination" },
      el("button", { disabled: S.customerPage <= 1, onClick: function () { loadCustomerRegistryPage(S.customerPage - 1); } }, "Previous"),
      el("span", {}, S.customerData.total + " records - page " + S.customerPage + " of " + pages),
      el("button", { disabled: S.customerPage >= pages, onClick: function () { loadCustomerRegistryPage(S.customerPage + 1); } }, "Next")));
}

// ---------- users ----------
function monthLabel(month) {
  return new Date(2000, month - 1, 1).toLocaleString("en-US", { month: "long" });
}

function targetFormFromSummary(summary) {
  return {
    year: summary.year,
    amount: summary.company_target || 0,
    month_weights: summary.months.map(function (month) { return month.weight; })
  };
}

async function loadTargetYear(year) {
  try {
    var parsed = Number(year);
    if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) throw new Error("Year must be from 2000 to 2100");
    S.targetSummary = await api("GET", "/api/targets/" + parsed);
    S.targetYear = parsed;
    S.targetForm = targetFormFromSummary(S.targetSummary);
    S.err = "";
  } catch (e) { S.err = e.message; }
  render();
}

async function saveTarget() {
  var form = S.targetForm;
  try {
    if (!S.targetSummary || Number(form.year) !== S.targetSummary.year) {
      throw new Error("Load the selected year before saving its target.");
    }
    var body = { amount: Number(form.amount) };
    var weightsChanged = form.month_weights.some(function (weight, index) {
      return Math.abs(Number(weight) - S.targetSummary.months[index].weight) > 0.0001;
    });
    if (weightsChanged) body.month_weights = form.month_weights.map(Number);
    S.targetSummary = await api("PUT", "/api/targets/" + Number(form.year), body);
    S.targetYear = Number(form.year);
    S.targetForm = targetFormFromSummary(S.targetSummary);
    S.msg = "Annual target saved and distributed";
    S.err = "";
  } catch (e) { S.err = e.message; S.msg = ""; }
  render();
}

function targetsView() {
  if (S.me.role !== "admin") return el("p", { class: "error" }, "Admins only");
  if (!S.targetForm) S.targetForm = targetFormFromSummary(S.targetSummary);
  var form = S.targetForm;
  var monthInputs = form.month_weights.map(function (weight, index) {
    return label(monthLabel(index + 1), el("input", {
      type: "number", min: "0", step: "any", value: String(weight),
      onInput: function (e) { form.month_weights[index] = e.target.value; }
    }));
  });
  var allocation = S.targetSummary && S.targetSummary.allocations;
  var showForecast = S.targetSummary && forecastingEnabled() && S.targetSummary.totals.weighted_forecast !== null;
  var performanceColumns = ["Month", "Weight", "Allocated target", "Won revenue"].concat(showForecast ? ["Weighted forecast"] : [], ["Attainment"]);
  return el("div", {},
    el("h2", {}, "Annual sales targets"),
    el("p", {}, "Set a company revenue target for a calendar year. Monthly weights start from the previous three years of closed-won revenue (or equal months when no history exists). You can edit the weights; territory, manager-team, and Sales Executive allocation weights are managed under Territories and Users."),
    el("section", { class: "card" },
      el("div", { class: "row" },
        label("Calendar year", el("input", {
          type: "number", min: "2000", max: "2100", step: "1", value: String(form.year),
          onInput: function (e) { form.year = e.target.value; }
        })),
        el("button", { type: "button", onClick: function () { loadTargetYear(form.year); } }, "Load year"),
        label("Annual revenue target", el("input", {
          type: "number", min: "0", step: "any", value: String(form.amount),
          onInput: function (e) { form.amount = e.target.value; }
        }))),
      el("h3", {}, "Monthly distribution weights"),
      el("div", { class: "grid month-weight-grid" }, monthInputs),
      el("p", { class: "muted" }, "Weights are normalized automatically when saved. A month may be set to zero; at least one month must be greater than zero."),
      el("button", { type: "button", class: "primary", onClick: saveTarget }, "Save annual target")),
    S.targetSummary ? el("section", { class: "card" },
      el("h3", {}, "Target performance - " + S.targetSummary.year),
      el("div", { class: "grid" },
        el("div", { class: "metric" }, el("strong", {}, money(S.targetSummary.company_target)), el("span", {}, "Company target")),
        el("div", { class: "metric" }, el("strong", {}, money(S.targetSummary.totals.actual)), el("span", {}, "Won revenue")),
        showForecast ? el("div", { class: "metric" }, el("strong", {}, money(S.targetSummary.totals.weighted_forecast)), el("span", {}, "Weighted forecast")) : null),
      table(performanceColumns,
        S.targetSummary.months.map(function (month) {
          return [monthLabel(month.month), month.weight.toFixed(1) + "%", money(month.target), money(month.actual)]
            .concat(showForecast ? [money(month.weighted_forecast)] : [], [month.attainment === null ? "n/a" : Math.round(month.attainment) + "%"]);
        }), [1, 2, 3, 4, 5])) : null,
    allocation ? el("section", { class: "card" },
      el("h3", {}, "Target allocation by territory"),
      allocation.territories.length ? table(["Territory / pool", "Relative weight", "Annual target"],
        allocation.territories.map(function (item) { return [item.territory_name, String(item.weight), money(item.annual_target)]; }), [1, 2]) :
        el("p", {}, S.config.territory_management_enabled
          ? "No active Sales Executives are available to receive target allocations."
          : "Territory management is disabled; the company target is allocated directly to active Sales Executives."),
      allocation.teams.length ? table(["Territory", "Manager team", "Relative weight", "Annual target"],
        allocation.teams.map(function (item) {
          return [item.territory_name, item.team_name, String(item.weight), money(item.annual_target)];
        }), [2, 3]) : null,
      el("h3", {}, "Target allocation by user"),
      table(["User", "Role", "Territory", "Relative weight", "Annual target"],
        allocation.users.map(function (item) {
          return [item.name, roleName(item.role), item.territory_name || "Unassigned", String(item.allocation_weight), money(item.annual_target)];
        }), [3, 4])) : null);
}

async function saveTerritory() {
  var territory = S.territoryForm;
  var body = {
    name: territory.name,
    country: territory.country,
    region: territory.region,
    city: territory.city,
    postal_code: territory.postal_code,
    active: !!territory.active,
    allocation_weight: Number(territory.allocation_weight)
  };
  try {
    if (territory.id) await api("PATCH", "/api/territories/" + territory.id, body);
    else await api("POST", "/api/territories", body);
    S.territories = await api("GET", "/api/territories");
    S.users = await api("GET", "/api/users");
    S.targetSummary = await api("GET", "/api/targets/" + S.targetYear);
    S.territoryForm = null;
    S.msg = "Territory saved; matching leads were refreshed";
    S.err = "";
  } catch (e) { S.err = e.message; S.msg = ""; }
  render();
}

function territoriesView() {
  if (S.me.role !== "admin" || !S.config.territory_management_enabled) {
    return el("p", { class: "error" }, "Territory management is not available.");
  }
  var form = null;
  if (S.territoryForm) {
    var t = S.territoryForm;
    var inp = function (title, key) {
      return label(title, el("input", {
        type: "text", value: t[key] || "",
        onInput: function (e) { t[key] = e.target.value; }
      }));
    };
    form = el("section", { class: "card" },
      el("h3", {}, t.id ? "Edit territory" : "New territory"),
      el("div", { class: "grid" },
        inp("Name", "name"), inp("Country", "country"), inp("State / region", "region"),
        inp("City", "city"), inp("Postal code", "postal_code"),
        label("Target allocation weight", el("input", {
          type: "number", min: "0.01", max: "1000", step: "any", value: String(t.allocation_weight || 1),
          onInput: function (e) { t.allocation_weight = e.target.value; }
        }))),
      label("Active", el("input", { type: "checkbox", checked: t.active, onChange: function (e) { t.active = e.target.checked; } })),
      el("div", { class: "row" },
        el("button", { type: "button", class: "primary", onClick: saveTerritory }, "Save territory"),
        el("button", { type: "button", onClick: function () { S.territoryForm = null; render(); } }, "Cancel")));
  }
  var rows = S.territories.map(function (territory) {
    var geo = [territory.country, territory.region, territory.city, territory.postal_code].filter(Boolean).join(" / ");
    return [territory.name, geo, String(territory.member_count), String(territory.allocation_weight),
      territory.active ? "Active" : "Inactive",
      el("button", { type: "button", onClick: function () {
        S.territoryForm = {
          id: territory.id, name: territory.name, country: territory.country, region: territory.region,
          city: territory.city, postal_code: territory.postal_code, active: !!territory.active,
          allocation_weight: territory.allocation_weight
        };
        render();
      } }, "Edit")];
  });
  return el("div", {},
    el("h2", {}, "Territory management"),
    el("p", {}, "Geographic rules match exact country, region, city, and postal-code values (case-insensitive). The most specific unique match wins. Equally specific overlaps produce no automatic owner suggestion and require an admin to resolve."),
    !S.territoryForm ? el("p", {}, el("button", { type: "button", class: "primary", onClick: function () {
      S.territoryForm = { id: null, name: "", country: "", region: "", city: "", postal_code: "", active: true, allocation_weight: 1 };
      render();
    } }, "Add territory")) : null,
    form,
    table(["Territory", "Geographic match", "Members", "Target weight", "Status", ""], rows, [2, 3]));
}

async function saveUser() {
  var u = S.uform;
  var body = {
    name: u.name, email: u.email, role: u.role, active: !!u.active,
    manager_id: u.role === "sales" && u.manager_id ? Number(u.manager_id) : null,
    target_weight: Number(u.target_weight || 1),
    team_target_weight: Number(u.team_target_weight || 1)
  };
  if (S.config.territory_management_enabled) {
    body.territory_id = u.role === "sales" && u.territory_id ? Number(u.territory_id) : null;
  }
  if (u.password) body.password = u.password;
  try {
    if (u.id) await api("PATCH", "/api/users/" + u.id, body);
    else await api("POST", "/api/users", body);
    S.users = await api("GET", "/api/users");
    S.territories = S.config.territory_management_enabled ? await api("GET", "/api/territories") : [];
    S.overview = await api("GET", "/api/overview");
    S.targetSummary = await api("GET", "/api/targets/" + S.targetYear);
    S.uform = null; S.msg = "User saved"; S.err = "";
  } catch (e) { S.err = e.message; }
  render();
}

function usersView() {
  var ownerCounts = Object.create(null);
  (S.overview ? S.overview.owner_counts : []).forEach(function (item) { ownerCounts[item.owner_id] = item.count; });
  var rows = S.users.map(function (u) {
    var n = ownerCounts[u.id] || 0;
    return [u.name, u.email, roleName(u.role), u.manager_name || "-", u.territory_name || "-",
      u.role === "sales" ? String(u.target_weight || 1) : "-",
      u.role === "manager" ? String(u.team_target_weight || 1) : "-",
      u.active ? "Active" : "Inactive", String(n),
      el("button", { onClick: function () {
        S.uform = { id: u.id, name: u.name, email: u.email, role: u.role, manager_id: u.manager_id, territory_id: u.territory_id, target_weight: u.target_weight || 1, team_target_weight: u.team_target_weight || 1, active: !!u.active, password: "" };
        render();
      } }, "Edit")];
  });
  var form = null;
  var inviteForm = null;
  if (S.inviteForm) {
    var invitation = S.inviteForm;
    inviteForm = el("form", { class: "card", onSubmit: async function (event) {
      event.preventDefault();
      var user = S.me;
      try {
        var result = await api("POST", "/api/invitations", {
          name: invitation.name, email: invitation.email, role: invitation.role,
          manager_id: invitation.role === "sales" && invitation.manager_id ? Number(invitation.manager_id) : null
        });
        if (S.me !== user || S.view !== "users" || S.inviteForm !== invitation) return;
        S.invitationResult = result;
        S.inviteForm = null; S.err = ""; S.msg = "";
      } catch (error) {
        if (S.me !== user || S.view !== "users" || S.inviteForm !== invitation) return;
        S.err = error.message;
      }
      render();
    } },
      el("h3", {}, "Invite a user"),
      el("div", { class: "grid" },
        label("Name", el("input", { required: true, value: invitation.name, onInput: function (event) { invitation.name = event.target.value; } })),
        label("Email", el("input", { type: "email", required: true, value: invitation.email, onInput: function (event) { invitation.email = event.target.value; } })),
        label("Role", el("select", { value: invitation.role, onChange: function (event) { invitation.role = event.target.value; render(); } }, options([
          { value: "sales", label: "Sales Executive" }, { value: "manager", label: "Sales Manager" },
          { value: "viewer", label: "Read Only" }, { value: "admin", label: "Admin" }
        ]))),
        invitation.role === "sales" ? label("Manager", el("select", { value: invitation.manager_id || "",
          onChange: function (event) { invitation.manager_id = event.target.value; } }, options(
          [{ value: "", label: "No manager" }].concat(S.users.filter(function (user) {
            return user.role === "manager" && user.active;
          }).map(function (manager) { return { value: String(manager.id), label: manager.name }; }))))) : null),
      el("button", { type: "submit", class: "primary" }, "Create invitation"),
      el("button", { type: "button", onClick: function () { S.inviteForm = null; render(); } }, "Cancel"));
  }
  if (S.uform) {
    var u = S.uform;
    var inp = function (title, key, type) {
      return label(title, el("input", { type: type || "text", value: u[key] == null ? "" : String(u[key]), autocomplete: "off", onInput: function (e) { u[key] = e.target.value; } }));
    };
    var managerOptions = [{ value: "", label: "No manager" }].concat(S.users
      .filter(function (candidate) { return candidate.active && candidate.role === "manager"; })
      .map(function (manager) { return { value: String(manager.id), label: manager.name }; }));
    var territoryOptions = [{ value: "", label: "Unassigned" }].concat(S.territories
      .filter(function (territory) { return territory.active; })
      .map(function (territory) { return { value: String(territory.id), label: territory.name }; }));
    form = el("div", { class: "card" }, el("h3", {}, u.id ? "Edit user" : "New user"),
      el("div", { class: "grid" }, inp("Name", "name"), inp("Email", "email", "email"),
        label("Role", el("select", { value: u.role, onChange: function (e) { u.role = e.target.value; render(); } }, options([
          { value: "sales", label: "Sales Executive" },
          { value: "manager", label: "Sales Manager" },
          { value: "admin", label: "Admin" },
          { value: "viewer", label: "Read Only" }
        ]))),
        u.role === "sales" ? label("Manager", el("select", {
          value: u.manager_id == null ? "" : String(u.manager_id),
          onChange: function (e) { u.manager_id = e.target.value || null; }
        }, options(managerOptions))) : null,
        u.role === "sales" ? label("Target allocation weight", el("input", {
          type: "number", min: "0.01", max: "1000", step: "any", value: String(u.target_weight || 1),
          onInput: function (e) { u.target_weight = e.target.value; }
        })) : null,
        u.role === "manager" ? label("Team target weight", el("input", {
          type: "number", min: "0.01", max: "1000", step: "any", value: String(u.team_target_weight || 1),
          onInput: function (e) { u.team_target_weight = e.target.value; }
        })) : null,
        S.config.territory_management_enabled && u.role === "sales" ? label("Territory", el("select", {
          value: u.territory_id == null ? "" : String(u.territory_id),
          onChange: function (e) { u.territory_id = e.target.value || null; }
        }, options(territoryOptions))) : null,
        inp(u.id ? "New password (leave empty to keep)" : "Password (10+ characters)", "password", "password")),
      label("Active", el("input", { type: "checkbox", checked: u.active, onChange: function (e) { u.active = e.target.checked; } })),
      el("div", { class: "row" }, el("button", { class: "primary", onClick: saveUser }, "Save user"), el("button", { onClick: function () { S.uform = null; render(); } }, "Cancel")));
  }
  return el("div", {}, el("h2", {}, "Users"),
    !S.inviteForm ? el("p", {}, el("button", { type: "button", class: "primary", onClick: function () {
      S.invitationResult = null; S.inviteForm = { name: "", email: "", role: "sales", manager_id: "" }; render();
    } }, "Invite user")) : null,
    inviteForm,
    S.invitationResult ? el("section", { class: "card notice" },
      el("h3", {}, "Invitation created"),
      el("p", {}, S.invitationResult.email_delivery === "sent" ? "Invitation email accepted for delivery." :
        S.invitationResult.email_delivery === "failed" ? "Email delivery failed. Share the link securely instead." :
          "Email is not configured. Share the link securely."),
      label("One-time invitation link (expires " + S.invitationResult.expires_at + ")", el("input", { value: S.invitationResult.link, readonly: true })),
      el("p", {}, "This link will not be shown again after leaving this screen."),
      el("button", { type: "button", onClick: function () { S.invitationResult = null; render(); } }, "Dismiss")) : null,
    !S.uform ? el("p", {}, el("button", { class: "primary", onClick: function () {
      S.uform = { id: null, name: "", email: "", role: "sales", manager_id: null, territory_id: null, target_weight: 1, team_target_weight: 1, active: true, password: "" };
      render();
    } }, "Add user")) : null,
    form,
    table(["Name", "Email", "Role", "Manager", "Territory", "Rep weight", "Team weight", "Status", "Leads", ""], rows, [5, 6, 8]),
    el("p", {}, "Weights are relative. With territories enabled, the target is distributed company → territory → manager team → Sales Executive. With territories disabled, it is allocated directly to active Sales Executives by rep weight. Reassign a manager's users before deactivating or changing that manager's role."));
}

function teamView() {
  var rows = S.teamUsers.map(function (u) {
    return [u.name, u.email, roleName(u.role), u.manager_name || "-", u.active ? "Active" : "Inactive", String(u.lead_count)];
  });
  return el("div", {}, el("h2", {}, "My team"),
    el("p", {}, "You can view and assign leads within this team. User accounts and roles are administered by an admin."),
    table(["Name", "Email", "Role", "Manager", "Status", "Leads"], rows, [5]));
}

// ---------- account ----------
function accountView() {
  var cur = el("input", { type: "password", autocomplete: "current-password" });
  var nxt = el("input", { type: "password", autocomplete: "new-password" });
  return el("div", {}, el("h2", {}, "My account"),
    el("div", { class: "card" },
      el("p", {}, S.me.name + " - " + S.me.email),
      label("Current password", cur), label("New password (10+ characters)", nxt),
      el("button", {
        class: "primary",
        onClick: async function () {
          try { await api("POST", "/api/password", { current: cur.value, next: nxt.value }); S.msg = "Password changed"; S.err = ""; }
          catch (e) { S.err = e.message; S.msg = ""; }
          render();
        }
      }, "Change password")));
}

boot();
