import fs from 'node:fs';
import path from 'node:path';
import { get, save, saveNow, paths } from './db.js';
import {
  uid,
  nowIso,
  str,
  num,
  bool,
  hashPassword,
  verifyPassword,
  token as newToken,
  dateKey,
  timeKey,
  atDateTime,
  resolveRange,
  round,
  addDays,
} from './util.js';
import { ITEM_TYPES, scoreAssignment, templateSummary, effectiveStatus, validateSubmission, STATUS_LABELS } from './domain.js';
import { createAssignment, resolveTargets, runSchedules, shiftLabel, tick } from './assignments.js';
import { notify, unreadCount } from './notifications.js';
import { disciplineReport, resultsReport, problemItemsReport, dashboard } from './reports.js';
import { buildXlsx } from './xlsx.js';

const SESSION_TTL = 1000 * 60 * 60 * 24 * 7; // 7 дней
const MAX_BODY = 16 * 1024 * 1024;

const DEADLINE_MIN = '07:00';
const DEADLINE_MAX = '22:00';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new HttpError(status, message);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, data, headers = {}) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function sendFile(res, buffer, filename, contentType) {
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
  });
  res.end(buffer);
}

/* ------------------------------- сессии ------------------------------- */

function createSession(userId) {
  const db = get();
  const s = {
    token: newToken(),
    userId,
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + SESSION_TTL).toISOString(),
  };
  db.sessions.push(s);
  // чистим просроченные
  const now = Date.now();
  db.sessions = db.sessions.filter((x) => new Date(x.expiresAt).getTime() > now);
  save();
  return s;
}

function getSession(req) {
  const db = get();
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const s = db.sessions.find((x) => x.token === token);
  if (!s) return null;
  if (new Date(s.expiresAt).getTime() < Date.now()) return null;
  const user = db.users.find((u) => u.id === s.userId && u.active !== false);
  if (!user) return null;
  return { session: s, user };
}

function publicUser(u) {
  const db = get();
  if (!u) return null;
  const point = db.points.find((p) => p.id === u.pointId);
  return {
    id: u.id,
    name: u.name,
    login: u.login,
    role: u.role,
    position: u.position || '',
    phone: u.phone || '',
    pointId: u.pointId || null,
    pointName: point?.name || '',
    shift: u.shift || 'day',
    active: u.active !== false,
    createdAt: u.createdAt,
  };
}

function requireAdmin(ctx) {
  if (ctx.user.role !== 'admin') fail(403, 'Недостаточно прав');
}

/* ------------------------------ валидация ----------------------------- */

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length) fail(400, 'В шаблоне должен быть хотя бы один пункт');
  return items.map((raw, index) => {
    const type = String(raw.type || '');
    if (!ITEM_TYPES[type]) fail(400, `Неизвестный тип пункта: ${type}`);
    const title = str(raw.title, 300).trim();
    if (!title) fail(400, 'У каждого пункта должно быть название');
    const item = {
      id: str(raw.id, 60) || uid('i_'),
      order: index,
      type,
      title,
      hint: str(raw.hint, 400),
      required: bool(raw.required),
      requirePhoto: bool(raw.requirePhoto),
      requireCommentOnNo: bool(raw.requireCommentOnNo),
      weight: Math.max(1, num(raw.weight, 1) || 1),
    };
    if (type === 'scale') {
      item.minAccept = Math.min(5, Math.max(1, num(raw.minAccept, 4) || 4));
    }
    if (type === 'number') {
      item.min = raw.min === '' || raw.min === null || raw.min === undefined ? null : num(raw.min, null);
      item.max = raw.max === '' || raw.max === null || raw.max === undefined ? null : num(raw.max, null);
      item.unit = str(raw.unit, 20);
    }
    if (type === 'text') {
      item.minLength = Math.max(0, num(raw.minLength, 0) || 0);
    }
    return item;
  });
}

function checkDeadlineTime(value) {
  const t = str(value, 5);
  if (!/^\d{2}:\d{2}$/.test(t)) fail(400, 'Дедлайн должен быть в формате ЧЧ:ММ');
  if (t < DEADLINE_MIN || t > DEADLINE_MAX) fail(400, `Дедлайн должен быть в интервале ${DEADLINE_MIN}–${DEADLINE_MAX}`);
  return t;
}

/* -------------------------------- API -------------------------------- */

