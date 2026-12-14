"use strict";

const METRICS = ["calls", "meetings", "followups", "tasks", "pipeline"];
const PERIODS = ["day", "week", "month"];
const DEFAULTS = {
  day: { calls: 10, meetings: 2, followups: 5, tasks: 5, pipeline: 5 },
  week: { calls: 50, meetings: 10, followups: 25, tasks: 25, pipeline: 25 },
  month: { calls: 220, meetings: 44, followups: 110, tasks: 110, pipeline: 110 }
};

function createCoachingService(db, userScope) {
  function targets(userIds, user, teamSql, teamParams) {
    const result = new Map(userIds.map(function (id) {
      return [id, Object.fromEntries(PERIODS.map(function (period) { return [period, Object.assign({}, DEFAULTS[period])]; }))];
    }));
    if (!userIds.length) return result;
    db.prepare("SELECT user_id, period, metric, target FROM coaching_goals WHERE user_id = ? OR user_id IN " +
      "(SELECT id FROM users WHERE " + teamSql + ")").all(user.id, ...teamParams).forEach(function (row) {
      result.get(row.user_id)[row.period][row.metric] = row.target;
    });
    return result;
  }

  function report(user, date) {
    const now = date || new Date();
    const today = now.toISOString().slice(0, 10);
    const day = new Date(today + "T00:00:00.000Z");
    const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    const month = today.slice(0, 7) + "-01";
    const starts = { day: today, week: monday, month: month };
    const from = monday < month ? monday : month;
    const to = new Date(day.getTime() + 86400000).toISOString();
    let teamSql, teamParams;
    if (user.role === "admin") { teamSql = "tenant_id = ? AND role = 'sales' AND active = 1"; teamParams = [user.tenant_id]; }
    else if (user.role === "manager") { teamSql = "tenant_id = ? AND role = 'sales' AND active = 1 AND manager_id = ?"; teamParams = [user.tenant_id, user.id]; }
    else if (user.manager_id) { teamSql = "tenant_id = ? AND role = 'sales' AND active = 1 AND manager_id = ?"; teamParams = [user.tenant_id, user.manager_id]; }
    else { teamSql = "tenant_id = ? AND role = 'sales' AND active = 1 AND id = ?"; teamParams = [user.tenant_id, user.id]; }
    const team = db.prepare("SELECT id, name FROM users WHERE " + teamSql + " ORDER BY name, id").all(...teamParams);
    const ids = Array.from(new Set([user.id].concat(team.map(function (member) { return member.id; }))));
    const goalMap = targets(ids, user, teamSql, teamParams);
    const counts = new Map(ids.map(function (id) {
      return [id, Object.fromEntries(PERIODS.map(function (period) {
        return [period, Object.fromEntries(METRICS.map(function (metric) { return [metric, 0]; }))];
      }))];
    }));
    const scope = userScope(user, "l");
    const teamCondition = " OR (l.owner_id = actor.id AND actor.id IN (SELECT id FROM users WHERE " + teamSql + "))";
    const visibility = "((actor.id = ? AND " + scope.sql + ")" + teamCondition + ")";
    const params = [user.tenant_id, from, to, user.id].concat(scope.params, teamParams);
    function accumulate(rows) {
      rows.forEach(function (row) {
        const values = counts.get(row.user_id);
        if (!values) return;
        PERIODS.forEach(function (period) {
          if (row.day >= starts[period] && row.day <= today) {
            METRICS.forEach(function (metric) { values[period][metric] += row[metric] || 0; });
          }
        });
      });
    }
    accumulate(db.prepare(
      "SELECT actor.id AS user_id, substr(a.created_at,1,10) AS day, " +
      "SUM(CASE WHEN a.type = 'call' THEN 1 ELSE 0 END) AS calls, " +
      "SUM(CASE WHEN a.type = 'meeting' THEN 1 ELSE 0 END) AS meetings, " +
      "SUM(CASE WHEN a.type = 'task' AND a.note LIKE 'My Day % completed' AND a.note <> 'My Day followup completed' THEN 1 ELSE 0 END) AS tasks, " +
      "SUM(CASE WHEN a.type = 'lead_update' OR (a.type = 'note' AND a.note = 'Lead created') THEN 1 ELSE 0 END) AS pipeline " +
      "FROM activities a JOIN leads l ON l.id = a.lead_id JOIN users actor ON actor.id = a.user_id AND actor.tenant_id = l.tenant_id " +
      "WHERE l.tenant_id = ? AND a.created_at >= ? AND a.created_at < ? AND " + visibility + " GROUP BY actor.id, substr(a.created_at,1,10)"
    ).all(...params));
    accumulate(db.prepare(
      "SELECT actor.id AS user_id, substr(fc.completed_at,1,10) AS day, COUNT(*) AS followups " +
      "FROM followup_completions fc JOIN leads l ON l.id = fc.lead_id JOIN users actor ON actor.id = fc.completed_by AND actor.tenant_id = l.tenant_id " +
      "WHERE l.tenant_id = ? AND fc.completed_at >= ? AND fc.completed_at < ? AND " + visibility + " GROUP BY actor.id, substr(fc.completed_at,1,10)"
    ).all(...params));
    function score(id) {
      const current = counts.get(id).day, goals = goalMap.get(id).day;
      return Math.round(METRICS.reduce(function (sum, key) { return sum + 20 * Math.min(current[key] / goals[key], 1); }, 0));
    }
    const ranking = team.map(function (member) { return { id: member.id, name: member.name, score: score(member.id) }; })
      .sort(function (a, b) { return b.score - a.score || a.name.localeCompare(b.name) || a.id - b.id; });
    ranking.forEach(function (member, index) { member.rank = index && member.score === ranking[index - 1].score ? ranking[index - 1].rank : index + 1; });
    const periods = {};
    PERIODS.forEach(function (period) {
      periods[period] = { from: starts[period], to: today, counts: counts.get(user.id)[period], targets: goalMap.get(user.id)[period] };
    });
    return { timezone: "UTC", score: score(user.id), periods: periods, ranking: ranking };
  }

  function saveGoals(user, goals) {
    db.transaction(function () {
      const upsert = db.prepare("INSERT INTO coaching_goals (user_id, period, metric, target) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user_id, period, metric) DO UPDATE SET target = excluded.target");
      PERIODS.forEach(function (period) { METRICS.forEach(function (metric) { upsert.run(user.id, period, metric, goals[period][metric]); }); });
    })();
  }
  return { report: report, saveGoals: saveGoals };
}

module.exports = { createCoachingService, METRICS, PERIODS };
