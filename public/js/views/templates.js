import { api } from '../api.js';
import { el, fmt, modal, toast, TYPE_LABEL, navigate, confirmDialog } from '../ui.js';
import { state, refreshBootstrap } from '../app.js';

const CATEGORIES = [
  'Открытие / закрытие смены',
  'Уборка',
  'Контроль смены',
  'Санитарные нормы',
  'Качество напитков',
  'Внешний вид',
  'Касса',
  'Приёмка товара',
  'Прочее',
];

export async function renderTemplates(param) {
  if (param) return renderEditor(param);
  return renderList();
}

async function renderList() {
  const { items } = await api.templates();

  const card = (t) =>
    el(
      'div.card.tpl-card',
      { onClick: () => navigate(`#/templates/${t.id}`) },
      el(
        'div.row.between',
        el('div', el('h3', t.name), el('div.small.muted', t.category || 'Без категории')),
        el('span.chip.accent', `${t.summary.itemsCount} ${fmt.plural(t.summary.itemsCount, 'пункт', 'пункта', 'пунктов')}`),
      ),
      t.description ? el('p.small.muted', t.description) : null,
      el(
        'div.row.small.muted',
        { style: { gap: '12px' } },
        el('span', `Обязательных: ${t.summary.requiredCount}`),
        el('span', `С фото: ${t.summary.photoCount}`),
        el('span', `Макс. балл: ${fmt.num(t.summary.maxScore, 1)}`),
      ),
      el(
        'div.row',
        { style: { gap: '8px', marginTop: '4px' } },
        el(
          'button.btn.sm',
          {
            onClick: async (e) => {
              e.stopPropagation();
              await api.post(`/templates/${t.id}/duplicate`);
              toast('Шаблон скопирован', 'ok');
              await refreshBootstrap();
              navigate('#/templates');
            },
          },
          'Копировать',
        ),
        el(
          'button.btn.sm.danger',
          {
            onClick: async (e) => {
              e.stopPropagation();
              if (!(await confirmDialog({ title: 'Удалить шаблон?', text: `«${t.name}» будет скрыт, история проверок сохранится.`, okLabel: 'Удалить', danger: true }))) return;
              await api.del(`/templates/${t.id}`);
              toast('Шаблон скрыт', 'ok');
              await refreshBootstrap();
            },
          },
          'Удалить',
        ),
      ),
    );

  return el(
    'div.stack',
    { style: { gap: '16px' } },
    el(
      'div.card',
      el(
        'div.card-head',
        el('h2', 'Шаблоны чеклистов'),
        el('div.spacer'),
        el('span.muted.small', `${items.length} ${fmt.plural(items.length, 'шаблон', 'шаблона', 'шаблонов')}`),
        el('button.btn.primary', { onClick: () => navigate('#/templates/new') }, '＋ Новый шаблон'),
      ),
      el(
        'div.card-body',
        items.length
          ? el('div.grid.auto', ...items.map(card))
          : el('div.empty', el('div.big', '🗂'), el('p', 'Шаблонов пока нет. Создайте первый — например «Открытие смены».')),
      ),
    ),
  );
}

/* ------------------------------ редактор ------------------------------ */

