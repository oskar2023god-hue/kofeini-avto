/* Небольшой набор UI-хелперов: DOM, форматирование, модалки, тосты, графики. */

export function el(tag, props, ...children) {
  const [name, ...classes] = String(tag).split('.');
  const node = document.createElement(name || 'div');
  if (classes.length) node.className = classes.join(' ');
  let attrs = null;
  if (props && typeof props === 'object' && !(props instanceof Node) && !Array.isArray(props)) {
    attrs = props;
  } else if (props !== undefined && props !== null && props !== false) {
    children = [props, ...children];
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class' || k === 'className') node.className = [node.className, v].filter(Boolean).join(' ');
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'value') node.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') node[k] = !!v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const child of children.flat(3)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

/* ------------------------------ навигация ------------------------------ */

export function navigate(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

/* ----------------------------- форматирование ----------------------------- */

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export const fmt = {
  date(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  },
  dateShort(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]}`;
  },
  dateLong(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.getDate()} ${MONTHS_FULL[d.getMonth()]} ${d.getFullYear()}`;
  },
  time(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  },
  dateTime(iso) {
    if (!iso) return '—';
    return `${fmt.date(iso)} ${fmt.time(iso)}`;
  },
  weekday(iso) {
    const d = new Date(iso);
    return WEEKDAYS[d.getDay()];
  },
  dayKey(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  relative(iso) {
    if (!iso) return '';
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.round(diff / 60000);
    if (m < 1) return 'только что';
    if (m < 60) return `${m} мин назад`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} ч назад`;
    const d = Math.round(h / 24);
    if (d === 1) return 'вчера';
    if (d < 7) return `${d} дн назад`;
    return fmt.date(iso);
  },
  left(iso) {
    const diff = new Date(iso).getTime() - Date.now();
    if (diff <= 0) {
      const late = Math.abs(diff);
      const h = Math.floor(late / 3600000);
      if (h >= 24) return `просрочено на ${Math.floor(h / 24)} дн`;
      if (h >= 1) return `просрочено на ${h} ч`;
      return `просрочено на ${Math.max(1, Math.round(late / 60000))} мин`;
    }
    const h = Math.floor(diff / 3600000);
    const m = Math.round((diff % 3600000) / 60000);
    if (h >= 24) return `осталось ${Math.floor(h / 24)} дн`;
    if (h >= 1) return `осталось ${h} ч ${m} мин`;
    return `осталось ${m} мин`;
  },
  percent(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return `${Number(v).toFixed(1).replace('.0', '').replace('.', ',')}%`;
  },
  num(v, digits = 0) {
    if (v === null || v === undefined || v === '') return '—';
    return Number(v).toLocaleString('ru-RU', { maximumFractionDigits: digits });
  },
  plural(n, one, few, many) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  },
};

export const STATUS_LABEL = { pending: 'К выполнению', done: 'Выполнено', expired: 'Просрочено' };
export const STATUS_CLASS = { pending: 'pending', done: 'done', expired: 'expired' };
export const SHIFT_LABEL = { day: 'дневная', evening: 'вечерняя', any: 'любая' };
export const TYPE_LABEL = {
  yesno: 'Да / Нет',
  scale: 'Шкала 1–5',
  number: 'Число',
  text: 'Текст',
  photo: 'Фото',
};

export function statusChip(status) {
  return el(`span.chip.${STATUS_CLASS[status] || 'neutral'}`, STATUS_LABEL[status] || status);
}

/* --------------------------------- тосты --------------------------------- */

export function toast(message, type = '') {
  const root = document.getElementById('toasts');
  const node = el(`div.toast${type ? `.${type}` : ''}`, message);
  root.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity .25s';
    setTimeout(() => node.remove(), 260);
  }, 3200);
}

/* -------------------------------- модалки -------------------------------- */

export function modal({ title, body, footer, size = '', onClose }) {
  const root = document.getElementById('modal-root');
  const backdrop = el('div.modal-backdrop');
  const box = el(`div.modal${size ? `.${size}` : ''}`);
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  const head = el('div.modal-head', el('h2', title), el('button.btn.icon.ghost', { onClick: close, title: 'Закрыть' }, '✕'));
  const bodyNode = el('div.modal-body');
  bodyNode.append(...[body].flat().filter(Boolean));
  box.append(head, bodyNode);
  if (footer) {
    const foot = el('div.modal-foot');
    foot.append(...[footer].flat().filter(Boolean));
    box.append(foot);
  }
  backdrop.append(box);
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
  root.append(backdrop);
  return { close, body: bodyNode, box };
}

export function confirmDialog({ title, text, okLabel = 'Подтвердить', danger = false }) {
  return new Promise((resolve) => {
    const m = modal({
      title,
      size: 'narrow',
      body: el('p.muted', text),
      footer: [
        el('button.btn', { onClick: () => { m.close(); resolve(false); } }, 'Отмена'),
        el(`button.btn.${danger ? 'danger' : 'primary'}`, { onClick: () => { m.close(); resolve(true); } }, okLabel),
      ],
      onClose: () => resolve(false),
    });
  });
}

/* -------------------------------- графики -------------------------------- */

export function lineChart(data, { height = 160, color = '#b5651d', area = true } = {}) {
  const points = data.filter((d) => d.value !== null && d.value !== undefined);
  const w = 640;
  const h = height;
  const padL = 34;
  const padR = 10;
  const padT = 12;
  const padB = 24;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const max = 100;
  const step = data.length > 1 ? innerW / (data.length - 1) : innerW;

  const x = (i) => padL + step * i;
  const y = (v) => padT + innerH - (v / max) * innerH;

  const gridLines = [0, 25, 50, 75, 100]
    .map((v) => `<line x1="${padL}" y1="${y(v)}" x2="${w - padR}" y2="${y(v)}" stroke="#efe7dd" stroke-width="1"/><text x="${padL - 6}" y="${y(v) + 3}" text-anchor="end">${v}%</text>`)
    .join('');

  const path = points
    .map((p, i) => {
      const idx = data.indexOf(p);
      return `${i === 0 ? 'M' : 'L'}${x(idx).toFixed(1)},${y(p.value).toFixed(1)}`;
    })
    .join(' ');

  const areaPath = points.length
    ? `${path} L${x(data.indexOf(points[points.length - 1])).toFixed(1)},${y(0)} L${x(data.indexOf(points[0])).toFixed(1)},${y(0)} Z`
    : '';

  const dots = points
    .map((p) => {
      const idx = data.indexOf(p);
      return `<circle cx="${x(idx).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="3.2" fill="#fff" stroke="${color}" stroke-width="2"><title>${p.label}: ${p.value}%</title></circle>`;
    })
    .join('');

  const labels = data
    .map((d, i) => {
      const every = Math.ceil(data.length / 7);
      if (i % every !== 0 && i !== data.length - 1) return '';
      return `<text x="${x(i).toFixed(1)}" y="${h - 6}" text-anchor="middle">${d.label}</text>`;
    })
    .join('');

  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img">
    ${gridLines}
    ${area && points.length > 1 ? `<path d="${areaPath}" fill="${color}" opacity="0.08"/>` : ''}
    <path d="${path}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${labels}
  </svg>`;
}

export function hBars(rows, { max = 100, color = '#b5651d', valueSuffix = '%' } = {}) {
  const wrap = el('div.stack');
  if (!rows.length) return el('p.muted.small', 'Нет данных за период');
  for (const r of rows) {
    const v = r.value ?? 0;
    const pct = Math.max(2, Math.min(100, (v / (max || 100)) * 100));
    wrap.append(
      el(
        'div',
        el(
          'div.row.between',
          el('span.small', r.label),
          el('span.small.mono', `${fmt.num(v, 1)}${valueSuffix}${r.extra ? ` · ${r.extra}` : ''}`),
        ),
        el('div.bar', { style: { marginTop: '4px' } }, el('i', { style: { width: `${pct}%`, background: r.color || color } })),
      ),
    );
  }
  return wrap;
}

/* ------------------------------ прочее ---------------------------------- */

export function debounce(fn, ms = 250) {  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function download(url) {
  const a = el('a', { href: url, download: '' });
  document.body.append(a);
  a.click();
  a.remove();
}

export function compressImage(file, maxSide = 1400, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Не удалось открыть изображение'));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
