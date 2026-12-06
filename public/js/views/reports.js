import { api } from '../api.js';
import { el, fmt, statusChip, lineChart, hBars, toast, download, SHIFT_LABEL, TYPE_LABEL } from '../ui.js';
import { state } from '../app.js';

const TABS = [
  ['discipline', 'Дисциплина'],
  ['results', 'Результаты проверок'],
  ['problem-items', 'Проблемные пункты'],
];

export async function renderReports() {
  let tab = 'discipline';
  let filters = { period: 'week', from: '', to: '', pointId: '', userId: '', shift: '' };
  const body = el('div.stack', el('div.empty', el('span.spinner')));
  const title = el('h2', 'Отчёт');

  const qs = () => {
    const q = {};
    if (filters.period !== 'custom') q.period = filters.period;
    else {
      q.from = filters.from;
      q.to = filters.to;
    }
    if (filters.pointId) q.pointId = filters.pointId;
    if (filters.userId) q.userId = filters.userId;
    if (filters.shift) q.shift = filters.shift;
    return q;
  };

  const tabs = el(
    'div.tabs',
    ...TABS.map(([key, label]) =>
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

  const periodSelect = el(
    'select.select',
    {
      value: filters.period,
      onChange: (e) => {
        filters.period = e.target.value;
        customRow.style.display = filters.period === 'custom' ? 'flex' : 'none';
        load();
      },
    },
    el('option', { value: 'today' }, 'Сегодня'),
    el('option', { value: 'week' }, 'За неделю'),
    el('option', { value: 'month' }, 'За месяц'),
    el('option', { value: 'custom' }, 'Свой период'),
  );

  const fromInput = el('input.input', { type: 'date', value: filters.from, onChange: (e) => { filters.from = e.target.value; load(); } });
  const toInput = el('input.input', { type: 'date', value: filters.to, onChange: (e) => { filters.to = e.target.value; load(); } });
  const customRow = el('div.row', { style: { display: 'none', gap: '8px' } },
    el('div.field', el('label', 'С'), fromInput),
    el('div.field', el('label', 'По'), toInput),
  );

  const pointSelect = el(
    'select.select',
    { value: '', onChange: (e) => { filters.pointId = e.target.value; load(); } },
    el('option', { value: '' }, 'Все точки'),
    ...state.points.map((p) => el('option', { value: p.id }, p.name)),
  );

  const userSelect = el(
    'select.select',
    { value: '', onChange: (e) => { filters.userId = e.target.value; load(); } },
    el('option', { value: '' }, 'Все сотрудники'),
    ...state.users.filter((u) => u.role === 'employee').map((u) => el('option', { value: u.id }, u.name)),
  );

  const shiftSelect = el(
    'select.select',
    { value: '', onChange: (e) => { filters.shift = e.target.value; load(); } },
    el('option', { value: '' }, 'Все смены'),
    el('option', { value: 'day' }, 'Дневная'),
    el('option', { value: 'evening' }, 'Вечерняя'),
    el('option', { value: 'any' }, 'Любая'),
  );

  const exportBtn = el(
    'button.btn',
    {
      onClick: () => {
        download(api.exportUrl(tab, qs()));
        toast('Файл Excel формируется…', 'ok');
      },
    },
    '⭳ Экспорт в Excel',
  );

  const toolbar = el(
    'div.card',
    el(
      'div.card-body',
      el(
        'div.filters',
        el('div.field', el('label', 'Период'), periodSelect),
        customRow,
        el('div.field', el('label', 'Точка'), pointSelect),
        el('div.field', el('label', 'Сотрудник'), userSelect),
        el('div.field', el('label', 'Смена'), shiftSelect),
        el('div', { style: { flex: 1 } }),
        exportBtn,
      ),
    ),
  );

  async function load() {
    body.replaceChildren(el('div.empty', el('span.spinner')));
    try {
      const data = await api.report(tab, qs());
      title.textContent = TABS.find((t) => t[0] === tab)[1];
      body.replaceChildren(...renderTab(tab, data));
    } catch (e) {
      body.replaceChildren(el('div.empty', e.message));
    }
  }

  const root = el(
    'div.stack',
    { style: { gap: '16px' } },
    toolbar,
    el('div.card', el('div.card-head', title, el('div.spacer'), tabs), body),
  );

  await load();
  return root;
}

function renderTab(tab, data) {
  if (tab === 'discipline') return renderDiscipline(data);
  if (tab === 'results') return renderResults(data);
  return renderProblems(data);
}

function kpiRow(items) {
  return el(
    'div.grid.cols-4',
    { style: { padding: '18px', paddingBottom: 0 } },
    ...items.map((k) =>
      el(
        'div.card.kpi',
        { style: { boxShadow: 'none', border: '1px solid var(--line)' } },
        el('div.label', k.label),
        el('div.value', { style: k.tone ? { color: k.tone } : null }, k.value),
        k.sub ? el('div.sub', k.sub) : null,
      ),
    ),
  );
}

function renderDiscipline(d) {
  const s = d.summary;
  return [
    kpiRow([
      { label: 'Заданий за период', value: String(s.total) },
      { label: 'Выполнено', value: String(s.done), tone: 'var(--green)' },
      { label: 'Просрочено', value: String(s.expired), tone: 'var(--red)' },
      { label: 'Дисциплина', value: fmt.percent(s.percent), tone: s.percent >= 85 ? 'var(--green)' : 'var(--amber)' },
    ]),
    el(
      'div.card-body',
      el(
        'div.grid.cols-2',
        el(
          'div.card',
          el('div.card-head', el('h3', 'По точкам')),
          el(
            'div.card-body',
            hBars(
              d.byPoint.map((g) => ({ label: g.label, value: g.percent, extra: `${g.done}/${g.total}` })),
              { color: '#b5651d' },
            ),
          ),
        ),
        el(
          'div.card',
          el('div.card-head', el('h3', 'По сотрудникам')),
          el(
            'div.card-body',
            hBars(
              d.byEmployee.map((g) => ({ label: g.label, value: g.percent, extra: `${g.done}/${g.total}` })),
              { color: '#2f6690' },
            ),
          ),
        ),
      ),
    ),
    el(
      'div.card-body.tight',
      d.rows.length
        ? el(
            'div.table-wrap',
            el(
              'table.table',
              el(
                'thead',
                el('tr', el('th', 'Дата'), el('th', 'Точка'), el('th', 'Сотрудник'), el('th', 'Шаблон'), el('th', 'Дедлайн'), el('th', 'Статус'), el('th', 'Сдано'), el('th', 'Опоздание')),
              ),
              el(
                'tbody',
                ...d.rows.map((r) =>
                  el(
                    'tr',
                    el('td', fmt.date(r.date)),
                    el('td', r.pointName),
                    el('td', r.userName),
                    el('td', el('div', r.templateName), el('div.small.muted', SHIFT_LABEL[r.shift] || '')),
                    el('td.mono', r.deadline),
                    el('td', statusChip(r.status)),
                    el('td.mono', r.submittedTime || '—'),
                    el('td', r.lateMin && r.lateMin > 0 ? el('span.chip.expired', `+${r.lateMin} мин`) : r.lateMin !== null ? el('span.muted', '—') : ''),
                  ),
                ),
              ),
            ),
          )
        : el('div.empty', 'Нет данных за выбранный период'),
    ),
  ];
}

function renderResults(d) {
  return [
    kpiRow([
      { label: 'Средний результат', value: fmt.percent(d.overallPercent), tone: d.overallPercent >= 85 ? 'var(--green)' : 'var(--amber)' },
      { label: 'Проверок', value: String(d.totalChecks) },
      { label: 'Шаблонов', value: String(d.byTemplate.length) },
      { label: 'Точек', value: String(d.byPoint.length) },
    ]),
    el(
      'div.card-body',
      el(
        'div.card',
        el('div.card-head', el('h3', 'Динамика по дням'), el('div.spacer'), el('span.small.muted', '% выполнения')),
        el(
          'div.card-body',
          el('div', {
            html: lineChart(
              d.trend.map((t) => ({ label: fmt.dateShort(t.date), value: t.percent })),
              { height: 190 },
            ),
          }),
        ),
      ),
    ),
    el(
      'div.card-body',
      el(
        'div.grid.cols-2',
        el(
          'div.card',
          el('div.card-head', el('h3', 'По шаблонам')),
          el('div.card-body', hBars(d.byTemplate.map((g) => ({ label: g.label, value: g.avgPercent, extra: `${g.count} проверок` })))),
        ),
        el(
          'div.card',
          el('div.card-head', el('h3', 'По точкам')),
          el('div.card-body', hBars(d.byPoint.map((g) => ({ label: g.label, value: g.avgPercent, extra: `${g.count}` })), { color: '#2f6690' })),
        ),
      ),
    ),
    el(
      'div.card-body',
      el(
        'div.card',
        el('div.card-head', el('h3', 'По типам проверок')),
        el('div.card-body', hBars(d.byCategory.map((g) => ({ label: g.label, value: g.avgPercent, extra: `${g.count}` })), { color: '#6f4e37' })),
      ),
    ),
    el(
      'div.card-body.tight',
      d.rows.length
        ? el(
            'div.table-wrap',
            el(
              'table.table',
              el('thead', el('tr', el('th', 'Дата'), el('th', 'Точка'), el('th', 'Сотрудник'), el('th', 'Шаблон'), el('th', '% выполнения'), el('th', 'Баллы'), el('th', 'Провалов'))),
              el(
                'tbody',
                ...d.rows.map((r) =>
                  el(
                    'tr',
                    el('td', fmt.date(r.date)),
                    el('td', r.pointName),
                    el('td', r.userName),
                    el('td', r.templateName),
                    el(
                      'td',
                      el('div.row', { style: { gap: '8px' } },
                        el('span.mono', fmt.percent(r.percent)),
                        el('div.bar', { style: { width: '60px' } }, el('i', {
                          style: {
                            width: `${r.percent}%`,
                            background: r.percent >= 85 ? 'var(--green)' : r.percent >= 60 ? 'var(--amber)' : 'var(--red)',
                          },
                        })),
                      ),
                    ),
                    el('td.mono', `${fmt.num(r.score, 1)} / ${fmt.num(r.maxScore, 1)}`),
                    el('td', r.failed ? el('span.chip.expired', String(r.failed)) : '0'),
                  ),
                ),
              ),
            ),
          )
        : el('div.empty', 'Нет сданных проверок за период'),
    ),
  ];
}

function renderProblems(d) {
  return [
    kpiRow([
      { label: 'Проверок проанализировано', value: String(d.totalChecks) },
      { label: 'Проблемных пунктов', value: String(d.items.length), tone: d.items.length ? 'var(--red)' : 'var(--green)' },
      { label: 'Самый частый провал', value: d.items[0] ? `${d.items[0].failed}` : '—', sub: d.items[0]?.title || '' },
      { label: 'Доля провалов', value: d.items[0] ? fmt.percent(d.items[0].failRate) : '—', sub: 'у лидирующего пункта' },
    ]),
    el(
      'div.card-body.tight',
      d.items.length
        ? el(
            'div.table-wrap',
            el(
              'table.table',
              el(
                'thead',
                el('tr', el('th', '#'), el('th', 'Пункт'), el('th', 'Тип'), el('th', 'Шаблон'), el('th', 'Ответов'), el('th', 'Провалов'), el('th', '% провалов'), el('th', 'Хуже всего')),
              ),
              el(
                'tbody',
                ...d.items.map((r, i) =>
                  el(
                    'tr',
                    el('td.mono', String(i + 1)),
                    el('td', el('b', r.title)),
                    el('td.small.muted', TYPE_LABEL[r.type] || r.type),
                    el('td.small', r.templateName),
                    el('td.mono', String(r.answered)),
                    el('td.mono', el('span.chip.expired', String(r.failed))),
                    el('td', el('div.row', { style: { gap: '8px' } },
                      el('span.mono.small', fmt.percent(r.failRate)),
                      el('div.bar.red', { style: { width: '60px' } }, el('i', { style: { width: `${Math.min(100, r.failRate)}%` } })),
                    )),
                    el('td.small', r.worstPoint || '—'),
                  ),
                ),
              ),
            ),
          )
        : el('div.empty', el('div.big', '✅'), el('p', 'Проблемных пунктов нет')),
    ),
  ];
}
