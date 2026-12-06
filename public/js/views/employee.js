import { api, photoUrl } from '../api.js';
import { el, fmt, statusChip, toast, modal, navigate, compressImage, TYPE_LABEL, STATUS_LABEL } from '../ui.js';
import { state } from '../app.js';

const draftKey = (id) => `coffee.draft.${id}`;

export async function renderMyTasks() {
  const { items, counts } = await api.myAssignments();
  let filter = 'pending';
  const listBox = el('div.stack');

  const today = new Date();
  const todayKey = fmt.dayKey(today);

  const sorted = items.slice().sort((a, b) => {
    const order = { pending: 0, expired: 1, done: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return new Date(a.deadlineAt) - new Date(b.deadlineAt);
  });

  function paint() {
    const list = filter === 'all' ? sorted : sorted.filter((a) => a.status === filter);
    listBox.replaceChildren();
    if (!list.length) {
      listBox.append(
        el(
          'div.card',
          el('div.empty', el('div.big', '🎉'), el('p', filter === 'pending' ? 'Все задания выполнены — так держать!' : 'Здесь пусто')),
        ),
      );
      return;
    }
    for (const a of list) listBox.append(taskCard(a));
  }

  const tabs = el(
    'div.tabs',
    ...[
      ['pending', `К выполнению (${counts.pending})`],
      ['expired', `Просрочено (${counts.expired})`],
      ['done', `Выполнено (${counts.done})`],
      ['all', 'Все'],
    ].map(([key, label]) =>
      el(
        'button.tab',
        {
          class: key === filter ? 'active' : '',
          onClick: (e) => {
            filter = key;
            [...e.target.parentElement.children].forEach((b) => b.classList.remove('active'));
            e.target.classList.add('active');
            paint();
          },
        },
        label,
      ),
    ),
  );

  const pendingToday = sorted.filter((a) => a.status === 'pending' && a.date === todayKey);
  const nextDeadline = pendingToday[0];

  const hero = el(
    'div.card',
    el(
      'div.card-body',
      el(
        'div.row.between',
        el(
          'div',
          el('h2', `Здравствуйте, ${state.user.name.split(' ')[0]}!`),
          el(
            'p.muted.small',
            state.user.pointName ? `${state.user.pointName} · ${fmt.dateLong(new Date())}` : fmt.dateLong(new Date()),
          ),
        ),
        el(
          'div',
          { style: { textAlign: 'right' } },
          el('div.small.muted', 'Заданий на сегодня'),
          el('div', { style: { fontSize: '28px', fontWeight: 700 } }, String(pendingToday.length)),
        ),
      ),
      nextDeadline
        ? el(
            'div.offline-banner',
            { style: { marginTop: '14px' } },
            el('span', '⏰'),
            el('span', `Ближайший дедлайн: «${nextDeadline.templateName}» в ${fmt.time(nextDeadline.deadlineAt)} — ${fmt.left(nextDeadline.deadlineAt)}`),
          )
        : null,
    ),
  );

  function taskCard(a) {
    return el(
      `div.task-card.${a.status === 'done' ? 'done' : a.status === 'expired' ? 'overdue' : 'todo'}`,
      { onClick: () => navigate(`#/task/${a.id}`) },
      el(
        'div.row.between',
        el('div.task-title', a.templateName),
        statusChip(a.status),
      ),
      el(
        'div.task-meta',
        el('span', `📅 ${fmt.date(a.date)}`),
        el('span', `🕒 до ${fmt.time(a.deadlineAt)}`),
        el('span', `📋 ${a.itemsCount} ${fmt.plural(a.itemsCount, 'пункт', 'пункта', 'пунктов')}`),
        a.percent !== null ? el('span', `✅ ${fmt.percent(a.percent)}`) : null,
      ),
      a.status !== 'done'
        ? el(
            'div.row.between',
            el('span.small.muted', fmt.left(a.deadlineAt)),
            el('button.btn.sm.primary', { onClick: (e) => { e.stopPropagation(); navigate(`#/task/${a.id}`); } }, 'Заполнить'),
          )
        : el(
            'div.row.between',
            el('span.small.muted', `Сдано ${fmt.dateTime(a.submittedAt)}${a.submittedLate ? ' · с опозданием' : ''}`),
            el('button.btn.sm.ghost', { onClick: (e) => { e.stopPropagation(); navigate(`#/task/${a.id}`); } }, 'Посмотреть'),
          ),
    );
  }

  paint();
  return el('div.stack', { style: { gap: '16px' } }, hero, el('div.row', tabs), listBox);
}

/* ------------------------------ заполнение ------------------------------ */

export async function renderTask(id) {
  const { item } = await api.assignment(id);
  const readonly = item.status === 'done';
  const saved = loadDraft(id);

  const answers = new Map();
  for (const it of item.template.items) {
    const a = (item.answers || []).find((x) => x.itemId === it.id);
    const draft = saved?.[it.id];
    answers.set(it.id, {
      itemId: it.id,
      value: draft?.value ?? a?.value ?? null,
      text: draft?.text ?? a?.text ?? '',
      photos: draft?.photos ?? a?.photos ?? [],
    });
  }

  const progressBar = el('div.bar.green', { style: { flex: 1 } }, el('i', { style: { width: '0%' } }));
  const progressText = el('span.small.muted');

  function answeredCount() {
    let n = 0;
    for (const it of item.template.items) {
      const a = answers.get(it.id);
      if (!a) continue;
      if (it.type === 'yesno' && typeof a.value === 'boolean') n += 1;
      else if ((it.type === 'scale' || it.type === 'number') && a.value !== null && a.value !== '') n += 1;
      else if (it.type === 'text' && a.text.trim()) n += 1;
      else if (it.type === 'photo' && a.photos.length) n += 1;
    }
    return n;
  }

  function updateProgress() {
    const n = answeredCount();
    const total = item.template.items.length;
    progressText.textContent = `Заполнено ${n} из ${total}`;
    progressBar.firstChild.style.width = `${total ? (n / total) * 100 : 0}%`;
  }

  function persistDraft() {
    if (readonly) return;
    const obj = {};
    for (const [k, v] of answers) obj[k] = v;
    localStorage.setItem(draftKey(id), JSON.stringify(obj));
  }

  const itemsBox = el('div.stack');

  function renderItems() {
    itemsBox.replaceChildren();
    item.template.items.forEach((it, idx) => itemsBox.append(itemBlock(it, idx)));
    updateProgress();
  }

  function itemBlock(it, idx) {
    const a = answers.get(it.id);
    const node = el('div.check-item');
    const mark = () => {
      const filled =
        (it.type === 'yesno' && typeof a.value === 'boolean') ||
        ((it.type === 'scale' || it.type === 'number') && a.value !== null && a.value !== '') ||
        (it.type === 'text' && a.text.trim()) ||
        (it.type === 'photo' && a.photos.length);
      node.classList.toggle('answered', !!filled);
      updateProgress();
      persistDraft();
    };

    const header = el(
      'div.q',
      el('span.n', String(idx + 1)),
      el(
        'div',
        el('div.title', it.title, it.required ? el('span.req', ' *') : null),
        it.hint ? el('div.small.muted', it.hint) : null,
        el('div.small.muted', `${TYPE_LABEL[it.type]}${it.weight > 1 ? ` · вес ${it.weight}` : ''}`),
      ),
    );
    node.append(header);

    if (it.type === 'yesno') {
      const yes = el('button', { class: a.value === true ? 'on-yes' : '' }, 'Да');
      const no = el('button', { class: a.value === false ? 'on-no' : '' }, 'Нет');
      const seg = el('div.seg', yes, no);
      const comment = el('textarea.textarea', { placeholder: 'Комментарий (обязателен при ответе «нет»)' });
      comment.value = a.text || '';
      comment.style.display = it.requireCommentOnNo ? 'block' : 'none';
      comment.addEventListener('input', () => {
        a.text = comment.value;
        mark();
      });
      const pick = (val) => {
        if (readonly) return;
        a.value = val;
        yes.className = val === true ? 'on-yes' : '';
        no.className = val === false ? 'on-no' : '';
        if (it.requireCommentOnNo) comment.style.display = val === false ? 'block' : 'none';
        mark();
      };
      yes.addEventListener('click', () => pick(true));
      no.addEventListener('click', () => pick(false));
      if (readonly) seg.style.opacity = '.75';
      node.append(seg, comment);
    }

    if (it.type === 'scale') {
      const row = el('div.scale-row');
      for (let v = 1; v <= 5; v += 1) {
        const b = el('button.scale-btn', { class: a.value === v ? 'on' : '' }, String(v));
        b.addEventListener('click', () => {
          if (readonly) return;
          a.value = v;
          [...row.children].forEach((c, i) => c.classList.toggle('on', i + 1 === v));
          mark();
        });
        row.append(b);
      }
      node.append(row, el('div.small.muted', `1 — плохо, 5 — отлично. Зачёт с ${it.minAccept ?? 4}.`));
    }

    if (it.type === 'number') {
      const input = el('input.input', { type: 'number', value: a.value ?? '', placeholder: 'Значение', style: { maxWidth: '200px' } });
      input.addEventListener('input', () => {
        a.value = input.value === '' ? null : Number(input.value);
        mark();
      });
      node.append(
        el(
          'div.row',
          input,
          it.unit ? el('span.muted', it.unit) : null,
          it.min !== null && it.min !== undefined && it.max !== null && it.max !== undefined
            ? el('span.small.muted', `норма ${it.min}–${it.max}${it.unit ? ` ${it.unit}` : ''}`)
            : null,
        ),
      );
    }

    if (it.type === 'text') {
      const ta = el('textarea.textarea', { placeholder: 'Ваш комментарий' });
      ta.value = a.text || '';
      ta.addEventListener('input', () => {
        a.text = ta.value;
        mark();
      });
      node.append(ta);
    }

    if (it.type === 'photo' || it.requirePhoto) {
      node.append(photoBlock(it, a, mark));
    }

    if (it.type !== 'yesno' && it.type !== 'text' && !readonly) {
      const btn = el('button.btn.sm.ghost', { style: { alignSelf: 'flex-start' } }, a.text ? 'Изменить комментарий' : '＋ Комментарий');
      let ta = null;
      btn.addEventListener('click', () => {
        if (ta) {
          ta.remove();
          ta = null;
          btn.textContent = a.text ? 'Изменить комментарий' : '＋ Комментарий';
          return;
        }
        ta = el('textarea.textarea', { placeholder: 'Комментарий к пункту' });
        ta.value = a.text || '';
        ta.addEventListener('input', () => {
          a.text = ta.value;
          persistDraft();
        });
        node.append(ta);
        btn.textContent = 'Скрыть комментарий';
      });
      if (a.text) {
        ta = el('textarea.textarea');
        ta.value = a.text;
        ta.addEventListener('input', () => {
          a.text = ta.value;
          persistDraft();
        });
        node.append(ta);
        btn.textContent = 'Скрыть комментарий';
      }
      node.append(btn);
    }

    if (readonly && it.type !== 'yesno' && it.type !== 'text' && a.text) {
      node.append(el('div.small', el('span.muted', 'Комментарий: '), a.text));
    }

    return node;
  }

  function photoBlock(it, a, mark) {
    const wrap = el('div.stack', { style: { gap: '8px' } });
    const photos = el('div.photos');

    function paintPhotos() {
      photos.replaceChildren();
      a.photos.forEach((src, i) => {
        const thumb = el(
          'div.photo-thumb',
          el('a', { href: photoUrl(src), target: '_blank' }, el('img', { src: photoUrl(src), alt: 'фото' })),
          readonly
            ? null
            : el(
                'button.x',
                {
                  onClick: () => {
                    a.photos.splice(i, 1);
                    paintPhotos();
                    mark();
                  },
                },
                '✕',
              ),
        );
        photos.append(thumb);
      });
      if (!readonly && a.photos.length < 5) {
        const fileInput = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          await uploadFile(file);
          fileInput.value = '';
        });
        const addFile = el('div.photo-add', el('div', '📁'), el('div', 'Файл'), fileInput);
        addFile.addEventListener('click', () => fileInput.click());
        const addCam = el('div.photo-add', el('div', '📷'), el('div', 'Камера'));
        addCam.addEventListener('click', () => openCamera(async (dataUrl) => {
          await uploadDataUrl(dataUrl);
        }));
        photos.append(addFile, addCam);
      }
    }

    async function uploadDataUrl(dataUrl) {
      try {
        const res = await api.upload(dataUrl);
        a.photos.push(res.url);
        paintPhotos();
        mark();
        toast('Фото добавлено', 'ok');
      } catch (e) {
        toast(e.message || 'Не удалось загрузить фото', 'error');
      }
    }

    async function uploadFile(file) {
      try {
        const dataUrl = await compressImage(file);
        await uploadDataUrl(dataUrl);
      } catch (e) {
        toast(e.message || 'Ошибка обработки фото', 'error');
      }
    }

    paintPhotos();
    wrap.append(photos, it.requirePhoto ? el('div.small.muted', 'Фото обязательно') : null);
    return wrap;
  }

  /* ------------------------------ отправка ------------------------------ */

  const submitBtn = el(
    'button.btn.primary',
    {
      onClick: async () => {
        const payload = { answers: [...answers.values()], note: noteInput.value };
        const errors = clientValidate();
        if (errors.length) {
          toast(errors[0], 'error');
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = 'Отправляем…';
        try {
          await api.submit(id, payload);
          localStorage.removeItem(draftKey(id));
          toast('Чеклист отправлен', 'ok');
          navigate('#/my');
        } catch (e) {
          if (e.status === 0) {
            queueOffline(id, payload);
            toast('Нет связи. Черновик сохранён и отправится автоматически', 'error');
            persistDraft();
          } else {
            toast(e.message, 'error');
          }
          submitBtn.disabled = false;
          submitBtn.textContent = 'Отправить чеклист';
        }
      },
    },
    'Отправить чеклист',
  );

  function clientValidate() {
    const errs = [];
    for (const it of item.template.items) {
      const a = answers.get(it.id);
      const filled =
        (it.type === 'yesno' && typeof a.value === 'boolean') ||
        ((it.type === 'scale' || it.type === 'number') && a.value !== null && a.value !== '') ||
        (it.type === 'text' && String(a.text || '').trim()) ||
        (it.type === 'photo' && a.photos.length);
      if (it.required && !filled) errs.push(`Пункт «${it.title}» обязателен`);
      if (it.type === 'yesno' && a.value === false && it.requireCommentOnNo && !String(a.text || '').trim()) {
        errs.push(`Пункт «${it.title}»: при ответе «нет» нужен комментарий`);
      }
      if (it.requirePhoto && !a.photos.length) errs.push(`Пункт «${it.title}»: нужно фото`);
    }
    return errs;
  }

  const noteInput = el('textarea.textarea', { placeholder: 'Общий комментарий к чеклисту (необязательно)' }, item.note || '');
  noteInput.addEventListener('input', persistDraft);

  const headerCard = el(
    'div.card',
    el(
      'div.card-body.stack',
      el(
        'div.row.between',
        el(
          'div',
          el('h2', item.templateName),
          el(
            'div.row.small.muted',
            { style: { gap: '14px', marginTop: '6px' } },
            el('span', `📅 ${fmt.date(item.date)}`),
            el('span', `🕒 дедлайн ${fmt.time(item.deadlineAt)}`),
            el('span', item.status === 'expired' ? `⚠️ ${fmt.left(item.deadlineAt)}` : fmt.left(item.deadlineAt)),
          ),
        ),
        statusChip(item.status),
      ),
      item.status === 'done'
        ? el(
            'div.offline-banner',
            { style: { background: 'var(--green-soft)', color: 'var(--green)' } },
            el('span', '✓'),
            el('span', `Сдано ${fmt.dateTime(item.submittedAt)}. Результат: ${fmt.percent(item.score?.percent)} (${fmt.num(item.score?.score, 1)} из ${fmt.num(item.score?.maxScore, 1)} баллов).`),
          )
        : item.status === 'expired'
          ? el('div.offline-banner', el('span', '⚠️'), el('span', 'Дедлайн прошёл — заполните как можно скорее, задание будет отмечено как сданное с опозданием.'))
          : null,
      el('div.row', { style: { gap: '10px' } }, progressBar, progressText),
    ),
  );

  renderItems();

  const actions = readonly
    ? el('div.row.end', el('button.btn', { onClick: () => navigate('#/my') }, 'К списку заданий'))
    : el(
        'div.progress-sticky',
        el(
          'button.btn',
          {
            onClick: async () => {
              persistDraft();
              try {
                await api.saveDraft(id, { answers: [...answers.values()], note: noteInput.value });
                toast('Черновик сохранён', 'ok');
              } catch {
                toast('Черновик сохранён в браузере', 'ok');
              }
            },
          },
          'Сохранить черновик',
        ),
        el('div', { style: { flex: 1 } }),
        submitBtn,
      );

  return el(
    'div.stack',
    { style: { gap: '16px' } },
    el('div.row', el('button.btn.sm.ghost', { onClick: () => navigate('#/my') }, '← Мои задания')),
    headerCard,
    el('div.card', el('div.card-body.stack', itemsBox)),
    readonly ? null : el('div.card', el('div.card-body', el('div.field', el('label', 'Общий комментарий'), noteInput))),
    actions,
  );
}

