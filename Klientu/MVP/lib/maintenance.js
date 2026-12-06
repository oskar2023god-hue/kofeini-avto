import fs from 'node:fs';
import path from 'node:path';
import { get, save, paths } from './db.js';

/** Удаляет просроченные сессии (иначе они копятся в базе). */
export function cleanSessions(now = new Date()) {
  const db = get();
  const t = now.getTime();
  const before = db.sessions.length;
  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > t);
  const removed = before - db.sessions.length;
  if (removed) save();
  return removed;
}

/**
 * Удаляет файлы, загруженные, но так и не прикреплённые к заданию
 * (старше 24 часов) — чтобы диск не забивался брошенными черновиками.
 */
export function cleanOrphanUploads({ olderThanMs = 24 * 3600_000, now = Date.now() } = {}) {
  const db = get();
  const used = new Set();
  for (const a of db.assignments) {
    for (const ans of a.answers || []) {
      for (const p of ans.photos || []) {
        if (typeof p === 'string' && p.startsWith('/uploads/')) used.add(path.basename(p));
      }
    }
  }
  let removed = 0;
  let files = [];
  try {
    files = fs.readdirSync(paths.UPLOAD_DIR);
  } catch {
    return 0;
  }
  for (const name of files) {
    if (used.has(name) || name.startsWith('demo-')) continue;
    const full = path.join(paths.UPLOAD_DIR, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || now - st.mtimeMs < olderThanMs) continue;
      fs.unlinkSync(full);
      removed += 1;
    } catch {
      /* файл уже удалён или занят */
    }
  }
  return removed;
}

export function runMaintenance() {
  const sessions = cleanSessions();
  const files = cleanOrphanUploads();
  return { sessions, files };
}
