/**
 * Снимает скриншоты основных экранов в screenshots/.
 * Запуск: node test/screenshots.mjs [baseUrl]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const PORT = 9500 + Math.floor(Math.random() * 300);
const OUT = path.join(process.cwd(), 'screenshots');
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

fs.mkdirSync(OUT, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'coffee-shots-'));
const chrome = spawn(
  CHROME,
  ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--disable-extensions', '--hide-scrollbars', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.on('exit', () => chrome.kill());

let ver = null;
for (let i = 0; i < 100 && !ver; i += 1) {
  try {
    ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  } catch {}
  await sleep(200);
}
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pend = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) {
    const p = pend.get(m.id);
    pend.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  }
};
const send = (method, params = {}, sid) =>
  new Promise((res, rej) => {
    const i = ++id;
    pend.set(i, { resolve: res, reject: rej });
    ws.send(JSON.stringify({ id: i, method, params, sessionId: sid }));
    setTimeout(() => pend.has(i) && (pend.delete(i), rej(new Error('timeout ' + method))), 25000);
  });

const target = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: S } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
const ev = async (x) => {
  for (let i = 0; i < 10; i += 1) {
    try {
      const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, S);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    } catch (e) {
      await sleep(300);
    }
  }
  return undefined;
};
const waitFor = async (expr, t = 15000) => {
  const s = Date.now();
  while (Date.now() - s < t) {
    if (await ev(expr)) return true;
    await sleep(200);
  }
  return false;
};

await send('Page.enable', {}, S);
await send('Runtime.enable', {}, S);
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 940, deviceScaleFactor: 1, mobile: false }, S);

async function shot(name, { full = false } = {}) {
  const params = { format: 'png', captureBeyondViewport: full };
  if (full) {
    const { contentSize } = await send('Page.getLayoutMetrics', {}, S);
    params.clip = { x: 0, y: 0, width: 1440, height: Math.min(contentSize.height, 4000), scale: 1 };
  }
  const { data } = await send('Page.captureScreenshot', params, S);
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  console.log('  ✓', `${name}.png`);
}

await ev(`location.href = ${JSON.stringify(BASE)}`);
await waitFor(`!!document.querySelector('.login-box')`, 20000);
await sleep(600);
await shot('01-login');

// админ
await ev(`(() => { document.querySelector('#login-input').value='admin'; document.querySelector('#pass-input').value='admin123'; document.querySelector('form.login-box').requestSubmit(); return 1; })()`);
await waitFor(`!!document.querySelector('.kpi .value')`, 20000);
await sleep(1200);
await shot('02-dashboard');

await ev(`location.hash='#/assignments'`);
await waitFor(`document.querySelectorAll('table.table tbody tr').length > 0`, 15000);
await sleep(900);
await shot('03-assignments');

await ev(`document.querySelector('table.table tbody tr').click()`);
await waitFor(`!!document.querySelector('.modal .check-item')`, 12000);
await sleep(500);
await shot('04-assignment-detail');
await ev(`document.querySelector('.modal-head button').click()`);

await ev(`location.hash='#/templates'`);
await waitFor(`document.querySelectorAll('.tpl-card').length > 0`, 12000);
await sleep(700);
await shot('05-templates');

await ev(`document.querySelector('.tpl-card').click()`);
await waitFor(`!!document.querySelector('.item-editor')`, 12000);
await sleep(700);
await shot('06-template-editor', { full: true });

await ev(`location.hash='#/reports'`);
await waitFor(`!!document.querySelector('.tabs')`, 12000);
await sleep(1500);
await shot('07-report-discipline', { full: true });

await ev(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Результаты')).click()`);
await waitFor(`document.body.innerText.includes('Динамика по дням')`, 15000);
await sleep(1200);
await shot('08-report-results', { full: true });

await ev(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Проблемные')).click()`);
await waitFor(`/% провалов/i.test(document.body.innerText)`, 15000);
await sleep(900);
await shot('09-report-problems', { full: true });

await ev(`location.hash='#/admin'`);
await waitFor(`document.querySelectorAll('table.table tbody tr').length > 0`, 12000);
await sleep(700);
await shot('10-admin-points');

await ev(`[...document.querySelectorAll('.tab')].find(b => b.textContent.includes('Расписания')).click()`);
await sleep(1000);
await shot('11-admin-schedules');

// сотрудник
await ev(`(async () => {
  const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'anna', password: '123456' }) });
  const d = await r.json();
  localStorage.setItem('coffee.token', d.token);
  return 1;
})()`);
await ev(`location.hash = '#/my'`);
await ev(`location.reload()`).catch(() => {});
await waitFor(`!!document.querySelector('.task-card')`, 20000);
await sleep(900);
await shot('12-employee-tasks');

await ev(`document.querySelector('.task-card').click()`);
await waitFor(`!!document.querySelector('.check-item')`, 12000);
await sleep(800);
await shot('13-employee-fill', { full: true });

ws.close();
chrome.kill();
console.log('\nГотово: папка screenshots/');
process.exit(0);
