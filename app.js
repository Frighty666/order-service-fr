/* =========================================================
   Order Service FR — клиентская логика (полная исправленная версия)
   Роли: client (по умолчанию), master, manager, admin
   Хранение: localStorage + BroadcastChannel + Supabase (через cloud.js)
   ========================================================= */

const DB_KEY = 'order_service_fr_v2';
const LEGACY_KEY = 'orders_services_demo_v1';
const LEGACY_JOURNAL_KEY = 'orders_services_journal_v1';
const CHANNEL_NAME = 'order_service_fr_sync_v2';

const STAFF_ACCOUNTS = [
  { login: 'admin', password: 'OSFR-Admin-2026', role: 'admin', fullName: 'Администратор системы', email: 'admin@orderservice.fr' },
  { login: 'manager', password: 'OSFR-Manager-2026', role: 'manager', fullName: 'Менеджер заказов', email: 'manager@orderservice.fr' },
  { login: 'master', password: 'OSFR-Master-2026', role: 'master', fullName: 'Мастер (Исполнитель)', email: 'master@orderservice.fr' }
];

const ROLE_LABELS = {
  client: 'Клиент',
  master: 'Исполнитель / Мастер',
  manager: 'Менеджер',
  admin: 'Администратор'
};

const RU_TO_EN = {
  'й':'q','ц':'w','у':'e','к':'r','е':'t','н':'y','г':'u','ш':'i','щ':'o','з':'p','х':'[','ъ':']',
  'ф':'a','ы':'s','в':'d','а':'f','п':'g','р':'h','о':'j','л':'k','д':'l','ж':';','э':"'",
  'я':'z','ч':'x','с':'c','м':'v','и':'b','т':'n','ь':'m','б':',','ю':'.',
  'Й':'Q','Ц':'W','У':'E','К':'R','Е':'T','Н':'Y','Г':'U','Ш':'I','Щ':'O','З':'P','Х':'{','Ъ':'}',
  'Ф':'A','Ы':'S','В':'D','А':'F','П':'G','Р':'H','О':'J','Л':'K','Д':'L','Ж':':','Э':'"',
  'Я':'Z','Ч':'X','С':'C','М':'V','И':'B','Т':'N','Ь':'M','Б':'<','Ю':'>'
};

const channel = ('BroadcastChannel' in window) ? new BroadcastChannel(CHANNEL_NAME) : null;
let state = null;
let currentUser = null;
let activeView = 'catalog';
let orderMode = 'catalog';
let authClientMode = 'login';

/* ---------- УТИЛИТЫ ---------- */
function nowStr() {
  return new Date().toLocaleString('ru-RU');
}

function uid(prefix = '') {
  return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

function ruToEn(str) {
  return String(str ?? '').split('').map(ch => RU_TO_EN[ch] || ch).join('');
}

function normalizeCred(str) {
  const trimmed = String(str ?? '').trim();
  const converted = ruToEn(trimmed);
  return converted.trim().toLowerCase();
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3000);
}

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/* ---------- ДАННЫЕ ПО УМОЛЧАНИЮ ---------- */
function createDefaultState() {
  return {
    version: 2,
    settings: {
      theme: 'dark',
      region: 'Ленинградская станица',
      contactEmail: 'frighty666@gmail.com'
    },
    nextOrderNumber: 1001,
    nextServiceId: 6,
    nextUserId: 4,
    users: [
      {
        id: 'u-admin',
        login: 'admin',
        password: 'OSFR-Admin-2026',
        role: 'admin',
        fullName: 'Администратор системы',
        phone: '+7 (900) 000-00-01',
        email: 'admin@orderservice.fr',
        address: 'Ленинградская станица',
        createdAt: nowStr()
      },
      {
        id: 'u-manager',
        login: 'manager',
        password: 'OSFR-Manager-2026',
        role: 'manager',
        fullName: 'Менеджер заказов',
        phone: '+7 (900) 000-00-02',
        email: 'manager@orderservice.fr',
        address: 'Ленинградская станица',
        createdAt: nowStr()
      },
      {
        id: 'u-master',
        login: 'master',
        password: 'OSFR-Master-2026',
        role: 'master',
        fullName: 'Иванов И.И. (Мастер)',
        phone: '+7 (900) 000-00-03',
        email: 'master@orderservice.fr',
        address: 'Ленинградская станица',
        createdAt: nowStr()
      }
    ],
    services: [
      { id: 1, name: 'Диагностика оборудования', price: 1500, category: 'Ремонт', desc: 'Первичная проверка неисправности на дому или в офисе.' },
      { id: 2, name: 'Настройка ПО и драйверов', price: 2500, category: 'Обслуживание', desc: 'Установка и конфигурация операционной системы и программ.' },
      { id: 3, name: 'Выезд специалиста', price: 1000, category: 'Сервис', desc: 'Выезд мастера по Ленинградской станице.' },
      { id: 4, name: 'Чистка от пыли и замена термопасты', price: 2000, category: 'Ремонт', desc: 'Профилактика перегрева ПК или ноутбука.' },
      { id: 5, name: 'Настройка сети и Wi-Fi', price: 1800, category: 'Обслуживание', desc: 'Настройка роутера, подключение устройств.' }
    ],
    orders: [],
    journal: []
  };
}

