import { api } from '../api.js';
import { el, fmt, modal, toast, confirmDialog, SHIFT_LABEL, navigate } from '../ui.js';
import { state, refreshBootstrap } from '../app.js';

export async function renderAdmin() {
  let tab = 'points';
  const body = el('div.stack');

  const tabs = el(
    'div.tabs',
    ...[
      ['points', 'Точки'],
      ['users', 'Сотрудники и доступы'],
      ['schedules', 'Расписания и дедлайны'],
    ].map(([key, label]) =>
      el(
        'button.tab',
        {
          class: key === tab ? 'active' : '',
          onClick: (e) => {
            tab = key;
            [...e.target.parentElement.children].forEach((b) => b.classList.remove('active'));
            e.target.classList.add('active');
            load();
          },
        },
        label,
      ),
    ),
  );

  async function load() {
    body.replaceChildren(el('div.empty', el('span.spinner')));
    try {
      if (tab === 'points') body.replaceChildren(await pointsView(load));
      else if (tab === 'users') body.replaceChildren(await usersView(load));
      else body.replaceChildren(await schedulesView(load));
    } catch (e) {
      body.replaceChildren(el('div.empty', e.message));
    }
  }

  await load();
  return el('div.stack', { style: { gap: '16px' } }, el('div.row', tabs), body);
}

/* ------------------------------- точки ------------------------------- */

