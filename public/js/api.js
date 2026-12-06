const TOKEN_KEY = 'coffee.token';

export const auth = {
  get token() {
    return localStorage.getItem(TOKEN_KEY) || '';
  },
  set token(v) {
    if (v) localStorage.setItem(TOKEN_KEY, v);
    else localStorage.removeItem(TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body, raw = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new ApiError('Нет связи с сервером', 0, null);
  }
  if (raw) return res;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    if (res.status === 401 && auth.token) {
      auth.token = '';
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    throw new ApiError(data?.error || `Ошибка ${res.status}`, res.status, data);
  }
  return data;
}

/**
 * Ссылка на фото. Загруженные фото отдаются только авторизованным,
 * поэтому к адресу добавляется токен сессии.
 */
export function photoUrl(path) {
  if (!path) return '';
  if (!path.startsWith('/uploads/')) return path;
  if (path.includes('/demo-')) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}t=${encodeURIComponent(auth.token)}`;
}

export const api = {  get: (p) => request(p),
  post: (p, body) => request(p, { method: 'POST', body }),
  patch: (p, body) => request(p, { method: 'PATCH', body }),
  del: (p) => request(p, { method: 'DELETE' }),
  login: (login, password) => request('/login', { method: 'POST', body: { login, password } }),
  logout: () => request('/logout', { method: 'POST' }),
  bootstrap: () => request('/bootstrap'),
  me: () => request('/me'),
  points: () => request('/points'),
  users: (role) => request(`/users${role ? `?role=${role}` : ''}`),
  templates: () => request('/templates'),
  template: (id) => request(`/templates/${id}`),
  schedules: () => request('/schedules'),
  assignments: (qs) => request(`/assignments?${new URLSearchParams(qs)}`),
  assignment: (id) => request(`/assignments/${id}`),
  myAssignments: () => request('/my/assignments'),
  submit: (id, body) => request(`/assignments/${id}/submit`, { method: 'POST', body }),
  saveDraft: (id, body) => request(`/assignments/${id}/save`, { method: 'POST', body }),
  review: (id, body) => request(`/assignments/${id}/review`, { method: 'POST', body }),
  launch: (body) => request('/assignments', { method: 'POST', body }),
  notifications: () => request('/notifications'),
  readAll: () => request('/notifications/read-all', { method: 'POST' }),
  readOne: (id) => request(`/notifications/${id}/read`, { method: 'POST' }),
  dashboard: () => request('/dashboard'),
  report: (kind, qs) => request(`/reports/${kind}?${new URLSearchParams(qs)}`),
  exportUrl: (kind, qs) => `/api/export/${kind}.xlsx?${new URLSearchParams(qs)}`,
  upload: (dataUrl) => request('/upload', { method: 'POST', body: { dataUrl } }),
};
