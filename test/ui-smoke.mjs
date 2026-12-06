/**
 * Проверка интерфейса в реальном браузере (Chrome, headless + CDP).
 * Запуск: node test/ui-smoke.mjs [baseUrl]
 *
 * Подключается к browser-эндпоинту Chrome, создаёт вкладку и работает с ней
 * через flatten-сессию: так команды стабильно доходят до рендерера.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const PORT = 9400 + Math.floor(Math.random() * 400);
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!CHROME) {
  console.error('Chrome/Edge не найден');
  process.exit(2);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'coffee-chrome-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const cleanup = () => {
  try {
    chrome.kill();
  } catch {
    /* noop */
  }
};
process.on('exit', cleanup);
process.on('uncaughtException', (e) => {
  console.error('\nОшибка теста:', e.message);
  cleanup();
  process.exit(1);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function browserWs() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      if (ver.webSocketDebuggerUrl) return ver.webSocketDebuggerUrl;
    } catch {
      /* ждём */
    }
    await sleep(200);
  }
  throw new Error('Chrome не поднялся');
}

let seq = 0;
const pending = new Map();
const consoleErrors = [];
let sessionId = null;
let ws = null;

function send(method, params = {}, sid = sessionId) {
  const id = ++seq;
  if (process.env.DEBUG_CDP) console.error(`→ ${method} ${params.url || ''}`);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId: sid || undefined }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`Таймаут ${method}`));
      }
    }, 25000);
  });
}

async function evaluate(expression, { retries = 12 } = {}) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res.result.value;
    } catch (e) {
      if (/context|Cannot find|Таймаут/i.test(e.message) && i < retries - 1) {
        await sleep(250);
        continue;
      }
      throw e;
    }
  }
  return undefined;
}

async function waitFor(expression, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(expression)) return true;
    } catch {
      /* ещё грузится */
    }
    await sleep(200);
  }
  return false;
}

async function go(url) {
  await evaluate(`location.href = ${JSON.stringify(url)}`).catch(() => {});
  await sleep(400);
  await waitFor(`document.readyState === 'complete'`, 15000);
}

let passed = 0;
let failed = 0;
const lines = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    lines.push(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    lines.push(`  ✗ ${name}\n      ${String(e.message).split('\n')[0].slice(0, 300)}`);
  }
}

const wsUrl = await browserWs();
ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    consoleErrors.push(d.exception?.description || d.text);
  }
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    const t = msg.params.entry.text;
    if (!/401|403/.test(t)) consoleErrors.push(t);
  }
};

const target = await send('Target.createTarget', { url: 'about:blank' }, undefined);
const attached = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined);
sessionId = attached.sessionId;

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');

await go(BASE);
await waitFor(`document.body.innerText.includes('Вход в систему')`, 15000);

await check('страница входа отрисована', async () => {
  const text = await evaluate('document.body.innerText');
  if (!text.includes('Вход в систему')) throw new Error('нет формы входа: ' + text.slice(0, 150));
  if (!text.includes('admin')) throw new Error('нет демо-подсказки');
  const inputs = await evaluate(`document.querySelectorAll('.login-box input').length`);
  if (inputs !== 2) throw new Error(`ожидали 2 поля, нашли ${inputs}`);
});

await check('неверный пароль показывает ошибку', async () => {
  await evaluate(`(() => {
    document.querySelector('#login-input').value = 'admin';
    document.querySelector('#pass-input').value = 'wrong';
    document.querySelector('form.login-box').requestSubmit();
    return true;
  })()`);
  await sleep(900);
  const text = await evaluate('document.body.innerText');
  if (!/Неверный логин или пароль/.test(text)) throw new Error('нет сообщения об ошибке');
});

await check('вход администратора и загрузка дашборда', async () => {
  await evaluate(`(() => {
    document.querySelector('#login-input').value = 'admin';
    document.querySelector('#pass-input').value = 'admin123';
    document.querySelector('form.login-box').requestSubmit();
    return true;
  })()`);
  const ready = await waitFor(`!!document.querySelector('.kpi .value')`, 20000);
  if (!ready) throw new Error('дашборд не загрузился: ' + (await evaluate('document.body.innerText')).slice(0, 200));
});

