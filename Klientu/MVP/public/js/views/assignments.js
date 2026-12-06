import { api, photoUrl } from '../api.js';
import { el, fmt, statusChip, modal, toast, STATUS_LABEL, SHIFT_LABEL, TYPE_LABEL, download } from '../ui.js';
import { state } from '../app.js';

const FILTER_KEY = 'coffee.assignments.filters';

function loadFilters() {
  try {
    return JSON.parse(localStorage.getItem(FILTER_KEY)) || {};
  } catch {
    return {};
  }
}

export async function renderAssignments() {
  const saved = loadFilters();
  const filters = {
    period: saved.period || 'today',
    from: saved.from || '',
    to: saved.to || '',
    pointId: saved.pointId || '',
    userId: saved.userId || '',
    status: saved.status || '',
    shift: saved.shift || '',
  };

  const tableWrap = el('div.card-body.tight', el('div.empty', el('span.spinner')));
  const summary = el('div.row.small.muted');

  const qs = () => {
    const q = {};
    if (filters.period !== 'custom') q.period = filters.period;
    else {
      q.from = filters.from;
      q.to = filters.to;
    }
    if (filters.pointId) q.pointId = filters.pointId;
    if (filters.userId) q.userId = filters.userId;
    if (filters.status) q.status = filters.status;
    if (filters.shift) q.shift = filters.shift;
    return q;
  };

  async function reload() {
    localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
    tableWrap.replaceChildren(el('div.empty', el('span.spinner')));
    try {
      const data = await api.assignments(qs());
      const counts = {
        pending: data.items.filter((a) => a.status === 'pending').length,
        done: data.items.filter((a) => a.status === 'done').length,
        expired: data.items.filter((a) => a.status === 'expired').length,
      };
      summary.replaceChildren(
        el('span', `Всего: ${data.items.length}`),
        el('span.chip.done', `Выполнено: ${counts.done}`),
        el('span.chip.pending', `К выполнению: ${counts.pending}`),
        el('span.chip.expired', `Просрочено: ${counts.expired}`),
      );
      tableWrap.replaceChildren(renderTable(data.items, reload));
    } catch (e) {
      tableWrap.replaceChildren(el('div.empty', e.message));
    }
  }

  const periodSelect = el(
    'select.select',
    {
      value: filters.period,
      onChange: (e) => {
        filters.period = e.target.value;
        customRange.style.display = filters.period === 'custom' ? 'flex' : 'none';
        reload();
      },
    },
    el('option', { value: 'today' }, 'Сегодня'),
    el('option', { value: 'week' }, 'За неделю'),
    el('option', { value: 'month' }, 'За месяц'),
    el('option', { value: 'custom' }, 'Свой период'),
  );

  const fromInput = el('input.input', { type: 'date', value: filters.from, onChange: (e) => { filters.from = e.target.value; reload(); } });
  const toInput = el('input.input', { type: 'date', value: filters.to, onChange: (e) => { filters.to = e.target.value; reload(); } });
  const customRange = el('div.row', { style: { display: filters.period === 'custom' ? 'flex' : 'none', gap: '8px' } },
    el('div.field', el('label', 'С'), fromInput),
    el('div.field', el('label', 'По'), toInput),
  );

  const pointSelect = el(
    'select.select',
    {
      value: filters.pointId,
      onChange: (e) => {
        filters.pointId = e.target.value;
        reload();
      },
    },
    el('option', { value: '' }, 'Все точки'),
    ...state.points.map((p) => el('option', { value: p.id }, p.name)),
  );

  const userSelect = el(
    'select.select',
    {
      value: filters.userId,
      onChange: (e) => {
        filters.userId = e.target.value;
        reload();
      },
    },
    el('option', { value: '' }, 'Все сотрудники'),
    ...state.users
      .filter((u) => u.role === 'employee')
      .map((u) => el('option', { value: u.id }, `${u.name} · ${u.pointName}`)),
  );

  const statusSelect = el(
    'select.select',
    {
      value: filters.status,
      onChange: (e) => {
        filters.status = e.target.value;
        reload();
      },
    },
    el('option', { value: '' }, 'Все статусы'),
    el('option', { value: 'pending' }, 'К выполнению'),
    el('option', { value: 'done' }, 'Выполнено'),
    el('option', { value: 'expired' }, 'Просрочено'),
  );

  const shiftSelect = el(
    'select.select',
    {
      value: filters.shift,
      onChange: (e) => {
        filters.shift = e.target.value;
        reload();
      },
    },
    el('option', { value: '' }, 'Все смены'),
    el('option', { value: 'day' }, 'Дневная'),
    el('option', { value: 'evening' }, 'Вечерняя'),
    el('option', { value: 'any' }, 'Любая'),
  );

  const toolbar = el(
    'div.card',
    el(
      'div.card-body',
      el(
        'div.filters',
        el('div.field', el('label', 'Период'), periodSelect),
        customRange,
        el('div.field', el('label', 'Точка'), pointSelect),
        el('div.field', el('label', 'Сотрудник'), userSelect),
        el('div.field', el('label', 'Статус'), statusSelect),
        el('div.field', el('label', 'Смена'), shiftSelect),
        el('div.spacer', { style: { flex: 1 } }),
        el(
          'button.btn.primary',
          { onClick: () => openLaunchModal(reload) },
          '＋ Запустить проверку',
        ),
      ),
    ),
  );

  const root = el(
    'div.stack',
    { style: { gap: '16px' } },
    toolbar,
    el('div.card', el('div.card-head', el('h2', 'Задания'), el('div.spacer'), summary), tableWrap),
  );

  await reload();
  return root;
}