async function pointsView(reload) {
  const { items } = await api.points();
  const openForm = (point) => {
    const name = el('input.input', { value: point?.name || '', placeholder: 'Кофейня на Ленина' });
    const address = el('input.input', { value: point?.address || '', placeholder: 'ул. Ленина, 24' });
    const m = modal({
      title: point ? 'Изменить точку' : 'Новая точка',
      body: [el('div.field', el('label', 'Название'), name), el('div.field', el('label', 'Адрес'), address)],
      footer: [
        el('button.btn', { onClick: () => m.close() }, 'Отмена'),
        el(
          'button.btn.primary',
          {
            onClick: async () => {
              if (!name.value.trim()) return toast('Укажите название', 'error');
              try {
                if (point) await api.patch(`/points/${point.id}`, { name: name.value, address: address.value });
                else await api.post('/points', { name: name.value, address: address.value });
                await refreshBootstrap();
                toast('Сохранено', 'ok');
                m.close();
                reload();
              } catch (e) {
                toast(e.message, 'error');
              }
            },
          },
          'Сохранить',
        ),
      ],
    });
  };

  return el(
    'div.card',
    el(
      'div.card-head',
      el('h2', 'Точки сети'),
      el('div.spacer'),
      el('span.small.muted', `${items.length} ${fmt.plural(items.length, 'точка', 'точки', 'точек')}`),
      el('button.btn.primary', { onClick: () => openForm(null) }, '＋ Добавить точку'),
    ),
    el(
      'div.card-body.tight',
      el(
        'div.table-wrap',
        el(
          'table.table',
          el('thead', el('tr', el('th', 'Название'), el('th', 'Адрес'), el('th', 'Сотрудников'), el('th', 'Статус'), el('th', ''))),
          el(
            'tbody',
            ...items.map((p) =>
              el(
                'tr',
                el('td', el('b', p.name)),
                el('td.muted', p.address || '—'),
                el('td', String(p.employees)),
                el('td', p.active ? el('span.chip.done', 'активна') : el('span.chip.neutral', 'скрыта')),
                el(
                  'td',
                  el(
                    'div.row',
                    { style: { gap: '6px', justifyContent: 'flex-end' } },
                    el('button.btn.sm', { onClick: () => openForm(p) }, 'Изменить'),
                    el(
                      'button.btn.sm.danger',
                      {
                        onClick: async () => {
                          if (!(await confirmDialog({ title: 'Скрыть точку?', text: `«${p.name}» перестанет появляться в запуске проверок.`, okLabel: 'Скрыть', danger: true }))) return;
                          try {
                            await api.del(`/points/${p.id}`);
                            await refreshBootstrap();
                            reload();
                          } catch (e) {
                            toast(e.message, 'error');
                          }
                        },
                      },
                      'Скрыть',
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/* ----------------------------- сотрудники ----------------------------- */

async function usersView(reload) {
  const { items } = await api.users();
  const points = state.points;

  const openForm = (user) => {
    const name = el('input.input', { value: user?.name || '', placeholder: 'Имя и фамилия' });
    const login = el('input.input', { value: user?.login || '', placeholder: 'latinitsa' });
    const password = el('input.input', { type: 'text', value: '', placeholder: user ? 'Оставьте пустым, чтобы не менять' : 'Минимум 6 символов' });
    const role = el(
      'select.select',
      { value: user?.role || 'employee' },
      el('option', { value: 'employee' }, 'Сотрудник'),
      el('option', { value: 'admin' }, 'Администратор'),
    );
    const point = el(
      'select.select',
      { value: user?.pointId || points[0]?.id || '' },
      ...points.map((p) => el('option', { value: p.id }, p.name)),
    );
    const position = el('input.input', { value: user?.position || '', placeholder: 'Бариста / старший бариста' });
    const shift = el(
      'select.select',
      { value: user?.shift || 'day' },
      el('option', { value: 'day' }, 'Дневная смена'),
      el('option', { value: 'evening' }, 'Вечерняя смена'),
    );

    const m = modal({
      title: user ? 'Изменить сотрудника' : 'Новый сотрудник',
      body: [
        el('div.grid.cols-2', el('div.field', el('label', 'Имя'), name), el('div.field', el('label', 'Должность'), position)),
        el('div.grid.cols-2', el('div.field', el('label', 'Логин'), login), el('div.field', el('label', 'Пароль'), password)),
        el('div.grid.cols-2', el('div.field', el('label', 'Роль'), role), el('div.field', el('label', 'Точка'), point)),
        el('div.field', el('label', 'Смена'), shift),
        el('div.hint', 'Вход только по логину и паролю. Пароль можно сбросить в любой момент.'),
      ],
      footer: [
        el('button.btn', { onClick: () => m.close() }, 'Отмена'),
        el(
          'button.btn.primary',
          {
            onClick: async () => {
              const payload = {
                name: name.value,
                login: login.value,
                role: role.value,
                pointId: point.value,
                position: position.value,
                shift: shift.value,
              };
              if (password.value) payload.password = password.value;
              try {
                if (user) await api.patch(`/users/${user.id}`, payload);
                else {
                  if (!payload.password) return toast('Укажите пароль', 'error');
                  await api.post('/users', payload);
                }
                await refreshBootstrap();
                toast('Сохранено', 'ok');
                m.close();
                reload();
              } catch (e) {
                toast(e.message, 'error');
              }
            },
          },
          'Сохранить',
        ),
      ],
    });
  };

  const resetPassword = async (u) => {
    const pass = Math.random().toString(36).slice(2, 8);
    try {
      await api.patch(`/users/${u.id}`, { password: pass });
      modal({
        title: 'Пароль сброшен',
        size: 'narrow',
        body: [
          el('p', `Сотрудник: ${u.name}`),
          el('div.demo-creds', el('b', { style: { fontSize: '20px', letterSpacing: '.1em' } }, pass)),
          el('p.small.muted', 'Передайте пароль сотруднику. Вход: логин ', el('b', u.login)),
        ],
        footer: el('button.btn.primary', { onClick: () => document.querySelector('.modal-backdrop')?.remove() }, 'Готово'),
      });
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return el(
    'div.card',
    el(
      'div.card-head',
      el('h2', 'Сотрудники и доступы'),
      el('div.spacer'),
      el('span.small.muted', `${items.length} ${fmt.plural(items.length, 'пользователь', 'пользователя', 'пользователей')}`),
      el('button.btn.primary', { onClick: () => openForm(null) }, '＋ Добавить сотрудника'),
    ),
    el(
      'div.card-body.tight',
      el(
        'div.table-wrap',
        el(
          'table.table',
          el('thead', el('tr', el('th', 'Имя'), el('th', 'Логин'), el('th', 'Роль'), el('th', 'Точка'), el('th', 'Смена'), el('th', 'Статус'), el('th', ''))),
          el(
            'tbody',
            ...items.map((u) =>
              el(
                'tr',
                el('td', el('div', el('b', u.name)), el('div.small.muted', u.position || '')),
                el('td.mono', u.login),
                el('td', u.role === 'admin' ? el('span.chip.accent', 'Администратор') : el('span.chip.neutral', 'Сотрудник')),
                el('td', u.pointName || '—'),
                el('td.small', u.role === 'employee' ? SHIFT_LABEL[u.shift] || '—' : '—'),
                el('td', u.active ? el('span.chip.done', 'активен') : el('span.chip.expired', 'заблокирован')),
                el(
                  'td',
                  el(
                    'div.row',
                    { style: { gap: '6px', justifyContent: 'flex-end' } },
                    el('button.btn.sm', { onClick: () => openForm(u) }, 'Изменить'),
                    el('button.btn.sm', { onClick: () => resetPassword(u) }, 'Сбросить пароль'),
                    u.id !== state.user.id
                      ? el(
                          'button.btn.sm.danger',
                          {
                            onClick: async () => {
                              if (!(await confirmDialog({ title: u.active ? 'Заблокировать?' : 'Разблокировать?', text: u.name, okLabel: 'Да', danger: true }))) return;
                              await api.patch(`/users/${u.id}`, { active: !u.active });
                              await refreshBootstrap();
                              reload();
                            },
                          },
                          u.active ? 'Блок' : 'Вернуть',
                        )
                      : null,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/* ----------------------------- расписания ----------------------------- */

async function schedulesView(reload) {
  const [{ items }, { items: templates }] = await Promise.all([api.schedules(), api.templates()]);
  const points = state.points;
  const employees = state.users.filter((u) => u.role === 'employee');

  const openForm = (sc) => {
    const templateSelect = el(
      'select.select',
      { value: sc?.templateId || templates[0]?.id },
      ...templates.map((t) => el('option', { value: t.id }, t.name)),
    );
    const name = el('input.input', { value: sc?.name || '', placeholder: 'Название расписания (необязательно)' });
    const time = el('input.input', { type: 'time', min: '07:00', max: '22:00', value: sc?.deadlineTime || '20:00' });
    const shift = el(
      'select.select',
      { value: sc?.shift || 'any' },
      el('option', { value: 'any' }, 'Любая смена'),
      el('option', { value: 'day' }, 'Дневная'),
      el('option', { value: 'evening' }, 'Вечерняя'),
    );
    const pointChecks = points.map((p) => {
      const input = el('input', { type: 'checkbox', checked: sc ? (sc.points || []).includes(p.id) : false, value: p.id });
      return { p, input, label: el('label.row', { style: { gap: '8px', cursor: 'pointer' } }, input, p.name) };
    });
    const userChecks = employees.map((u) => {
      const input = el('input', { type: 'checkbox', checked: sc ? (sc.users || []).includes(u.id) : false, value: u.id });
      return { u, input, label: el('label.row', { style: { gap: '8px', cursor: 'pointer' } }, input, `${u.name} · ${u.pointName}`) };
    });
    const active = el('input', { type: 'checkbox', checked: sc ? sc.active : true });
    const roleSelect = el(
      'select.select',
      { style: { maxWidth: '240px' } },
      el('option', { value: 'employee' }, 'Сотрудник (бариста)'),
      el('option', { value: 'admin' }, 'Администратор'),
    );
    roleSelect.value = sc?.role === 'admin' ? 'admin' : 'employee';

    const m = modal({
      title: sc ? 'Изменить расписание' : 'Новое расписание',
      size: 'wide',
      body: [
        el('div.grid.cols-2', el('div.field', el('label', 'Шаблон'), templateSelect), el('div.field', el('label', 'Название'), name)),
        el('div.grid.cols-2', el('div.field', el('label', 'Дедлайн'), time, el('div.hint', 'Интервал 07:00–22:00')), el('div.field', el('label', 'Смена'), shift)),
        el('div.field', el('label', 'Роль исполнителя'), roleSelect),
        el('div.divider'),
        el('div.field', el('label', 'Точки (если не выбраны сотрудники — назначается всем сотрудникам точек)')),
        el('div.stack', { style: { gap: '2px', maxHeight: '160px', overflow: 'auto' } }, ...pointChecks.map((x) => x.label)),
        el('div.field', el('label', 'Конкретные сотрудники (приоритетнее точек)')),
        el('div.stack', { style: { gap: '2px', maxHeight: '180px', overflow: 'auto' } }, ...userChecks.map((x) => x.label)),
        el('label.row', { style: { gap: '8px' } }, active, 'Расписание активно'),
      ],
      footer: [
        el('button.btn', { onClick: () => m.close() }, 'Отмена'),
        el(
          'button.btn.primary',
          {
            onClick: async () => {
              const payload = {
                templateId: templateSelect.value,
                name: name.value,
                deadlineTime: time.value,
                shift: shift.value,
                role: roleSelect.value,
                points: pointChecks.filter((x) => x.input.checked).map((x) => x.p.id),
                users: userChecks.filter((x) => x.input.checked).map((x) => x.u.id),
                active: active.checked,
              };
              try {
                if (sc) await api.patch(`/schedules/${sc.id}`, payload);
                else await api.post('/schedules', payload);
                toast('Расписание сохранено', 'ok');
                m.close();
                reload();
              } catch (e) {
                toast(e.message, 'error');
              }
            },
          },
          'Сохранить',
        ),
      ],
    });
  };

  return el(
    'div.card',
    el(
      'div.card-head',
      el('h2', 'Расписания и дедлайны'),
      el('div.spacer'),
      el('button.btn.primary', { onClick: () => openForm(null) }, '＋ Новое расписание'),
    ),
    el(
      'div.card-body.tight',
      items.length
        ? el(
            'div.table-wrap',
            el(
              'table.table',
              el('thead', el('tr', el('th', 'Название'), el('th', 'Шаблон'), el('th', 'Дедлайн'), el('th', 'Смена'), el('th', 'Заданий за день'), el('th', 'Статус'), el('th', ''))),
              el(
                'tbody',
                ...items.map((s) =>
                  el(
                    'tr',
                    el('td', el('b', s.name)),
                    el('td', s.templateName),
                    el('td.mono', s.deadlineTime),
                    el('td', SHIFT_LABEL[s.shift] || 'любая'),
                    el('td', String(s.targetsCount)),
                    el('td', s.active ? el('span.chip.done', 'активно') : el('span.chip.neutral', 'выключено')),
                    el(
                      'td',
                      el(
                        'div.row',
                        { style: { gap: '6px', justifyContent: 'flex-end' } },
                        el(
                          'button.btn.sm',
                          {
                            onClick: async () => {
                              try {
                                const res = await api.post(`/schedules/${s.id}/run`);
                                toast(`Запущено, создано заданий: ${res.created}`, 'ok');
                                reload();
                              } catch (e) {
                                toast(e.message, 'error');
                              }
                            },
                          },
                          'Запустить сейчас',
                        ),
                        el('button.btn.sm', { onClick: () => openForm(s) }, 'Изменить'),
                        el(
                          'button.btn.sm',
                          {
                            onClick: async () => {
                              await api.patch(`/schedules/${s.id}`, { active: !s.active });
                              reload();
                            },
                          },
                          s.active ? 'Выключить' : 'Включить',
                        ),
                        el(
                          'button.btn.sm.danger',
                          {
                            onClick: async () => {
                              if (!(await confirmDialog({ title: 'Удалить расписание?', text: s.name, okLabel: 'Удалить', danger: true }))) return;
                              await api.del(`/schedules/${s.id}`);
                              reload();
                            },
                          },
                          '✕',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : el('div.empty', el('div.big', '🕒'), el('p', 'Расписаний нет. Создайте — и проверки будут создаваться каждый день автоматически.')),
    ),
  );
}