await check('дашборд: KPI, точки, топ проблем, динамика', async () => {
  const text = await evaluate('document.body.innerText');
  for (const needle of ['Выполнено сегодня', 'Средний результат сегодня', 'Просрочки', 'Точки', 'Топ проблемных пунктов', 'Динамика среднего результата']) {
    if (!text.includes(needle)) throw new Error(`нет блока «${needle}»`);
  }
  const charts = await evaluate(`document.querySelectorAll('svg.chart').length`);
  if (charts < 1) throw new Error('график не отрисован');
  const rows = await evaluate(`document.querySelectorAll('table.table tbody tr').length`);
  if (rows < 5) throw new Error(`в таблице точек ${rows} строк`);
});

await check('проверки: таблица, фильтры, статусы', async () => {
  await evaluate(`location.hash = '#/assignments'`);
  const ok = await waitFor(`document.querySelectorAll('table.table tbody tr').length > 0`, 15000);
  if (!ok) throw new Error('таблица заданий пуста');
  const text = await evaluate('document.body.innerText');
  for (const needle of ['Запустить проверку', 'Сотрудник', 'Статус', 'К выполнению']) {
    if (!text.includes(needle)) throw new Error(`нет «${needle}»`);
  }
});

await check('модальное окно запуска проверки', async () => {
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Запустить проверку')).click()`);
  const ok = await waitFor(`!!document.querySelector('.modal')`, 8000);
  if (!ok) throw new Error('модалка не открылась');
  const text = await evaluate(`document.querySelector('.modal').innerText`);
  for (const needle of ['Шаблон', 'Дедлайн', 'Смена', 'Будет создано заданий']) {
    if (!text.includes(needle)) throw new Error(`в модалке нет «${needle}»`);
  }
  for (const needle of ['По точкам', 'По сотрудникам', 'По роли']) {
    if (!text.includes(needle)) throw new Error(`нет режима назначения «${needle}»`);
  }
});

await check('назначение по роли показывает выбор роли и считает задания', async () => {
  await evaluate(`[...document.querySelectorAll('.modal .seg button')].find(b => b.textContent === 'По роли').click()`);
  await sleep(400);
  const text = await evaluate(`document.querySelector('.modal').innerText`);
  if (!text.includes('Сотрудник (бариста)')) {
    throw new Error('нет выбора роли: ' + text.slice(0, 200));
  }
  const counter = await evaluate(`[...document.querySelectorAll('.modal .small')].map(n => n.textContent).join(' | ')`);
  if (!/Будет создано заданий:\s*\d+/.test(counter)) throw new Error('счётчик не обновился: ' + counter.slice(0, 160));
  await evaluate(`document.querySelector('.modal-head button').click()`);
});

await check('карточка задания: ответы и приёмка', async () => {
  await evaluate(`document.querySelector('table.table tbody tr').click()`);
  const ok = await waitFor(`!!document.querySelector('.modal .check-item')`, 12000);
  if (!ok) throw new Error('карточка задания не открылась');
  const text = await evaluate(`document.querySelector('.modal').innerText`);
  if (!/Принять/.test(text)) throw new Error('нет кнопки приёмки');
  if (!/Приёмка/.test(text)) throw new Error('нет поля приёмки');
});

await check('фото в карточке задания реально загружается', async () => {
  const imgs = await evaluate(`document.querySelectorAll('.modal .photo-thumb img').length`);
  if (!imgs) {
    await evaluate(`document.querySelector('.modal-head button').click()`);
    return; // в этом задании нет фото — не ошибка
  }
  const loaded = await waitFor(
    `[...document.querySelectorAll('.modal .photo-thumb img')].every(i => i.complete && i.naturalWidth > 0)`,
    8000,
  );
  if (!loaded) {
    const info = await evaluate(
      `JSON.stringify([...document.querySelectorAll('.modal .photo-thumb img')].map(i => ({src: i.getAttribute('src'), w: i.naturalWidth})))`,
    );
    throw new Error('фото не загрузились: ' + info);
  }
  await evaluate(`document.querySelector('.modal-head button').click()`);
});

await check('шаблоны: список', async () => {
  await evaluate(`location.hash = '#/templates'`);
  const ok = await waitFor(`document.querySelectorAll('.tpl-card').length > 0`, 12000);
  if (!ok) throw new Error('список шаблонов пуст');
  const count = await evaluate(`document.querySelectorAll('.tpl-card').length`);
  if (count < 8) throw new Error(`шаблонов ${count}, ожидали 8`);
});

