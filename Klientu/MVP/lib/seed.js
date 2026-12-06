import fs from 'node:fs';
import path from 'node:path';
import { get, saveNow, paths, reset } from './db.js';
import { uid, nowIso, hashPassword, dateKey, atDateTime, addDays, round } from './util.js';
import { scoreAssignment, templateSummary } from './domain.js';
import { resolveTargets } from './assignments.js';
import { notify } from './notifications.js';

/* ---------------------------- демо-фото ---------------------------- */

const DEMO_PHOTOS = [
  {
    name: 'demo-bar.svg',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#2a1d16"/><rect x="40" y="260" width="560" height="180" fill="#3d2b20" rx="12"/><circle cx="180" cy="220" r="46" fill="#d9a066"/><circle cx="320" cy="220" r="46" fill="#e8c39e"/><circle cx="460" cy="220" r="46" fill="#d9a066"/><text x="320" y="120" font-family="Arial" font-size="34" fill="#f3e9dc" text-anchor="middle">Барная стойка</text></svg>`,
  },
  {
    name: 'demo-hall.svg',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#f4efe7"/><rect x="60" y="300" width="520" height="120" fill="#c8a27a" rx="10"/><circle cx="200" cy="260" r="40" fill="#8d6e5b"/><circle cx="440" cy="260" r="40" fill="#8d6e5b"/><text x="320" y="120" font-family="Arial" font-size="34" fill="#4a3728" text-anchor="middle">Зал</text></svg>`,
  },
  {
    name: 'demo-fridge.svg',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#eaf3f7"/><rect x="180" y="60" width="280" height="360" fill="#ffffff" stroke="#b8ccd8" stroke-width="6" rx="14"/><line x1="180" y1="180" x2="460" y2="180" stroke="#b8ccd8" stroke-width="4"/><text x="320" y="140" font-family="Arial" font-size="28" fill="#5b7b8c" text-anchor="middle">Холодильник</text><text x="320" y="300" font-family="Arial" font-size="24" fill="#5b7b8c" text-anchor="middle">+4 °C</text></svg>`,
  },
];

function ensureDemoPhotos() {
  fs.mkdirSync(paths.UPLOAD_DIR, { recursive: true });
  const urls = [];
  for (const p of DEMO_PHOTOS) {
    const file = path.join(paths.UPLOAD_DIR, p.name);
    if (!fs.existsSync(file)) fs.writeFileSync(file, p.svg, 'utf8');
    urls.push(`/uploads/${p.name}`);
  }
  return urls;
}

/* ------------------------------ шаблоны ----------------------------- */

function item(order, type, title, extra = {}) {
  return {
    id: uid('i_'),
    order,
    type,
    title,
    hint: '',
    required: true,
    requirePhoto: false,
    requireCommentOnNo: false,
    weight: 1,
    ...extra,
  };
}

