import { get, save } from './db.js';
import { atDateTime, dateKey, timeKey, nowIso, uid, addDays } from './util.js';
import { effectiveStatus, scoreAssignment } from './domain.js';
import { notify, notifyAdmins, withinWindow } from './notifications.js';

/**
 * Создаёт задание для сотрудника по шаблону.
 * Снимок шаблона сохраняется в задании, чтобы правки шаблона не меняли историю.
 */
export function createAssignment({ template, pointId, userId, shift = 'any', deadlineTime, date = new Date(), createdBy = null, silent = false }) {
  const db = get();
  const dk = typeof date === 'string' ? date : dateKey(date);
  const deadlineAt = atDateTime(dk, deadlineTime).toISOString();
  const a = {
    id: uid('a_'),
    templateId: template.id,
    templateName: template.name,
    templateCategory: template.category || '',
    items: JSON.parse(JSON.stringify(template.items || [])),
    pointId,
    userId,
    shift,
    date: dk,
    deadlineAt,
    status: 'pending',
    answers: [],
    createdAt: nowIso(),
    createdBy,
    submittedAt: null,
    score: null,
    reminderSentAt: null,
    overdueNotifiedAt: null,
    reviewedAt: null,
    reviewedBy: null,
    reviewComment: '',
    source: createdBy ? 'manual' : 'schedule',
  };
  db.assignments.unshift(a);
  if (!silent) {
    const point = db.points.find((p) => p.id === pointId);
    notify(userId, {
      type: 'assigned',
      title: `Новое задание: ${template.name}`,
      body: `Точка «${point?.name || '—'}», смена ${shiftLabel(shift)}, дедлайн ${deadlineTime}.`,
      assignmentId: a.id,
      dedupeKey: `assigned:${a.id}`,
    });
  }
  save();
  return a;
}

export function shiftLabel(shift) {
  return shift === 'day' ? 'дневная' : shift === 'evening' ? 'вечерняя' : 'любая';
}

/**
 * Запуск активных расписаний на указанную дату (идемпотентно).
 * onlyId — прогнать только одно расписание (кнопка «Запустить сейчас»).
 */
export function runSchedules(date = new Date(), { force = false, onlyId = null } = {}) {
  const db = get();
  const dk = dateKey(date);
  const created = [];
  for (const sc of db.schedules) {
    if (onlyId && sc.id !== onlyId) continue;
    if (!sc.active) continue;
    if (!force && sc.lastRunDate === dk) continue;
    const template = db.templates.find((t) => t.id === sc.templateId && !t.archived);
    if (!template) continue;
    const targets = resolveTargets(sc);
    for (const t of targets) {
      const exists = db.assignments.find(
        (a) => a.date === dk && a.templateId === template.id && a.userId === t.userId && a.pointId === t.pointId,
      );
      if (exists) continue;
      created.push(
        createAssignment({
          template,
          pointId: t.pointId,
          userId: t.userId,
          shift: sc.shift || 'any',
          deadlineTime: sc.deadlineTime,
          date: dk,
          createdBy: null,
          silent: true,
        }),
      );
    }
    sc.lastRunDate = dk;
  }
  if (created.length) save();
  return created;
}

/** Кому назначать по расписанию: точки × ответственный сотрудник смены. */
export function resolveTargets(sc) {
  const db = get();
  const points = (sc.points && sc.points.length ? sc.points : db.points.filter((p) => p.active !== false).map((p) => p.id))
    .map((id) => db.points.find((p) => p.id === id))
    .filter(Boolean);
  const out = [];
  const explicitUsers = (sc.users || [])
    .map((id) => db.users.find((u) => u.id === id && u.active !== false))
    .filter(Boolean);

  if (explicitUsers.length) {
    for (const u of explicitUsers) out.push({ userId: u.id, pointId: u.pointId });
    return out;
  }
  // Назначение на роль «администратор»: один чеклист на каждую точку, исполнитель — администратор.
  if (sc.role === 'admin') {
    const admins = db.users.filter((u) => u.role === 'admin' && u.active !== false);
    for (const p of points) {
      for (const u of admins) out.push({ userId: u.id, pointId: p.id });
    }
    return out;
  }
  for (const p of points) {
    const staff = db.users.filter((u) => u.role === 'employee' && u.active !== false && u.pointId === p.id);
    if (!staff.length) continue;
    const byShift = staff.filter((u) => (sc.shift === 'day' ? u.shift !== 'evening' : sc.shift === 'evening' ? u.shift === 'evening' : true));
    const chosen = (byShift.length ? byShift : staff)[0];
    out.push({ userId: chosen.id, pointId: p.id });
  }
  return out;
}

