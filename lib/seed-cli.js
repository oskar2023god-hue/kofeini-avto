import { load } from './db.js';
import { reseed } from './seed.js';

load();
const ok = reseed();
console.log(ok ? 'Демо-данные пересозданы: 5 точек, 10 сотрудников, 8 шаблонов, история за 30 дней.' : 'Не удалось создать демо-данные.');
