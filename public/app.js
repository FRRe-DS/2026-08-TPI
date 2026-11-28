(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const state = {
    selectedReservation: null,
    lastIdempKey: null,
    lastAction: null,
    totalPages: 1
  };

  function generateUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function getApiBase() {
    const raw = $('apiBaseUrl').value.trim();
    return (raw || window.location.origin).replace(/\/+$/, '');
  }

  function setStatus(kind, badgeText, message, allowRetry) {
    const banner = $('statusBanner');
    banner.className = 'status-banner status-' + kind;
    $('statusBadge').textContent = badgeText;
    $('statusMessage').textContent = message;
    const btnRetry = $('btnRetryLast');
    if (allowRetry && typeof state.lastAction === 'function') {
      btnRetry.classList.remove('hidden');
    } else {
      btnRetry.classList.add('hidden');
    }
  }

  function setPill(el, text, kind) {
    el.textContent = text;
    el.className = 'pill pill-' + kind;
  }

  function decodeJwtPayload(token) {
    try {
      const parts = token.trim().split('.');
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const jsonStr = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      return JSON.parse(jsonStr);
    } catch {
      return null;
    }
  }

  function updateJwtPreview() {
    const token = $('jwtToken').value.trim();
    localStorage.setItem('m9_ui_token', token);
    if (!token) {
      setPill($('jwtState'), 'Sin token', 'muted');
      $('jwtSub').textContent = '-';
      $('jwtRoles').textContent = '-';
      $('jwtIss').textContent = '-';
      $('jwtExp').textContent = '-';
      return;
    }

    const decoded = decodeJwtPayload(token);
    if (!decoded) {
      setPill($('jwtState'), 'Formato inválido', 'err');
      $('jwtSub').textContent = '(no decodificable)';
      $('jwtRoles').textContent = '-';
      $('jwtIss').textContent = '-';
      $('jwtExp').textContent = '-';
      return;
    }

    const expDate = decoded.exp ? new Date(decoded.exp * 1000) : null;
    const expired = expDate ? expDate.getTime() < Date.now() : false;
    setPill($('jwtState'), expired ? 'Token EXPIRADO' : 'JWT cargado', expired ? 'err' : 'ok');

    $('jwtSub').textContent = decoded.sub || '-';
    const rolesList = []
      .concat(Array.isArray(decoded.roles) ? decoded.roles : decoded.roles ? [decoded.roles] : [])
      .concat(decoded.realm_access && Array.isArray(decoded.realm_access.roles) ? decoded.realm_access.roles : []);
    $('jwtRoles').textContent = rolesList.length ? Array.from(new Set(rolesList)).join(', ') : '(sin roles)';
    $('jwtIss').textContent = decoded.iss || '-';
    $('jwtExp').textContent = expDate ? expDate.toISOString() : '-';

    if (decoded.sub && rolesList.some((r) => String(r).toUpperCase() === 'CLIENTE')) {
      $('createClienteId').value = decoded.sub;
      $('listClienteId').value = decoded.sub;
    }
  }

  function updateCurlPreview() {
    const base = $('jwksMockUrl').value.trim().replace(/\/+$/, '') || 'http://localhost:8080';
    const sub = encodeURIComponent($('mockSub').value.trim() || 'cliente-prueba-01');
    const roles = encodeURIComponent($('mockRolePreset').value);
    $('curlTokenPreview').textContent =
      `curl -s "${base}/token?sub=${sub}&roles=${roles}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.token)"`;
  }

  function appendConsoleLog(entry) {
    const container = $('httpConsole');
    const wrap = document.createElement('div');
    const kind = entry.status >= 200 && entry.status < 300 ? 'ok' : entry.status >= 400 && entry.status < 500 ? 'warn' : 'err';
    wrap.className = 'log-entry ' + kind;

    const head = document.createElement('div');
    head.className = 'log-head';
    head.textContent = `[${new Date().toLocaleTimeString()}] ${entry.method} ${entry.path} -> HTTP ${entry.status} (${entry.durationMs} ms)`;
    wrap.appendChild(head);

    if (entry.headersSummary) {
      const hdr = document.createElement('div');
      hdr.className = 'log-headers';
      hdr.textContent = entry.headersSummary;
      wrap.appendChild(hdr);
    }

    const pre = document.createElement('pre');
    pre.className = 'log-body';
    pre.textContent = typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body, null, 2);
    wrap.appendChild(pre);

    container.prepend(wrap);
  }

  async function apiRequest(method, path, body, options) {
    const opts = options || {};
    const url = getApiBase() + path;
    const headers = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const token = $('jwtToken').value.trim();
    if (token && !opts.skipAuth) {
      headers['Authorization'] = 'Bearer ' + token;
    }
    const customReqId = $('customRequestId').value.trim();
    if (customReqId) {
      headers['X-Request-Id'] = customReqId;
    }

    const start = performance.now();
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const durationMs = Math.round(performance.now() - start);

      const contentType = res.headers.get('content-type') || '';
      let parsedBody;
      if (contentType.includes('json')) {
        parsedBody = await res.json();
      } else {
        parsedBody = await res.text();
      }

      const reqId = res.headers.get('x-request-id');
      if (reqId) $('lastRequestId').textContent = reqId;

      const interestingHeaders = ['x-request-id', 'location', 'x-total-count', 'x-page', 'x-page-size', 'x-total-pages']
        .map((h) => {
          const v = res.headers.get(h);
          return v ? `${h}: ${v}` : null;
        })
        .filter(Boolean)
        .join(' | ');

      appendConsoleLog({
        method,
        path,
        status: res.status,
        durationMs,
        headersSummary: interestingHeaders,
        body: parsedBody
      });

      return { ok: res.ok, status: res.status, headers: res.headers, body: parsedBody, durationMs };
    } catch (err) {
      const durationMs = Math.round(performance.now() - start);
      appendConsoleLog({
        method,
        path,
        status: 0,
        durationMs,
        headersSummary: 'Error de red / CORS / servidor apagado',
        body: String(err.message || err)
      });
      return { ok: false, status: 0, headers: new Headers(), body: { mensaje: String(err.message || err) }, durationMs };
    }
  }

  function renderSelectedReservation(r) {
    state.selectedReservation = r;
    const box = $('selectedSummary');
    box.textContent = '';

    if (!r) {
      $('selectedIdBadge').textContent = 'Ninguna seleccionada';
      box.className = 'selected-box muted';
      box.textContent = 'Seleccioná una reserva de la lista o ingresá un UUID arriba para operar.';
      return;
    }

    $('selectedIdBadge').textContent = r.id;
    $('lookupId').value = r.id;
    box.className = 'selected-box';

    const lines = [
      `Estado: ${r.estado} | Vehículo: ${r.tipoVehiculo} | Tarifa: ${r.tarifaEstimada ?? '-'} ${r.moneda || 'ARS'}`,
      `Cliente: ${r.clienteId} | Fecha: ${r.fechaHora} (${r.zonaHoraria})`,
      `Origen: ${r.origen?.direccion || '-'} -> Destino: ${r.destino?.direccion || '-'}`,
      `Despacho M5: ${r.solicitudDespachoId || 'sin enviar'} | Motivo cancel.: ${r.motivoCancelacion || '-'}`
    ];

    lines.forEach((line) => {
      const div = document.createElement('div');
      div.textContent = line;
      box.appendChild(div);
    });
  }

  function renderReservationsList(items) {
    const container = $('reservationsList');
    container.textContent = '';

    if (!Array.isArray(items) || items.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No se encontraron reservas para este cliente / página.';
      container.appendChild(p);
      return;
    }

    items.forEach((r) => {
      const card = document.createElement('div');
      card.className = 'res-item' + (state.selectedReservation && state.selectedReservation.id === r.id ? ' selected' : '');
      card.addEventListener('click', () => {
        renderSelectedReservation(r);
        document.querySelectorAll('.res-item').forEach((el) => el.classList.remove('selected'));
        card.classList.add('selected');
      });

      const top = document.createElement('div');
      top.className = 'res-item-top';

      const idEl = document.createElement('code');
      idEl.textContent = r.id;
      top.appendChild(idEl);

      const estadoPill = document.createElement('span');
      const pillKind =
        r.estado === 'CONFIRMADA' || r.estado === 'ACTIVADA'
          ? 'ok'
          : r.estado === 'PENDIENTE'
          ? 'warn'
          : 'err';
      setPill(estadoPill, r.estado, pillKind);
      top.appendChild(estadoPill);

      const meta = document.createElement('div');
      meta.className = 'res-item-meta';
      meta.textContent = `${r.tipoVehiculo} · ${r.fechaHora} · $${r.tarifaEstimada ?? '-'} · ${r.origen?.direccion || ''} → ${r.destino?.direccion || ''}`;

      card.appendChild(top);
      card.appendChild(meta);
      container.appendChild(card);
    });
  }

  function renderHistory(events) {
    const container = $('historyList');
    container.textContent = '';

    if (!Array.isArray(events) || events.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Sin eventos registrados en el historial.';
      container.appendChild(p);
      return;
    }

    events.forEach((ev) => {
      const item = document.createElement('div');
      item.className = 'res-item';

      const top = document.createElement('div');
      top.className = 'res-item-top';
      const title = document.createElement('strong');
      title.textContent = `${ev.tipoEvento} (${ev.tipoCambio || '-'})`;
      const role = document.createElement('span');
      setPill(role, `${ev.rolActor || '-'} · ${ev.actor || '-'}`, 'muted');
      top.appendChild(title);
      top.appendChild(role);

      const meta = document.createElement('div');
      meta.className = 'res-item-meta';
      meta.textContent = `${ev.fechaHora} | ${ev.estadoAnterior || '∅'} → ${ev.estadoNuevo} | valorAnterior: ${ev.valorAnterior || '-'} | valorNuevo: ${ev.valorNuevo || '-'}`;

      item.appendChild(top);
      item.appendChild(meta);
      container.appendChild(item);
    });
  }

  function setOffsetFecha(minutes) {
    const target = new Date(Date.now() + minutes * 60 * 1000);
    $('createFechaHora').value = target.toISOString();
  }

  // ---------- ACCIONES ----------

  async function checkHealth() {
    state.lastAction = checkHealth;
    setStatus('loading', 'ESPERANDO', 'Consultando GET /health (PostgreSQL, Redis y RabbitMQ)...', false);
    const res = await apiRequest('GET', '/health', undefined, { skipAuth: true });

    if (res.status === 0) {
      setPill($('healthHttp'), 'SIN CONEXIÓN', 'err');
      setStatus('error', 'ERROR RED', 'No se pudo conectar con la API M9. Verificá que el backend esté levantado.', true);
      return;
    }

    const b = res.body || {};
    setPill($('healthHttp'), `HTTP ${res.status}`, res.status === 200 ? 'ok' : 'err');
    setPill($('healthDb'), b.database || (res.status === 200 ? 'connected' : 'disconnected'), res.status === 200 ? 'ok' : 'err');
    setPill($('healthRedis'), b.redis || '-', b.redis === 'connected' ? 'ok' : 'warn');
    setPill($('healthRabbit'), b.rabbitmq || '-', b.rabbitmq === 'connected' ? 'ok' : 'warn');

    if (res.status === 200) {
      setStatus('ok', 'UP', `Servicio operativo (${res.durationMs} ms). Redis: ${b.redis}, RabbitMQ: ${b.rabbitmq}.`, false);
    } else {
      setStatus('error', 'DEGRADADO 503', b.detail || 'PostgreSQL no disponible.', true);
    }
  }

  async function handleCreate(e) {
    if (e) e.preventDefault();
    state.lastAction = () => handleCreate();
    setStatus('loading', 'CREANDO...', 'Validando M2, M4, M7 y persistiendo reserva...', false);

    const payload = {
      claveIdempotencia: $('createIdempKey').value.trim(),
      clienteId: $('createClienteId').value.trim(),
      origen: {
        direccion: $('origenDir').value.trim(),
        latitud: Number($('origenLat').value),
        longitud: Number($('origenLng').value),
        alias: $('origenAlias').value.trim() || null
      },
      destino: {
        direccion: $('destinoDir').value.trim(),
        latitud: Number($('destinoLat').value),
        longitud: Number($('destinoLng').value),
        alias: $('destinoAlias').value.trim() || null
      },
      tipoVehiculo: $('createTipoVehiculo').value,
      fechaHora: $('createFechaHora').value.trim(),
      zonaHoraria: $('createZonaHoraria').value.trim()
    };

    state.lastIdempKey = payload.claveIdempotencia;
    const res = await apiRequest('POST', '/reservas', payload);

    if (res.status === 201) {
      const r = res.body.reserva || res.body;
      renderSelectedReservation(r);
      setStatus('ok', 'CONFIRMADA (201)', `Reserva ${r.id} creada. Header Location: ${res.headers.get('location') || '-'}`, false);
    } else if (res.status === 200) {
      const r = res.body.reserva || res.body;
      renderSelectedReservation(r);
      setStatus('warn', 'IDEMPOTENTE (200)', `Clave repetida con mismos datos: se devolvió reserva existente ${r.id}.`, false);
    } else {
      const msg = (res.body && (res.body.mensaje || res.body.title)) || 'Error al crear reserva';
      const detail = res.body && res.body.detalle ? ` (${JSON.stringify(res.body.detalle)})` : '';
      setStatus('error', `RECHAZADA (${res.status})`, msg + detail, true);
    }
  }

  async function handleList() {
    state.lastAction = handleList;
    const clienteId = encodeURIComponent($('listClienteId').value.trim());
    const page = $('listPage').value;
    const size = $('listSize').value;
    setStatus('loading', 'CONSULTANDO...', 'Listando reservas paginadas...', false);

    const res = await apiRequest('GET', `/reservas?clienteId=${clienteId}&page=${page}&size=${size}`);
    if (res.ok) {
      renderReservationsList(res.body);
      const total = res.headers.get('x-total-count') || String(res.body.length);
      const curPage = res.headers.get('x-page') || page;
      const totalPages = res.headers.get('x-total-pages') || '1';
      state.totalPages = Number(totalPages) || 1;
      setPill($('paginationInfo'), `pág ${curPage}/${totalPages} · total ${total}`, 'ok');
      setStatus('ok', 'LISTADO OK', `Mostrando ${res.body.length} de ${total} reservas (${res.durationMs} ms).`, false);
    } else {
      setPill($('paginationInfo'), `HTTP ${res.status}`, 'err');
      setStatus('error', `ERROR (${res.status})`, (res.body && res.body.mensaje) || 'No se pudo listar.', true);
    }
  }

  async function handleGetById() {
    state.lastAction = handleGetById;
    const id = $('lookupId').value.trim();
    if (!id) {
      setStatus('warn', 'FALTA ID', 'Ingresá un ID en el campo de consulta.', false);
      return;
    }
    setStatus('loading', 'BUSCANDO...', `Consultando GET /reservas/${id}...`, false);
    const res = await apiRequest('GET', `/reservas/${encodeURIComponent(id)}`);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('ok', 'ENCONTRADA (200)', `Reserva ${res.body.id} obtenida en ${res.durationMs} ms (repetí para notar Redis cache HIT).`, false);
    } else {
      setStatus('error', `ERROR (${res.status})`, (res.body && res.body.mensaje) || 'No encontrada / no autorizada.', true);
    }
  }

  function requireSelectedId() {
    const id = (state.selectedReservation && state.selectedReservation.id) || $('lookupId').value.trim();
    if (!id) {
      setStatus('warn', 'SIN SELECCIÓN', 'Seleccioná una reserva de la lista o pegá su UUID primero.', false);
      return null;
    }
    return id;
  }

  async function handlePatch(emptyTest) {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = () => handlePatch(emptyTest);

    const payload = {};
    if (!emptyTest) {
      const tv = $('patchTipoVehiculo').value;
      const zh = $('patchZonaHoraria').value.trim();
      const fh = $('patchFechaHora').value.trim();
      if (tv) payload.tipoVehiculo = tv;
      if (zh) payload.zonaHoraria = zh;
      if (fh) payload.fechaHora = fh;
    }

    setStatus('loading', 'MODIFICANDO...', `Enviando PATCH /reservas/${id}...`, false);
    const res = await apiRequest('PATCH', `/reservas/${encodeURIComponent(id)}`, payload);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('ok', 'MODIFICADA (200)', `Reserva ${id} actualizada y caché Redis invalidado.`, false);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, (res.body && res.body.mensaje) || 'Error al modificar.', true);
    }
  }

  async function handleCancel() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleCancel;
    const motivo = $('cancelMotivo').value;
    setStatus('loading', 'CANCELANDO...', `Enviando POST /reservas/${id}/cancelar...`, false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/cancelar`, { motivo });
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('warn', 'CANCELADA (200)', `Reserva ${id} cancelada. Revisá el historial para ver cargo M7.`, false);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, (res.body && res.body.mensaje) || 'No se pudo cancelar.', true);
    }
  }

  async function handleCancelParallel() {
    const id = requireSelectedId();
    if (!id) return;
    const motivo = $('cancelMotivo').value;
    setStatus('loading', 'CONCURRENCIA...', 'Disparando 2 POST /cancelar simultáneos (RNF-08)...', false);
    const [r1, r2] = await Promise.all([
      apiRequest('POST', `/reservas/${encodeURIComponent(id)}/cancelar`, { motivo: motivo + ' #1' }),
      apiRequest('POST', `/reservas/${encodeURIComponent(id)}/cancelar`, { motivo: motivo + ' #2' })
    ]);
    if (r1.ok) renderSelectedReservation(r1.body);
    else if (r2.ok) renderSelectedReservation(r2.body);
    setStatus(
      'ok',
      'CONCURRENCIA',
      `Resultado paralelo: HTTP ${r1.status} y HTTP ${r2.status} (esperado: 200 y 409, un solo cobro M7).`,
      false
    );
  }

  async function handleActivate() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleActivate;
    setStatus('loading', 'ACTIVANDO...', `Enviando POST /reservas/${id}/activar hacia M5...`, false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/activar`);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('ok', 'DESPACHADA (200)', `Solicitud M5: ${res.body.solicitudDespachoId || '-'}.`, false);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, (res.body && res.body.mensaje) || 'No se pudo activar.', true);
    }
  }

  async function handleActivateParallel() {
    const id = requireSelectedId();
    if (!id) return;
    setStatus('loading', 'CONCURRENCIA...', 'Disparando 2 POST /activar simultáneos (RNF-08)...', false);
    const [r1, r2] = await Promise.all([
      apiRequest('POST', `/reservas/${encodeURIComponent(id)}/activar`),
      apiRequest('POST', `/reservas/${encodeURIComponent(id)}/activar`)
    ]);
    if (r1.ok) renderSelectedReservation(r1.body);
    setStatus(
      'ok',
      'CONCURRENCIA',
      `Activación paralela: HTTP ${r1.status} y HTTP ${r2.status} (ambas deben devolver el mismo solicitudDespachoId o 409 en vuelo).`,
      false
    );
  }

  async function handleWebhook() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleWebhook;
    const payload = {
      solicitud_id: $('webhookSolicitudId').value.trim() || 'sol-m5-manual-001',
      resultado: $('webhookResultado').value,
      fecha: new Date().toISOString()
    };
    setStatus('loading', 'WEBHOOK M5...', `Enviando POST /reservas/${id}/despacho...`, false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/despacho`, payload);
    if (res.ok) {
      setStatus('ok', `WEBHOOK (${res.status})`, `${res.body.mensaje} Estado actual: ${res.body.estadoActual}.`, false);
    } else {
      setStatus('error', `RECHAZADO (${res.status})`, (res.body && res.body.mensaje) || 'Error en webhook.', true);
    }
  }

  async function handleHistory() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleHistory;
    setStatus('loading', 'HISTORIAL...', `Consultando GET /reservas/${id}/historial...`, false);
    const res = await apiRequest('GET', `/reservas/${encodeURIComponent(id)}/historial`);
    if (res.ok) {
      renderHistory(res.body);
      setStatus('ok', 'HISTORIAL (200)', `${res.body.length} evento(s) de auditoría recuperados.`, false);
    } else {
      setStatus('error', `ERROR (${res.status})`, (res.body && res.body.mensaje) || 'No se pudo obtener historial.', true);
    }
  }

  // ---------- INIT & EVENTS ----------

  function init() {
    $('apiBaseUrl').value = window.location.protocol.startsWith('http')
      ? window.location.origin
      : 'http://localhost:8089';

    $('createIdempKey').value = generateUuid();
    setOffsetFecha(120);

    const savedToken = localStorage.getItem('m9_ui_token');
    if (savedToken) {
      $('jwtToken').value = savedToken;
    }
    updateJwtPreview();
    updateCurlPreview();

    $('btnHealth').addEventListener('click', checkHealth);
    $('btnRetryLast').addEventListener('click', () => {
      if (typeof state.lastAction === 'function') state.lastAction();
    });

    $('jwtToken').addEventListener('input', updateJwtPreview);
    $('jwksMockUrl').addEventListener('input', updateCurlPreview);
    $('mockSub').addEventListener('input', updateCurlPreview);
    $('mockRolePreset').addEventListener('change', updateCurlPreview);

    $('btnCopyCurlToken').addEventListener('click', async () => {
      const cmd = $('curlTokenPreview').textContent;
      try {
        await navigator.clipboard.writeText(cmd);
        setStatus('ok', 'COPIADO', 'Comando curl copiado al portapapeles. Pegalo en la terminal para obtener el JWT RS256.', false);
      } catch {
        setStatus('warn', 'COPIAR', 'Copiá manualmente el comando curl mostrado abajo.', false);
      }
    });

    $('btnClearToken').addEventListener('click', () => {
      $('jwtToken').value = '';
      updateJwtPreview();
      setStatus('warn', 'SIN TOKEN', 'Token eliminado. Las llamadas protegidas ahora devolverán 401.', false);
    });

    $('btnNewIdemp').addEventListener('click', () => {
      $('createIdempKey').value = generateUuid();
    });

    $('btnReuseIdemp').addEventListener('click', () => {
      if (state.lastIdempKey) {
        $('createIdempKey').value = state.lastIdempKey;
        setStatus('warn', 'CLAVE REUSADA', 'Se cargó la última claveIdempotencia (mismos datos → 200, datos distintos → 409).', false);
      }
    });

    document.querySelectorAll('[data-offset-min]').forEach((btn) => {
      btn.addEventListener('click', () => setOffsetFecha(Number(btn.getAttribute('data-offset-min'))));
    });

    $('btnPresetOutOfBounds').addEventListener('click', () => {
      $('origenLat').value = '15.0';
      $('origenLng').value = '-58.98';
      setStatus('warn', 'PRESET 422', 'Coordenadas fuera de cobertura cargadas (lat > 0 en mock M4).', false);
    });

    $('btnPresetSameOriginDest').addEventListener('click', () => {
      $('destinoDir').value = $('origenDir').value;
      $('destinoLat').value = $('origenLat').value;
      $('destinoLng').value = $('origenLng').value;
      setStatus('warn', 'PRESET 400', 'Origen y destino igualados para probar 400 ORIGEN_DESTINO_IGUALES.', false);
    });

    $('btnPresetValidCoords').addEventListener('click', () => {
      $('origenDir').value = 'French 414, Resistencia, Chaco';
      $('origenLat').value = '-27.4514';
      $('origenLng').value = '-58.9867';
      $('destinoDir').value = 'Terminal de Ómnibus, Resistencia';
      $('destinoLat').value = '-27.4606';
      $('destinoLng').value = '-58.9839';
    });

    $('formCreate').addEventListener('submit', handleCreate);
    $('btnList').addEventListener('click', handleList);
    $('btnPrevPage').addEventListener('click', () => {
      const cur = Math.max(1, Number($('listPage').value) - 1);
      $('listPage').value = String(cur);
      handleList();
    });
    $('btnNextPage').addEventListener('click', () => {
      const cur = Math.min(state.totalPages, Number($('listPage').value) + 1);
      $('listPage').value = String(cur);
      handleList();
    });
    $('btnGetById').addEventListener('click', handleGetById);

    $('btnPatch').addEventListener('click', () => handlePatch(false));
    $('btnPatchEmpty').addEventListener('click', () => handlePatch(true));
    $('btnCancel').addEventListener('click', handleCancel);
    $('btnCancelParallel').addEventListener('click', handleCancelParallel);
    $('btnActivate').addEventListener('click', handleActivate);
    $('btnActivateParallel').addEventListener('click', handleActivateParallel);
    $('btnWebhook').addEventListener('click', handleWebhook);
    $('btnHistory').addEventListener('click', handleHistory);
    $('btnClearLog').addEventListener('click', () => {
      $('httpConsole').textContent = '';
    });

    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        const target = $(tab.getAttribute('data-tab'));
        if (target) target.classList.add('active');
      });
    });

    checkHealth();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
