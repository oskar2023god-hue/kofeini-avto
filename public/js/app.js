import { api, auth, ApiError } from './api.js';
import { el, clear, fmt, toast, modal, navigate } from './ui.js';
import { renderLogin } from './views/login.js';
import { renderDashboard } from './views/dashboard.js';
import { renderAssignments } from './views/assignments.js';
import { renderTemplates } from './views/templates.js';
import { renderReports } from './views/reports.js';
import { renderAdmin } from './views/admin.js';
import { renderMyTasks, renderTask } from './views/employee.js';
import { renderNotifications } from './views/notifications.js';

export const state = {
  user: null,
  points: [],
  users: [],
  templates: [],
  unread: 0,
  constants: {},
};

const root = document.getElementById('app');

const ADMIN_NAV = [
  ['dashboard', 'Дашборд', '▦'],
  ['assignments', 'Проверки', '✓'],
  ['templates', 'Шаблоны', '☰'],
  ['reports', 'Отчёты', '▤'],
  ['admin', 'Администрирование', '⚙'],
];

const EMPLOYEE_NAV = [['my', 'Мои задания', '✓']];

export function navigateTo(hash) {
  navigate(hash);
}

function currentRoute() {
  const raw = location.hash.replace(/^#\/?/, '') || (state.user?.role === 'admin' ? 'dashboard' : 'my');
  const [name, param] = raw.split('/');
  return { name, param };
}

export async function refreshBootstrap() {
  const data = await api.bootstrap();
  state.user = data.user;
  state.points = data.points;
  state.users = data.users;
  state.templates = data.templates;
  state.unread = data.unread;
  state.constants = data.constants || {};
  return data;
}

export function setUnread(n) {
  state.unread = n;
  const badge = document.querySelector('[data-unread-badge]');
  if (badge) {
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.style.display = n > 0 ? 'grid' : 'none';
  }
}

function layout() {
  const isAdmin = state.user.role === 'admin';
  const nav = isAdmin ? ADMIN_NAV : EMPLOYEE_NAV;
  const route = currentRoute();

  const sidebar = el(
    'aside.sidebar',
    el(
      'div.brand',
      el('div.brand-mark', '☕'),
      el('div', el('div.brand-name', 'Тёплый угол'), el('div.brand-sub', 'Система проверок')),
    ),
    ...nav.map(([key, label, ico]) =>
      el(
        'button.nav-item',
        {
          class: route.name === key ? 'active' : '',
          onClick: () => navigate(`#/${key}`),
        },
        el('span.ico', ico),
        label,
        key === 'assignments' && isAdmin && state.unread > 0
          ? el('span.nav-badge', state.unread > 99 ? '99+' : String(state.unread))
          : null,
      ),
    ),
    el(
      'div.sidebar-foot',
      el(
        'div.sidebar-user',
        el('b', state.user.name),
        state.user.role === 'admin' ? 'Администратор' : `${state.user.position || 'Сотрудник'}${state.user.pointName ? ` · ${state.user.pointName}` : ''}`,
      ),
      el(
        'button.nav-item',
        {
          onClick: async () => {
            await api.logout().catch(() => {});
            auth.token = '';
            location.hash = '';
            renderLogin(root, onLoggedIn);
          },
        },
        el('span.ico', '⎋'),
        'Выйти',
      ),
    ),
  );

  const titles = {
    dashboard: 'Дашборд',
    assignments: 'Проверки',
    templates: 'Шаблоны чеклистов',
    reports: 'Отчёты',
    admin: 'Администрирование',
    my: 'Мои задания',
    task: 'Заполнение чеклиста',
    notifications: 'Уведомления',
  };

  const topbar = el(
    'header.topbar',
    el('h1', titles[route.name] || 'Проверки'),
    el('div.spacer'),
    el(
      'button.btn.icon.ghost.bell',
      { title: 'Уведомления', onClick: () => navigate('#/notifications') },
      '🔔',
      el('span.bell-dot', { dataset: { unreadBadge: '' }, style: { display: state.unread ? 'grid' : 'none' } }, state.unread > 99 ? '99+' : String(state.unread)),
    ),
    el(
      'div.row.small.muted',
      { style: { gap: '8px' } },
      el('span', fmt.dateLong(new Date())),
    ),
  );

  const content = el('main.content', { id: 'content' });
  const main = el('div.main', topbar, content);
  clear(root).append(el('div.app-shell', sidebar, main));
  return content;
}

let renderToken = 0;

async function renderRoute() {
  if (!state.user) return;
  const token = ++renderToken;
  const content = layout();
  const route = currentRoute();
  const isAdmin = state.user.role === 'admin';
  content.append(el('div.empty', el('div', el('span.spinner'))));

  try {
    let view;
    if (route.name === 'task') {
      view = await renderTask(route.param);
    } else if (isAdmin) {
      if (route.name === 'dashboard') view = await renderDashboard();
      else if (route.name === 'assignments') view = await renderAssignments();
      else if (route.name === 'templates') view = await renderTemplates(route.param);
      else if (route.name === 'reports') view = await renderReports();
      else if (route.name === 'admin') view = await renderAdmin();
      else if (route.name === 'notifications') view = await renderNotifications();
      else view = await renderDashboard();
    } else {
      if (route.name === 'notifications') view = await renderNotifications();
      else view = await renderMyTasks();
    }
    if (token !== renderToken) return;
    clear(content).append(view);
  } catch (e) {
    if (token !== renderToken) return;
    clear(content).append(
      el(
        'div.card',
        el(
          'div.card-body.empty',
          el('div.big', '⚠️'),
          el('p', e instanceof ApiError ? e.message : 'Не удалось загрузить данные'),
          el('button.btn.primary', { onClick: renderRoute, style: { marginTop: '12px' } }, 'Повторить'),
        ),
      ),
    );
  }
}

async function onLoggedIn() {
  try {
    await refreshBootstrap();
    const hash = location.hash || (state.user.role === 'admin' ? '#/dashboard' : '#/my');
    if (!location.hash) location.hash = hash;
    await renderRoute();
    pollNotifications();
  } catch (e) {
    toast(e.message || 'Ошибка входа', 'error');
    renderLogin(root, onLoggedIn);
  }
}

let pollTimer = null;
function pollNotifications() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!state.user) return;
    try {
      const n = await api.notifications();
      if (n.unread !== state.unread) setUnread(n.unread);
    } catch {
      /* тихо */
    }
  }, 45000);
}

window.addEventListener('auth:expired', () => {
  state.user = null;
  clearInterval(pollTimer);
  toast('Сессия истекла, войдите снова', 'error');
  renderLogin(root, onLoggedIn);
});

window.addEventListener('hashchange', () => {
  if (state.user) renderRoute();
});

window.addEventListener('online', () => toast('Связь восстановлена', 'ok'));
window.addEventListener('offline', () => toast('Нет связи с интернетом', 'error'));

async function boot() {
  if (!auth.token) {
    renderLogin(root, onLoggedIn);
    return;
  }
  try {
    await refreshBootstrap();
    if (!location.hash) location.hash = state.user.role === 'admin' ? '#/dashboard' : '#/my';
    await renderRoute();
    pollNotifications();
  } catch (e) {
    auth.token = '';
    renderLogin(root, onLoggedIn);
  }
}

boot();

export { modal };