/* Гарантирует наличие встроенных сотрудников и корректность их паролей */
function ensureStaffAccounts() {
  if (!state) state = createDefaultState();
  if (!Array.isArray(state.users)) state.users = [];
  if (!Array.isArray(state.services)) state.services = [];
  if (!Array.isArray(state.orders)) state.orders = [];
  if (!Array.isArray(state.journal)) state.journal = [];
  if (!state.settings) state.settings = { theme: 'dark', region: 'Ленинградская станица', contactEmail: 'frighty666@gmail.com' };

  STAFF_ACCOUNTS.forEach(preset => {
    const presetId = preset.role === 'admin' ? 'u-admin' : preset.role === 'manager' ? 'u-manager' : 'u-master';
    let existing = state.users.find(u =>
      u.id === presetId ||
      (u.login || '').toLowerCase() === preset.login ||
      (u.email || '').toLowerCase() === preset.email
    );

    if (!existing) {
      existing = {
        id: presetId,
        login: preset.login,
        password: preset.password,
        role: preset.role,
        fullName: preset.fullName,
        phone: '+7 (900) 000-00-' + (preset.role === 'admin' ? '01' : preset.role === 'manager' ? '02' : '03'),
        email: preset.email,
        address: 'Ленинградская станица',
        createdAt: nowStr()
      };
      state.users.push(existing);
    } else {
      existing.login = preset.login;
      existing.password = preset.password;
      existing.role = preset.role;
      if (!existing.fullName) existing.fullName = preset.fullName;
      if (!existing.email) existing.email = preset.email;
    }
  });
}

function migrateLegacyIfNeeded(base) {
  try {
    const legacyRaw = localStorage.getItem(LEGACY_KEY);
    if (!legacyRaw) return base;

    const legacy = JSON.parse(legacyRaw);
    if (!legacy || !Array.isArray(legacy.services)) return base;
    if (base.orders.length > 0) return base;

    const oldToNewService = new Map();

    legacy.services.forEach(s => {
      const newId = base.nextServiceId++;
      oldToNewService.set(s.id, newId);
      base.services.push({
        id: newId,
        name: s.name || 'Услуга',
        price: Number(s.price) || 0,
        category: 'Перенесено',
        desc: s.desc || ''
      });
    });

    (legacy.orders || []).forEach(o => {
      const mappedServiceId = oldToNewService.get(o.serviceId) || base.services[0]?.id || 1;
      const srv = base.services.find(x => x.id === mappedServiceId);
      base.orders.push({
        id: uid('ORD-'),
        code: `OSFR-${base.nextOrderNumber++}-${Math.floor(Math.random() * 900 + 100)}`,
        createdAt: o.date || nowStr(),
        clientId: 'legacy-client',
        clientName: o.client || 'Клиент (из прошлой версии)',
        clientPhone: '',
        clientEmail: '',
        address: 'Ленинградская станица',
        serviceId: mappedServiceId,
        serviceName: srv ? srv.name : 'Услуга',
        customProblem: '',
        qty: Number(o.qty) || 1,
        priceMode: 'fixed',
        unitPrice: srv ? srv.price : 0,
        totalAmount: (srv ? srv.price : 0) * (Number(o.qty) || 1),
        status: o.status || 'Новый',
        masterId: 'u-master',
        masterName: o.executor || 'Мастер',
        comment: 'Перенесено из прошлой версии системы',
        updatedAt: nowStr()
      });
    });

    base.journal.unshift(`[${nowStr()}] Выполнена миграция данных из предыдущей версии системы`);
    const legacyJournal = JSON.parse(localStorage.getItem(LEGACY_JOURNAL_KEY) || '[]');
    legacyJournal.slice(0, 30).forEach(line => base.journal.push(`[Архив] ${line}`));

    return base;
  } catch (err) {
    console.warn('Ошибка миграции старых данных:', err);
    return base;
  }
}

function loadLocalState() {
  const raw = localStorage.getItem(DB_KEY);
  let loaded;
  if (raw) {
    try {
      loaded = JSON.parse(raw);
    } catch {
      loaded = createDefaultState();
    }
  } else {
    loaded = migrateLegacyIfNeeded(createDefaultState());
  }
  state = loaded;
  ensureStaffAccounts();
  localStorage.setItem(DB_KEY, JSON.stringify(state));
  return state;
}

let saveTimer = null;
let suppressSync = false;

function saveState(broadcast = true) {
  ensureStaffAccounts();
  localStorage.setItem(DB_KEY, JSON.stringify(state));
  if (!broadcast) return;

  if (channel) channel.postMessage({ type: 'STATE_UPDATED', payload: state });

  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state)
    }).catch(() => {});
  }, 150);
}

async function tryLoadFromServer() {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) return false;
    const serverState = await res.json();
    if (serverState && serverState.version === 2) {
      state = serverState;
      ensureStaffAccounts();
      localStorage.setItem(DB_KEY, JSON.stringify(state));
      suppressSync = true;
      renderAll();
      setTimeout(() => { suppressSync = false; }, 100);
      return true;
    }
  } catch {}
  return false;
}