/**
 * Планировщик: ежедневный запуск расписаний, напоминания за 1 час, отметки просрочек.
 * Вызывается раз в 30 секунд и при старте сервера.
 */
export function tick(now = new Date()) {
  const db = get();
  let changed = false;
  const today = dateKey(now);
  const hour = now.getHours() + now.getMinutes() / 60;

  // 1. Ежедневный автозапуск (после 00:00, но задания не создаём раньше 6:00 — чтобы не спамить ночью)
  if (hour >= 6) {
    const created = runSchedules(now);
    if (created.length) changed = true;
  }

  // 2. Напоминание за 1 час до дедлайна, один раз, только в окне 7:00–22:00.
  //    Если сервер был выключен в этот час, напоминание уже не отправить —
  //    помечаем как «пропущено» и вместо него предупреждаем сотрудника о просрочке.
  for (const a of db.assignments) {
    if (a.status !== 'pending' || a.reminderSentAt) continue;
    const deadline = new Date(a.deadlineAt).getTime();
    const diff = deadline - now.getTime();
    const point = db.points.find((p) => p.id === a.pointId);
    if (diff <= 3600_000 && diff > 0 && withinWindow(now)) {
      notify(a.userId, {
        type: 'reminder',
        title: `Через час дедлайн: ${a.templateName}`,
        body: `Точка «${point?.name || '—'}», сдайте до ${timeKey(new Date(a.deadlineAt))}.`,
        assignmentId: a.id,
        dedupeKey: `reminder:${a.id}`,
      });
      a.reminderSentAt = nowIso();
      changed = true;
    } else if (diff <= 0 && now.getTime() - deadline < 12 * 3600_000) {
      // окно напоминания пропущено (сервер не работал) — сообщаем о просрочке один раз
      notify(a.userId, {
        type: 'reminder',
        title: `Дедлайн прошёл: ${a.templateName}`,
        body: `Точка «${point?.name || '—'}», дедлайн был в ${timeKey(new Date(a.deadlineAt))}. Сдайте задание как можно скорее.`,
        assignmentId: a.id,
        dedupeKey: `reminder-late:${a.id}`,
      });
      a.reminderSentAt = nowIso();
      changed = true;
    }
  }

  // 3. Просрочки: помечаем и уведомляем администраторов (один раз)
  for (const a of db.assignments) {
    if (a.status === 'done') continue;
    if (new Date(a.deadlineAt).getTime() > now.getTime()) continue;
    if (effectiveStatus(a, now) !== 'expired') continue;
    const firstTime = a.status !== 'expired';
    if (firstTime) {
      a.status = 'expired';
      changed = true;
    }
    if (!a.overdueNotifiedAt) {
      const emp = db.users.find((u) => u.id === a.userId);
      const point = db.points.find((p) => p.id === a.pointId);
      notifyAdmins({
        type: 'overdue',
        title: `Просрочка: ${a.templateName}`,
        body: `Точка «${point?.name || '—'}», ${emp?.name || 'сотрудник'}, дедлайн ${timeKey(new Date(a.deadlineAt))} (${a.date}).`,
        assignmentId: a.id,
        dedupeKey: `overdue:${a.id}`,
      });
      a.overdueNotifiedAt = nowIso();
      changed = true;
    }
  }

  if (changed) save();
  return changed;
}

/** Старт ежедневного цикла с пересчётом пропущенных дней (на случай простоя сервера). */
export function backfillSchedules(days = 7) {
  const db = get();
  const now = new Date();
  const out = [];
  for (let i = days; i >= 0; i -= 1) {
    const d = addDays(now, -i);
    out.push(...runSchedules(d));
  }
  return out;
}

/** Пересчёт оценки при отправке задания. */
export function applyScore(a) {
  a.score = scoreAssignment({ items: a.items }, a.answers);
  return a.score;
}