function renderTable(items, reload) {
  if (!items.length) {
    return el('div.empty', el('div.big', '📋'), el('p', 'Заданий нет. Запустите проверку кнопкой выше.'));
  }
  return el(
    'div.table-wrap',
    el(
      'table.table',
      el(
        'thead',
        el(
          'tr',
          el('th', 'Дата'),
          el('th', 'Шаблон'),
          el('th', 'Точка'),
          el('th', 'Сотрудник'),
          el('th', 'Дедлайн'),
          el('th', 'Статус'),
          el('th', 'Результат'),
          el('th', ''),
        ),
      ),
      el(
        'tbody',
        ...items.map((a) =>
          el(
            'tr.clickable',
            { onClick: () => openDetail(a.id, reload) },
            el('td', el('div', fmt.date(a.date)), el('div.small.muted', SHIFT_LABEL[a.shift] || '')),
            el(
              'td',
              el('div', a.templateName),
              el('div.small.muted', a.templateCategory || ''),
            ),
            el('td', a.pointName),
            el('td', a.userName),
            el('td.mono', fmt.time(a.deadlineAt)),
            el('td', statusChip(a.status)),
            el(
              'td',
              a.percent === null
                ? el('span.muted', '—')
                : el(
                    'div.row',
                    { style: { gap: '8px' } },
                    el('span.mono.small', fmt.percent(a.percent)),
                    el(
                      'div.bar',
                      { style: { width: '56px' } },
                      el('i', {
                        style: {
                          width: `${a.percent}%`,
                          background: a.percent >= 85 ? 'var(--green)' : a.percent >= 60 ? 'var(--amber)' : 'var(--red)',
                        },
                      }),
                    ),
                  ),
            ),
            el('td', el('button.btn.sm.ghost', 'Открыть')),
          ),
        ),
      ),
    ),
  );
}

/* ------------------------------ запуск ------------------------------ */

