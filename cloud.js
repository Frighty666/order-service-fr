(function () {
  const cfg = window.OSFR_CONFIG || {};
  const url = (cfg.SUPABASE_URL || '').trim();
  const key = (cfg.SUPABASE_ANON_KEY || '').trim();

  if (!url || !key || !url.startsWith('http') || !window.supabase) {
    console.warn('Supabase не настроен — работаем локально (localStorage).');
    return;
  }

  const sb = window.supabase.createClient(url, key);

  let isPushing = false;
  let pushTimer = null;
  let reloadTimer = null;

  let knownOrderIds = null;
  let knownServiceIds = null;

  const pendingDeletedOrders = new Set(
    JSON.parse(localStorage.getItem('osfr_deleted_orders') || '[]')
  );
  const pendingDeletedServices = new Set(
    JSON.parse(localStorage.getItem('osfr_deleted_services') || '[]').map(Number)
  );

  function persistDeleted() {
    localStorage.setItem('osfr_deleted_orders', JSON.stringify([...pendingDeletedOrders]));
    localStorage.setItem('osfr_deleted_services', JSON.stringify([...pendingDeletedServices]));
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function mapUserFromDb(r) {
    return {
      id: r.id,
      login: r.login || '',
      password: r.password || '',
      role: r.role || 'client',
      fullName: r.full_name || '',
      phone: r.phone || '',
      email: r.email || '',
      address: r.address || '',
      createdAt: r.created_at || ''
    };
  }

  function mapServiceFromDb(r) {
    return {
      id: Number(r.id),
      name: r.name || '',
      price: Number(r.price) || 0,
      category: r.category || 'Услуга',
      desc: r.description || ''
    };
  }

  function mapOrderFromDb(r) {
    return {
      id: r.id,
      code: r.code,
      createdAt: r.created_at || '',
      clientId: r.client_id || '',
      clientName: r.client_name || '',
      clientPhone: r.client_phone || '',
      clientEmail: r.client_email || '',
      address: r.address || '',
      serviceId: r.service_id !== null && r.service_id !== undefined ? Number(r.service_id) : null,
      serviceName: r.service_name || '',
      customProblem: r.custom_problem || '',
      qty: Number(r.qty) || 1,
      priceMode: r.price_mode || 'fixed',
      unitPrice: numOrNull(r.unit_price),
      totalAmount: numOrNull(r.total_amount),
      status: r.status || 'Новый',
      masterId: r.master_id || null,
      masterName: r.master_name || '',
      comment: r.comment || '',
      updatedAt: r.updated_at || ''
    };
  }

  function pickNewer(localItem, remoteItem) {
    if (!localItem) return remoteItem;
    if (!remoteItem) return localItem;
    const l = localItem.updatedAt || localItem.createdAt || '';
    const r = remoteItem.updatedAt || remoteItem.createdAt || '';
    return l > r ? localItem : remoteItem;
  }

  async function pullFromCloud() {
    try {
      const [usersRes, servicesRes, ordersRes, settingsRes] = await Promise.all([
        sb.from('users').select('*'),
        sb.from('services').select('*').order('id', { ascending: true }),
        sb.from('orders').select('*'),
        sb.from('settings').select('*')
      ]);

      if (usersRes.error) throw usersRes.error;
      if (servicesRes.error) throw servicesRes.error;
      if (ordersRes.error) throw ordersRes.error;
      if (settingsRes.error) throw settingsRes.error;

      // --- USERS ---
      const remoteUsers = (usersRes.data || []).map(mapUserFromDb);
      const localUsers = state.users || [];
      const usersMap = new Map();
      remoteUsers.forEach(u => usersMap.set(u.id, u));
      localUsers.forEach(u => {
        if (!usersMap.has(u.id)) usersMap.set(u.id, u);
      });
      state.users = [...usersMap.values()];

      // --- SERVICES ---
      const remoteServices = (servicesRes.data || [])
        .map(mapServiceFromDb)
        .filter(s => !pendingDeletedServices.has(Number(s.id)));

      const localServices = (state.services || [])
        .filter(s => !pendingDeletedServices.has(Number(s.id)));

      const servicesMap = new Map();
      remoteServices.forEach(s => servicesMap.set(Number(s.id), s));
      localServices.forEach(s => {
        const id = Number(s.id);
        servicesMap.set(id, pickNewer(s, servicesMap.get(id)));
      });
      state.services = [...servicesMap.values()].sort((a, b) => a.id - b.id);

      // --- ORDERS ---
      const remoteOrders = (ordersRes.data || [])
        .map(mapOrderFromDb)
        .filter(o => !pendingDeletedOrders.has(o.id));

      const localOrders = (state.orders || [])
        .filter(o => !pendingDeletedOrders.has(o.id));

      const ordersMap = new Map();
      remoteOrders.forEach(o => ordersMap.set(o.id, o));
      localOrders.forEach(o => {
        ordersMap.set(o.id, pickNewer(o, ordersMap.get(o.id)));
      });
      state.orders = [...ordersMap.values()];

      knownOrderIds = new Set(state.orders.map(o => o.id));
      knownServiceIds = new Set(state.services.map(s => Number(s.id)));

      // --- SETTINGS ---
      const settingsMap = {};
      (settingsRes.data || []).forEach(row => {
        settingsMap[row.key] = row.value;
      });

      if (settingsMap.main) {
        state.settings = Object.assign({}, state.settings, settingsMap.main);
      }
      if (settingsMap.meta) {
        state.nextOrderNumber = settingsMap.meta.nextOrderNumber || state.nextOrderNumber || 1001;
        state.nextServiceId = settingsMap.meta.nextServiceId || state.nextServiceId || 6;
        state.nextUserId = settingsMap.meta.nextUserId || state.nextUserId || 4;
      }
      if (Array.isArray(settingsMap.journal)) {
        state.journal = settingsMap.journal;
      }

      if (typeof ensureStaffAccounts === 'function') ensureStaffAccounts();
      if (typeof applyTheme === 'function' && state.settings && state.settings.theme) {
        applyTheme(state.settings.theme);
      }
      if (typeof renderAll === 'function') renderAll();

      return true;
    } catch (err) {
      console.warn('Не удалось загрузить данные из Supabase:', err);
      return false;
    }
  }

  async function pushToCloud() {
    if (!state || isPushing) return;
    try {
      isPushing = true;

      const usersPayload = (state.users || []).map(u => ({
        id: u.id,
        login: u.login || null,
        password: u.password || '',
        role: u.role || 'client',
        full_name: u.fullName || '',
        phone: u.phone || '',
        email: u.email || '',
        address: u.address || '',
        created_at: u.createdAt || ''
      }));

      const servicesPayload = (state.services || [])
        .filter(s => !pendingDeletedServices.has(Number(s.id)))
        .map(s => ({
          id: Number(s.id),
          name: s.name || 'Услуга',
          price: Number(s.price) || 0,
          category: s.category || 'Услуга',
          description: s.desc || ''
        }));

      const ordersPayload = (state.orders || [])
        .filter(o => !pendingDeletedOrders.has(o.id))
        .map(o => ({
          id: o.id,
          code: o.code,
          created_at: o.createdAt || '',
          client_id: o.clientId || '',
          client_name: o.clientName || '',
          client_phone: o.clientPhone || '',
          client_email: o.clientEmail || '',
          address: o.address || '',
          service_id: (o.serviceId !== null && o.serviceId !== undefined) ? Number(o.serviceId) : null,
          service_name: o.serviceName || '',
          custom_problem: o.customProblem || '',
          qty: Number(o.qty) || 1,
          price_mode: o.priceMode || 'fixed',
          unit_price: numOrNull(o.unitPrice),
          total_amount: numOrNull(o.totalAmount),
          status: o.status || 'Новый',
          master_id: o.masterId || null,
          master_name: o.masterName || '',
          comment: o.comment || '',
          updated_at: o.updatedAt || ''
        }));

      if (usersPayload.length) {
        await sb.from('users').upsert(usersPayload, { onConflict: 'id' });
      }
      if (servicesPayload.length) {
        await sb.from('services').upsert(servicesPayload, { onConflict: 'id' });
      }
      if (ordersPayload.length) {
        await sb.from('orders').upsert(ordersPayload, { onConflict: 'id' });
      }

      // Явные удаления (только те, что пользователь реально удалил на этом устройстве)
      if (pendingDeletedOrders.size) {
        const ids = [...pendingDeletedOrders];
        for (let i = 0; i < ids.length; i += 50) {
          await sb.from('orders').delete().in('id', ids.slice(i, i + 50));
        }
        pendingDeletedOrders.clear();
      }

      if (pendingDeletedServices.size) {
        const ids = [...pendingDeletedServices];
        for (let i = 0; i < ids.length; i += 50) {
          await sb.from('services').delete().in('id', ids.slice(i, i + 50));
        }
        pendingDeletedServices.clear();
      }
      persistDeleted();

      await sb.from('settings').upsert([
        {
          key: 'main',
          value: state.settings || {
            theme: 'dark',
            region: 'Ленинградская станица',
            contactEmail: 'frighty666@gmail.com'
          }
        },
        {
          key: 'meta',
          value: {
            nextOrderNumber: state.nextOrderNumber || 1001,
            nextServiceId: state.nextServiceId || 6,
            nextUserId: state.nextUserId || 4
          }
        },
        { key: 'journal', value: (state.journal || []).slice(0, 150) }
      ], { onConflict: 'key' });

      knownOrderIds = new Set((state.orders || []).map(o => o.id));
      knownServiceIds = new Set((state.services || []).map(s => Number(s.id)));
    } catch (err) {
      console.warn('Ошибка сохранения в Supabase:', err);
    } finally {
      setTimeout(() => { isPushing = false; }, 500);
    }
  }

  const originalSaveState = window.saveState;

  window.tryLoadFromServer = async function () {
    return await pullFromCloud();
  };

  window.saveState = function (broadcast = true) {
    // Определяем явные удаления, если известные ID пропали из state
    if (knownOrderIds) {
      const currentIds = new Set((state.orders || []).map(o => o.id));
      for (const id of Array.from(knownOrderIds)) {
        if (!currentIds.has(id)) {
          pendingDeletedOrders.add(id);
          knownOrderIds.delete(id);
        }
      }
      currentIds.forEach(id => knownOrderIds.add(id));
    }
    if (knownServiceIds) {
      const currentIds = new Set((state.services || []).map(s => Number(s.id)));
      for (const id of Array.from(knownServiceIds)) {
        if (!currentIds.has(id)) {
          pendingDeletedServices.add(id);
          knownServiceIds.delete(id);
        }
      }
      currentIds.forEach(id => knownServiceIds.add(id));
    }
    persistDeleted();

    if (typeof originalSaveState === 'function') {
      originalSaveState.call(this, broadcast);
    } else {
      try {
        localStorage.setItem('order_service_fr_v2', JSON.stringify(state));
      } catch (e) {}
    }

    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushToCloud, 200);
  };

  function onRemoteChange() {
    if (isPushing) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      await pullFromCloud();
    }, 450);
  }

  sb.channel('osfr-realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, onRemoteChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'services' }, onRemoteChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, onRemoteChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, onRemoteChange)
    .subscribe();

  // Резервная синхронизация, если Realtime не сработал
  setInterval(async () => {
    if (isPushing) return;
    await pullFromCloud();
  }, 5000);
})();