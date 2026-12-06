import { api } from '../api.js';
import { el, fmt, lineChart, hBars, navigate, toast } from '../ui.js';
import { state } from '../app.js';

export async function renderDashboard() {
  const data = await api.dashboard();
  const t = data.totals;

  const kpi = (label, value, sub, tone = '') =>
    el(
      `div.card.kpi`,
      el('div.label', label),
      el('div.value', { style: tone ? { color: tone } : null }, value),
      el('div.sub', sub),
    );

  const cards = el(
    'div.grid.cols-4',
    kpi('Выполнено сегодня', t.todayPercent === null ? '—' : fmt.percent(t.todayPercent), `${t.todayDone} из ${t.todayTotal} заданий`, t.todayPercent !== null && t.todayPercent < 70 ? 'var(--amber)' : 'var(--green)'),
    kpi('Средний результат сегодня', t.todayAvg === null ? '—' : fmt.percent(t.todayAvg), 'по сданным чеклистам'),
    kpi('Просрочки', String(t.overdueToday), `за неделю: ${t.overdueWeek}`, t.overdueToday > 0 ? 'var(--red)' : ''),
    kpi('Уведомления', String(t.unread), 'непрочитанных', t.unread > 0 ? 'var(--accent)' : ''),
  );

  const pointsTable = el(
    'div.card',
    el(
      'div.card-head',
      el('h2', 'Точки'),
      el('div.spacer'),
      el('span.muted.small', `Всего: ${t.points} ${fmt.plural(t.points, 'точка', 'точки', 'точек')}`),
    ),
    el(
      'div.card-body.tight',
      el(
        'div.table-wrap',
        el(
          'table.table',
          el('thead', el('tr', el('th', 'Точка'), el('th', 'Сегодня'), el('th', 'Средний балл'), el('th', 'За неделю'), el('th', 'Просрочки'), el('th', ''))),
          el(
            'tbody',
            ...data.points.map((p) =>
              el(
                'tr',
                el(
                  'td',
                  el('div', el('b', p.pointName)),
                  p.address ? el('div.small.muted', p.address) : null,
                ),
                el(
                  'td',
                  p.today.total ? el('div.row', { style: { gap: '8px' } },
                    el('span.mono.small', `${p.today.done}/${p.today.total}`),
                    el('div.bar.green', { style: { width: '70px' } }, el('i', { style: { width: `${p.today.percent || 0}%` } })),
                  ) : el('span.muted.small', 'нет заданий'),
                ),
                el('td', p.today.avgPercent === null ? '—' : fmt.percent(p.today.avgPercent)),
                el('td', p.week.percent === null ? '—' : fmt.percent(p.week.percent)),
                el(
                  'td',
                  p.overdueToday > 0 ? el('span.chip.expired', String(p.overdueToday)) : el('span.muted', '0'),
                ),
                el(
                  'td',
                  el(
                    'button.btn.sm.ghost',
                    { onClick: () => navigate(`#/assignments`) },
                    'Смотреть',
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );

  const trend = el(
    'div.card',
    el('div.card-head', el('h2', 'Динамика среднего результата'), el('div.spacer'), el('span.muted.small', '14 дней')),
    el(
      'div.card-body',
      el('div', {
        html: lineChart(
          data.trend.map((d) => ({ label: fmt.dateShort(d.date), value: d.percent })),
          { height: 170 },
        ),
      }),
      el(
        'div.legend',
        el('span', '— средний % выполнения по сданным чеклистам'),
      ),
    ),
  );

  const problems = el(
    'div.card',
    el(
      'div.card-head',
      el('h2', 'Топ проблемных пунктов'),
      el('div.spacer'),
      el('button.btn.sm.ghost', { onClick: () => navigate('#/reports') }, 'Все проблемы'),
    ),
    el(
      'div.card-body',
      data.problems.length
        ? el(
            'div.stack',
            ...data.problems.map((p, i) =>
              el(
                'div.row.between',
                { style: { alignItems: 'flex-start' } },
                el(
                  'div',
                  { style: { minWidth: 0 } },
                  el('div', el('b.small', `${i + 1}. `), p.title),
                  el('div.small.muted', `${p.templateName}${p.worstPoint ? ` · чаще на «${p.worstPoint}»` : ''}`),
                ),
                el('div', { style: { textAlign: 'right', flex: '0 0 auto' } },
                  el('div.chip.expired', `${p.failed} ${fmt.plural(p.failed, 'провал', 'провала', 'провалов')}`),
                  el('div.small.muted', `${fmt.percent(p.failRate)} ответов`),
                ),
              ),
            ),
          )
        : el('p.muted.small', 'Проблем не найдено — все пункты проходят'),
    ),
  );

  const recent = el(
    'div.card',
    el('div.card-head', el('h2', 'Последние сдачи'), el('div.spacer')),
    el(
      'div.card-body.tight',
      data.recent.length
        ? el(
            'div.notif-list',
            ...data.recent.map((r) =>
              el(
                'div.notif',
                { onClick: () => navigate(`#/assignments`) },
                el('div.dot'),
                el(
                  'div',
                  el('div.t', r.templateName),
                  el('div.b', `${r.pointName} · ${r.userName}`),
                ),
                el('div.when', fmt.relative(r.submittedAt)),
                el('div.chip.done', r.percent === null ? '—' : fmt.percent(r.percent)),
              ),
            ),
          )
        : el('div.empty', 'Пока нет сданных чеклистов'),
    ),
  );

  return el(
    'div.stack',
    { style: { gap: '18px' } },
    cards,
    el('div.grid', { style: { gridTemplateColumns: '1.6fr 1fr' } }, pointsTable, problems),
    el('div.grid', { style: { gridTemplateColumns: '1.6fr 1fr' } }, trend, recent),
  );
}