function logEvent(action) {
  if (!Array.isArray(state.journal)) state.journal = [];
  const actor = currentUser
    ? `${ROLE_LABELS[currentUser.role]} (${currentUser.fullName})`
    : 'Клиент (гость)';
  state.journal.unshift(`[${nowStr()}] ${actor}: ${action}`);
  if (state.journal.length > 300) state.journal.length = 300;
}

/* ---------- ПРАВА ДОСТУПА ---------- */
function getRole() {
  return currentUser ? currentUser.role : 'client';
}

function canManageOrders() {
  return ['manager', 'admin'].includes(getRole());
}

function canAssignMaster() {
  return ['manager', 'admin'].includes(getRole());
}

function canUpdateStatus(order) {
  const role = getRole();
  if (role === 'admin' || role === 'manager') return true;
  if (role === 'master') {
    return !order.masterId || order.masterId === currentUser.id || order.masterId === 'u-master';
  }
  return false;
}

function canEditCatalog() {
  return ['manager', 'admin'].includes(getRole());
}

function canAdmin() {
  return getRole() === 'admin';
}

/* ---------- ПРОФИЛЬ И НАВИГАЦИЯ ---------- */
function renderProfile() {
  const role = getRole();
  document.body.dataset.role = role;

  const roleEl = document.getElementById('profileRole');
  const nameEl = document.getElementById('profileName');
  const avatarEl = document.getElementById('profileAvatar');
  const btn = document.getElementById('authActionBtn');

  roleEl.textContent = ROLE_LABELS[role];

  if (!currentUser) {
    nameEl.textContent = 'Новый клиент';
    avatarEl.textContent = 'К';
    btn.textContent = 'Войти';
  } else {
    nameEl.textContent = currentUser.fullName;
    const parts = currentUser.fullName.trim().split(/\s+/);
    avatarEl.textContent = (parts[0]?.[0] || 'U').toUpperCase() + (parts[1]?.[0] || '').toUpperCase();
    btn.textContent = 'Выйти';
  }

  document.querySelectorAll('.nav-btn').forEach(btnNav => {
    const view = btnNav.dataset.view;
    if (view === 'admin') {
      btnNav.style.display = canAdmin() ? 'inline-flex' : 'none';
    } else if (view === 'analytics') {
      btnNav.style.display = (role === 'manager' || role === 'admin') ? 'inline-flex' : 'none';
    } else {
      btnNav.style.display = 'inline-flex';
    }
  });

  if ((activeView === 'admin' && !canAdmin()) ||
      (activeView === 'analytics' && !(role === 'manager' || role === 'admin'))) {
    switchView('catalog');
  }
}

function switchView(viewName) {
  activeView = viewName;
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach(v => {
    v.classList.toggle('active', v.id === `view-${viewName}`);
  });
  renderAll();
}

/* ---------- КАТАЛОГ ---------- */
function renderServices() {
  const grid = document.getElementById('servicesGrid');
  const q = (document.getElementById('serviceSearch')?.value || '').toLowerCase().trim();
  const list = state.services.filter(s =>
    !q || `${s.name} ${s.category} ${s.desc}`.toLowerCase().includes(q)
  );

  document.getElementById('statServices').textContent = state.services.length;

  if (!list.length) {
    grid.innerHTML = `<div class="glass empty"><p>Услуги не найдены.</p></div>`;
    return;
  }

  grid.innerHTML = list.map(s => `
    <article class="glass service-card">
      <span class="service-cat">${esc(s.category || 'Услуга')}</span>
      <div class="service-name">${esc(s.name)}</div>
      <div class="service-desc">${esc(s.desc || 'Описание услуги')}</div>
      <div class="service-footer">
        <span class="service-price">${Number(s.price).toFixed(0)} ₽</span>
        <button class="btn-small" data-order-service="${s.id}">Заказать</button>
      </div>
    </article>
  `).join('');

  grid.querySelectorAll('[data-order-service]').forEach(btn => {
    btn.addEventListener('click', () => openOrderModal('catalog', Number(btn.dataset.orderService)));
  });

  const select = document.getElementById('ofService');
  select.innerHTML = state.services.map(s =>
    `<option value="${s.id}">${esc(s.name)} — ${Number(s.price).toFixed(0)} ₽</option>`
  ).join('');
}

/* ---------- ЗАКАЗЫ ---------- */
function getVisibleOrders() {
  const role = getRole();
  if (role === 'client') {
    if (!currentUser) return [];
    return state.orders.filter(o => o.clientId === currentUser.id);
  }
  if (role === 'master') {
    return state.orders.filter(o => !o.masterId || o.masterId === currentUser.id || o.masterId === 'u-master');
  }
  return [...state.orders];
}

function statusClass(status) {
  if (status === 'В работе') return 'status-Вработе';
  if (status === 'Уточнение цены') return 'status-Уточнение';
  if (status === 'Выполнен') return 'status-Выполнен';
  if (status === 'Отменён') return 'status-Отменён';
  return 'status-Новый';
}