function buildTemplates() {
  return [
    {
      name: 'Открытие смены',
      category: 'Открытие / закрытие смены',
      description: 'Ежедневный контроль готовности точки к открытию.',
      items: [
        item(0, 'yesno', 'Витрина и зал убраны, столы протёрты', { weight: 2, requirePhoto: true }),
        item(1, 'yesno', 'Кофемашина прогрета, промыта, давление в норме', { weight: 2, requireCommentOnNo: true }),
        item(2, 'yesno', 'Кофемолка откалибрована под текущую обжарку', { weight: 2, requireCommentOnNo: true }),
        item(3, 'scale', 'Чистота барной стойки (1–5)', { weight: 1, minAccept: 4 }),
        item(4, 'number', 'Температура в холодильнике, °C', { weight: 1, min: 2, max: 6, unit: '°C' }),
        item(5, 'yesno', 'Молоко и сиропы в наличии на смену', { weight: 1 }),
        item(6, 'photo', 'Фото витрины с десертами', { weight: 1, requirePhoto: true }),
        item(7, 'text', 'Замечания при открытии', { required: false, weight: 1 }),
      ],
    },
    {
      name: 'Закрытие смены',
      category: 'Открытие / закрытие смены',
      description: 'Контроль закрытия точки и передачи смены.',
      items: [
        item(0, 'yesno', 'Кофемашина промыта по регламенту (обратная промывка)', { weight: 2, requireCommentOnNo: true }),
        item(1, 'yesno', 'Кофемолка очищена, бункер без остатков', { weight: 1 }),
        item(2, 'yesno', 'Витрина вымыта, продукты убраны в холодильник', { weight: 2, requirePhoto: true }),
        item(3, 'yesno', 'Мусор вынесен, помещение закрыто на ночь', { weight: 1 }),
        item(4, 'scale', 'Чистота зала к закрытию (1–5)', { weight: 1, minAccept: 4 }),
        item(5, 'number', 'Остаток молока на утро, литров', { weight: 1, min: 0, unit: 'л' }),
        item(6, 'text', 'Что передать утренней смене', { required: false }),
      ],
    },
    {
      name: 'Уборка зала',
      category: 'Уборка',
      description: 'Плановая уборка зала и входной группы.',
      items: [
        item(0, 'yesno', 'Полы вымыты во всём зале', { weight: 2, requirePhoto: true }),
        item(1, 'yesno', 'Столы и стулья протёрты, сантехника чистая', { weight: 1 }),
        item(2, 'scale', 'Чистота входной группы (1–5)', { weight: 1, minAccept: 4 }),
        item(3, 'yesno', 'Мусорные корзины пустые и чистые', { weight: 1 }),
        item(4, 'photo', 'Фото зала после уборки', { weight: 1, requirePhoto: true }),
        item(5, 'text', 'Комментарий по уборке', { required: false }),
      ],
    },
    {
      name: 'Санитарные нормы',
      category: 'Санитарные нормы',
      description: 'Проверка санитарного состояния точки.',
      items: [
        item(0, 'yesno', 'Сотрудники в чистой форме и головных уборах', { weight: 2, requirePhoto: true }),
        item(1, 'number', 'Температура холодильной витрины, °C', { weight: 2, min: 2, max: 6, unit: '°C' }),
        item(2, 'yesno', 'Маркировка продуктов и сроки годности в порядке', { weight: 2, requireCommentOnNo: true }),
        item(3, 'yesno', 'Инвентарь для уборки промаркирован и разделён', { weight: 1 }),
        item(4, 'scale', 'Чистота санузла (1–5)', { weight: 1, minAccept: 4 }),
        item(5, 'photo', 'Фото холодильника с продуктами', { weight: 1, requirePhoto: true }),
        item(6, 'text', 'Выявленные нарушения', { required: false }),
      ],
    },
    {
      name: 'Качество напитков',
      category: 'Качество напитков',
      description: 'Выборочная проверка качества и рецептуры.',
      items: [
        item(0, 'scale', 'Вкус эспрессо (1–5)', { weight: 3, minAccept: 4 }),
        item(1, 'number', 'Время экстракции эспрессо, сек', { weight: 2, min: 20, max: 32, unit: 'с' }),
        item(2, 'scale', 'Качество вспененного молока (1–5)', { weight: 2, minAccept: 4 }),
        item(3, 'yesno', 'Рецептура и вес порции соблюдены', { weight: 2, requireCommentOnNo: true }),
        item(4, 'photo', 'Фото готового напитка', { weight: 1, requirePhoto: true }),
        item(5, 'text', 'Замечания по вкусу', { required: false }),
      ],
    },
    {
      name: 'Внешний вид сотрудника',
      category: 'Внешний вид',
      description: 'Проверка формы и внешнего вида смены.',
      items: [
        item(0, 'yesno', 'Форма чистая, без повреждений', { weight: 2 }),
        item(1, 'yesno', 'Бейдж и бейсболка/фартук на месте', { weight: 1 }),
        item(2, 'scale', 'Аккуратность причёски и рук (1–5)', { weight: 1, minAccept: 4 }),
        item(3, 'photo', 'Общее фото смены', { weight: 1, requirePhoto: true }),
        item(4, 'text', 'Комментарий', { required: false }),
      ],
    },
    {
      name: 'Касса и выручка',
      category: 'Касса',
      description: 'Сверка кассы и работа с деньгами.',
      items: [
        item(0, 'yesno', 'Размен в кассе достаточный', { weight: 1 }),
        item(1, 'number', 'Фактическая сумма в кассе, ₽', { weight: 2, min: 0, unit: '₽' }),
        item(2, 'number', 'Расхождение с системой, ₽', { weight: 3, min: 0, unit: '₽' }),
        item(3, 'yesno', 'Чеки выданы по всем операциям', { weight: 2, requireCommentOnNo: true }),
        item(4, 'text', 'Комментарий по кассе', { required: false }),
      ],
    },
    {
      name: 'Приёмка товара',
      category: 'Приёмка товара',
      description: 'Контроль приёмки поставки.',
      items: [
        item(0, 'yesno', 'Количество по накладной совпадает', { weight: 2, requireCommentOnNo: true }),
        item(1, 'yesno', 'Сроки годности в норме', { weight: 2 }),
        item(2, 'yesno', 'Упаковка не повреждена, температура при доставке соблюдена', { weight: 2, requireCommentOnNo: true }),
        item(3, 'scale', 'Качество привезённого молока (1–5)', { weight: 1, minAccept: 4 }),
        item(4, 'photo', 'Фото поставки', { weight: 1, requirePhoto: true }),
        item(5, 'text', 'Замечания к поставке', { required: false }),
      ],
    },
  ];
}