async function renderEditor(param) {
  let tpl = {
    id: null,
    name: '',
    category: CATEGORIES[0],
    description: '',
    items: [],
  };
  if (param && param !== 'new') {
    const { item } = await api.template(param);
    tpl = { id: item.id, name: item.name, category: item.category || 'Прочее', description: item.description || '', items: item.items || [] };
  }

  const items = tpl.items.map((i) => ({ ...i }));
  let dirty = false;

  const nameInput = el('input.input', { value: tpl.name, placeholder: 'Например: Открытие смены' });
  const categoryInput = el('select.select', { value: tpl.category }, ...CATEGORIES.map((c) => el('option', { value: c }, c)));
  const descInput = el('textarea.textarea', { placeholder: 'Короткое описание для администратора', style: { minHeight: '60px' } }, tpl.description);

  const itemsBox = el('div.stack');
  const summaryBox = el('div.row.small.muted', { style: { gap: '14px' } });

  function newItem(type) {
    return {
      id: `tmp_${Math.random().toString(36).slice(2, 10)}`,
      type,
      title: '',
      hint: '',
      required: true,
      requirePhoto: type === 'photo',
      requireCommentOnNo: type === 'yesno',
      weight: 1,
      minAccept: type === 'scale' ? 4 : undefined,
      min: type === 'number' ? 0 : undefined,
      max: type === 'number' ? undefined : undefined,
      unit: '',
      minLength: type === 'text' ? 0 : undefined,
    };
  }

  function recomputeSummary() {
    const required = items.filter((i) => i.required).length;
    const photos = items.filter((i) => i.type === 'photo' || i.requirePhoto).length;
    const maxScore = items.reduce((s, i) => s + (Number(i.weight) || 1), 0);
    summaryBox.replaceChildren(
      el('span', `${items.length} ${fmt.plural(items.length, 'пункт', 'пункта', 'пунктов')}`),
      el('span', `обязательных: ${required}`),
      el('span', `с фото: ${photos}`),
      el('span', `макс. балл: ${fmt.num(maxScore, 1)}`),
    );
  }

  function renderItems() {
    itemsBox.replaceChildren();
    if (!items.length) {
      itemsBox.append(
        el(
          'div.empty',
          el('div.big', '✏️'),
          el('p', 'Добавьте первый пункт — например «Витрина убрана» с ответом «Да/Нет».'),
        ),
      );
    }
    items.forEach((item, idx) => itemsBox.append(itemEditor(item, idx)));
    recomputeSummary();
  }

  function itemEditor(item, idx) {
    const titleInput = el('input.input', {
      value: item.title,
      placeholder: 'Формулировка пункта',
      onInput: (e) => {
        item.title = e.target.value;
        dirty = true;
      },
    });
    const typeSelect = el(
      'select.select',
      {
        value: item.type,
        onChange: (e) => {
          item.type = e.target.value;
          if (item.type === 'photo') item.requirePhoto = true;
          if (item.type === 'scale' && !item.minAccept) item.minAccept = 4;
          if (item.type === 'number' && item.min === undefined) item.min = 0;
          dirty = true;
          renderItems();
        },
        style: { maxWidth: '170px' },
      },
      ...Object.entries(TYPE_LABEL).map(([v, l]) => el('option', { value: v }, l)),
    );
    const weightInput = el('input.input', {
      type: 'number',
      min: '1',
      max: '10',
      value: item.weight,
      style: { maxWidth: '90px' },
      onInput: (e) => {
        item.weight = Math.max(1, Number(e.target.value) || 1);
        dirty = true;
        recomputeSummary();
      },
    });

    const chk = (label, key, onChange) =>
      el(
        'label',
        el('input', {
          type: 'checkbox',
          checked: !!item[key],
          onChange: (e) => {
            item[key] = e.target.checked;
            dirty = true;
            onChange?.(e.target.checked);
          },
        }),
        label,
      );

    const typeSpecific = [];
    if (item.type === 'scale') {
      typeSpecific.push(
        el(
          'div.field',
          el('label', 'Зачёт с оценки'),
          el(
            'select.select',
            {
              value: String(item.minAccept ?? 4),
              style: { maxWidth: '120px' },
              onChange: (e) => {
                item.minAccept = Number(e.target.value);
                dirty = true;
              },
            },
            ...[1, 2, 3, 4, 5].map((v) => el('option', { value: String(v) }, `${v} и выше`)),
          ),
        ),
      );
    }
    if (item.type === 'number') {
      typeSpecific.push(
        el('div.field', el('label', 'Мин.'), el('input.input', {
          type: 'number', value: item.min ?? '', style: { maxWidth: '110px' },
          onInput: (e) => { item.min = e.target.value === '' ? null : Number(e.target.value); dirty = true; },
        })),
        el('div.field', el('label', 'Макс.'), el('input.input', {
          type: 'number', value: item.max ?? '', style: { maxWidth: '110px' },
          onInput: (e) => { item.max = e.target.value === '' ? null : Number(e.target.value); dirty = true; },
        })),
        el('div.field', el('label', 'Ед. изм.'), el('input.input', {
          value: item.unit || '', placeholder: '°C', style: { maxWidth: '90px' },
          onInput: (e) => { item.unit = e.target.value; dirty = true; },
        })),
      );
    }

    const hintInput = el('input.input', {
      value: item.hint || '',
      placeholder: 'Подсказка сотруднику (необязательно)',
      onInput: (e) => {
        item.hint = e.target.value;
        dirty = true;
      },
    });

    const move = (delta) => {
      const target = idx + delta;
      if (target < 0 || target >= items.length) return;
      [items[idx], items[target]] = [items[target], items[idx]];
      dirty = true;
      renderItems();
    };

    return el(
      'div.item-editor',
      el(
        'div.head',
        el('span.grip', '⠿'),
        el('span.chip.neutral', String(idx + 1)),
        typeSelect,
        el('div', { style: { flex: 1 } }),
        el('div.field', el('label', 'Вес'), weightInput),
        el('button.btn.sm.ghost', { onClick: () => move(-1), title: 'Выше' }, '↑'),
        el('button.btn.sm.ghost', { onClick: () => move(1), title: 'Ниже' }, '↓'),
        el(
          'button.btn.sm.danger',
          {
            onClick: () => {
              items.splice(idx, 1);
              dirty = true;
              renderItems();
            },
          },
          '✕',
        ),
      ),
      titleInput,
      hintInput,
      el(
        'div.opts',
        chk('Обязательный', 'required'),
        item.type !== 'photo' ? chk('Обязательное фото', 'requirePhoto') : null,
        item.type === 'yesno' ? chk('Комментарий при «нет»', 'requireCommentOnNo') : null,
        ...typeSpecific,
      ),
    );
  }

  const addBar = el(
    'div.row',
    { style: { gap: '8px', flexWrap: 'wrap' } },
    el('span.small.muted', 'Добавить пункт:'),
    ...Object.entries(TYPE_LABEL).map(([type, label]) =>
      el(
        'button.btn.sm',
        {
          onClick: () => {
            items.push(newItem(type));
            dirty = true;
            renderItems();
          },
        },
        `＋ ${label}`,
      ),
    ),
  );

  async function save() {
    if (!nameInput.value.trim()) {
      toast('Укажите название шаблона', 'error');
      return;
    }
    if (!items.length) {
      toast('Добавьте хотя бы один пункт', 'error');
      return;
    }
    const bad = items.find((i) => !String(i.title || '').trim());
    if (bad) {
      toast('У каждого пункта должно быть название', 'error');
      return;
    }
    const payload = {
      name: nameInput.value.trim(),
      category: categoryInput.value,
      description: descInput.value,
      items,
    };
    try {
      if (tpl.id) await api.patch(`/templates/${tpl.id}`, payload);
      else await api.post('/templates', payload);
      toast('Шаблон сохранён', 'ok');
      dirty = false;
      await refreshBootstrap();
      navigate('#/templates');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  renderItems();

  return el(
    'div.stack',
    { style: { gap: '16px' } },
    el(
      'div.card',
      el(
        'div.card-head',
        el('button.btn.sm.ghost', { onClick: () => navigate('#/templates') }, '← Назад'),
        el('h2', tpl.id ? 'Редактирование шаблона' : 'Новый шаблон'),
        el('div.spacer'),
        summaryBox,
        el('button.btn.primary', { onClick: save }, 'Сохранить'),
      ),
      el(
        'div.card-body.stack',
        el(
          'div.grid',
          { style: { gridTemplateColumns: '2fr 1fr' } },
          el('div.field', el('label', 'Название'), nameInput),
          el('div.field', el('label', 'Тип проверки'), categoryInput),
        ),
        el('div.field', el('label', 'Описание'), descInput),
      ),
    ),
    el('div.card', el('div.card-head', el('h2', 'Пункты чеклиста'), el('div.spacer')), el('div.card-body.stack', itemsBox, el('div.divider'), addBar)),
    el(
      'div.row.end',
      el('button.btn', { onClick: () => navigate('#/templates') }, 'Отмена'),
      el('button.btn.primary', { onClick: save }, 'Сохранить шаблон'),
    ),
  );
}
