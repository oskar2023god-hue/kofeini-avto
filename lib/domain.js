import { round } from './util.js';

export const ITEM_TYPES = {
  yesno: 'Да / Нет',
  scale: 'Шкала 1–5',
  number: 'Число',
  text: 'Текстовый комментарий',
  photo: 'Фото',
};

export const STATUSES = {
  pending: 'К выполнению',
  done: 'Выполнено',
  expired: 'Просрочено',
};

export const STATUS_LABELS = STATUSES;

/** Порог «зачтённого» ответа для шкалы и числа — задаётся у пункта. */
export function itemMaxPoints(item) {
  return Number(item.weight) > 0 ? Number(item.weight) : 1;
}

/**
 * Пункт считается выполненным:
 *  - yesno: ответ «да»;
 *  - scale: значение >= minAccept (по умолчанию 4);
 *  - number: значение в норме, если заданы min/max, иначе любое заполненное;
 *  - text / photo: есть непустой ответ.
 */
export function itemPassed(item, answer) {
  if (!answer) return false;
  switch (item.type) {
    case 'yesno':
      return answer.value === true;
    case 'scale': {
      const v = Number(answer.value);
      if (!Number.isFinite(v)) return false;
      const min = Number.isFinite(Number(item.minAccept)) ? Number(item.minAccept) : 4;
      return v >= min;
    }
    case 'number': {
      const v = Number(answer.value);
      if (!Number.isFinite(v)) return false;
      if (item.min != null && item.min !== '' && v < Number(item.min)) return false;
      if (item.max != null && item.max !== '' && v > Number(item.max)) return false;
      return true;
    }
    case 'text':
      return String(answer.text || '').trim().length > 0;
    case 'photo':
      return Array.isArray(answer.photos) && answer.photos.length > 0;
    default:
      return false;
  }
}

export function isAnswered(item, answer) {
  if (!answer) return false;
  switch (item.type) {
    case 'yesno':
      return typeof answer.value === 'boolean';
    case 'scale':
    case 'number':
      return answer.value !== null && answer.value !== undefined && answer.value !== '';
    case 'text':
      return String(answer.text || '').trim().length > 0;
    case 'photo':
      return (answer.photos || []).length > 0;
    default:
      return false;
  }
}

/**
 * Оценка задания: % выполнения (по весам пунктов) и баллы.
 * Обязательный комментарий при ответе «нет» и обязательное фото проверяются отдельно в validateAnswer.
 */
export function scoreAssignment(template, answers) {
  const items = (template?.items || []).slice().sort((a, b) => a.order - b.order);
  const map = new Map((answers || []).map((a) => [a.itemId, a]));
  let totalWeight = 0;
  let earned = 0;
  let requiredTotal = 0;
  let requiredFilled = 0;
  let passedCount = 0;
  let answeredCount = 0;
  const failedItems = [];

  for (const item of items) {
    const answer = map.get(item.id);
    const w = itemMaxPoints(item);
    totalWeight += w;
    const answered = isAnswered(item, answer);
    if (answered) answeredCount += 1;
    const passed = answered && itemPassed(item, answer);
    if (passed) {
      earned += w;
      passedCount += 1;
    } else if (answered) {
      failedItems.push({ itemId: item.id, title: item.title, type: item.type });
    }
    if (item.required) {
      requiredTotal += 1;
      if (answered) requiredFilled += 1;
    }
  }

  const percent = totalWeight > 0 ? round((earned / totalWeight) * 100, 1) : 0;
  return {
    percent,
    score: round(earned, 2),
    maxScore: round(totalWeight, 2),
    answered: answeredCount,
    total: items.length,
    passed: passedCount,
    requiredTotal,
    requiredFilled,
    failedItems,
  };
}

/** Проверка ответа на пункт: возвращает текст ошибки или null. */
export function validateAnswer(item, answer, { requireAll } = {}) {
  const answered = isAnswered(item, answer);
  if (!answered) {
    if (item.required || requireAll) return `Пункт «${item.title}» обязателен`;
    return null;
  }
  if (item.type === 'yesno' && answer.value === false && item.requireCommentOnNo) {
    if (!String(answer.text || '').trim()) {
      return `Пункт «${item.title}»: при ответе «нет» нужен комментарий`;
    }
  }
  if (item.requirePhoto && !(answer.photos || []).length) {
    return `Пункт «${item.title}»: требуется фото`;
  }
  if (item.type === 'text' && item.minLength && String(answer.text || '').trim().length < item.minLength) {
    return `Пункт «${item.title}»: минимум ${item.minLength} символов`;
  }
  return null;
}

export function validateSubmission(template, answers) {
  const errors = [];
  for (const item of template.items || []) {
    const answer = (answers || []).find((a) => a.itemId === item.id);
    const err = validateAnswer(item, answer, { requireAll: false });
    if (err) errors.push(err);
  }
  return errors;
}

export function templateSummary(template) {
  const items = template.items || [];
  return {
    itemsCount: items.length,
    requiredCount: items.filter((i) => i.required).length,
    photoCount: items.filter((i) => i.type === 'photo' || i.requirePhoto).length,
    maxScore: round(items.reduce((s, i) => s + itemMaxPoints(i), 0), 2),
  };
}

/** Статус задания с учётом времени (просрочка вычисляется на лету). */
export function effectiveStatus(assignment, now = new Date()) {
  if (assignment.status === 'done') return 'done';
  if (new Date(assignment.deadlineAt).getTime() < now.getTime()) return 'expired';
  return assignment.status === 'expired' ? 'expired' : 'pending';
}
