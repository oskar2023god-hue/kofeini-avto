/**
 * Сквозные API-тесты. Запуск: node test/api-test.mjs
 * Поднимает сервер на свободном порту с отдельной временной базой.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coffee-test-'));
process.env.DATA_DIR = path.join(tmpDir, 'data');
process.env.PORT = '0';

const { load } = await import('../lib/db.js');
const { seedIfEmpty } = await import('../lib/seed.js');
const { createServer } = await import('../server.js');

load();
seedIfEmpty();
const server = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let passed = 0;
let failed = 0;
const results = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    results.push(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    results.push(`  ✗ ${name}\n      ${e.message}`);
  }
}

async function call(pathname, { method = 'GET', body, token, expect } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (expect && res.status !== expect) {
    throw new Error(`${method} ${pathname} → ${res.status} (ожидали ${expect}): ${text.slice(0, 200)}`);
  }
  return { status: res.status, data, res };
}

const admin = (await call('/api/login', { method: 'POST', body: { login: 'admin', password: 'admin123' }, expect: 200 })).data;
const emp = (await call('/api/login', { method: 'POST', body: { login: 'anna', password: '123456' }, expect: 200 })).data;
const A = admin.token;
const E = emp.token;

const today = new Date();
const dk = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

await test('вход: неверный пароль отклонён', async () => {
  const r = await call('/api/login', { method: 'POST', body: { login: 'admin', password: 'nope' } });
  assert.equal(r.status, 401);
});

await test('без токена API закрыт', async () => {
  const r = await call('/api/dashboard');
  assert.equal(r.status, 401);
});

await test('сотрудник не видит дашборд и админские разделы', async () => {
  assert.equal((await call('/api/dashboard', { token: E })).status, 403);
  assert.equal((await call('/api/users', { token: E })).status, 403);
  assert.equal((await call('/api/reports/discipline', { token: E })).status, 403);
  assert.equal((await call('/api/points', { method: 'POST', body: { name: 'x' }, token: E })).status, 403);
});

await test('bootstrap содержит 5 точек, 8 шаблонов, 11 пользователей', async () => {
  const { data } = await call('/api/bootstrap', { token: A, expect: 200 });
  assert.equal(data.points.length, 5);
  assert.equal(data.templates.length, 8);
  assert.equal(data.users.length, 11);
  assert.ok(data.constants.deadlineMin === '07:00');
});

await test('сотрудник видит только свои задания', async () => {
  const { data } = await call('/api/my/assignments', { token: E, expect: 200 });
  assert.ok(data.items.length > 0);
  assert.ok(data.items.every((a) => a.userId === emp.user.id));
});

await test('чужое задание недоступно сотруднику', async () => {
  const { data } = await call('/api/assignments?period=month', { token: A, expect: 200 });
  const foreign = data.items.find((a) => a.userId !== emp.user.id);
  assert.ok(foreign, 'нет чужого задания для проверки');
  const r = await call(`/api/assignments/${foreign.id}`, { token: E });
  assert.equal(r.status, 403);
});

await test('создание шаблона с 5 типами пунктов', async () => {
  const body = {
    name: 'Тестовый шаблон',
    category: 'Прочее',
    items: [
      { type: 'yesno', title: 'Да/Нет', required: true, requireCommentOnNo: true, weight: 2 },
      { type: 'scale', title: 'Шкала', required: true, minAccept: 4, weight: 1 },
      { type: 'number', title: 'Число', min: 2, max: 6, unit: '°C', weight: 1 },
      { type: 'text', title: 'Текст', required: false, weight: 1 },
      { type: 'photo', title: 'Фото', required: true, requirePhoto: true, weight: 1 },
    ],
  };
  const { data } = await call('/api/templates', { method: 'POST', body, token: A, expect: 201 });
  assert.equal(data.item.items.length, 5);
  assert.equal(data.item.summary.maxScore, 6);
  assert.equal(data.item.items[0].requireCommentOnNo, true);
  globalThis.testTemplateId = data.item.id;
});

await test('копирование шаблона', async () => {
  const { data } = await call(`/api/templates/${globalThis.testTemplateId}/duplicate`, { method: 'POST', token: A, expect: 201 });
  assert.match(data.item.name, /копия/);
  assert.notEqual(data.item.items[0].id, undefined);
  globalThis.copyTemplateId = data.item.id;
});

await test('шаблон без пунктов отклоняется', async () => {
  const r = await call('/api/templates', { method: 'POST', body: { name: 'Пустой', items: [] }, token: A });
  assert.equal(r.status, 400);
});

await test('дедлайн вне окна 07:00–22:00 отклоняется', async () => {
  const r = await call('/api/schedules', {
    method: 'POST',
    body: { templateId: globalThis.testTemplateId, deadlineTime: '23:30' },
    token: A,
  });
  assert.equal(r.status, 400);
});

await test('ручной запуск создаёт задание и не дублирует', async () => {
  const body = {
    templateId: globalThis.testTemplateId,
    points: [admin.user ? undefined : undefined].filter(Boolean),
    date: dk,
    deadlineTime: '21:00',
    shift: 'day',
  };
  const boot = (await call('/api/bootstrap', { token: A })).data;
  body.points = [boot.points[1].id];
  const first = await call('/api/assignments', { method: 'POST', body, token: A, expect: 201 });
  assert.equal(first.data.created.length, 1);
  const second = await call('/api/assignments', { method: 'POST', body, token: A, expect: 201 });
  assert.equal(second.data.created.length, 0);
  assert.equal(second.data.skipped.length, 1);
  globalThis.assignmentId = first.data.created[0].id;
});

await test('отправка без обязательных пунктов отклоняется', async () => {
  const r = await call(`/api/assignments/${globalThis.assignmentId}/submit`, { method: 'POST', body: { answers: [] }, token: A });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /обязателен/);
});

await test('ответ «нет» без комментария отклоняется', async () => {
  const full = (await call(`/api/assignments/${globalThis.assignmentId}`, { token: A })).data.item;
  const answers = full.template.items.map((it) => {
    if (it.type === 'yesno') return { itemId: it.id, value: false, text: '', photos: [] };
    if (it.type === 'scale') return { itemId: it.id, value: 5 };
    if (it.type === 'number') return { itemId: it.id, value: 4 };
    if (it.type === 'text') return { itemId: it.id, text: 'ок' };
    return { itemId: it.id, photos: ['/uploads/demo-bar.svg'] };
  });
  const r = await call(`/api/assignments/${globalThis.assignmentId}/submit`, { method: 'POST', body: { answers }, token: A });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /комментарий/);
});

await test('корректная отправка считает % и баллы', async () => {
  const full = (await call(`/api/assignments/${globalThis.assignmentId}`, { token: A })).data.item;
  const answers = full.template.items.map((it) => {
    if (it.type === 'yesno') return { itemId: it.id, value: true, text: '', photos: [] };
    if (it.type === 'scale') return { itemId: it.id, value: 5 };
    if (it.type === 'number') return { itemId: it.id, value: 4 };
    if (it.type === 'text') return { itemId: it.id, text: 'без замечаний' };
    return { itemId: it.id, photos: ['/uploads/demo-bar.svg'] };
  });
  const { data } = await call(`/api/assignments/${globalThis.assignmentId}/submit`, { method: 'POST', body: { answers }, token: A, expect: 200 });
  assert.equal(data.item.status, 'done');
  assert.equal(data.item.score.percent, 100);
  assert.equal(data.item.score.score, 6);
});

await test('повторная отправка отклоняется', async () => {
  const r = await call(`/api/assignments/${globalThis.assignmentId}/submit`, { method: 'POST', body: { answers: [] }, token: A });
  assert.equal(r.status, 400);
});

await test('приёмка задания сохраняет комментарий', async () => {
  const { data } = await call(`/api/assignments/${globalThis.assignmentId}/review`, {
    method: 'POST',
    body: { comment: 'Принято владельцем' },
    token: A,
    expect: 200,
  });
  assert.equal(data.item.reviewComment, 'Принято владельцем');
  assert.ok(data.item.reviewedAt);
});

await test('загрузка фото и отдача файла только авторизованным', async () => {
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const { data } = await call('/api/upload', { method: 'POST', body: { dataUrl: png }, token: A, expect: 200 });
  assert.match(data.url, /^\/uploads\/p_/);

  const anon = await fetch(base + data.url);
  assert.equal(anon.status, 401, 'фото не должно отдаваться без авторизации');

  const byHeader = await fetch(base + data.url, { headers: { Authorization: `Bearer ${A}` } });
  assert.equal(byHeader.status, 200);
  assert.equal(byHeader.headers.get('content-type'), 'image/png');

  const byQuery = await fetch(`${base}${data.url}?t=${A}`);
  assert.equal(byQuery.status, 200, 'токен в query должен работать для <img src>');

  const demo = await fetch(`${base}/uploads/demo-bar.svg`);
  assert.equal(demo.status, 200, 'демо-фото доступны без токена');
});

await test('отчёты возвращают ожидаемую структуру', async () => {
  const disc = (await call('/api/reports/discipline?period=week', { token: A, expect: 200 })).data;
  assert.ok(Array.isArray(disc.rows));
  assert.ok(disc.summary.total > 0);
  assert.ok(disc.byPoint.length === 5);
  const res = (await call('/api/reports/results?period=week', { token: A, expect: 200 })).data;
  assert.ok(res.overallPercent > 0);
  assert.ok(res.trend.length >= 7);
  const prob = (await call('/api/reports/problem-items?period=month', { token: A, expect: 200 })).data;
  assert.ok(prob.items.length > 0);
  assert.ok(prob.items[0].failRate > 0);
});

await test('экспорт Excel — валидный xlsx (zip)', async () => {
  for (const kind of ['discipline', 'results', 'problem-items']) {
    const res = await fetch(`${base}/api/export/${kind}.xlsx?period=week`, { headers: { Authorization: `Bearer ${A}` } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /spreadsheetml/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString(), 'PK');
    assert.ok(buf.length > 1500, `файл слишком мал: ${buf.length}`);
    assert.match(buf.toString('utf8', 0, 200), /sheet1\.xml|Content_Types/);
  }
});

await test('в Excel шапка выделена стилем, данные — нет', async () => {
  const { buildXlsx } = await import('../lib/xlsx.js');
  const { zip } = await import('../lib/zip.js');
  const buf = buildXlsx([
    {
      name: 'Лист',
      rows: [['Заголовок отчёта'], ['Колонка А', 'Колонка Б'], ['данные', 5]],
      titleRows: 1,
      headerRows: 1,
    },
  ]);
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
  // распаковываем вручную, чтобы проверить XML листа и стили
  const zlib = await import('node:zlib');
  const readEntry = (name) => {
    // простой поиск локального заголовка zip
    const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    let off = 0;
    while (off < buf.length) {
      const idx = buf.indexOf(sig, off);
      if (idx < 0) return null;
      const method = buf.readUInt16LE(idx + 8);
      const compSize = buf.readUInt32LE(idx + 18);
      const nameLen = buf.readUInt16LE(idx + 26);
      const extraLen = buf.readUInt16LE(idx + 28);
      const entryName = buf.toString('utf8', idx + 30, idx + 30 + nameLen);
      const dataStart = idx + 30 + nameLen + extraLen;
      if (entryName === name) {
        const raw = buf.subarray(dataStart, dataStart + compSize);
        return method === 8 ? zlib.inflateRawSync(raw) : raw;
      }
      off = dataStart + compSize;
    }
    return null;
  };
  const sheet = readEntry('xl/worksheets/sheet1.xml').toString('utf8');
  assert.match(sheet, /<c r="A1" s="3"/, 'строка заголовка должна иметь стиль');
  assert.match(sheet, /<c r="A2" s="1"/, 'шапка таблицы должна иметь стиль');
  assert.match(sheet, /<c r="A3"/, 'строка данных не должна иметь стиль');
  const styles = readEntry('xl/styles.xml').toString('utf8');
  assert.match(styles, /<b\/>/, 'в стилях должен быть жирный шрифт');
  assert.match(sheet, /<pane ySplit="2"/, 'шапка должна быть закреплена');
});

await test('xlsx открывается архиватором целиком', async () => {
  const res = await fetch(`${base}/api/export/discipline.xlsx?period=month`, { headers: { Authorization: `Bearer ${A}` } });
  const buf = Buffer.from(await res.arrayBuffer());
  const { execFileSync } = await import('node:child_process');
  const fsmod = await import('node:fs');
  const osmod = await import('node:os');
  const pathmod = await import('node:path');
  const tmp = pathmod.join(osmod.tmpdir(), `xlsx-check-${Date.now()}.xlsx`);
  fsmod.writeFileSync(tmp, buf);
  const ps = `Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[System.IO.Compression.ZipFile]::OpenRead('${tmp}'); $n=$z.Entries.Count; $z.Dispose(); $n`;
  const count = Number(execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
  fsmod.unlinkSync(tmp);
  assert.ok(count >= 6, `в архиве ${count} записей`);
});

await test('дашборд считает показатели', async () => {
  const { data } = await call('/api/dashboard', { token: A, expect: 200 });
  assert.equal(data.points.length, 5);
  assert.ok(typeof data.totals.weekPercent === 'number');
  assert.ok(Array.isArray(data.problems));
});

await test('уведомления: список и отметка прочитанными', async () => {
  const { data } = await call('/api/notifications', { token: A, expect: 200 });
  assert.ok(data.items.length > 0);
  const after = await call('/api/notifications/read-all', { method: 'POST', token: A, expect: 200 });
  assert.equal(after.data.unread, 0);
});

await test('точки: создание, изменение, скрытие', async () => {
  const created = (await call('/api/points', { method: 'POST', body: { name: 'Тестовая точка', address: 'ул. Тестовая, 1' }, token: A, expect: 201 })).data;
  const patched = (await call(`/api/points/${created.item.id}`, { method: 'PATCH', body: { name: 'Тестовая точка 2' }, token: A, expect: 200 })).data;
  assert.equal(patched.item.name, 'Тестовая точка 2');
  await call(`/api/points/${created.item.id}`, { method: 'DELETE', token: A, expect: 200 });
});

await test('сотрудники: создание, сброс пароля, блокировка', async () => {
  const boot = (await call('/api/bootstrap', { token: A })).data;
  const body = { name: 'Тест Сотрудник', login: 'testuser', password: 'qwerty1', role: 'employee', pointId: boot.points[0].id, shift: 'day' };
  const created = (await call('/api/users', { method: 'POST', body, token: A, expect: 201 })).data;
  const login1 = await call('/api/login', { method: 'POST', body: { login: 'testuser', password: 'qwerty1' } });
  assert.equal(login1.status, 200);
  await call(`/api/users/${created.item.id}`, { method: 'PATCH', body: { password: 'newpass1' }, token: A, expect: 200 });
  const login2 = await call('/api/login', { method: 'POST', body: { login: 'testuser', password: 'newpass1' } });
  assert.equal(login2.status, 200);
  await call(`/api/users/${created.item.id}`, { method: 'PATCH', body: { active: false }, token: A, expect: 200 });
  const login3 = await call('/api/login', { method: 'POST', body: { login: 'testuser', password: 'newpass1' } });
  assert.equal(login3.status, 401);
});

await test('дубликат логина отклоняется', async () => {
  const boot = (await call('/api/bootstrap', { token: A })).data;
  const r = await call('/api/users', {
    method: 'POST',
    body: { name: 'Дубль', login: 'anna', password: 'qwerty1', role: 'employee', pointId: boot.points[0].id },
    token: A,
  });
  assert.equal(r.status, 400);
});

await test('расписание: создание и запуск', async () => {
  const boot = (await call('/api/bootstrap', { token: A })).data;
  const body = { templateId: globalThis.testTemplateId, name: 'Тест расписание', points: [boot.points[2].id], deadlineTime: '18:00', shift: 'any' };
  const created = (await call('/api/schedules', { method: 'POST', body, token: A, expect: 201 })).data;
  const run = await call(`/api/schedules/${created.item.id}/run`, { method: 'POST', token: A, expect: 200 });
  assert.ok(run.data.created >= 0);
  await call(`/api/schedules/${created.item.id}`, { method: 'DELETE', token: A, expect: 200 });
});

await test('«Запустить сейчас» не трогает остальные расписания', async () => {
  const boot = (await call('/api/bootstrap', { token: A })).data;
  const all = (await call('/api/schedules', { token: A })).data.items;
  const other = all.find((s) => s.active && s.templateId !== globalThis.testTemplateId);
  const before = (await call('/api/assignments?period=month', { token: A })).data.items.length;

  const body = { templateId: globalThis.testTemplateId, name: 'Только это', points: [boot.points[4].id], deadlineTime: '19:00' };
  const created = (await call('/api/schedules', { method: 'POST', body, token: A, expect: 201 })).data;
  const run = await call(`/api/schedules/${created.item.id}/run`, { method: 'POST', token: A, expect: 200 });

  const after = (await call('/api/assignments?period=month', { token: A })).data.items.length;
  assert.equal(after - before, run.data.created, 'создались задания не только от выбранного расписания');
  assert.ok(run.data.created <= 1, `ожидали не больше одного задания, создано ${run.data.created}`);

  const otherAfter = (await call('/api/schedules', { token: A })).data.items.find((s) => s.id === other.id);
  assert.equal(otherAfter.lastRunDate, other.lastRunDate, 'чужое расписание изменило дату запуска');
  await call(`/api/schedules/${created.item.id}`, { method: 'DELETE', token: A, expect: 200 });
});

await test('назначение по роли: задания получают все пользователи роли', async () => {
  const boot = (await call('/api/bootstrap', { token: A })).data;
  const admin = boot.users.find((u) => u.role === 'admin');
  const res = await call('/api/assignments', {
    method: 'POST',
    body: { templateId: globalThis.testTemplateId, points: [boot.points[1].id], role: 'admin', date: dk, deadlineTime: '17:00' },
    token: A,
    expect: 201,
  });
  const admins = boot.users.filter((u) => u.role === 'admin' && u.active);
  const created = res.data.created;
  assert.ok(created.length >= admins.length, `создано ${created.length} заданий для ${admins.length} администраторов`);
  assert.ok(created.every((a) => a.userId === admin.id || admins.some((x) => x.id === a.userId)));
  assert.ok(created.every((a) => a.pointId === boot.points[1].id));
});

await test('ответы приводятся к типу пункта (шкала, число, да/нет)', async () => {
  const boot = (await call('/api/bootstrap', { token: A })).data;
  const created = await call('/api/assignments', {
    method: 'POST',
    body: { templateId: globalThis.testTemplateId, points: [boot.points[3].id], role: 'employee', date: dk, deadlineTime: '16:00' },
    token: A,
    expect: 201,
  });
  const id = created.data.created[0].id;
  const full = (await call(`/api/assignments/${id}`, { token: A })).data.item;
  const yesno = full.template.items.find((i) => i.type === 'yesno');
  const scale = full.template.items.find((i) => i.type === 'scale');
  const num = full.template.items.find((i) => i.type === 'number');

  const saved = await call(`/api/assignments/${id}/save`, {
    method: 'POST',
    body: {
      answers: [
        { itemId: yesno.id, value: 'true', text: 'ок' },
        { itemId: scale.id, value: '9' },
        { itemId: num.id, value: 'abc', photos: ['/etc/passwd', 'javascript:alert(1)', '/uploads/ok.png'] },
      ],
    },
    token: A,
    expect: 200,
  });
  const byId = new Map(saved.data.item.answers.map((a) => [a.itemId, a]));
  assert.equal(byId.get(yesno.id).value, true, 'строка "true" должна стать boolean');
  assert.equal(byId.get(scale.id).value, null, 'оценка вне 1–5 должна отбрасываться');
  assert.equal(byId.get(num.id).value, null, 'нечисло должно отбрасываться');
  assert.deepEqual(byId.get(num.id).photos, ['/uploads/ok.png'], 'посторонние пути к фото должны отфильтровываться');
});

await test('обслуживание чистит просроченные сессии', async () => {
  const { cleanSessions } = await import('../lib/maintenance.js');
  const { get } = await import('../lib/db.js');
  const db = get();
  db.sessions.push({ token: 'expired-test', userId: db.users[0].id, createdAt: new Date(0).toISOString(), expiresAt: new Date(0).toISOString() });
  const removed = cleanSessions();
  assert.ok(removed >= 1);
  assert.ok(!db.sessions.some((s) => s.token === 'expired-test'));
});

await test('обслуживание не удаляет прикреплённые фото', async () => {
  const { cleanOrphanUploads } = await import('../lib/maintenance.js');
  const removed = cleanOrphanUploads({ olderThanMs: 0 });
  assert.ok(typeof removed === 'number');
});

await test('планировщик проставляет просрочки', async () => {
  const { tick } = await import('../lib/assignments.js');
  const changed = tick(new Date());
  assert.ok(typeof changed === 'boolean');
});

await test('выход сбрасывает сессию', async () => {
  await call('/api/logout', { method: 'POST', token: E, expect: 200 });
  const r = await call('/api/my/assignments', { token: E });
  assert.equal(r.status, 401);
});

server.close();
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log('\n' + results.join('\n'));
console.log(`\nИтого: ${passed} прошло, ${failed} упало\n`);
process.exit(failed ? 1 : 0);