export function openLaunchModal(onDone, preset = {}) {
  const today = fmt.dayKey(new Date());
  const templates = state.templates;
  if (!templates.length) {
    toast('Сначала создайте шаблон чеклиста', 'error');
    return;
  }

  const templateSelect = el(
    'select.select',
    { value: preset.templateId || templates[0].id },
    ...templates.map((t) => el('option', { value: t.id }, `${t.name} · ${t.summary.itemsCount} пунктов`)),
  );
  const dateInput = el('input.input', { type: 'date', value: preset.date || today });
  const timeInput = el('input.input', { type: 'time', value: preset.deadlineTime || '20:00', min: '07:00', max: '22:00' });
  const shiftSelect = el(
    'select.select',
    { value: preset.shift || 'any' },
    el('option', { value: 'any' }, 'Любая смена'),
    el('option', { value: 'day' }, 'Дневная смена'),
    el('option', { value: 'evening' }, 'Вечерняя смена'),
  );

  const modeSeg = el('div.seg');
  const modeBtnPoints = el('button', { class: 'on' }, 'По точкам');
  const modeBtnUsers = el('button', {}, 'По сотрудникам');
  const modeBtnRole = el('button', {}, 'По роли');
  modeSeg.append(modeBtnPoints, modeBtnUsers, modeBtnRole);

  const pointsBox = el('div.stack');
  const usersBox = el('div.stack', { style: { display: 'none' } });
  const roleSelect = el(
    'select.select',
    { style: { maxWidth: '240px' } },
    el('option', { value: 'employee' }, 'Сотрудник (бариста)'),
    el('option', { value: 'admin' }, 'Администратор'),
  );
  const roleBox = el(
    'div.stack',
    { style: { display: 'none' } },
    el('div.field', el('label', 'Роль'), roleSelect),
    el('div.hint', 'Задание получат все активные пользователи этой роли на выбранных точках.'),
  );

  const pointChecks = state.points.map((p) => {
    const input = el('input', { type: 'checkbox', value: p.id, checked: preset.points ? preset.points.includes(p.id) : true });
    const staff = state.users.filter((u) => u.role === 'employee' && u.pointId === p.id);
    const label = el(
      'label.row',
      { style: { gap: '10px', padding: '8px 0', cursor: 'pointer' } },
      input,
      el('div', el('div', p.name), el('div.small.muted', `${staff.length} ${fmt.plural(staff.length, 'сотрудник', 'сотрудника', 'сотрудников')}`)),
    );
    label.addEventListener('click', (e) => {
      if (e.target !== input) input.checked = !input.checked;
    });
    return { point: p, input };
  });
  pointsBox.append(...pointChecks.map((x) => x.label));

  const userChecks = state.users
    .filter((u) => u.role === 'employee' && u.active)
    .map((u) => {
      const input = el('input', { type: 'checkbox', value: u.id });
      const label = el(
        'label.row',
        { style: { gap: '10px', padding: '6px 0', cursor: 'pointer' } },
        input,
        el('div', el('div', u.name), el('div.small.muted', `${u.position || 'сотрудник'} · ${u.pointName}`)),
      );
      label.addEventListener('click', (e) => {
        if (e.target !== input) input.checked = !input.checked;
      });
      return { user: u, input };
    });
  usersBox.append(...userChecks.map((x) => x.label));

  let mode = 'points';
  const setMode = (next) => {
    mode = next;
    modeBtnPoints.className = next === 'points' ? 'on' : '';
    modeBtnUsers.className = next === 'users' ? 'on' : '';
    modeBtnRole.className = next === 'role' ? 'on' : '';
    pointsBox.style.display = next === 'users' ? 'none' : 'flex';
    usersBox.style.display = next === 'users' ? 'flex' : 'none';
    roleBox.style.display = next === 'role' ? 'flex' : 'none';
    updateCount();
  };
  modeBtnPoints.addEventListener('click', () => setMode('points'));
  modeBtnUsers.addEventListener('click', () => setMode('users'));
  modeBtnRole.addEventListener('click', () => setMode('role'));

  const countLabel = el('div.small.muted');
  function updateCount() {
    if (mode === 'users') {
      const n = userChecks.filter((x) => x.input.checked).length;
      countLabel.textContent = `Будет создано заданий: ${n}`;
      return;
    }
    const selected = pointChecks.filter((x) => x.input.checked);
    const points = selected.length ? selected.map((x) => x.point.id) : state.points.map((p) => p.id);
    const role = mode === 'role' ? roleSelect.value : 'employee';
    const n = state.users.filter(
      (u) => u.active && u.role === role && (role === 'admin' ? true : points.includes(u.pointId)),
    ).length;
    const scope = selected.length ? `${selected.length} ${fmt.plural(selected.length, 'точка', 'точки', 'точек')}` : 'все точки';
    countLabel.textContent = `Будет создано заданий: ${n} (${scope})`;
  }
  pointsBox.addEventListener('change', updateCount);
  usersBox.addEventListener('change', updateCount);
  roleSelect.addEventListener('change', updateCount);
  updateCount();

  const m = modal({
    title: 'Запуск проверки',
    body: [
      el(
        'div.grid.cols-2',
        el('div.field', el('label', 'Шаблон'), templateSelect),
        el('div.field', el('label', 'Дата'), dateInput),
        el('div.field', el('label', 'Дедлайн'), timeInput, el('div.hint', 'Допустимый интервал: 07:00–22:00')),
        el('div.field', el('label', 'Смена'), shiftSelect),
      ),
      el('div.divider'),
      el('div.row.between', el('div.field', el('label', 'Кому назначить'), modeSeg), countLabel),
      pointsBox,
      usersBox,
      roleBox,
      el('div.hint', 'Задание появится у сотрудника в списке и в уведомлениях. Повторный запуск на ту же дату и шаблон не создаёт дубль.'),
    ],
    footer: [
      el('button.btn', { onClick: () => m.close() }, 'Отмена'),
      el(
        'button.btn.primary',
        {
          onClick: async () => {
            const body = {
              templateId: templateSelect.value,
              date: dateInput.value,
              deadlineTime: timeInput.value,
              shift: shiftSelect.value,
            };
            if (mode === 'users') body.users = userChecks.filter((x) => x.input.checked).map((x) => x.user.id);
            else {
              body.points = pointChecks.filter((x) => x.input.checked).map((x) => x.point.id);
              if (mode === 'role') body.role = roleSelect.value;
            }
            if (mode !== 'role' && !body.points?.length && !body.users?.length) {
              toast('Выберите хотя бы одну точку или сотрудника', 'error');
              return;
            }
            try {
              const res = await api.launch(body);
              toast(`Создано заданий: ${res.created.length}${res.skipped.length ? `, пропущено дублей: ${res.skipped.length}` : ''}`, 'ok');
              m.close();
              onDone?.();
            } catch (e) {
              toast(e.message, 'error');
            }
          },
        },
        'Запустить',
      ),
    ],
  });
}

