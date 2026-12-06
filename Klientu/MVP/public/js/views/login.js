import { api, auth } from '../api.js';
import { el, clear, toast } from '../ui.js';

export function renderLogin(root, onSuccess) {
  const loginInput = el('input.input', {
    type: 'text',
    placeholder: 'Логин',
    autocomplete: 'username',
    value: '',
    id: 'login-input',
  });
  const passInput = el('input.input', {
    type: 'password',
    placeholder: 'Пароль',
    autocomplete: 'current-password',
    id: 'pass-input',
  });
  const error = el('div.hint', { style: { color: 'var(--red)', minHeight: '18px' } });
  const submit = el('button.btn.primary.block', { type: 'submit' }, 'Войти');

  const form = el(
    'form.login-box',
    { onSubmit: handleSubmit },
    el(
      'div',
      el('h1', { style: { fontSize: '26px', marginBottom: '6px' } }, 'Вход в систему'),
      el('p.muted', 'Проверки кофейни: чеклисты, задания и отчёты'),
    ),
    el('div.field', el('label', { for: 'login-input' }, 'Логин'), loginInput),
    el('div.field', el('label', { for: 'pass-input' }, 'Пароль'), passInput),
    error,
    submit,
    el(
      'div.demo-creds',
      el('div', el('b', 'Демо-доступы')),
      el('div', 'Администратор: ', el('b', 'admin'), ' / ', el('b', 'admin123')),
      el('div', 'Сотрудник: ', el('b', 'anna'), ' / ', el('b', '123456')),
      el(
        'button.btn.sm.ghost',
        {
          type: 'button',
          onClick: () => {
            loginInput.value = 'admin';
            passInput.value = 'admin123';
            loginInput.focus();
          },
        },
        'Подставить админа',
      ),
    ),
  );

  async function handleSubmit(e) {
    e.preventDefault();
    error.textContent = '';
    const login = loginInput.value.trim();
    const password = passInput.value;
    if (!login || !password) {
      error.textContent = 'Введите логин и пароль';
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Проверяем…';
    try {
      const res = await api.login(login, password);
      auth.token = res.token;
      toast(`Добро пожаловать, ${res.user.name.split(' ')[0]}!`, 'ok');
      await onSuccess();
    } catch (err) {
      error.textContent = err.message || 'Не удалось войти';
      submit.disabled = false;
      submit.textContent = 'Войти';
      passInput.select();
    }
  }

  const art = el(
    'div.login-art',
    el(
      'div',
      el('div.brand', { style: { padding: 0 } }, el('div.brand-mark', '☕'), el('div.brand-name', { style: { color: '#fff' } }, 'Тёплый угол')),
      el('h2', { style: { marginTop: '40px' } }, 'Проверки без чатов и ручных докладов'),
      el(
        'ul',
        el('li', 'Чеклисты собираются в конструкторе за 2 минуты'),
        el('li', 'Задания сами приходят на смену и точку'),
        el('li', 'Напоминание за час до дедлайна'),
        el('li', 'Три готовых отчёта и выгрузка в Excel'),
      ),
    ),
    el('div', { style: { fontSize: '12px', color: '#8d7a69' } }, 'MVP · версия 1.0 · 5 точек, 10 сотрудников'),
  );

  clear(root).append(el('div.login-wrap', art, el('div.login-form', form)));
  setTimeout(() => loginInput.focus(), 50);
}