function renderOrders() {
  const role = getRole();
  const title = document.getElementById('ordersTitle');
  if (role === 'client') title.textContent = 'Мои заказы';
  else if (role === 'master') title.textContent = 'Заказы мастера';
  else title.textContent = 'Все заказы';

  const search = (document.getElementById('orderSearch')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('orderStatusFilter')?.value || '';

  let orders = getVisibleOrders();
  orders = orders.filter(o => {
    const hay = `${o.code} ${o.clientName} ${o.serviceName} ${o.customProblem || ''} ${o.masterName || ''}`.toLowerCase();
    return (!search || hay.includes(search)) && (!statusFilter || o.status === statusFilter);
  });

  const listEl = document.getElementById('ordersList');
  const emptyEl = document.getElementById('ordersEmpty');

  if (!orders.length) {
    listEl.innerHTML = '';
    emptyEl.classList.remove('hidden');
    return;
  }
  emptyEl.classList.add('hidden');

  listEl.innerHTML = orders.slice().reverse().map(o => {
    const priceText = o.priceMode === 'custom'
      ? (o.totalAmount != null ? `${Number(o.totalAmount).toFixed(0)} ₽ (уточнено)` : 'Цена уточняется')
      : `${Number(o.totalAmount || 0).toFixed(0)} ₽`;

    const canChange = canUpdateStatus(o);
    const canAssign = canAssignMaster();
    const canCancel = ['manager', 'admin'].includes(role);

    return `
      <article class="glass order-card" data-order-id="${o.id}">
        <div class="order-top">
          <span class="order-id">${esc(o.code)}</span>
          <span class="status-badge ${statusClass(o.status)}">${esc(o.status)}</span>
        </div>

        <div>
          <b>${esc(o.serviceName || 'Индивидуальная заявка')}</b>
          ${o.customProblem ? `<div class="muted small">Описание: ${esc(o.customProblem)}</div>` : ''}
          <div class="muted small">Клиент: ${esc(o.clientName)} ${o.clientPhone ? `· ${esc(o.clientPhone)}` : ''} ${o.clientEmail ? `· ${esc(o.clientEmail)}` : ''}</div>
          <div class="muted small">Адрес: ${esc(o.address || 'Не указан')}</div>
        </div>

        <div class="order-meta">
          <span>Создан: ${esc(o.createdAt)}</span>
          <span>Кол-во: ${esc(o.qty)}</span>
          <span>Сумма: <b style="color:var(--orange)">${priceText}</b></span>
          <span>Мастер: ${esc(o.masterName || 'Не назначен')}</span>
        </div>

        ${o.comment ? `<div class="muted small">Комментарий: ${esc(o.comment)}</div>` : ''}

        <div class="order-actions">
          ${canAssign ? `
            <select class="input" style="max-width:220px" data-assign-select="${o.id}">
              <option value="">Назначить мастера...</option>
              ${state.users.filter(u => u.role === 'master' || u.role === 'admin').map(m =>
                `<option value="${m.id}" ${o.masterId === m.id ? 'selected' : ''}>${esc(m.fullName)}</option>`
              ).join('')}
            </select>
          ` : ''}

          ${canChange ? `
            <select class="input" style="max-width:190px" data-status-select="${o.id}">
              ${['Новый', 'Уточнение цены', 'В работе', 'Выполнен', 'Отменён'].map(st =>
                `<option ${o.status === st ? 'selected' : ''}>${st}</option>`
              ).join('')}
            </select>
          ` : ''}

          ${(role === 'manager' || role === 'admin') && o.priceMode === 'custom' && o.totalAmount == null ? `
            <button class="btn-small" data-set-price="${o.id}">Уточнить цену</button>
          ` : ''}

          ${canCancel ? `<button class="btn-danger" style="padding:6px 10px;font-size:0.78rem" data-delete-order="${o.id}">Удалить</button>` : ''}
        </div>
      </article>
    `;
  }).join('');

  listEl.querySelectorAll('[data-assign-select]').forEach(sel => {
    sel.addEventListener('change', () => {
      if (!canAssignMaster()) return;
      const order = state.orders.find(o => o.id === sel.dataset.assignSelect);
      if (!order) return;
      const master = state.users.find(u => u.id === sel.value);
      order.masterId = master ? master.id : null;
      order.masterName = master ? master.fullName : '';
      order.updatedAt = nowStr();
      logEvent(`Заказ ${order.code}: назначен исполнитель ${order.masterName || 'не назначен'}`);
      saveState();
      renderOrders();
    });
  });

  listEl.querySelectorAll('[data-status-select]').forEach(sel => {
    sel.addEventListener('change', () => {
      const order = state.orders.find(o => o.id === sel.dataset.statusSelect);
      if (!order || !canUpdateStatus(order)) return;
      if (getRole() === 'master' && !order.masterId) {
        order.masterId = currentUser.id;
        order.masterName = currentUser.fullName;
      }
      order.status = sel.value;
      order.updatedAt = nowStr();
      logEvent(`Заказ ${order.code}: статус изменён на «${order.status}»`);
      saveState();
      renderOrders();
      renderAnalytics();
    });
  });

  listEl.querySelectorAll('[data-set-price]').forEach(btn => {
    btn.addEventListener('click', () => {
      const order = state.orders.find(o => o.id === btn.dataset.setPrice);
      if (!order) return;
      const val = prompt('Введите уточнённую стоимость заказа, ₽:', '2500');
      if (val === null) return;
      const num = Number(String(val).replace(',', '.').trim());
      if (!Number.isFinite(num) || num < 0) return showToast('Некорректная сумма');
      order.totalAmount = num;
      order.unitPrice = num;
      if (order.status === 'Уточнение цены' || order.status === 'Новый') {
        order.status = 'В работе';
      }
      order.updatedAt = nowStr();
      logEvent(`Заказ ${order.code}: уточнена цена — ${num.toFixed(0)} ₽`);
      saveState();
      renderOrders();
    });
  });

  listEl.querySelectorAll('[data-delete-order]').forEach(btn => {
    btn.addEventListener('click', () => {
      const order = state.orders.find(o => o.id === btn.dataset.deleteOrder);
      if (!order) return;
      if (!confirm(`Удалить заказ ${order.code}?`)) return;
      state.orders = state.orders.filter(o => o.id !== order.id);
      if (window.osfrCloudDeleteOrder) window.osfrCloudDeleteOrder(order.id);
      logEvent(`Удалён заказ ${order.code}`);
      saveState();
      renderOrders();
      renderAnalytics();
    });
  });
}

/* ---------- АНАЛИТИКА ---------- */
function renderAnalytics() {
  if (!['manager', 'admin'].includes(getRole())) return;
  const cards = document.getElementById('analyticsCards');
  const breakdown = document.getElementById('analyticsBreakdown');
  if (!cards) return;

  const orders = state.orders;
  const total = orders.length;
  const sumKnown = orders.reduce((acc, o) => acc + (Number(o.totalAmount) || 0), 0);
  const customPending = orders.filter(o => o.priceMode === 'custom' && o.totalAmount == null).length;

  cards.innerHTML = `
    <div class="glass stat-card"><b>${total}</b><span>Всего заказов</span></div>
    <div class="glass stat-card"><b>${sumKnown.toFixed(0)} ₽</b><span>Сумма известных заказов</span></div>
    <div class="glass stat-card"><b>${customPending}</b><span>Индивидуальных без цены</span></div>
    <div class="glass stat-card"><b>${state.services.length}</b><span>Услуг в каталоге</span></div>
  `;

  const byStatus = {};
  orders.forEach(o => byStatus[o.status] = (byStatus[o.status] || 0) + 1);

  const byMaster = {};
  orders.forEach(o => {
    const k = o.masterName || 'Не назначен';
    byMaster[k] = (byMaster[k] || 0) + 1;
  });

  breakdown.innerHTML = `
    <p><b>По статусам:</b> ${Object.entries(byStatus).map(([k, v]) => `${esc(k)} — ${v}`).join('; ') || 'нет данных'}</p>
    <p><b>По исполнителям:</b> ${Object.entries(byMaster).map(([k, v]) => `${esc(k)} — ${v}`).join('; ') || 'нет данных'}</p>
  `;
}

/* ---------- АДМИН-ПАНЕЛЬ ---------- */
function renderAdmin() {
  if (!canAdmin()) return;

  const usersList = document.getElementById('usersList');
  usersList.innerHTML = state.users.map(u => `
    <div class="user-row">
      <div>
        <b>${esc(u.fullName)}</b>
        <div class="muted small">${ROLE_LABELS[u.role] || u.role} · ${esc(u.email || '')}</div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <select class="input" style="width:auto" data-user-role="${u.id}">
          <option value="client" ${u.role === 'client' ? 'selected' : ''}>Клиент</option>
          <option value="master" ${u.role === 'master' ? 'selected' : ''}>Мастер</option>
          <option value="manager" ${u.role === 'manager' ? 'selected' : ''}>Менеджер</option>
          <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Админ</option>
        </select>
      </div>
    </div>
  `).join('');

  usersList.querySelectorAll('[data-user-role]').forEach(sel => {
    sel.addEventListener('change', () => {
      const u = state.users.find(x => x.id === sel.dataset.userRole);
      if (!u) return;
      if (u.id === currentUser.id && sel.value !== 'admin') {
        showToast('Нельзя снять роль администратора с текущего пользователя');
        sel.value = 'admin';
        return;
      }
      u.role = sel.value;
      logEvent(`Пользователю ${u.fullName} назначена роль: ${ROLE_LABELS[u.role]}`);
      saveState();
      renderAdmin();
      renderProfile();
    });
  });

  const adminServices = document.getElementById('adminServicesList');
  adminServices.innerHTML = state.services.map(s => `
    <div class="mini-row">
      <span>${esc(s.name)} — ${Number(s.price).toFixed(0)} ₽</span>
      <button class="btn-danger" style="padding:4px 8px;font-size:0.75rem" data-del-service="${s.id}">Удалить</button>
    </div>
  `).join('');

  adminServices.querySelectorAll('[data-del-service]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.delService);
      state.services = state.services.filter(s => s.id !== id);
      if (window.osfrCloudDeleteService) window.osfrCloudDeleteService(id);
      logEvent(`Удалена услуга ID=${id}`);
      saveState();
      renderServices();
      renderAdmin();
    });
  });

  const journalEl = document.getElementById('journalList');
  journalEl.innerHTML = state.journal.slice(0, 80).map(line => `<li>${esc(line)}</li>`).join('') || '<li>Журнал пуст</li>';
}