/* ---------------------------- камера и офлайн ---------------------------- */

function openCamera(onCapture) {
  const video = el('video', { autoplay: true, playsinline: true, style: { width: '100%', borderRadius: '12px', background: '#000' } });
  let stream = null;
  const stop = () => stream?.getTracks().forEach((t) => t.stop());
  const m = modal({
    title: 'Съёмка с веб-камеры',
    body: [video, el('div.hint', 'Наведите камеру на объект и нажмите «Снять»')],
    footer: [
      el('button.btn', { onClick: () => { stop(); m.close(); } }, 'Отмена'),
      el(
        'button.btn.primary',
        {
          onClick: () => {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth || 1280;
            canvas.height = video.videoHeight || 720;
            canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            stop();
            m.close();
            onCapture(dataUrl);
          },
        },
        'Снять',
      ),
    ],
    onClose: stop,
  });
  navigator.mediaDevices
    ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    .then((s) => {
      stream = s;
      video.srcObject = s;
    })
    .catch(() => {
      m.close();
      toast('Камера недоступна. Используйте загрузку файла.', 'error');
    });
}

function queueOffline(id, payload) {
  try {
    const list = JSON.parse(localStorage.getItem('coffee.outbox') || '[]');
    list.push({ id, payload, at: Date.now() });
    localStorage.setItem('coffee.outbox', JSON.stringify(list));
  } catch {
    /* noop */
  }
}

export async function flushOutbox() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem('coffee.outbox') || '[]');
  } catch {
    return;
  }
  if (!list.length) return;
  const rest = [];
  for (const item of list) {
    try {
      await api.submit(item.id, item.payload);
      localStorage.removeItem(draftKey(item.id));
    } catch (e) {
      if (e.status === 0) rest.push(item);
    }
  }
  localStorage.setItem('coffee.outbox', JSON.stringify(rest));
  if (list.length !== rest.length) toast('Отложенные чеклисты отправлены', 'ok');
}

function loadDraft(id) {
  try {
    return JSON.parse(localStorage.getItem(draftKey(id)) || 'null');
  } catch {
    return null;
  }
}

window.addEventListener('online', () => flushOutbox());
setTimeout(() => flushOutbox(), 2000);