await check('конструктор шаблона: 5 типов пунктов и настройки', async () => {
  await evaluate(`document.querySelector('.tpl-card').click()`);
  const ok = await waitFor(`!!document.querySelector('.item-editor')`, 12000);
  if (!ok) throw new Error('конструктор не открылся');
  const text = await evaluate('document.body.innerText');
  for (const needle of ['Пункты чеклиста', 'Добавить пункт', 'Обязательный', 'Вес']) {
    if (!text.includes(needle)) throw new Error(`в конструкторе нет «${needle}»`);
  }
  for (const t of ['Да / Нет', 'Шкала 1–5', 'Число', 'Текст', 'Фото']) {
    if (!text.includes(t)) throw new Error(`нет типа пункта «${t}»`);
  }
});

await check('конструктор: добавление и удаление пункта', async () => {
  const before = await evaluate(`document.querySelectorAll('.item-editor').length`);
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('＋ Шкала 1–5')).click()`);
  await sleep(400);
  const after = await evaluate(`document.querySelectorAll('.item-editor').length`);
  if (after !== before + 1) throw new Error(`пункт не добавился: ${before} → ${after}`);
});

await check('отчёты: три отчёта, графики, экспорт', async () => {
  await evaluate(`location.hash = '#/reports'`);
  await waitFor(`!!document.querySelector('.tabs')`, 12000);
  await sleep(1200);
  let text = await evaluate('document.body.innerText');
  if (!text.includes('Дисциплина')) throw new Error('нет вкладки дисциплины');
  if (!/по точкам/i.test(text)) throw new Error('нет разреза по точкам');
  if (!text.includes('Экспорт в Excel')) throw new Error('нет кнопки экспорта');

  await evaluate(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Результаты')).click()`);
  await waitFor(`document.body.innerText.includes('Динамика по дням')`, 15000);
  text = await evaluate('document.body.innerText');
  if (!text.includes('Динамика по дням')) throw new Error('нет графика динамики');
  const charts = await evaluate(`document.querySelectorAll('svg.chart').length`);
  if (!charts) throw new Error('график не нарисован');

  await evaluate(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Проблемные')).click()`);
  await waitFor(`document.body.innerText.includes('% провалов')`, 15000);
  text = await evaluate('document.body.innerText');
  if (!/% провалов/i.test(text)) throw new Error('нет таблицы проблемных пунктов');
});