/* ---------- МОДАЛКИ ---------- */
function openAuthModal(defaultTab = 'client') {
  document.getElementById('authModal').classList.remove('hidden');
  switchAuthTab(defaultTab);
}

function switchAuthTab(tab) {
  document.querySelectorAll('[data-auth-tab]').forEach(b => b.classList.toggle('active', b.dataset.authTab === tab));
  document.getElementById('pane-client').classList.toggle('active', tab === 'client');
  document.getElementById('pane-staff').classList.toggle('active', tab === 'staff');
}

function switchClientAuthMode(mode) {
  authClientMode = mode;
  document.querySelectorAll('[data-client-mode]').forEach(b => b.classList.toggle('active', b.dataset.clientMode === mode));
  document.getElementById('clientLoginForm').classList.toggle('hidden', mode !== 'login');
  document.getElementById('clientRegisterForm').classList.toggle('hidden', mode !== 'register');
}

function openOrderModal(mode = 'catalog', preselectedServiceId = null) {
  if (!currentUser) {
    openAuthModal('client');
    switchClientAuthMode('register');
    showToast('Для оформления заказа зарегистрируйтесь или войдите как клиент');
    return;
  }
  if (currentUser.role !== 'client' && !['manager', 'admin'].includes(currentUser.role)) {
    showToast('Оформлять заказы от своего имени могут клиент, менеджер или администратор');
    return;
  }
  orderMode = mode;
  document.getElementById('orderModal').classList.remove('hidden');
  document.querySelectorAll('[data-order-mode]').forEach(b => b.classList.toggle('active', b.dataset.orderMode === mode));
  document.getElementById('catalogOrderFields').classList.toggle('hidden', mode !== 'catalog');
  document.getElementById('customOrderFields').classList.toggle('hidden', mode !== 'custom');

  if (preselectedServiceId) {
    document.getElementById('ofService').value = String(preselectedServiceId);
  }
  document.getElementById('ofAddress').value = currentUser.address || '';
  document.getElementById('ofCustomAddress').value = currentUser.address || '';
  updateOrderPreview();
}