export async function handleApi(req, res, url) {
  const db = get();
  const seg = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const method = req.method;
  const q = Object.fromEntries(url.searchParams.entries());
  const ctx = { user: null, session: null };

  // --- публичные ---
  if (seg[0] === 'login' && method === 'POST') {
    const body = await readBody(req);
    const login = str(body.login, 100).trim().toLowerCase();
    const password = String(body.password || '');
    if (!login || !password) fail(400, 'Введите логин и пароль');
    const user = db.users.find((u) => u.login.toLowerCase() === login);
    if (!user || user.active === false || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      fail(401, 'Неверный логин или пароль');
    }
    const s = createSession(user.id);
    user.lastLoginAt = nowIso();
    save();
    return send(res, 200, { token: s.token, user: publicUser(user) });
  }

  if (seg[0] === 'health') {
    return send(res, 200, { ok: true, time: nowIso(), version: db.version });
  }

  // --- авторизация ---
  const auth = getSession(req);
  if (!auth) fail(401, 'Требуется авторизация');
  ctx.user = auth.user;
  ctx.session = auth.session;

  if (seg[0] === 'logout' && method === 'POST') {
    db.sessions = db.sessions.filter((s) => s.token !== ctx.session.token);
    save();
    return send(res, 200, { ok: true });
  }

  if (seg[0] === 'me' && method === 'GET') {
    return send(res, 200, { user: publicUser(ctx.user), unread: unreadCount(ctx.user.id) });
  }

  if (seg[0] === 'me' && method === 'PATCH') {
    const body = await readBody(req);
    if (body.name) ctx.user.name = str(body.name, 120).trim() || ctx.user.name;
    if (body.phone !== undefined) ctx.user.phone = str(body.phone, 30);
    if (body.newPassword) {
      if (String(body.newPassword).length < 6) fail(400, 'Пароль должен быть не короче 6 символов');
      if (!verifyPassword(String(body.oldPassword || ''), ctx.user.passwordSalt, ctx.user.passwordHash)) {
        fail(400, 'Текущий пароль указан неверно');
      }
      const h = hashPassword(String(body.newPassword));
      ctx.user.passwordSalt = h.salt;
      ctx.user.passwordHash = h.hash;
    }
    save();
    return send(res, 200, { user: publicUser(ctx.user) });
  }

  if (seg[0] === 'bootstrap' && method === 'GET') {
    return send(res, 200, bootstrap(ctx.user));
  }

  /* ---------------------------- уведомления --------------------------- */

  if (seg[0] === 'notifications') {
    if (method === 'GET') {
      const onlyUnread = q.unread === '1';
      const list = db.notifications
        .filter((n) => n.userId === ctx.user.id && (!onlyUnread || !n.readAt))
        .slice(0, 100);
      return send(res, 200, { items: list, unread: unreadCount(ctx.user.id) });
    }
    if (method === 'POST' && seg[1] === 'read-all') {
      db.notifications.forEach((n) => {
        if (n.userId === ctx.user.id && !n.readAt) n.readAt = nowIso();
      });
      save();
      return send(res, 200, { ok: true, unread: 0 });
    }
    if (method === 'POST' && seg[2] === 'read') {
      const n = db.notifications.find((x) => x.id === seg[1] && x.userId === ctx.user.id);
      if (!n) fail(404, 'Уведомление не найдено');
      n.readAt = nowIso();
      save();
      return send(res, 200, { ok: true, unread: unreadCount(ctx.user.id) });
    }
  }

  /* ------------------------------- фото ------------------------------- */

  if (seg[0] === 'upload' && method === 'POST') {
    const body = await readBody(req);
    const dataUrl = String(body.dataUrl || '');
    const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) fail(400, 'Ожидается изображение PNG/JPEG/WebP');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 8 * 1024 * 1024) fail(413, 'Фото больше 8 МБ');
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const name = `${uid('p_')}.${ext}`;
    fs.mkdirSync(paths.UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(paths.UPLOAD_DIR, name), buf);
    return send(res, 200, { url: `/uploads/${name}`, size: buf.length });
  }

  /* ------------------------------- точки ------------------------------ */

  if (seg[0] === 'points') {
    if (method === 'GET') {
      const list = db.points.map((p) => ({
        ...p,
        employees: db.users.filter((u) => u.pointId === p.id && u.role === 'employee' && u.active !== false).length,
      }));
      return send(res, 200, { items: list });
    }
    requireAdmin(ctx);
    if (method === 'POST') {
      const body = await readBody(req);
      const name = str(body.name, 120).trim();
      if (!name) fail(400, 'Укажите название точки');
      const p = { id: uid('pt_'), name, address: str(body.address, 200), active: true, createdAt: nowIso() };
      db.points.push(p);
      save();
      return send(res, 201, { item: p });
    }
    if (method === 'PATCH' && seg[1]) {
      const p = db.points.find((x) => x.id === seg[1]);
      if (!p) fail(404, 'Точка не найдена');
      const body = await readBody(req);
      if (body.name !== undefined) p.name = str(body.name, 120).trim() || p.name;
      if (body.address !== undefined) p.address = str(body.address, 200);
      if (body.active !== undefined) p.active = bool(body.active);
      save();
      return send(res, 200, { item: p });
    }
    if (method === 'DELETE' && seg[1]) {
      const p = db.points.find((x) => x.id === seg[1]);
      if (!p) fail(404, 'Точка не найдена');
      const hasUsers = db.users.some((u) => u.pointId === p.id && u.active !== false);
      if (hasUsers) fail(400, 'На точке есть сотрудники — сначала переведите их на другую точку');
      p.active = false;
      save();
      return send(res, 200, { ok: true });
    }
  }

  /* ----------------------------- сотрудники --------------------------- */

  if (seg[0] === 'users') {
    requireAdmin(ctx);
    if (method === 'GET') {
      const items = db.users
        .filter((u) => (q.role ? u.role === q.role : true))
        .map(publicUser)
        .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'ru') : a.role === 'admin' ? -1 : 1));
      return send(res, 200, { items });
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const name = str(body.name, 120).trim();
      const login = str(body.login, 60).trim().toLowerCase();
      const password = String(body.password || '');
      const role = body.role === 'admin' ? 'admin' : 'employee';
      if (!name) fail(400, 'Укажите имя');
      if (!/^[a-z0-9._-]{3,60}$/.test(login)) fail(400, 'Логин: латиница, цифры, точка, дефис (от 3 символов)');
      if (password.length < 6) fail(400, 'Пароль должен быть не короче 6 символов');
      if (db.users.some((u) => u.login.toLowerCase() === login)) fail(400, 'Такой логин уже занят');
      const pointId = role === 'employee' ? str(body.pointId, 60) : null;
      if (role === 'employee' && !db.points.some((p) => p.id === pointId)) fail(400, 'Выберите точку');
      const h = hashPassword(password);
      const u = {
        id: uid('u_'),
        name,
        login,
        role,
        pointId,
        position: str(body.position, 80),
        phone: str(body.phone, 30),
        shift: body.shift === 'evening' ? 'evening' : 'day',
        passwordSalt: h.salt,
        passwordHash: h.hash,
        active: true,
        createdAt: nowIso(),
      };
      db.users.push(u);
      save();
      return send(res, 201, { item: publicUser(u) });
    }
    if (method === 'PATCH' && seg[1]) {
      const u = db.users.find((x) => x.id === seg[1]);
      if (!u) fail(404, 'Сотрудник не найден');
      const body = await readBody(req);
      if (body.name !== undefined) u.name = str(body.name, 120).trim() || u.name;
      if (body.position !== undefined) u.position = str(body.position, 80);
      if (body.phone !== undefined) u.phone = str(body.phone, 30);
      if (body.pointId !== undefined && u.role === 'employee') {
        if (!db.points.some((p) => p.id === body.pointId)) fail(400, 'Точка не найдена');
        u.pointId = body.pointId;
      }
      if (body.shift !== undefined) u.shift = body.shift === 'evening' ? 'evening' : 'day';
      if (body.role !== undefined) {
        if (u.id === ctx.user.id) fail(400, 'Нельзя менять свою роль');
        u.role = body.role === 'admin' ? 'admin' : 'employee';
      }
      if (body.active !== undefined) {
        if (u.id === ctx.user.id) fail(400, 'Нельзя заблокировать себя');
        u.active = bool(body.active);
      }
      if (body.login !== undefined) {
        const login = str(body.login, 60).trim().toLowerCase();
        if (!/^[a-z0-9._-]{3,60}$/.test(login)) fail(400, 'Логин: латиница, цифры, точка, дефис (от 3 символов)');
        if (db.users.some((x) => x.id !== u.id && x.login.toLowerCase() === login)) fail(400, 'Такой логин уже занят');
        u.login = login;
      }
      if (body.password) {
        if (String(body.password).length < 6) fail(400, 'Пароль должен быть не короче 6 символов');
        const h = hashPassword(String(body.password));
        u.passwordSalt = h.salt;
        u.passwordHash = h.hash;
      }
      save();
      return send(res, 200, { item: publicUser(u) });
    }
    if (method === 'DELETE' && seg[1]) {
      const u = db.users.find((x) => x.id === seg[1]);
      if (!u) fail(404, 'Сотрудник не найден');
      if (u.id === ctx.user.id) fail(400, 'Нельзя удалить себя');
      u.active = false;
      db.sessions = db.sessions.filter((s) => s.userId !== u.id);
      save();
      return send(res, 200, { ok: true });
    }
  }

  /* ------------------------------ шаблоны ----------------------------- */

  if (seg[0] === 'templates') {
    if (method === 'GET' && !seg[1]) {
      const items = db.templates
        .filter((t) => (q.includeArchived === '1' ? true : !t.archived))
        .map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description || '',
          category: t.category || '',
          archived: !!t.archived,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
          items: t.items,
          summary: templateSummary(t),
        }));
      return send(res, 200, { items });
    }
    if (method === 'GET' && seg[1]) {
      const t = db.templates.find((x) => x.id === seg[1]);
      if (!t) fail(404, 'Шаблон не найден');
      return send(res, 200, { item: { ...t, summary: templateSummary(t) } });
    }
    requireAdmin(ctx);
    if (method === 'POST' && !seg[1]) {
      const body = await readBody(req);
      const name = str(body.name, 150).trim();
      if (!name) fail(400, 'Укажите название шаблона');
      const items = normalizeItems(body.items);
      const t = {
        id: uid('t_'),
        name,
        description: str(body.description, 500),
        category: str(body.category, 80) || 'Прочее',
        items,
        archived: false,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        createdBy: ctx.user.id,
      };
      db.templates.push(t);
      save();
      return send(res, 201, { item: { ...t, summary: templateSummary(t) } });
    }
    if (method === 'POST' && seg[2] === 'duplicate') {
      const t = db.templates.find((x) => x.id === seg[1]);
      if (!t) fail(404, 'Шаблон не найден');
      const copy = {
        ...JSON.parse(JSON.stringify(t)),
        id: uid('t_'),
        name: `${t.name} (копия)`,
        items: t.items.map((i) => ({ ...i, id: uid('i_') })),
        createdAt: nowIso(),
        updatedAt: nowIso(),
        createdBy: ctx.user.id,
      };
      db.templates.push(copy);
      save();
      return send(res, 201, { item: { ...copy, summary: templateSummary(copy) } });
    }
    if (method === 'PATCH' && seg[1]) {
      const t = db.templates.find((x) => x.id === seg[1]);
      if (!t) fail(404, 'Шаблон не найден');
      const body = await readBody(req);
      if (body.name !== undefined) t.name = str(body.name, 150).trim() || t.name;
      if (body.description !== undefined) t.description = str(body.description, 500);
      if (body.category !== undefined) t.category = str(body.category, 80) || 'Прочее';
      if (body.archived !== undefined) t.archived = bool(body.archived);
      if (body.items !== undefined) t.items = normalizeItems(body.items);
      t.updatedAt = nowIso();
      save();
      return send(res, 200, { item: { ...t, summary: templateSummary(t) } });
    }
    if (method === 'DELETE' && seg[1]) {
      const t = db.templates.find((x) => x.id === seg[1]);
      if (!t) fail(404, 'Шаблон не найден');
      t.archived = true;
      t.updatedAt = nowIso();
      db.schedules.forEach((s) => {
        if (s.templateId === t.id) s.active = false;
      });
      save();
      return send(res, 200, { ok: true });
    }
  }

  /* ---------------------------- расписания ---------------------------- */

  if (seg[0] === 'schedules') {
    requireAdmin(ctx);
    if (method === 'GET') {
      const items = db.schedules.map((s) => {
        const t = db.templates.find((x) => x.id === s.templateId);
        const targets = resolveTargets(s);
        return {
          ...s,
          templateName: t?.name || '— (шаблон удалён)',
          targetsCount: targets.length,
          lastRunDate: s.lastRunDate || null,
        };
      });
      return send(res, 200, { items });
    }
    if (method === 'POST' && seg[2] === 'run') {
      const s = db.schedules.find((x) => x.id === seg[1]);
      if (!s) fail(404, 'Расписание не найдено');
      const created = runSchedules(new Date(), { force: true, onlyId: s.id });
      s.lastRunDate = dateKey(new Date());
      save();
      return send(res, 200, { ok: true, created: created.length });
    }
    if (method === 'POST' && !seg[1]) {
      const body = await readBody(req);
      const templateId = str(body.templateId, 60);
      const t = db.templates.find((x) => x.id === templateId && !x.archived);
      if (!t) fail(400, 'Выберите шаблон');
      const sc = {
        id: uid('s_'),
        templateId,
        name: str(body.name, 150) || t.name,
        points: Array.isArray(body.points) ? body.points.map((x) => str(x, 60)) : [],
        users: Array.isArray(body.users) ? body.users.map((x) => str(x, 60)) : [],
        shift: ['day', 'evening', 'any'].includes(body.shift) ? body.shift : 'any',
        role: ['employee', 'admin'].includes(body.role) ? body.role : 'employee',
        deadlineTime: checkDeadlineTime(body.deadlineTime || '20:00'),
        active: body.active === undefined ? true : bool(body.active),
        createdAt: nowIso(),
        lastRunDate: null,
      };
      db.schedules.push(sc);
      save();
      return send(res, 201, { item: sc });
    }
    if (method === 'PATCH' && seg[1]) {
      const s = db.schedules.find((x) => x.id === seg[1]);
      if (!s) fail(404, 'Расписание не найдено');
      const body = await readBody(req);
      if (body.templateId !== undefined) {
        const t = db.templates.find((x) => x.id === body.templateId && !x.archived);
        if (!t) fail(400, 'Шаблон не найден');
        s.templateId = t.id;
      }
      if (body.name !== undefined) s.name = str(body.name, 150) || s.name;
      if (body.points !== undefined) s.points = Array.isArray(body.points) ? body.points.map((x) => str(x, 60)) : [];
      if (body.users !== undefined) s.users = Array.isArray(body.users) ? body.users.map((x) => str(x, 60)) : [];
      if (body.shift !== undefined) s.shift = ['day', 'evening', 'any'].includes(body.shift) ? body.shift : 'any';
      if (body.role !== undefined) s.role = ['employee', 'admin'].includes(body.role) ? body.role : 'employee';
      if (body.deadlineTime !== undefined) s.deadlineTime = checkDeadlineTime(body.deadlineTime);
      if (body.active !== undefined) s.active = bool(body.active);
      save();
      return send(res, 200, { item: s });
    }
    if (method === 'DELETE' && seg[1]) {
      db.schedules = db.schedules.filter((x) => x.id !== seg[1]);
      save();
      return send(res, 200, { ok: true });
    }
  }

  /* ------------------------------ задания ----------------------------- */

  if (seg[0] === 'assignments') {
    if (method === 'GET' && !seg[1]) {
      const range = resolveRange({ ...q, period: q.period || 'month' });
      let list = db.assignments.filter((a) => {
        if (q.date) return a.date === q.date;
        return a.date >= dateKey(range.from) && a.date <= dateKey(range.to);
      });
      if (ctx.user.role !== 'admin') list = list.filter((a) => a.userId === ctx.user.id);
      if (q.pointId) list = list.filter((a) => a.pointId === q.pointId);
      if (q.userId && ctx.user.role === 'admin') list = list.filter((a) => a.userId === q.userId);
      if (q.templateId) list = list.filter((a) => a.templateId === q.templateId);
      if (q.shift) list = list.filter((a) => a.shift === q.shift);
      if (q.status) list = list.filter((a) => effectiveStatus(a) === q.status);
      const items = list
        .slice()
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : new Date(b.createdAt) - new Date(a.createdAt)))
        .map((a) => assignmentBrief(a));
      return send(res, 200, { items, total: items.length });
    }
    if (method === 'GET' && seg[1]) {
      const a = db.assignments.find((x) => x.id === seg[1]);
      if (!a) fail(404, 'Задание не найдено');
      if (ctx.user.role !== 'admin' && a.userId !== ctx.user.id) fail(403, 'Нет доступа к заданию');
      return send(res, 200, { item: assignmentFull(a) });
    }
    if (method === 'POST' && seg[1] && seg[2] === 'save') {
      const a = db.assignments.find((x) => x.id === seg[1]);
      if (!a) fail(404, 'Задание не найдено');
      if (ctx.user.role !== 'admin' && a.userId !== ctx.user.id) fail(403, 'Нет доступа');
      if (a.status === 'done') fail(400, 'Задание уже отправлено');
      const body = await readBody(req);
      a.answers = sanitizeAnswers(body.answers, a.items);
      a.note = str(body.note, 2000);
      a.updatedAt = nowIso();
      save();
      return send(res, 200, { item: assignmentFull(a) });
    }
    if (method === 'POST' && seg[1] && seg[2] === 'submit') {
      const a = db.assignments.find((x) => x.id === seg[1]);
      if (!a) fail(404, 'Задание не найдено');
      if (ctx.user.role !== 'admin' && a.userId !== ctx.user.id) fail(403, 'Нет доступа');
      if (a.status === 'done') fail(400, 'Задание уже отправлено');
      const body = await readBody(req);
      const answers = sanitizeAnswers(body.answers, a.items);
      const errors = validateSubmission({ items: a.items }, answers);
      if (errors.length) return send(res, 400, { error: errors[0], errors });
      a.answers = answers;
      a.note = str(body.note, 2000);
      a.status = 'done';
      a.submittedAt = nowIso();
      a.score = scoreAssignment({ items: a.items }, a.answers);
      const late = new Date(a.submittedAt).getTime() > new Date(a.deadlineAt).getTime();
      a.submittedLate = late;
      save();
      return send(res, 200, { item: assignmentFull(a) });
    }
    if (method === 'POST' && seg[1] && seg[2] === 'review') {
      requireAdmin(ctx);
      const a = db.assignments.find((x) => x.id === seg[1]);
      if (!a) fail(404, 'Задание не найдено');
      const body = await readBody(req);
      a.reviewComment = str(body.comment, 2000);
      a.reviewedAt = nowIso();
      a.reviewedBy = ctx.user.id;
      save();
      return send(res, 200, { item: assignmentFull(a) });
    }
    if (method === 'POST' && !seg[1]) {
      requireAdmin(ctx);
      const body = await readBody(req);
      const t = db.templates.find((x) => x.id === body.templateId && !x.archived);
      if (!t) fail(400, 'Выберите шаблон');
      const deadlineTime = checkDeadlineTime(body.deadlineTime || '20:00');
      const date = body.date ? str(body.date, 10) : dateKey(new Date());
      const shift = ['day', 'evening', 'any'].includes(body.shift) ? body.shift : 'any';
      const pointIds = Array.isArray(body.points) ? body.points.filter(Boolean) : [];
      const userIds = Array.isArray(body.users) ? body.users.filter(Boolean) : [];
      const roleFilter = ['employee', 'admin'].includes(body.role) ? body.role : null;
      if (!pointIds.length && !userIds.length) fail(400, 'Выберите точку, роль или сотрудников');

      const targets = [];
      if (userIds.length) {
        for (const id of userIds) {
          const u = db.users.find((x) => x.id === id && x.active !== false);
          if (u) targets.push({ userId: u.id, pointId: u.pointId });
        }
      } else {
        const scopePoints = pointIds.length ? pointIds : db.points.filter((p) => p.active !== false).map((p) => p.id);
        for (const pid of scopePoints) {
          const staff = db.users.filter(
            (u) =>
              u.active !== false &&
              u.role === (roleFilter || 'employee') &&
              (u.pointId === pid || (!u.pointId && roleFilter === 'admin')) &&
              (shift === 'day' ? u.shift !== 'evening' : shift === 'evening' ? u.shift === 'evening' : true),
          );
          if (!staff.length) continue;
          for (const u of staff) targets.push({ userId: u.id, pointId: u.pointId || pid });
        }
      }
      if (!targets.length) fail(400, 'Не найдено ни одного сотрудника для назначения');

      const created = [];
      const skipped = [];
      for (const tgt of targets) {
        const dup = db.assignments.find(
          (a) => a.date === date && a.templateId === t.id && a.userId === tgt.userId && a.pointId === tgt.pointId,
        );
        if (dup) {
          skipped.push(dup);
          continue;
        }
        created.push(
          createAssignment({
            template: t,
            pointId: tgt.pointId,
            userId: tgt.userId,
            shift,
            deadlineTime,
            date,
            createdBy: ctx.user.id,
          }),
        );
      }
      saveNow();
      return send(res, 201, { created: created.map(assignmentBrief), skipped: skipped.map(assignmentBrief) });
    }
    if (method === 'DELETE' && seg[1]) {
      requireAdmin(ctx);
      const before = db.assignments.length;
      db.assignments = db.assignments.filter((x) => x.id !== seg[1]);
      if (db.assignments.length === before) fail(404, 'Задание не найдено');
      save();
      return send(res, 200, { ok: true });
    }
  }

  /* ------------------------- «мои задания» (PWA) ---------------------- */

  if (seg[0] === 'my' && seg[1] === 'assignments' && method === 'GET') {
    const list = db.assignments.filter((a) => a.userId === ctx.user.id);
    const withStatus = list.map(assignmentBrief);
    return send(res, 200, {
      items: withStatus,
      counts: {
        pending: withStatus.filter((a) => a.status === 'pending').length,
        done: withStatus.filter((a) => a.status === 'done').length,
        expired: withStatus.filter((a) => a.status === 'expired').length,
      },
    });
  }

  /* ------------------------------- отчёты ----------------------------- */

  if (seg[0] === 'reports' && method === 'GET') {
    requireAdmin(ctx);
    const range = resolveRange(q);
    const filters = {
      from: range.from,
      to: range.to,
      pointId: q.pointId || null,
      userId: q.userId || null,
      shift: q.shift || null,
      templateId: q.templateId || null,
    };
    const kind = seg[1];
    if (kind === 'discipline') return send(res, 200, disciplineReport(filters));
    if (kind === 'results') return send(res, 200, resultsReport(filters));
    if (kind === 'problem-items') return send(res, 200, problemItemsReport(filters));
    fail(404, 'Неизвестный отчёт');
  }

  if (seg[0] === 'export' && seg[1] && method === 'GET') {
    requireAdmin(ctx);
    const range = resolveRange(q);
    const filters = {
      from: range.from,
      to: range.to,
      pointId: q.pointId || null,
      userId: q.userId || null,
      shift: q.shift || null,
      templateId: q.templateId || null,
    };
    const kind = seg[1].replace(/\.xlsx$/, '');
    const title = { discipline: 'Дисциплина', results: 'Результаты', 'problem-items': 'Проблемные пункты' }[kind] || kind;
    const period = `${dateKey(range.from)} — ${dateKey(range.to)}`;
    const sheets = [];
    if (kind === 'discipline') {
      const r = disciplineReport(filters);
      sheets.push({
        name: 'Дисциплина',
        rows: [
          ['Дата', 'Точка', 'Сотрудник', 'Шаблон', 'Смена', 'Дедлайн', 'Статус', 'Отправлено', 'Опоздание, мин'],
          ...r.rows.map((x) => [
            x.date,
            x.pointName,
            x.userName,
            x.templateName,
            shiftLabel(x.shift),
            x.deadline,
            STATUS_LABELS[x.status],
            x.submittedTime,
            x.lateMin,
          ]),
          [],
          ['Итого', `Заданий: ${r.summary.total}`, `Выполнено: ${r.summary.done}`, `Просрочено: ${r.summary.expired}`, `Ожидает: ${r.summary.pending}`, `Дисциплина: ${r.summary.percent}%`],
        ],
      });
      sheets.push({
        name: 'По точкам',
        rows: [['Точка', 'Всего', 'Выполнено', 'Просрочено', 'Ожидает', '% выполнения'], ...r.byPoint.map((g) => [g.label, g.total, g.done, g.expired, g.pending, g.percent])],
      });
      sheets.push({
        name: 'По сотрудникам',
        rows: [['Сотрудник', 'Всего', 'Выполнено', 'Просрочено', 'Ожидает', '% выполнения'], ...r.byEmployee.map((g) => [g.label, g.total, g.done, g.expired, g.pending, g.percent])],
      });
    } else if (kind === 'results') {
      const r = resultsReport(filters);
      sheets.push({
        name: 'Результаты',
        rows: [
          ['Дата', 'Точка', 'Сотрудник', 'Шаблон', 'Тип', '% выполнения', 'Баллы', 'Макс. баллов', 'Провалов'],
          ...r.rows.map((x) => [x.date, x.pointName, x.userName, x.templateName, x.category, x.percent, x.score, x.maxScore, x.failed]),
        ],
      });
      sheets.push({
        name: 'По шаблонам',
        rows: [['Шаблон', 'Проверок', 'Средний %', 'Средний балл'], ...r.byTemplate.map((g) => [g.label, g.count, g.avgPercent, g.avgScore])],
      });
      sheets.push({
        name: 'По точкам',
        rows: [['Точка', 'Проверок', 'Средний %', 'Средний балл'], ...r.byPoint.map((g) => [g.label, g.count, g.avgPercent, g.avgScore])],
      });
      sheets.push({
        name: 'Динамика',
        rows: [['Дата', 'Проверок', 'Средний %'], ...r.trend.map((t) => [t.date, t.count, t.percent])],
      });
    } else if (kind === 'problem-items') {
      const r = problemItemsReport(filters);
      sheets.push({
        name: 'Проблемные пункты',
        rows: [
          ['Пункт', 'Тип', 'Шаблон', 'Ответов', 'Провалов', '% провалов', 'Проблемная точка'],
          ...r.items.map((x) => [x.title, ITEM_TYPES[x.type] || x.type, x.templateName, x.answered, x.failed, x.failRate, x.worstPoint]),
        ],
      });
    } else {
      fail(404, 'Неизвестный отчёт');
    }

    // шапка отчёта: строка 1 — название и период, строка 2 — заголовки таблицы
    for (const s of sheets) {
      s.rows.unshift([`${title}. Период: ${period}`]);
      s.titleRows = 1;
      s.headerRows = 1;
    }
    const buf = buildXlsx(sheets);
    const fname = `${kind}-${dateKey(range.from)}_${dateKey(range.to)}.xlsx`;
    return sendFile(res, buf, fname, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  if (seg[0] === 'dashboard' && method === 'GET') {
    requireAdmin(ctx);
    return send(res, 200, dashboard(new Date()));
  }

  if (seg[0] === 'scheduler' && seg[1] === 'tick' && method === 'POST') {
    requireAdmin(ctx);
    const changed = tick(new Date());
    return send(res, 200, { ok: true, changed });
  }

  fail(404, 'Не найдено');
}

/* ------------------------------ хелперы ------------------------------ */

/**
 * Приводит ответы к типам пунктов шаблона и отбрасывает мусор:
 * значение вне диапазона шкалы, нечисло в числовом пункте, чужой путь к фото.
 */
function sanitizeAnswers(answers, items = []) {
  if (!Array.isArray(answers)) return [];
  const byId = new Map((items || []).map((i) => [i.id, i]));
  return answers.map((a) => {
    const item = byId.get(str(a.itemId, 60));
    const raw = a.value;
    let value = null;
    if (item) {
      if (item.type === 'yesno') {
        value = raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : null;
      } else if (item.type === 'scale') {
        const n = Math.round(Number(raw));
        value = Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
      } else if (item.type === 'number') {
        const n = Number(raw);
        value = raw !== null && raw !== '' && Number.isFinite(n) ? n : null;
      }
    }
    return {
      itemId: str(a.itemId, 60),
      value,
      text: str(a.text, 3000),
      photos: Array.isArray(a.photos)
        ? a.photos
            .map((p) => str(p, 300))
            .filter((p) => /^\/uploads\/[A-Za-z0-9._-]+$/.test(p))
            .slice(0, 5)
        : [],
      updatedAt: nowIso(),
    };
  });
}

function assignmentBrief(a) {
  const db = get();
  const point = db.points.find((p) => p.id === a.pointId);
  const user = db.users.find((u) => u.id === a.userId);
  return {
    id: a.id,
    templateId: a.templateId,
    templateName: a.templateName,
    templateCategory: a.templateCategory,
    pointId: a.pointId,
    pointName: point?.name || '—',
    userId: a.userId,
    userName: user?.name || '—',
    shift: a.shift,
    date: a.date,
    deadlineAt: a.deadlineAt,
    status: effectiveStatus(a),
    submittedAt: a.submittedAt,
    submittedLate: !!a.submittedLate,
    percent: a.score?.percent ?? null,
    score: a.score?.score ?? null,
    maxScore: a.score?.maxScore ?? null,
    itemsCount: (a.items || []).length,
    answered: (a.answers || []).filter((x) => x.value !== null || x.text || (x.photos || []).length).length,
    reviewedAt: a.reviewedAt,
    source: a.source,
  };
}

function assignmentFull(a) {
  const db = get();
  const point = db.points.find((p) => p.id === a.pointId);
  const user = db.users.find((u) => u.id === a.userId);
  return {
    ...a,
    status: effectiveStatus(a),
    pointName: point?.name || '—',
    userName: user?.name || '—',
    template: { id: a.templateId, name: a.templateName, category: a.templateCategory, items: a.items },
    score: a.score,
  };
}

function bootstrap(user) {
  const db = get();
  const isAdmin = user.role === 'admin';
  const points = db.points.filter((p) => p.active !== false || isAdmin);
  const users = isAdmin
    ? db.users.map(publicUser)
    : [publicUser(user)];
  return {
    user: publicUser(user),
    points: points.map((p) => ({ id: p.id, name: p.name, address: p.address || '', active: p.active !== false })),
    users,
    templates: db.templates
      .filter((t) => !t.archived)
      .map((t) => ({ id: t.id, name: t.name, category: t.category || '', summary: templateSummary(t) })),
    unread: unreadCount(user.id),
    constants: { deadlineMin: DEADLINE_MIN, deadlineMax: DEADLINE_MAX, statuses: STATUS_LABELS, itemTypes: ITEM_TYPES },
    serverTime: nowIso(),
  };
}

export { HttpError };