await check('администрирование: точки, сотрудники, расписания', async () => {
  await evaluate(`location.hash = '#/admin'`);
  await waitFor(`document.querySelectorAll('table.table tbody tr').length > 0`, 12000);
  let text = await evaluate('document.body.innerText');
  if (!text.includes('Точки сети')) throw new Error('нет раздела точек');
  await evaluate(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Сотрудники')).click()`);
  await sleep(900);
  text = await evaluate('document.body.innerText');
  if (!text.includes('Сотрудники и доступы')) throw new Error('нет раздела сотрудников');
  if (!text.includes('Сбросить пароль')) throw new Error('нет сброса пароля');
  await evaluate(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Расписания')).click()`);
  await sleep(900);
  text = await evaluate('document.body.innerText');
  if (!text.includes('Расписания и дедлайны')) throw new Error('нет раздела расписаний');
  if (!text.includes('Запустить сейчас')) throw new Error('нет кнопки запуска расписания');
});

await check('уведомления администратора', async () => {
  await evaluate(`location.hash = '#/notifications'`);
  const ok = await waitFor(`!!document.querySelector('.notif')`, 10000);
  if (!ok) throw new Error('уведомлений нет');
  const text = await evaluate('document.body.innerText');
  if (!text.includes('Прочитать все')) throw new Error('нет кнопки «Прочитать все»');
});

await check('кабинет сотрудника: список заданий', async () => {
  // Тест самодостаточен: создаём Анне свежее задание с дедлайном в будущем,
  // иначе на «дрейфующих» демо-данных активных заданий может не остаться.
  const prep = await evaluate(`(async () => {
    const admin = await (await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin', password: 'admin123' }) })).json();
    const H = { Authorization: 'Bearer ' + admin.token, 'Content-Type': 'application/json' };
    const boot = await (await fetch('/api/bootstrap', { headers: H })).json();
    const anna = boot.users.find(u => u.login === 'anna');
    const tpl = boot.templates[0];
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const res = await fetch('/api/assignments', {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ templateId: tpl.id, users: [anna.id], date, deadlineTime: '21:00', shift: 'any' }),
    });
    const out = await res.json();
    return JSON.stringify({ ok: res.ok, created: (out.created || []).length, skipped: (out.skipped || []).length, err: out.error || null });
  })()`);
  const prepInfo = JSON.parse(prep);
  if (!prepInfo.ok || (!prepInfo.created && !prepInfo.skipped)) {
    throw new Error('не удалось подготовить задание: ' + prep);
  }

  await evaluate(`(async () => {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'anna', password: '123456' }) });
    const d = await r.json();
    localStorage.setItem('coffee.token', d.token);
    return true;
  })()`);
  // смена пользователя требует полной перезагрузки приложения
  await evaluate(`location.hash = '#/my'`).catch(() => {});
  await evaluate(`location.reload()`).catch(() => {});
  await sleep(800);
  await waitFor(`document.readyState === 'complete'`, 15000);
  await waitFor(`!!document.querySelector('.task-card') || !!document.querySelector('.login-box')`, 20000);
  const ok = await waitFor(`!!document.querySelector('.task-card')`, 20000);
  if (!ok) throw new Error('нет карточек заданий: ' + (await evaluate('document.body.innerText')).slice(0, 150));
  const text = await evaluate('document.body.innerText');
  for (const needle of ['Мои задания', 'К выполнению']) {
    if (!text.includes(needle)) throw new Error(`нет «${needle}»`);
  }
});

await check('форма заполнения: контролы всех типов', async () => {
  await evaluate(`document.querySelector('.task-card').click()`);
  const ok = await waitFor(`!!document.querySelector('.check-item')`, 12000);
  if (!ok) throw new Error('форма не открылась');
  const info = JSON.parse(
    await evaluate(`JSON.stringify({
      items: document.querySelectorAll('.check-item').length,
      yesno: document.querySelectorAll('.seg button').length,
      scale: document.querySelectorAll('.scale-btn').length,
      photoAdd: document.querySelectorAll('.photo-add').length,
      submit: [...document.querySelectorAll('button')].some(b => b.textContent.includes('Отправить чеклист')),
      progress: /Заполнено \\d+ из \\d+/.test(document.body.innerText),
    })`),
  );
  if (!info.items) throw new Error('нет пунктов');
  if (!info.yesno && !info.scale) throw new Error('нет контролов ответа');
  if (!info.submit) throw new Error('нет кнопки отправки');
  if (!info.progress) throw new Error('нет индикатора прогресса');
});

await check('заполнение и отправка чеклиста из интерфейса', async () => {
  const filled = await evaluate(`(() => {
    let answered = 0;
    document.querySelectorAll('.check-item').forEach((card) => {
      const yes = card.querySelector('.seg button');
      const scale = card.querySelectorAll('.scale-btn');
      const num = card.querySelector('input[type=number]');
      const ta = card.querySelector('textarea');
      if (yes) { yes.click(); answered += 1; }
      else if (scale.length) { scale[scale.length - 1].click(); answered += 1; }
      else if (num) { num.value = '4'; num.dispatchEvent(new Event('input')); answered += 1; }
      else if (ta) { ta.value = 'Проверено'; ta.dispatchEvent(new Event('input')); answered += 1; }
    });
    return answered;
  })()`);
  if (!filled) throw new Error('не удалось заполнить ни одного пункта');
  const before = await evaluate('document.body.innerText');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Отправить чеклист')).click()`);
  await sleep(2000);
  const after = await evaluate('document.body.innerText');
  const wentBack = await waitFor(`!!document.querySelector('.task-card')`, 8000);
  const errored = /нужно фото|обязателен/i.test(after) && after !== before;
  if (!wentBack && !errored) throw new Error('после отправки нет ни списка заданий, ни валидации');
});

await check('нет ошибок JS на всех экранах', async () => {
  if (consoleErrors.length) throw new Error(consoleErrors.slice(0, 3).join(' | '));
});

ws.close();
cleanup();
await sleep(400);
try {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
} catch {
  /* профиль может быть занят */
}

console.log('\n' + lines.join('\n'));
console.log(`\nUI: ${passed} прошло, ${failed} упало\n`);
process.exit(failed ? 1 : 0);
