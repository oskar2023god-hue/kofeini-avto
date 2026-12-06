import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, get, flush, paths } from './lib/db.js';
import { handleApi, HttpError } from './lib/api.js';
import { tick } from './lib/assignments.js';
import { runMaintenance } from './lib/maintenance.js';
import { seedIfEmpty } from './lib/seed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

/** Проверяет токен сессии из заголовка Authorization или параметра ?t= (для <img src>). */
function hasValidToken(req, url) {
  const header = req.headers.authorization || '';
  let token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) token = url.searchParams.get('t') || '';
  if (!token) return false;
  const db = get();
  const s = db.sessions.find((x) => x.token === token);
  if (!s) return false;
  return new Date(s.expiresAt).getTime() > Date.now();
}

function serveStatic(req, res, url) {  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (process.env.LOG_REQUESTS) console.log(`${req.method} ${rel}`);

  // фото загруженные пользователем — только авторизованным (токен в заголовке или ?t=)
  if (rel.startsWith('/uploads/')) {
    const name = path.basename(rel);
    const file = path.join(paths.UPLOAD_DIR, name);
    if (!file.startsWith(paths.UPLOAD_DIR) || !fs.existsSync(file)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Файл не найден');
    }
    const demo = name.startsWith('demo-');
    if (!demo && !hasValidToken(req, url)) {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Требуется авторизация');
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': demo ? 'public, max-age=86400' : 'private, max-age=3600',
    });
    return fs.createReadStream(file).pipe(res);
  }

  const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Доступ запрещён');
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA-фолбэк
    const index = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(index)) {
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
      return fs.createReadStream(index).pipe(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Не найдено');
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
  });
  return fs.createReadStream(file).pipe(res);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      try {
        await handleApi(req, res, url);
      } catch (e) {
        if (res.headersSent) return;
        const status = e instanceof HttpError ? e.status : 500;
        if (status >= 500) console.error('API error:', e);
        const body = Buffer.from(
          JSON.stringify({ error: status >= 500 ? 'Внутренняя ошибка сервера' : e.message }),
          'utf8',
        );
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
        res.end(body);
      }
      return;
    }
    try {
      serveStatic(req, res, url);
    } catch (e) {
      console.error(e);
      res.writeHead(500);
      res.end('Ошибка сервера');
    }
  });
}

export function startScheduler(intervalMs = 30_000) {
  let lastMaintenance = 0;
  const run = () => {
    try {
      tick(new Date());
    } catch (e) {
      console.error('Планировщик:', e.message);
    }
    // уборка сессий и брошенных фото — раз в час
    if (Date.now() - lastMaintenance > 3600_000) {
      lastMaintenance = Date.now();
      try {
        const r = runMaintenance();
        if (r.sessions || r.files) {
          console.log(`Обслуживание: сессий ${r.sessions}, файлов ${r.files}`);
        }
      } catch (e) {
        console.error('Обслуживание:', e.message);
      }
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return timer;
}

const PORT = Number(process.env.PORT || 3000);
// На хостинге (Railway, Render, Docker и т.п.) платформа сама задаёт PORT и проксирует
// трафик на внешний интерфейс контейнера — при привязке к 127.0.0.1 приложение «не отвечает».
// Локально без PORT оставляем loopback.
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  load();
  const db = get();
  if (!db.settings?.seeded) {
    seedIfEmpty();
    console.log('База пустая — загружены демонстрационные данные.');
  }
  const server = createServer();
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`Порт ${PORT} уже занят — остановите другой процесс или задайте PORT.`);
    } else {
      console.error('Ошибка сервера:', e.message);
    }
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  ☕ Система проверок для сети кофеен — MVP');
    console.log(`  Слушаю: ${HOST}:${PORT}`);
    if (HOST === '0.0.0.0') console.log('  Привязка к 0.0.0.0 — доступно извне (хостинг).');
    else console.log(`  Откройте: http://${HOST}:${PORT}`);
    console.log(`  Данные: ${paths.DATA_DIR}`);
    console.log('');
    console.log('  Демо-доступы:');
    console.log('    администратор: admin / admin123');
    console.log('    сотрудник:     anna / 123456');
    console.log('');
  });
  startScheduler();

  // корректно сохранить базу при остановке контейнера
  const shutdown = (signal) => {
    console.log(`\n${signal}: сохраняю данные и останавливаюсь…`);
    try {
      flush();
    } catch {
      /* noop */
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