/* ------------------------------ детали ------------------------------ */

export async function openDetail(id, onDone) {
  const { item } = await api.assignment(id);
  const answers = new Map((item.answers || []).map((a) => [a.itemId, a]));

  const items = (item.template.items || []).map((it, idx) => {
    const a = answers.get(it.id);
    let answerView = el('span.muted.small', 'Нет ответа');
    if (a) {
      if (it.type === 'yesno') {
        answerView = el(`span.chip.${a.value === true ? 'done' : 'expired'}`, a.value === true ? 'Да' : 'Нет');
      } else if (it.type === 'scale') {
        answerView = el('span.chip.accent', `${a.value} из 5`);
      } else if (it.type === 'number') {
        answerView = el('span.chip.accent', `${a.value}${it.unit ? ` ${it.unit}` : ''}`);
      } else if (it.type === 'text') {
        answerView = el('span.small', a.text || '—');
      }
    }
    return el(
      'div.check-item',
      el(
        'div.q',
        el('span.n', String(idx + 1)),
        el(
          'div',
          el('div.title', it.title, it.required ? el('span.req', ' *') : null),
          el('div.small.muted', `${TYPE_LABEL[it.type]} · вес ${it.weight}`),
        ),
        el('div', { style: { marginLeft: 'auto', textAlign: 'right' } }, answerView),
      ),
      a?.text && it.type !== 'text' ? el('div.small', el('span.muted', 'Комментарий: '), a.text) : null,
      a?.photos?.length
        ? el('div.photos', ...a.photos.map((p) => el('a.photo-thumb', { href: photoUrl(p), target: '_blank' }, el('img', { src: photoUrl(p), alt: 'фото' }))))
        : null,
    );
  });

  const comment = el('textarea.textarea', { placeholder: 'Комментарий приёмки (необязательно)' }, item.reviewComment || '');

  const scoreBox = item.score
    ? el(
        'div.grid.cols-3',
        el('div.card.kpi', el('div.label', 'Выполнение'), el('div.value', fmt.percent(item.score.percent)), el('div.sub', `${item.score.passed} из ${item.score.total} пунктов`)),
        el('div.card.kpi', el('div.label', 'Баллы'), el('div.value', `${fmt.num(item.score.score, 1)}`), el('div.sub', `из ${fmt.num(item.score.maxScore, 1)}`)),
        el('div.card.kpi', el('div.label', 'Провалов'), el('div.value', String(item.score.failedItems?.length || 0)), el('div.sub', 'пунктов не прошли')),
      )
    : el('div.offline-banner', 'Задание ещё не сдано — результаты появятся после отправки.');

  const m = modal({
    title: `${item.templateName}`,
    size: 'wide',
    body: [
      el(
        'div.row.small.muted',
        { style: { gap: '14px' } },
        el('span', `📍 ${item.pointName}`),
        el('span', `👤 ${item.userName}`),
        el('span', `🕒 дедлайн ${fmt.time(item.deadlineAt)}`),
        el('span', `📅 ${fmt.date(item.date)}`),
        statusChip(item.status),
        item.submittedLate ? el('span.chip.expired', 'сдано с опозданием') : null,
      ),
      scoreBox,
      el('div.divider'),
      el('div.stack', ...items),
      item.note ? el('div.card', el('div.card-body', el('div.small.muted', 'Комментарий сотрудника'), el('p', item.note))) : null,
      el('div.field', el('label', 'Приёмка'), comment),
    ],
    footer: [
      el('button.btn.danger', {
        onClick: async () => {
          if (!confirm('Удалить задание?')) return;
          await api.del(`/assignments/${item.id}`);
          toast('Задание удалено', 'ok');
          m.close();
          onDone?.();
        },
      }, 'Удалить'),
      el('button.btn', { onClick: () => m.close() }, 'Закрыть'),
      el(
        'button.btn.primary',
        {
          onClick: async () => {
            try {
              await api.review(item.id, { comment: comment.value });
              toast('Приёмка сохранена', 'ok');
              m.close();
              onDone?.();
            } catch (e) {
              toast(e.message, 'error');
            }
          },
        },
        'Принять',
      ),
    ],
  });
}