/* ------------------------------- сиды ------------------------------- */

function mulberry32(a) {
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COMMENTS = [
  'Устранили на месте',
  'Нужна замена инвентаря',
  'Сообщил администратору',
  'Не успели к открытию, доделали позже',
  'Поставка пришла с опозданием',
  'Всё в порядке после повторной проверки',
];

export function seedIfEmpty() {
  const db = get();
  if (db.settings?.seeded) return false;
  const photos = ensureDemoPhotos();
  const rand = mulberry32(20260101);

  const pointDefs = [
    ['Кофейня на Ленина', 'ул. Ленина, 24'],
    ['Кофейня на Мира', 'пр-т Мира, 11'],
    ['Кофейня в ТЦ «Галерея»', 'ТЦ «Галерея», 1 этаж'],
    ['Кофейня у вокзала', 'Привокзальная пл., 3'],
    ['Кофейня на Пушкина', 'ул. Пушкина, 8'],
  ];
  const points = pointDefs.map(([name, address]) => ({
    id: uid('pt_'),
    name,
    address,
    active: true,
    createdAt: nowIso(),
  }));

  const adminPass = hashPassword('admin123');
  const admin = {
    id: uid('u_'),
    name: 'Анна Смирнова',
    login: 'admin',
    role: 'admin',
    pointId: null,
    position: 'Владелец сети',
    phone: '',
    shift: 'day',
    passwordSalt: adminPass.salt,
    passwordHash: adminPass.hash,
    active: true,
    createdAt: nowIso(),
  };

  const empDefs = [
    ['Анна Ковалёва', 'anna', 0, 'Бариста', 'day'],
    ['Игорь Петров', 'igor', 0, 'Старший бариста', 'evening'],
    ['Мария Соколова', 'maria', 1, 'Бариста', 'day'],
    ['Олег Иванов', 'oleg', 1, 'Бариста', 'evening'],
    ['Светлана Кузнецова', 'sveta', 2, 'Бариста', 'day'],
    ['Дмитрий Орлов', 'dmitry', 2, 'Старший бариста', 'evening'],
    ['Екатерина Новикова', 'kate', 3, 'Бариста', 'day'],
    ['Павел Морозов', 'pavel', 3, 'Бариста', 'evening'],
    ['Елена Волкова', 'lena', 4, 'Бариста', 'day'],
    ['Рустам Ахметов', 'rustam', 4, 'Старший бариста', 'evening'],
  ];
  const employees = empDefs.map(([name, login, pointIdx, position, shift]) => {
    const h = hashPassword('123456');
    return {
      id: uid('u_'),
      name,
      login,
      role: 'employee',
      pointId: points[pointIdx].id,
      position,
      phone: '',
      shift,
      passwordSalt: h.salt,
      passwordHash: h.hash,
      active: true,
      createdAt: nowIso(),
    };
  });

  const templates = buildTemplates().map((t) => ({
    id: uid('t_'),
    name: t.name,
    category: t.category,
    description: t.description,
    items: t.items,
    archived: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    createdBy: admin.id,
  }));

  const byName = (n) => templates.find((t) => t.name === n);
  const scheduleDefs = [
    ['Открытие смены', '09:00', 'day', 'Открытие смены — все точки'],
    ['Закрытие смены', '21:30', 'evening', 'Закрытие смены — все точки'],
    ['Уборка зала', '14:00', 'any', 'Уборка зала — днём'],
    ['Санитарные нормы', '12:00', 'any', 'Санитарный контроль'],
    ['Качество напитков', '15:00', 'any', 'Контроль качества напитков'],
    ['Внешний вид сотрудника', '11:00', 'any', 'Внешний вид — утро'],
    ['Касса и выручка', '21:00', 'evening', 'Сверка кассы'],
    ['Приёмка товара', '10:30', 'any', 'Приёмка поставки'],
  ];
  const schedules = scheduleDefs.map(([tplName, time, shift, name]) => ({
    id: uid('s_'),
    templateId: byName(tplName).id,
    name,
    points: [],
    users: [],
    shift,
    deadlineTime: time,
    active: true,
    createdAt: nowIso(),
    lastRunDate: null,
  }));

  db.points = points;
  db.users = [admin, ...employees];
  db.templates = templates;
  db.schedules = schedules;
  db.assignments = [];
  db.notifications = [];
  db.sessions = [];

  // -------- история за 30 дней --------
  const qualityByPoint = [0.93, 0.88, 0.81, 0.75, 0.9];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const buildAnswers = (template, quality) => {
    const answers = [];
    for (const it of template.items) {
      const ok = rand() < quality;
      const a = { itemId: it.id, value: null, text: '', photos: [], updatedAt: nowIso() };
      if (it.type === 'yesno') {
        a.value = ok;
        if (!ok && it.requireCommentOnNo) a.text = COMMENTS[Math.floor(rand() * COMMENTS.length)];
        if (!ok && rand() < 0.3) a.photos = [photos[Math.floor(rand() * photos.length)]];
      } else if (it.type === 'scale') {
        a.value = ok ? 5 : 3 - Math.floor(rand() * 2);
      } else if (it.type === 'number') {
        const min = it.min ?? 0;
        const max = it.max ?? min + 10;
        a.value = ok ? round(min + rand() * (max - min), 1) : round(max + rand() * 3, 1);
      } else if (it.type === 'text') {
        a.text = ok ? 'Без замечаний' : COMMENTS[Math.floor(rand() * COMMENTS.length)];
      } else if (it.type === 'photo') {
        a.photos = [photos[Math.floor(rand() * photos.length)]];
      }
      answers.push(a);
    }
    return answers;
  };

  for (let dayOffset = 29; dayOffset >= 0; dayOffset -= 1) {
    const day = addDays(today, -dayOffset);
    const dk = dateKey(day);
    for (const sc of schedules) {
      const tpl = templates.find((t) => t.id === sc.templateId);
      for (const tgt of resolveTargets(sc)) {
        const point = points.find((p) => p.id === tgt.pointId);
        const emp = employees.find((u) => u.id === tgt.userId);
        if (!point || !emp) continue;
        const pi = points.indexOf(point);
        {
          const deadlineAt = atDateTime(dk, sc.deadlineTime);
          const isToday = dayOffset === 0;
          const roll = rand();
          // Сегодня: часть будущих проверок ещё не сдана (статус «к выполнению»),
          // прошедшие в основном сданы, единицы — просрочены.
          const skip = isToday
            ? deadlineAt.getTime() > Date.now()
              ? roll < 0.45
              : roll < 0.1
            : roll < 0.08;
          const baseQuality = qualityByPoint[pi];
          const a = {
            id: uid('a_'),
            templateId: tpl.id,
            templateName: tpl.name,
            templateCategory: tpl.category,
            items: JSON.parse(JSON.stringify(tpl.items)),
            pointId: point.id,
            userId: emp.id,
            shift: sc.shift,
            date: dk,
            deadlineAt: deadlineAt.toISOString(),
            status: 'pending',
            answers: [],
            createdAt: atDateTime(dk, '06:30').toISOString(),
            createdBy: null,
            submittedAt: null,
            score: null,
            reminderSentAt: null,
            overdueNotifiedAt: null,
            reviewedAt: null,
            reviewedBy: null,
            reviewComment: '',
            source: 'schedule',
          };
          if (skip) {
            if (!isToday) {
              a.status = 'expired';
              a.overdueNotifiedAt = new Date(deadlineAt.getTime() + 60000).toISOString();
            }
          } else {
            const answers = buildAnswers(tpl, Math.min(0.99, baseQuality + (rand() - 0.5) * 0.15));
            const late = rand() < 0.12;
            const submitAt = new Date(
              deadlineAt.getTime() + (late ? 5 + rand() * 40 : -5 - rand() * 120) * 60000,
            );
            if (submitAt.getTime() > Date.now()) {
              a.status = 'pending';
            } else {
              a.answers = answers;
              a.status = 'done';
              a.submittedAt = submitAt.toISOString();
              a.submittedLate = late;
              a.score = scoreAssignment({ items: a.items }, a.answers);
              if (rand() < 0.5) {
                a.reviewedAt = new Date(submitAt.getTime() + 3600_000).toISOString();
                a.reviewedBy = admin.id;
                a.reviewComment = a.score.percent >= 90 ? 'Принято' : 'Принято, обратите внимание на замечания';
              }
            }
          }
          db.assignments.push(a);
        }
      }
    }
  }

  // -------- живые задания на сегодня (чтобы демо было «в процессе») --------
  const nowTime = new Date();
  const liveTemplates = {
    quality: templates.find((t) => t.name === 'Качество напитков'),
    cleaning: templates.find((t) => t.name === 'Уборка зала'),
    sanitary: templates.find((t) => t.name === 'Санитарные нормы'),
    delivery: templates.find((t) => t.name === 'Приёмка товара'),
  };
  const livePlan = [
    [employees[0], liveTemplates.quality, 2],
    [employees[0], liveTemplates.cleaning, 3.2],
    [employees[2], liveTemplates.sanitary, 1.5],
    [employees[6], liveTemplates.delivery, 2.5],
    [employees[8], liveTemplates.quality, 4],
  ];
  for (const [emp, tpl, hours] of livePlan) {
    if (!emp || !tpl) continue;
    let deadline = new Date(nowTime.getTime() + hours * 3600_000);
    let dk = dateKey(deadline);
    if (deadline.getHours() >= 22 || deadline.getHours() < 7) {
      const next = addDays(nowTime, 1);
      dk = dateKey(next);
      deadline = atDateTime(dk, '09:00');
    }
    const dup = db.assignments.find(
      (a) => a.date === dk && a.templateId === tpl.id && a.userId === emp.id && a.deadlineAt === deadline.toISOString(),
    );
    if (dup) continue;
    db.assignments.push({
      id: uid('a_'),
      templateId: tpl.id,
      templateName: tpl.name,
      templateCategory: tpl.category,
      items: JSON.parse(JSON.stringify(tpl.items)),
      pointId: emp.pointId,
      userId: emp.id,
      shift: emp.shift,
      date: dk,
      deadlineAt: deadline.toISOString(),
      status: 'pending',
      answers: [],
      createdAt: nowIso(),
      createdBy: admin.id,
      submittedAt: null,
      score: null,
      reminderSentAt: null,
      overdueNotifiedAt: null,
      reviewedAt: null,
      reviewedBy: null,
      reviewComment: '',
      source: 'manual',
    });
  }

  // -------- гарантированные просрочки на сегодня (чтобы дашборд был показательным) --------
  const nowMs = Date.now();
  const todayKey = dateKey(today);
  const todayOpen = db.assignments
    .filter((a) => a.date === todayKey && a.status === 'pending')
    .sort((a, b) => a.pointId.localeCompare(b.pointId));
  const toExpire = todayOpen.slice(0, 4);
  for (const [i, a] of toExpire.entries()) {
    // дедлайн уводим в прошлое на 40–130 минут
    a.deadlineAt = new Date(nowMs - (40 + i * 30) * 60000).toISOString();
    a.status = 'expired';
    a.overdueNotifiedAt = new Date(nowMs - (30 + i * 25) * 60000).toISOString();
    a.reminderSentAt = new Date(nowMs - (100 + i * 30) * 60000).toISOString();
  }

  // -------- уведомления --------
  for (const sc of schedules) sc.lastRunDate = dateKey(today);
  const overdue = db.assignments.filter((a) => a.status === 'expired').slice(-4);
  for (const a of overdue) {
    const point = points.find((p) => p.id === a.pointId);
    const emp = employees.find((u) => u.id === a.userId);
    db.notifications.unshift({
      id: uid('n_'),
      userId: admin.id,
      type: 'overdue',
      title: `Просрочка: ${a.templateName}`,
      body: `Точка «${point?.name || '—'}», ${emp?.name || 'сотрудник'}, дедлайн ${new Date(a.deadlineAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} (${a.date}).`,
      assignmentId: a.id,
      dedupeKey: `overdue:${a.id}`,
      createdAt: new Date(a.deadlineAt).toISOString(),
      readAt: null,
    });
  }
  const pendingForAnna = db.assignments.find(
    (a) => a.userId === employees[0].id && a.status === 'pending' && a.date === dateKey(today),
  );
  if (pendingForAnna) {
    notify(employees[0].id, {
      type: 'reminder',
      title: `Через час дедлайн: ${pendingForAnna.templateName}`,
      body: 'Сдайте чеклист вовремя.',
      assignmentId: pendingForAnna.id,
      dedupeKey: `reminder:${pendingForAnna.id}`,
    });
  }
  const upcoming = db.assignments.find((a) => a.userId === employees[0].id && a.status === 'pending');
  if (upcoming) {
    notify(employees[0].id, {
      type: 'assigned',
      title: `Новое задание: ${upcoming.templateName}`,
      body: 'Задание назначено на вашу смену.',
      assignmentId: upcoming.id,
      dedupeKey: `assigned:${upcoming.id}`,
    });
  }

  db.settings = {
    seeded: true,
    seededAt: nowIso(),
    companyName: 'Сеть кофеен «Тёплый угол»',
    templatesCount: templates.length,
    pointsCount: points.length,
    usersCount: db.users.length,
    assignmentsCount: db.assignments.length,
  };
  saveNow();
  return true;
}

export function reseed() {
  reset();
  return seedIfEmpty();
}

export { buildTemplates, templateSummary };
