import crypto from 'node:crypto';

/** Короткий уникальный идентификатор. */
export function uid(prefix = '') {
  return prefix + crypto.randomBytes(9).toString('hex');
}

export function nowIso() {
  return new Date().toISOString();
}

/** Локальная дата YYYY-MM-DD (сервер и пользователи в одном часовом поясе). */
export function dateKey(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function timeKey(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
}

/** Собирает локальный Date из даты YYYY-MM-DD и времени HH:MM. */
export function atDateTime(dateStr, timeStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const [hh, mm] = String(timeStr || '00:00').split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
}

export function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Начало периода: day | week | month — по локальному времени. */
export function periodStart(kind, ref = new Date()) {
  const d = new Date(ref);
  d.setHours(0, 0, 0, 0);
  if (kind === 'week') {
    const dow = (d.getDay() + 6) % 7; // понедельник = 0
    d.setDate(d.getDate() - dow);
  } else if (kind === 'month') {
    d.setDate(1);
  }
  return d;
}

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function round(v, digits = 1) {
  const p = Math.pow(10, digits);
  return Math.round((Number(v) || 0) * p) / p;
}

export function str(v, max = 500) {
  if (v === null || v === undefined) return '';
  return String(v).slice(0, max);
}

export function num(v, def = null) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export function bool(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, hash) {
  try {
    const h = crypto.scryptSync(String(password), salt, 32);
    const a = Buffer.from(h.toString('hex'), 'hex');
    const b = Buffer.from(String(hash), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function token() {
  return crypto.randomBytes(24).toString('hex');
}

/** Простой разбор диапазона дат из query: from/to (YYYY-MM-DD) или period=day|week|month. */
export function resolveRange(query) {
  const period = query.period || 'week';
  let from, to;
  if (query.from || query.to) {
    from = query.from ? new Date(`${query.from}T00:00:00`) : periodStart(period);
    to = query.to ? new Date(`${query.to}T23:59:59.999`) : new Date();
  } else {
    from = periodStart(period);
    to = new Date();
  }
  return { from, to, period };
}