function updateOrderPreview() {
  const preview = document.getElementById('orderTotalPreview');
  if (orderMode === 'custom') {
    preview.textContent = 'Стоимость: уточняется мастером / менеджером';
    return;
  }
  const srvId = Number(document.getElementById('ofService').value);
  const qty = Number(document.getElementById('ofQty').value) || 1;
  const srv = state.services.find(s => s.id === srvId);
  const sum = srv ? srv.price * qty : 0;
  preview.textContent = `Предварительная сумма: ${sum.toFixed(0)} ₽`;
}

/* ---------- ОБЩИЙ РЕНДЕР ---------- */
function renderAll() {
  ensureStaffAccounts();
  renderProfile();
  renderServices();
  renderOrders();
  renderAnalytics();
  renderAdmin();
}

/* ---------- ИНИЦИАЛИЗАЦИЯ ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  state = loadLocalState();
  const savedTheme = state.settings?.theme || 'dark';
  applyTheme(savedTheme);

  await tryLoadFromServer();
  renderAll();

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.querySelectorAll('[data-open-about]').forEach(btn => {
    btn.addEventListener('click', () => switchView('about'));
  });

  document.getElementById('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    state.settings.theme = next;
    saveState();
  });

  document.getElementById('authActionBtn').addEventListener('click', () => {
    if (currentUser) {
      currentUser = null;
      showToast('Вы вышли из профиля. Текущий профиль: Клиент');
      renderAll();
    } else {
      openAuthModal('client');
    }
  });

  document.getElementById('closeAuth').addEventListener('click', () => document.getElementById('authModal').classList.add('hidden'));
  document.querySelectorAll('[data-auth-tab]').forEach(b => b.addEventListener('click', () => switchAuthTab(b.dataset.authTab)));
  document.querySelectorAll('[data-client-mode]').forEach(b => b.addEventListener('click', () => switchClientAuthMode(b.dataset.clientMode)));

  // Регистрация клиента
  document.getElementById('clientRegisterForm').addEventListener('submit', e => {
    e.preventDefault();
    const fullName = document.getElementById('regFullName').value.trim();
    const phone = document.getElementById('regPhone').value.trim();
    const email = document.getElementById('regEmail').value.trim().toLowerCase();
    const address = document.getElementById('regAddress').value.trim();
    const password = document.getElementById('regPassword').value.trim();

    if (!fullName || !phone || !email || !password) {
      return showToast('Заполните обязательные поля');
    }
    if (state.users.some(u => (u.email || '').toLowerCase() === email)) {
      return showToast('Пользователь с таким email уже существует');
    }

    const user = {
      id: uid('u-'),
      role: 'client',
      fullName, phone, email, address,
      password,
      createdAt: nowStr()
    };
    state.users.push(user);
    currentUser = user;
    logEvent(`Зарегистрирован новый клиент: ${fullName} (${email})`);
    saveState();
    document.getElementById('authModal').classList.add('hidden');
    renderAll();
    showToast('Регистрация выполнена. Профиль: Клиент');
  });

  // Вход клиента
  document.getElementById('clientLoginForm').addEventListener('submit', e => {
    e.preventDefault();
    const emailRaw = document.getElementById('clLoginEmail').value.trim();
    const email = emailRaw.toLowerCase();
    const pass = document.getElementById('clLoginPassword').value.trim();

    const staffPreset = STAFF_ACCOUNTS.find(a =>
      a.email.toLowerCase() === email ||
      a.login.toLowerCase() === email ||
      a.login.toLowerCase() === normalizeCred(emailRaw)
    );
    if (staffPreset) {
      switchAuthTab('staff');
      document.getElementById('stLogin').value = staffPreset.login;
      document.getElementById('stPassword').value = pass;
      document.getElementById('stPassword').focus();
      showToast('Это аккаунт сотрудника. Нажмите «Войти в систему»');
      return;
    }

    const user = state.users.find(u =>
      u.role === 'client' &&
      (u.email || '').toLowerCase() === email &&
      (u.password === pass || normalizeCred(u.password) === normalizeCred(pass))
    );
    if (!user) return showToast('Неверный email или пароль клиента');

    currentUser = user;
    logEvent(`Вход в систему: клиент ${user.fullName}`);
    saveState();
    document.getElementById('authModal').classList.add('hidden');
    renderAll();
    showToast(`Добро пожаловать, ${user.fullName}`);
  });

  // Вход сотрудника
  document.getElementById('staffLoginForm').addEventListener('submit', e => {
    e.preventDefault();
    const loginRaw = document.getElementById('stLogin').value;
    const passRaw = document.getElementById('stPassword').value;
    const login = normalizeCred(loginRaw);
    const pass = normalizeCred(passRaw);

    if (!login || !passRaw.trim()) {
      return showToast('Введите логин и пароль сотрудника');
    }

    const clientByEmail = state.users.find(u =>
      u.role === 'client' && (u.email || '').toLowerCase() === loginRaw.trim().toLowerCase()
    );
    if (clientByEmail) {
      switchAuthTab('client');
      switchClientAuthMode('login');
      document.getElementById('clLoginEmail').value = clientByEmail.email;
      document.getElementById('clLoginPassword').value = passRaw.trim();
      document.getElementById('clLoginPassword').focus();
      showToast('Это клиентский аккаунт. Нажмите «Войти как клиент»');
      return;
    }

    ensureStaffAccounts();

    let user = state.users.find(u =>
      u.role !== 'client' &&
      (normalizeCred(u.login) === login || normalizeCred(u.email) === login) &&
      (normalizeCred(u.password) === pass)
    );

    if (!user) {
      const preset = STAFF_ACCOUNTS.find(a =>
        a.login.toLowerCase() === login &&
        (a.password.toLowerCase() === pass || normalizeCred(passRaw) === a.password.toLowerCase())
      );
      if (preset) {
        user = state.users.find(u => (u.login || '').toLowerCase() === preset.login);
        if (!user) {
          user = {
            id: preset.role === 'admin' ? 'u-admin' : preset.role === 'manager' ? 'u-manager' : 'u-master',
            login: preset.login,
            password: preset.password,
            role: preset.role,
            fullName: preset.fullName,
            phone: '+7 (900) 000-00-' + (preset.role === 'admin' ? '01' : preset.role === 'manager' ? '02' : '03'),
            email: preset.email,
            address: 'Ленинградская станица',
            createdAt: nowStr()
          };
          state.users.push(user);
        }
      }
    }

    if (!user) {
      return showToast('Неверный логин или пароль сотрудника');
    }

    currentUser = user;
    logEvent(`Вход в систему: ${ROLE_LABELS[user.role]} (${user.fullName})`);
    saveState();
    document.getElementById('authModal').classList.add('hidden');
    renderAll();
    showToast(`Профиль: ${ROLE_LABELS[user.role]}`);
  });

  // Создание заказа
  document.getElementById('goCreateOrder').addEventListener('click', () => openOrderModal('catalog'));
  document.getElementById('openCustomOrder').addEventListener('click', () => openOrderModal('custom'));
  document.getElementById('closeOrder').addEventListener('click', () => document.getElementById('orderModal').classList.add('hidden'));

  document.querySelectorAll('[data-order-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      orderMode = btn.dataset.orderMode;
      document.querySelectorAll('[data-order-mode]').forEach(b => b.classList.toggle('active', b === btn));
      document.getElementById('catalogOrderFields').classList.toggle('hidden', orderMode !== 'catalog');
      document.getElementById('customOrderFields').classList.toggle('hidden', orderMode !== 'custom');
      updateOrderPreview();
    });
  });

  document.getElementById('ofService').addEventListener('change', updateOrderPreview);
  document.getElementById('ofQty').addEventListener('input', updateOrderPreview);

  document.getElementById('orderForm').addEventListener('submit', e => {
    e.preventDefault();
    if (!currentUser) {
      openAuthModal('client');
      return;
    }

    const comment = document.getElementById('ofComment').value.trim();
    let order;

    if (orderMode === 'catalog') {
      const serviceId = Number(document.getElementById('ofService').value);
      const qty = Math.max(1, Number(document.getElementById('ofQty').value) || 1);
      const address = document.getElementById('ofAddress').value.trim() || currentUser.address || 'Ленинградская станица';
      const srv = state.services.find(s => s.id === serviceId);
      if (!srv) return showToast('Выберите услугу');

      order = {
        id: uid('ORD-'),
        code: `OSFR-${state.nextOrderNumber++}-${Math.floor(Math.random() * 900 + 100)}`,
        createdAt: nowStr(),
        clientId: currentUser.id,
        clientName: currentUser.fullName,
        clientPhone: currentUser.phone || '',
        clientEmail: currentUser.email || '',
        address,
        serviceId: srv.id,
        serviceName: srv.name,
        customProblem: '',
        qty,
        priceMode: 'fixed',
        unitPrice: srv.price,
        totalAmount: srv.price * qty,
        status: 'Новый',
        masterId: null,
        masterName: '',
        comment,
        updatedAt: nowStr()
      };
    } else {
      const problem = document.getElementById('ofProblem').value.trim();
      if (!problem) return showToast('Опишите проблему или нужную услугу');
      const address = document.getElementById('ofCustomAddress').value.trim() || currentUser.address || 'Ленинградская станица';

      order = {
        id: uid('ORD-'),
        code: `OSFR-${state.nextOrderNumber++}-${Math.floor(Math.random() * 900 + 100)}`,
        createdAt: nowStr(),
        clientId: currentUser.id,
        clientName: currentUser.fullName,
        clientPhone: currentUser.phone || '',
        clientEmail: currentUser.email || '',
        address,
        serviceId: null,
        serviceName: 'Индивидуальная заявка',
        customProblem: problem,
        qty: 1,
        priceMode: 'custom',
        unitPrice: null,
        totalAmount: null,
        status: 'Уточнение цены',
        masterId: null,
        masterName: '',
        comment,
        updatedAt: nowStr()
      };
    }

    state.orders.push(order);
    logEvent(`Создан заказ ${order.code} (${order.serviceName}) для ${order.clientName}`);
    saveState();
    document.getElementById('orderModal').classList.add('hidden');
    document.getElementById('orderForm').reset();
    switchView('orders');
    showToast(`Заказ ${order.code} создан`);
  });

  document.getElementById('serviceSearch').addEventListener('input', renderServices);
  document.getElementById('orderSearch').addEventListener('input', renderOrders);
  document.getElementById('orderStatusFilter').addEventListener('change', renderOrders);
  document.getElementById('emptyGoCatalog').addEventListener('click', () => switchView('catalog'));

  // Админ: добавление услуги
  document.getElementById('adminServiceForm').addEventListener('submit', e => {
    e.preventDefault();
    if (!canAdmin() && !canEditCatalog()) return;
    const name = document.getElementById('asName').value.trim();
    const price = Number(document.getElementById('asPrice').value);
    const category = document.getElementById('asCategory').value.trim() || 'Услуга';
    const desc = document.getElementById('asDesc').value.trim();

    if (!name || !Number.isFinite(price)) return showToast('Укажите название и цену услуги');

    state.services.push({
      id: state.nextServiceId++,
      name, price, category, desc
    });
    logEvent(`Добавлена услуга «${name}» (${price} ₽)`);
    saveState();
    e.target.reset();
    renderServices();
    renderAdmin();
  });

  // Бэкап / восстановление
  document.getElementById('backupBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `order-service-fr-backup-${Date.now()}.json`;
    a.click();
    logEvent('Выполнен экспорт резервной копии JSON');
    saveState();
  });

  document.getElementById('restoreBtn').addEventListener('click', () => document.getElementById('restoreInput').click());
  document.getElementById('restoreInput').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed || parsed.version !== 2) throw new Error('bad version');
        state = parsed;
        ensureStaffAccounts();
        logEvent(`Выполнен импорт резервной копии: ${file.name}`);
        saveState();
        renderAll();
        showToast('Данные восстановлены из копии');
      } catch {
        showToast('Ошибка: неверный формат файла резервной копии');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  document.getElementById('resetDemoBtn').addEventListener('click', () => {
    if (!confirm('Сбросить локальные данные к демонстрационным? Облачные заказы будут загружены заново.')) return;
    state = createDefaultState();
    ensureStaffAccounts();
    logEvent('Выполнен локальный сброс к демонстрационным данным');
    saveState();
    renderAll();
    showToast('Сброс выполнен');
  });

  // Синхронизация между вкладками/окнами
  if (channel) {
    channel.addEventListener('message', ev => {
      if (ev.data?.type === 'STATE_UPDATED' && ev.data.payload) {
        suppressSync = true;
        state = ev.data.payload;
        ensureStaffAccounts();
        localStorage.setItem(DB_KEY, JSON.stringify(state));
        renderAll();
        setTimeout(() => { suppressSync = false; }, 80);
      }
    });
  }

  window.addEventListener('storage', ev => {
    if (ev.key === DB_KEY && ev.newValue && !suppressSync) {
      try {
        state = JSON.parse(ev.newValue);
        ensureStaffAccounts();
        renderAll();
      } catch {}
    }
  });

  // Периодическая подтяжка с локального сервера, если он есть
  setInterval(async () => {
    if (suppressSync) return;
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (!res.ok) return;
      const remote = await res.json();
      if (remote && remote.version === 2 && JSON.stringify(remote) !== JSON.stringify(state)) {
        state = remote;
        ensureStaffAccounts();
        localStorage.setItem(DB_KEY, JSON.stringify(state));
        renderAll();
      }
    } catch {}
  }, 5000);
});

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.getElementById('themeIcon').textContent = theme === 'dark' ? '🌙' : '☀️';
}