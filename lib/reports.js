import { get } from './db.js';
import { dateKey, round, timeKey, atDateTime, addDays } from './util.js';
import { effectiveStatus, itemPassed, isAnswered } from './domain.js';

function inRange(iso, from, to) {
  const t = new Date(iso).getTime();
  return t >= from.getTime() && t <= to.getTime();
}

/** Задания в диапазоне по дате задания (a.date — локальная дата запуска). */
export function filterAssignments({ from, to, pointId, userId, shift, templateId, status }) {
  const db = get();
  const fromKey = dateKey(from);
  const toKey = dateKey(to);
  return db.assignments.filter((a) => {
    if (a.date < fromKey || a.date > toKey) return false;
    if (pointId && a.pointId !== pointId) return false;
    if (userId && a.userId !== userId) return false;
    if (shift && a.shift !== shift) return false;
    if (templateId && a.templateId !== templateId) return false;
    if (status && effectiveStatus(a) !== status) return false;
    return true;
  });
}

function dict() {
  const db = get();
  return {
    points: new Map(db.points.map((p) => [p.id, p])),
    users: new Map(db.users.map((u) => [u.id, u])),
    templates: new Map(db.templates.map((t) => [t.id, t])),
  };
}

/** Отчёт 1. Дисциплина. */
export function disciplineReport(range) {
  const d = dict();
  const list = filterAssignments(range).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const rows = list.map((a) => {
    const st = effectiveStatus(a);
    const submitted = a.submittedAt ? new Date(a.submittedAt) : null;
    const deadline = new Date(a.deadlineAt);
    const lateMin = submitted ? Math.round((submitted.getTime() - deadline.getTime()) / 60000) : null;
    return {
      id: a.id,
      date: a.date,
      pointId: a.pointId,
      pointName: d.points.get(a.pointId)?.name || '—',
      userId: a.userId,
      userName: d.users.get(a.userId)?.name || '—',
      templateId: a.templateId,
      templateName: a.templateName,
      shift: a.shift,
      deadline: timeKey(deadline),
      status: st,
      submittedAt: submitted ? submitted.toISOString() : null,
      submittedTime: submitted ? timeKey(submitted) : '',
      lateMin,
    };
  });

  const total = rows.length;
  const done = rows.filter((r) => r.status === 'done').length;
  const expired = rows.filter((r) => r.status === 'expired').length;
  const pending = rows.filter((r) => r.status === 'pending').length;

  const group = (keyFn, labelFn) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!m.has(k)) m.set(k, { key: k, label: labelFn(r), total: 0, done: 0, expired: 0, pending: 0 });
      const g = m.get(k);
      g.total += 1;
      g[r.status] += 1;
    }
    return [...m.values()].map((g) => ({ ...g, percent: g.total ? round((g.done / g.total) * 100, 1) : 0 }));
  };

  return {
    kind: 'discipline',
    rows,
    summary: {
      total,
      done,
      expired,
      pending,
      percent: total ? round((done / total) * 100, 1) : 0,
    },
    byPoint: group((r) => r.pointId, (r) => r.pointName).sort((a, b) => a.label.localeCompare(b.label, 'ru')),
    byEmployee: group((r) => r.userId, (r) => r.userName).sort((a, b) => b.total - a.total),
  };
}

/** Отчёт 2. Результаты проверок. */
export function resultsReport(range) {
  const d = dict();
  const list = filterAssignments(range).filter((a) => a.status === 'done' && a.score);
  const rows = list.map((a) => ({
    id: a.id,
    date: a.date,
    pointName: d.points.get(a.pointId)?.name || '—',
    userName: d.users.get(a.userId)?.name || '—',
    templateName: a.templateName,
    category: a.templateCategory || d.templates.get(a.templateId)?.category || '—',
    percent: a.score.percent,
    score: a.score.score,
    maxScore: a.score.maxScore,
    failed: a.score.failedItems?.length || 0,
  }));

  const agg = (keyFn, labelFn) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!m.has(k)) m.set(k, { key: k, label: labelFn(r), count: 0, sumPercent: 0, sumScore: 0, sumMax: 0 });
      const g = m.get(k);
      g.count += 1;
      g.sumPercent += r.percent;
      g.sumScore += r.score;
      g.sumMax += r.maxScore;
    }
    return [...m.values()].map((g) => ({
      key: g.key,
      label: g.label,
      count: g.count,
      avgPercent: round(g.sumPercent / g.count, 1),
      avgScore: round(g.sumScore / g.count, 2),
      avgMax: round(g.sumMax / g.count, 2),
    }));
  };

  // Динамика по дням
  const fromKey = dateKey(range.from);
  const toKey = dateKey(range.to);
  const trendMap = new Map();
  for (let cur = new Date(`${fromKey}T00:00:00`); dateKey(cur) <= toKey; cur = addDays(cur, 1)) {
    trendMap.set(dateKey(cur), { date: dateKey(cur), count: 0, sumPercent: 0, percent: 0 });
  }
  for (const r of rows) {
    const t = trendMap.get(r.date);
    if (!t) continue;
    t.count += 1;
    t.sumPercent += r.percent;
  }
  const trend = [...trendMap.values()].map((t) => ({
    date: t.date,
    count: t.count,
    percent: t.count ? round(t.sumPercent / t.count, 1) : null,
  }));

  const overall = rows.length
    ? round(rows.reduce((s, r) => s + r.percent, 0) / rows.length, 1)
    : 0;

  return {
    kind: 'results',
    rows,
    overallPercent: overall,
    totalChecks: rows.length,
    byTemplate: agg((r) => r.templateName, (r) => r.templateName).sort((a, b) => a.avgPercent - b.avgPercent),
    byPoint: agg((r) => r.pointName, (r) => r.pointName).sort((a, b) => a.label.localeCompare(b.label, 'ru')),
    byCategory: agg((r) => r.category, (r) => r.category).sort((a, b) => a.avgPercent - b.avgPercent),
    trend,
  };
}

