"use strict";

const crypto = require("node:crypto");

function createReminderService(db, options) {
  const stages = options.openStages.map(function () { return "?"; }).join(",");
  const leadsQuery = db.prepare(
    "SELECT l.id, l.created_at, l.updated_at, l.next_followup, l.followup_defer_reason, l.expected_close_date, " +
    "(SELECT MAX(a.created_at) FROM activities a WHERE a.lead_id = l.id AND a.type IN ('call','email','meeting')) AS last_contact, " +
    "(SELECT MAX(a.created_at) FROM activities a WHERE a.lead_id = l.id AND a.type <> 'assistant_draft' AND NOT (a.type = 'task' AND a.note LIKE 'My Day %')) AS last_activity " +
    "FROM leads l WHERE l.tenant_id = ? AND l.owner_id = ? AND l.stage IN (" + stages + ")"
  );
  const proposalsQuery = db.prepare(
    "SELECT e.id, e.lead_id FROM my_day_events e JOIN leads l ON l.id = e.lead_id " +
    "WHERE l.tenant_id = ? AND l.owner_id = ? AND e.assigned_to = ? AND l.stage IN (" + stages + ") " +
    "AND e.kind = 'proposal' AND e.completed_at IS NULL AND e.cancelled_at IS NULL AND e.due_at <= ?"
  );
  const insert = db.prepare(
    "INSERT OR IGNORE INTO reminder_notifications (tenant_id, user_id, lead_id, kind, occurrence, created_at, email_status, email_next_attempt" +
    (options.actionReminders ? ", collaboration_message_id" : "") + ") VALUES (?, ?, ?, ?, ?, ?, ?, ?" + (options.actionReminders ? ", ?" : "") + ")"
  );
  const reactivate = db.prepare("UPDATE reminder_notifications SET resolved_at = NULL, read_at = NULL WHERE user_id = ? AND kind = ? AND occurrence = ? AND resolved_at IS NOT NULL");
  const resolve = db.prepare("UPDATE reminder_notifications SET resolved_at = ?, email_status = CASE WHEN email_status = 'pending' THEN 'off' ELSE email_status END WHERE id = ?");
  const existing = db.prepare("SELECT id, kind, occurrence FROM reminder_notifications WHERE user_id = ? AND resolved_at IS NULL");

  function syncUser(user) {
    const timestamp = new Date().toISOString();
    const today = timestamp.slice(0, 10);
    const end = new Date(Date.parse(today + "T00:00:00Z") + 6 * 86400000).toISOString().slice(0, 10);
    const preference = db.prepare("SELECT email_enabled FROM notification_preferences WHERE user_id = ?").get(user.id);
    const emailStatus = preference && preference.email_enabled ? "pending" : "off";
    const alerts = [];
    function add(leadId, kind, source, inAppOnly, messageId) {
      alerts.push({ leadId: leadId, kind: kind, occurrence: leadId + ":" + source, inAppOnly: inAppOnly, messageId: messageId });
    }
    function olderThanWeek(value) {
      const time = Date.parse(value);
      if (!Number.isFinite(time)) throw new Error("Invalid lead activity timestamp while generating reminders");
      return Date.parse(timestamp) - time >= 7 * 86400000;
    }
    leadsQuery.all(user.tenant_id, user.id, ...options.openStages).forEach(function (lead) {
      const contact = lead.last_contact || lead.created_at;
      if (olderThanWeek(contact)) add(lead.id, "not_contacted", contact);
      const activity = lead.last_activity && lead.last_activity > lead.updated_at ? lead.last_activity : lead.updated_at;
      if (olderThanWeek(activity)) add(lead.id, "inactive", activity);
      if (lead.next_followup && lead.next_followup < today) add(lead.id, "missed_followup", lead.next_followup);
      if (lead.next_followup === today) add(lead.id, "due_followup", lead.next_followup);
      if (!lead.next_followup) add(lead.id, lead.followup_defer_reason.trim() ? "deferred_followup" : "missing_next_action", "undated");
      if (lead.expected_close_date && lead.expected_close_date >= today && lead.expected_close_date <= end) {
        add(lead.id, "closing", lead.expected_close_date);
      }
    });
    proposalsQuery.all(user.tenant_id, user.id, user.id, ...options.openStages, today).forEach(function (event) {
      add(event.lead_id, "proposal", String(event.id));
    });
    db.prepare(
      "SELECT e.id,e.lead_id,e.kind FROM my_day_events e JOIN leads l ON l.id=e.lead_id " +
      "WHERE l.tenant_id=? AND l.owner_id=? AND e.assigned_to=? AND l.stage IN (" + stages + ") " +
      "AND e.kind IN ('meeting','demo','assignment') AND e.completed_at IS NULL AND e.cancelled_at IS NULL"
    ).all(user.tenant_id, user.id, user.id, ...options.openStages).forEach(function (event) {
      add(event.lead_id, event.kind === "assignment" ? "lead_assigned" : "meeting_created", String(event.id));
    });
    if (user.role === "manager") {
      db.prepare(
        "SELECT l.id, l.expected_close_date, COALESCE((SELECT SUM(qty * unit_price) FROM lead_lines WHERE lead_id = l.id), 0) AS value " +
        "FROM leads l JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id " +
        "WHERE l.tenant_id = ? AND u.manager_id = ? AND u.role = 'sales' AND l.stage IN (" + stages + ") " +
        "ORDER BY value DESC, l.id LIMIT 5"
      ).all(user.tenant_id, user.id, ...options.openStages).forEach(function (lead) {
        if (lead.value > 0 && lead.expected_close_date && lead.expected_close_date >= today && lead.expected_close_date <= end) {
          add(lead.id, "manager_closing", lead.expected_close_date, true);
        }
      });
    }
    if (options.actionReminders) {
      options.actionReminders(user, timestamp).forEach(function (action) {
        add(action.lead_id, "collaboration_action", action.message_id + ":" + action.reminder_at, true, action.message_id);
      });
    }
    db.transaction(function () {
      const active = new Set(alerts.map(function (alert) { return alert.kind + "|" + alert.occurrence; }));
      existing.all(user.id).forEach(function (row) {
        if (!active.has(row.kind + "|" + row.occurrence)) resolve.run(timestamp, row.id);
      });
      alerts.forEach(function (alert) {
        const status = alert.inAppOnly ? "off" : emailStatus;
        const values = [user.tenant_id, user.id, alert.leadId, alert.kind, alert.occurrence, timestamp, status,
          status === "pending" ? timestamp : null];
        if (options.actionReminders) values.push(alert.messageId || null);
        insert.run(...values);
        reactivate.run(user.id, alert.kind, alert.occurrence);
      });
    })();
  }

  const claim = db.transaction(function () {
    const timestamp = new Date().toISOString();
    db.prepare("UPDATE reminder_notifications SET email_status = 'failed', email_lease_until = NULL, email_lease_token = NULL " +
      "WHERE email_status = 'sending' AND email_lease_until < ? AND email_attempts >= 5").run(timestamp);
    const candidate = db.prepare(
      "SELECT n.id, u.email FROM reminder_notifications n JOIN users u ON u.id = n.user_id AND u.tenant_id = n.tenant_id " +
      "JOIN tenants t ON t.id = n.tenant_id JOIN leads l ON l.id = n.lead_id AND l.tenant_id = n.tenant_id AND l.owner_id = u.id " +
      "JOIN notification_preferences p ON p.user_id = u.id AND p.email_enabled = 1 " +
      "WHERE n.resolved_at IS NULL AND n.dismissed_at IS NULL AND u.active = 1 AND u.must_change_password = 0 AND t.status = 'active' AND l.stage IN (" + stages + ") AND n.email_attempts < 5 " +
      "AND ((n.email_status = 'pending' AND n.email_next_attempt <= ?) OR (n.email_status = 'sending' AND n.email_lease_until < ?)) " +
      "ORDER BY n.id LIMIT 1"
    ).get(...options.openStages, timestamp, timestamp);
    if (!candidate) return null;
    const token = crypto.randomBytes(16).toString("hex");
    const lease = new Date(Date.parse(timestamp) + 120000).toISOString();
    db.prepare("UPDATE reminder_notifications SET email_status = 'sending', email_attempts = email_attempts + 1, email_lease_until = ?, email_lease_token = ? WHERE id = ?")
      .run(lease, token, candidate.id);
    return { id: candidate.id, email: candidate.email, token: token };
  });

  async function deliverPending() {
    if (!options.transport) return;
    for (let count = 0; count < 50; count++) {
      const item = claim();
      if (!item) break;
      try {
        const result = await options.transport.sendMail({
          from: options.from, to: item.email, subject: "LeadOx reminder",
          text: "You have a reminder in LeadOx. Sign in to your workspace to review it."
        });
        if (!result.accepted || result.accepted.length === 0) throw new Error("SMTP recipient was not accepted");
        db.prepare("UPDATE reminder_notifications SET email_status = 'sent', email_lease_until = NULL, email_lease_token = NULL " +
          "WHERE id = ? AND email_status = 'sending' AND email_lease_token = ?").run(item.id, item.token);
      } catch (error) {
        const next = new Date(Date.now() + 5 * 60000).toISOString();
        db.prepare("UPDATE reminder_notifications SET email_status = CASE WHEN email_attempts >= 5 THEN 'failed' ELSE 'pending' END, " +
          "email_next_attempt = ?, email_lease_until = NULL, email_lease_token = NULL WHERE id = ? AND email_status = 'sending' AND email_lease_token = ?")
          .run(next, item.id, item.token);
        console.error("[reminders] Email delivery failed for notification #" + item.id);
      }
    }
  }

  return { syncUser: syncUser, deliverPending: deliverPending };
}

module.exports = { createReminderService: createReminderService };
