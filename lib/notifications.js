import { get, save } from './db.js';
import { uid, nowIso } from './util.js';

export const NOTIFY_WINDOW = { from: 7, to: 22 }; // 07:00–22:00

export function withinWindow(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  return h >= NOTIFY_WINDOW.from && h < NOTIFY_WINDOW.to;
}

/** Создаёт внутреннее уведомление (колокольчик). */
export function notify(userId, { type, title, body = '', assignmentId = null, dedupeKey = null }) {
  const db = get();
  if (!userId) return null;
  if (dedupeKey) {
    const exists = db.notifications.find((n) => n.dedupeKey === dedupeKey && n.userId === userId);
    if (exists) return exists;
  }
  const n = {
    id: uid('n_'),
    userId,
    type,
    title,
    body,
    assignmentId,
    dedupeKey,
    createdAt: nowIso(),
    readAt: null,
  };
  db.notifications.unshift(n);
  if (db.notifications.length > 5000) db.notifications.length = 5000;
  save();
  return n;
}

export function notifyAdmins(payload) {
  const db = get();
  return db.users
    .filter((u) => u.role === 'admin' && u.active !== false)
    .map((u) => notify(u.id, payload))
    .filter(Boolean);
}

export function unreadCount(userId) {
  const db = get();
  return db.notifications.filter((n) => n.userId === userId && !n.readAt).length;
}