/** Отчёт 3. Проблемные пункты. */
export function problemItemsReport(range) {
  const d = dict();
  const list = filterAssignments(range).filter((a) => a.status === 'done' && Array.isArray(a.answers) && a.answers.length);
  const map = new Map();

  for (const a of list) {
    const pointName = d.points.get(a.pointId)?.name || '—';
    for (const item of a.items || []) {
      const answer = a.answers.find((x) => x.itemId === item.id);
      if (!isAnswered(item, answer)) continue;
      const key = `${item.title}::${item.type}`;
      if (!map.has(key)) {
        map.set(key, {
          title: item.title,
          type: item.type,
          templateName: a.templateName,
          answered: 0,
          failed: 0,
          points: new Map(),
        });
      }
      const rec = map.get(key);
      rec.answered += 1;
      if (!itemPassed(item, answer)) {
        rec.failed += 1;
        rec.points.set(pointName, (rec.points.get(pointName) || 0) + 1);
      }
    }
  }

  const items = [...map.values()]
    .filter((r) => r.failed > 0)
    .map((r) => ({
      title: r.title,
      type: r.type,
      templateName: r.templateName,
      answered: r.answered,
      failed: r.failed,
      failRate: round((r.failed / r.answered) * 100, 1),
      worstPoint: [...r.points.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '',
    }))
    .sort((a, b) => b.failed - a.failed || b.failRate - a.failRate);

  return {
    kind: 'problem-items',
    items,
    totalChecks: list.length,
  };
}

/** Дашборд администратора. */
export function dashboard(now = new Date()) {
  const db = get();
  const today = dateKey(now);
  const todayStart = atDateTime(today, '00:00');
  const weekStart = addDays(todayStart, -6);
  const monthStart = addDays(todayStart, -29);

  const perPoint = db.points.map((p) => {
    const all = db.assignments.filter((a) => a.pointId === p.id);
    const todayList = all.filter((a) => a.date === today);
    const weekList = all.filter((a) => a.date >= dateKey(weekStart));
    const stat = (list) => {
      const done = list.filter((a) => a.status === 'done');
      const expired = list.filter((a) => effectiveStatus(a) === 'expired');
      const avg = done.length ? round(done.reduce((s, a) => s + (a.score?.percent || 0), 0) / done.length, 1) : null;
      return {
        total: list.length,
        done: done.length,
        expired: expired.length,
        pending: list.length - done.length - expired.length,
        percent: list.length ? round((done.length / list.length) * 100, 1) : null,
        avgPercent: avg,
      };
    };
    return {
      pointId: p.id,
      pointName: p.name,
      address: p.address || '',
      active: p.active !== false,
      today: stat(todayList),
      week: stat(weekList),
      overdueToday: todayList.filter((a) => effectiveStatus(a, now) === 'expired').length,
    };
  });

  const todayAll = db.assignments.filter((a) => a.date === today);
  const weekAll = db.assignments.filter((a) => a.date >= dateKey(weekStart));
  const monthAll = db.assignments.filter((a) => a.date >= dateKey(monthStart));
  const doneWeek = weekAll.filter((a) => a.status === 'done');
  const doneToday = todayAll.filter((a) => a.status === 'done');

  const problems = problemItemsReport({ from: weekStart, to: now }).items.slice(0, 5);

  const unread = db.notifications.filter((n) => !n.readAt).length;

  const trendMap = new Map();
  for (let i = 13; i >= 0; i -= 1) {
    const dk = dateKey(addDays(todayStart, -i));
    trendMap.set(dk, { date: dk, count: 0, sum: 0 });
  }
  for (const a of db.assignments) {
    const t = trendMap.get(a.date);
    if (!t || a.status !== 'done' || !a.score) continue;
    t.count += 1;
    t.sum += a.score.percent;
  }

  return {
    date: today,
    totals: {
      points: db.points.filter((p) => p.active !== false).length,
      employees: db.users.filter((u) => u.role === 'employee' && u.active !== false).length,
      todayTotal: todayAll.length,
      todayDone: doneToday.length,
      todayPercent: todayAll.length ? round((doneToday.length / todayAll.length) * 100, 1) : null,
      todayAvg: doneToday.length ? round(doneToday.reduce((s, a) => s + (a.score?.percent || 0), 0) / doneToday.length, 1) : null,
      weekPercent: weekAll.length ? round((doneWeek.length / weekAll.length) * 100, 1) : null,
      weekAvg: doneWeek.length ? round(doneWeek.reduce((s, a) => s + (a.score?.percent || 0), 0) / doneWeek.length, 1) : null,
      overdueToday: todayAll.filter((a) => effectiveStatus(a, now) === 'expired').length,
      overdueWeek: weekAll.filter((a) => effectiveStatus(a, now) === 'expired').length,
      unread,
    },
    points: perPoint,
    problems,
    trend: [...trendMap.values()].map((t) => ({ date: t.date, count: t.count, percent: t.count ? round(t.sum / t.count, 1) : null })),
    recent: db.assignments
      .filter((a) => a.status === 'done')
      .slice(0, 8)
      .map((a) => ({
        id: a.id,
        templateName: a.templateName,
        pointName: db.points.find((p) => p.id === a.pointId)?.name || '—',
        userName: db.users.find((u) => u.id === a.userId)?.name || '—',
        submittedAt: a.submittedAt,
        percent: a.score?.percent ?? null,
      })),
  };
}
