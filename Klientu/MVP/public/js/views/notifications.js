import { api } from '../api.js';
import { el, fmt, navigate, toast } from '../ui.js';
import { setUnread } from '../app.js';

export async function renderNotifications() {
  const { items } = await api.notifications();
  const list = el('div.notif-list');

  const paint = () => {
    list.replaceChildren();
    if (!items.length) {
      list.append(el('div.empty', el('div.big', '🔔'), el('p', 'Уведомлений нет')));
      return;
    }
    for (const n of items) {
      list.append(
        el(
          `div.notif${n.readAt ? ' read' : ' unread'}`,
          {
            onClick: async () => {
              if (!n.readAt) {
                try {
                  const res = await api.readOne(n.id);
                  n.readAt = new Date().toISOString();
                  setUnread(res.unread);
                  paint();
                } catch {
                  /* noop */
                }
              }
              if (n.assignmentId) navigate(`#/task/${n.assignmentId}`);
            },
          },
          el('div.dot'),
          el('div', el('div.t', n.title), el('div.b', n.body)),
          el('div.when', fmt.relative(n.createdAt)),
        ),
      );
    }
  };

  paint();

  return el(
    'div.card',
    el(
      'div.card-head',
      el('h2', 'Уведомления'),
      el('div.spacer'),
      el(
        'button.btn.sm',
        {
          onClick: async () => {
            try {
              await api.readAll();
              items.forEach((n) => {
                n.readAt = n.readAt || new Date().toISOString();
              });
              setUnread(0);
              paint();
              toast('Все отмечены прочитанными', 'ok');
            } catch (e) {
              toast(e.message, 'error');
            }
          },
        },
        'Прочитать все',
      ),
    ),
    list,
  );
}
