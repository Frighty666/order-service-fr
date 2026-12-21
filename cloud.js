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

  async function pullFromCloud() {
    try {
      const [usersRes, servicesRes, ordersRes, settingsRes] = await Promise.all([
        sb.from('users').select('*'),
        sb.from('services').select('*').order('id', { ascending: true }),
        sb.from('orders').select('*'),
        sb.from('settings').select('*')
      ]);

      if (!usersRes.error && Array.isArray(usersRes.data) && usersRes.data.length) {
        state.users = usersRes.data.map(mapUserFromDb);
      }
      if (!servicesRes.error && Array.isArray(servicesRes.data) && servicesRes.data.length) {
        state.services = servicesRes.data.map(mapServiceFromDb);
      }
      if (!ordersRes.error && Array.isArray(ordersRes.data)) {
        state.orders = ordersRes.data.map(mapOrderFromDb);
      }

      if (!settingsRes.error && Array.isArray(settingsRes.data)) {
        const settingsMap = {};
        settingsRes.data.forEach(row => {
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
      }

      // Подстраховка от коллизии номеров заказов
      let maxCodeNum = 1000;
      (state.orders || []).forEach(o => {
        const m = String(o.code || '').match(/OSFR-(\d+)/);
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxCodeNum) maxCodeNum = n;
        }
      });
      state.nextOrderNumber = Math.max(state.nextOrderNumber || 1001, maxCodeNum + 1);

      if (typeof ensureStaffAccounts === 'function') ensureStaffAccounts();
      if (typeof applyTheme === 'function' && state.settings && state.settings.theme) {
        applyTheme(state.settings.theme);
      }
      if (typeof renderAll === 'function') renderAll();

      return true;
    } catch (err) {
      console.warn('Ошибка pullFromCloud:', err);
      return false;
    }
  }

  async function pushToCloud() {
    if (!state) return;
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

      const servicesPayload = (state.services || []).map(s => ({
        id: Number(s.id),
        name: s.name || 'Услуга',
        price: Number(s.price) || 0,
        category: s.category || 'Услуга',
        description: s.desc || ''
      }));

      const ordersPayload = (state.orders || []).map(o => ({
        id: o.id,
        code: o.code,
        created_at: o.createdAt || '',
        client_id: o.clientId || '',
        client_name: o.clientName || '',
        client_phone: o.clientPhone || '',
        client_email: o.clientEmail || '',
        address: o.address || '',
        service_id: o.serviceId !== null && o.serviceId !== undefined ? Number(o.serviceId) : null,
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
        const r = await sb.from('users').upsert(usersPayload, { onConflict: 'id' });
        if (r.error) console.warn('users upsert:', r.error.message);
      }
      if (servicesPayload.length) {
        const r = await sb.from('services').upsert(servicesPayload, { onConflict: 'id' });
        if (r.error) console.warn('services upsert:', r.error.message);
      }
      if (ordersPayload.length) {
        const r = await sb.from('orders').upsert(ordersPayload, { onConflict: 'id' });
        if (r.error) console.warn('orders upsert:', r.error.message);
      }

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
    } catch (err) {
      console.warn('Ошибка pushToCloud:', err);
    } finally {
      setTimeout(() => { isPushing = false; }, 400);
    }
  }

  // Явное удаление из облака
  window.osfrCloudDeleteOrder = async function (id) {
    try {
      await sb.from('orders').delete().eq('id', id);
    } catch (e) {
      console.warn('Ошибка удаления заказа из облака:', e);
    }
  };

  window.osfrCloudDeleteService = async function (id) {
    try {
      await sb.from('services').delete().eq('id', Number(id));
    } catch (e) {
      console.warn('Ошибка удаления услуги из облака:', e);
    }
  };

  const originalSaveState = window.saveState;

  window.tryLoadFromServer = async function () {
    return await pullFromCloud();
  };

  window.saveState = function (broadcast = true) {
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

  sb.channel('osfr-realtime')
    .on('postgres_changes', { event: '*', schema: 'public' }, () => {
      if (isPushing) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(async () => {
        await pullFromCloud();
      }, 500);
    })
    .subscribe();

  setInterval(async () => {
    if (isPushing) return;
    await pullFromCloud();
  }, 5000);

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && !isPushing) {
      await pullFromCloud();
    }
  });
})();