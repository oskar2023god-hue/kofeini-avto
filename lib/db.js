import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './util.js';

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

export const paths = { DATA_DIR, DB_FILE, UPLOAD_DIR };

const EMPTY = {
  version: 1,
  settings: {},
  points: [],
  users: [],
  templates: [],
  schedules: [],
  assignments: [],
  notifications: [],
  sessions: [],
};

let db = null;
let saveTimer = null;

function ensureDirs() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export function load() {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    db = structuredClone(EMPTY);
    db.settings = { seeded: false };
    saveNow();
    return db;
  }
  const raw = fs.readFileSync(DB_FILE, 'utf8');
  db = Object.assign(structuredClone(EMPTY), JSON.parse(raw));
  return db;
}

export function get() {
  if (!db) load();
  return db;
}

export function saveNow() {
  ensureDirs();
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
  db.meta = { ...(db.meta || {}), updatedAt: nowIso() };
}

/** Отложенная запись: не чаще раза в 250 мс. */
export function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveNow();
    } catch (e) {
      console.error('Не удалось сохранить базу:', e.message);
    }
  }, 250);
}

export function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (db) saveNow();
}

process.on('exit', () => {
  try {
    flush();
  } catch {
    /* noop */
  }
});

export function reset() {
  db = structuredClone(EMPTY);
  db.settings = { seeded: false };
  saveNow();
  return db;
}
