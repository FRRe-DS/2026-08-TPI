(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const state = {
    mode: 'client', // 'client' | 'tech'
    selectedReservation: null,
    clientReservations: [],
    clientPage: 1,
    clientTotalPages: 1,
    clientTotalCount: 0,
    techTotalPages: 1,
    lastIdempKey: null,
    lastAction: null,
    decodedJwt: null,
    userRoles: [],
    logNewestBottom: true, // Terminal natural: nuevos abajo con auto-scroll
    oidcConfig: null
  };

  // ==================== HELPERS ====================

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
    const raw = $('apiBaseUrl') ? $('apiBaseUrl').value.trim() : '';
    return (raw || window.location.origin).replace(/\/+$/, '');
  }

  function formatMoney(amount, currency) {
    if (amount === null || amount === undefined || isNaN(Number(amount))) return '-';
    const formatted = Number(amount).toLocaleString('es-AR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });
    return `$ ${formatted} ${currency || 'ARS'}`;
  }

  function formatHumanDate(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('es-AR', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function toDatetimeLocalValue(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function datetimeLocalToIso(val) {
    if (!val) return '';
    const d = new Date(val);
    return isNaN(d.getTime()) ? val : d.toISOString();
  }

  const SVG_ICONS = {
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    loading: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>'
  };

  function setStatus(kind, badgeText, message, allowRetry, metaText) {
    const banner = $('statusBanner');
    banner.className = 'banner banner-' + kind;
    const iconKey = kind === 'idle' ? 'info' : kind;
    $('statusIcon').innerHTML = SVG_ICONS[iconKey] || SVG_ICONS.info;
    $('statusBadge').textContent = badgeText;
    $('statusMessage').textContent = message;
    $('statusMeta').textContent = metaText || '';

    const btnRetry = $('btnRetryLast');
    if (allowRetry && typeof state.lastAction === 'function') {
      btnRetry.classList.remove('hidden');
    } else {
      btnRetry.classList.add('hidden');
    }
  }

  function setPill(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.className = 'pill pill-' + kind;
  }

  function friendlyErrorMessage(res, fallback) {
    if (!res || res.status === 0) {
      return 'No pudimos comunicarnos con el servidor. Verificá que el backend esté encendido.';
    }
    const b = res.body || {};
    if (res.status === 401) {
      return 'Tu sesión no está activa o el token venció. Tocá "Conectar sesión" arriba a la derecha.';
    }
    if (res.status === 403) {
      return b.detalle || b.detail || b.mensaje || 'No tenés permisos para realizar esta acción con tu rol actual.';
    }
    const detail = b.detalle || b.detail || b.mensaje || b.title;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) return detail.map((d) => d.message || JSON.stringify(d)).join(' · ');
    return fallback || `Error HTTP ${res.status}`;
  }

  // ==================== MODALS & MODE SWITCH ====================

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
  }

  function switchMode(mode) {
    state.mode = mode;
    const isClient = mode === 'client';
    $('viewClient').classList.toggle('hidden', !isClient);
    $('viewTech').classList.toggle('hidden', isClient);
    $('btnModeClient').classList.toggle('active', isClient);
    $('btnModeClient').setAttribute('aria-selected', String(isClient));
    $('btnModeTech').classList.toggle('active', !isClient);
    $('btnModeTech').setAttribute('aria-selected', String(!isClient));
    localStorage.setItem('m9_ui_mode', mode);
  }

  // ==================== JWT / SESSION ====================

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

  function isPrivilegedRole(roles) {
    return roles.some((r) =>
      ['OPERADOR', 'SERVICIO', 'RESERVAS-BE', 'CLIENTES-BE', 'SOLICITUD-BE'].includes(String(r).toUpperCase())
    );
  }

  function updateJwtPreview() {
    const token = $('jwtToken').value.trim();
    localStorage.setItem('m9_ui_token', token);
    const chip = $('btnOpenSession');

    if (!token) {
      state.decodedJwt = null;
      state.userRoles = [];
      $('jwtState').textContent = 'Sin token';
      $('jwtSub').textContent = '-';
      $('jwtRoles').textContent = '-';
      $('jwtExp').textContent = '-';
      $('sessionIcon').innerHTML = SVG_ICONS.lock;
      $('sessionLabel').textContent = 'Conectar sesión';
      chip.classList.remove('signed-in');
      $('clientRoleFilterBar').classList.add('hidden');
      return;
    }

    const decoded = decodeJwtPayload(token);
    if (!decoded) {
      state.decodedJwt = null;
      state.userRoles = [];
      $('jwtState').textContent = 'Token inválido';
      $('jwtSub').textContent = '(no decodificable)';
      $('jwtRoles').textContent = '-';
      $('jwtExp').textContent = '-';
      $('sessionIcon').innerHTML = SVG_ICONS.warn;
      $('sessionLabel').textContent = 'Token inválido';
      chip.classList.remove('signed-in');
      return;
    }

    const expDate = decoded.exp ? new Date(decoded.exp * 1000) : null;
    const expired = expDate ? expDate.getTime() < Date.now() : false;
    const rolesList = Array.from(
      new Set(
        []
          .concat(Array.isArray(decoded.roles) ? decoded.roles : decoded.roles ? [decoded.roles] : [])
          .concat(decoded.realm_access && Array.isArray(decoded.realm_access.roles) ? decoded.realm_access.roles : [])
      )
    );

    state.decodedJwt = decoded;
    state.userRoles = rolesList;

    $('jwtState').textContent = expired ? 'Expirado' : 'Activo';
    $('jwtSub').textContent = decoded.sub || '-';
    $('jwtRoles').textContent = rolesList.length ? rolesList.join(', ') : '(sin roles)';
    $('jwtExp').textContent = expDate ? formatHumanDate(expDate.toISOString()) : '-';

    const mainRole = rolesList[0] || 'USUARIO';
    const shortSub = decoded.sub ? (decoded.sub.length > 12 ? decoded.sub.slice(0, 8) + '…' : decoded.sub) : '';
    $('sessionIcon').innerHTML = expired ? SVG_ICONS.loading : isPrivilegedRole(rolesList) ? SVG_ICONS.shield : SVG_ICONS.user;
    $('sessionLabel').textContent = expired ? 'Sesión vencida' : `${mainRole} · ${shortSub}`;
    chip.classList.toggle('signed-in', !expired);

    const isPriv = isPrivilegedRole(rolesList);
    $('clientRoleFilterBar').classList.toggle('hidden', !isPriv);

    if (decoded.sub && !isPriv) {
      $('createClienteId').value = decoded.sub;
      $('listClienteId').value = decoded.sub;
      $('cFilterClienteId').value = decoded.sub;
    } else if (!$('cFilterClienteId').value) {
      $('cFilterClienteId').value = '11111111-1111-4111-8111-111111111111';
    }
  }

  function updateCurlPreview() {
    const base = $('jwksMockUrl').value.trim().replace(/\/+$/, '') || 'http://localhost:8080';
    const sub = encodeURIComponent($('mockSub').value.trim() || '11111111-1111-4111-8111-111111111111');
    const roles = encodeURIComponent($('mockRolePreset').value);
    $('curlTokenPreview').textContent =
      `curl -s "${base}/token?sub=${sub}&roles=${roles}" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).token)"`;
  }

  // ==================== OIDC PKCE S256 (KEYCLOAK M1) ====================

  function base64UrlEncodeBytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function generateRandomPkceString(byteLen) {
    const bytes = new Uint8Array(byteLen || 32);
    window.crypto.getRandomValues(bytes);
    return base64UrlEncodeBytes(bytes);
  }

  async function computePkceChallenge(verifier) {
    const encoded = new TextEncoder().encode(verifier);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    return base64UrlEncodeBytes(new Uint8Array(digest));
  }

  async function loadPublicOidcConfig() {
    try {
      const res = await fetch(`${getApiBase()}/config`);
      if (!res.ok) return;
      const cfg = await res.json();
      state.oidcConfig = cfg;
      const hint = $('oidcConfigHint');
      if (hint) {
        hint.textContent = cfg.keycloakUrl
          ? `Keycloak: ${cfg.keycloakUrl} · realm "${cfg.keycloakRealm}" · client "${cfg.keycloakFrontClientId}"`
          : 'Sin KEYCLOAK_PUBLIC_URL configurada; usá pegado manual de JWT.';
      }
      if (cfg.keycloakUrl && $('jwksMockUrl') && !$('jwksMockUrl').dataset.edited) {
        $('jwksMockUrl').value = cfg.keycloakUrl;
        updateCurlPreview();
      }
    } catch {
      const hint = $('oidcConfigHint');
      if (hint) hint.textContent = 'No se pudo leer /config; podés usar pegado manual de JWT.';
    }
  }

  async function startKeycloakPkceLogin() {
    const cfg = state.oidcConfig;
    if (!cfg || !cfg.keycloakUrl || !cfg.keycloakRealm) {
      setStatus('warn', 'OIDC NO CONFIGURADO', 'Falta configuración de Keycloak en /config. Podés pegar un JWT manual.', false);
      return;
    }
    if (!window.crypto || !window.crypto.subtle) {
      setStatus('error', 'PKCE NO DISPONIBLE', 'Tu navegador requiere HTTPS o localhost para usar Web Crypto (PKCE S256).', false);
      return;
    }

    const verifier = generateRandomPkceString(48);
    const oauthState = generateRandomPkceString(24);
    const challenge = await computePkceChallenge(verifier);
    const redirectUri = `${window.location.origin}${window.location.pathname}`;

    sessionStorage.setItem('m9_pkce_verifier', verifier);
    sessionStorage.setItem('m9_pkce_state', oauthState);
    sessionStorage.setItem('m9_pkce_redirect', redirectUri);

    const authUrl = new URL(
      `${cfg.keycloakUrl.replace(/\/+$/, '')}/realms/${encodeURIComponent(cfg.keycloakRealm)}/protocol/openid-connect/auth`
    );
    authUrl.searchParams.set('client_id', cfg.keycloakFrontClientId || 'm9-front');
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid profile email');
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', oauthState);

    window.location.assign(authUrl.toString());
  }

  async function handleKeycloakCallbackIfPresent() {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('error');
    if (oauthError) {
      const desc = params.get('error_description') || oauthError;
      window.history.replaceState({}, document.title, window.location.pathname);
      setStatus('error', 'ERROR DE LOGIN M1', `Keycloak rechazó el ingreso: ${desc}`, false);
      return false;
    }

    const code = params.get('code');
    const returnedState = params.get('state');
    if (!code || !returnedState) return false;

    const expectedState = sessionStorage.getItem('m9_pkce_state');
    const verifier = sessionStorage.getItem('m9_pkce_verifier');
    const redirectUri = sessionStorage.getItem('m9_pkce_redirect') || `${window.location.origin}${window.location.pathname}`;
    sessionStorage.removeItem('m9_pkce_state');
    sessionStorage.removeItem('m9_pkce_verifier');
    sessionStorage.removeItem('m9_pkce_redirect');
    window.history.replaceState({}, document.title, window.location.pathname);

    if (!verifier || expectedState !== returnedState) {
      setStatus('error', 'SESIÓN INVÁLIDA', 'El parámetro state de Keycloak no coincide. Volvé a iniciar sesión.', false);
      return false;
    }

    const cfg = state.oidcConfig;
    if (!cfg || !cfg.keycloakUrl) {
      setStatus('error', 'SIN CONFIG OIDC', 'No se pudo obtener la URL de Keycloak para canjear el código.', false);
      return false;
    }

    setStatus('loading', 'INICIANDO SESIÓN', 'Intercambiando código PKCE con Keycloak (M1)...', false);
    const tokenEndpoint = `${cfg.keycloakUrl.replace(/\/+$/, '')}/realms/${encodeURIComponent(cfg.keycloakRealm)}/protocol/openid-connect/token`;
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.keycloakFrontClientId || 'm9-front',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    });

    try {
      const res = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: form.toString()
      });
      const data = await res.json();
      if (!res.ok || !data.access_token) {
        setStatus('error', 'ERROR DE TOKEN M1', data.error_description || data.error || `HTTP ${res.status}`, false);
        return false;
      }

      $('jwtToken').value = data.access_token;
      if (data.id_token) {
        sessionStorage.setItem('m9_oidc_id_token', data.id_token);
      }
      updateJwtPreview();
      setStatus('ok', 'SESIÓN INICIADA CON M1', `Conectado como ${$('sessionLabel').textContent}.`, false);
      return true;
    } catch (err) {
      setStatus('error', 'KEYCLOAK NO RESPONDE', `No se pudo contactar a Keycloak: ${err.message || err}`, false);
      return false;
    }
  }

  // ==================== HTTP CLIENT & CONSOLE ====================

  function appendConsoleLog(entry) {
    const container = $('httpConsole');
    if (!container) return;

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

    if (state.logNewestBottom) {
      container.appendChild(wrap);
      container.scrollTop = container.scrollHeight;
    } else {
      container.prepend(wrap);
      container.scrollTop = 0;
    }
  }

  async function apiRequest(method, path, body, options) {
    const opts = options || {};
    const url = getApiBase() + path;
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const token = $('jwtToken').value.trim();
    if (token && !opts.skipAuth) headers['Authorization'] = 'Bearer ' + token;

    const customReqId = $('customRequestId') ? $('customRequestId').value.trim() : '';
    if (customReqId) headers['X-Request-Id'] = customReqId;

    const start = performance.now();
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const durationMs = Math.round(performance.now() - start);
      const contentType = res.headers.get('content-type') || '';
      const parsedBody = contentType.includes('json') ? await res.json() : await res.text();

      const reqId = res.headers.get('x-request-id');
      if (reqId && $('lastRequestId')) $('lastRequestId').textContent = reqId;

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
        headersSummary: 'Error de red / servidor apagado',
        body: String(err.message || err)
      });
      return { ok: false, status: 0, headers: new Headers(), body: { mensaje: String(err.message || err) }, durationMs };
    }
  }

  // ==================== HEALTH ====================

  async function checkHealth(silentBanner) {
    state.lastAction = () => checkHealth(false);
    const chip = $('btnHealthPill');
    $('healthChipText').textContent = 'Verificando...';

    const res = await apiRequest('GET', '/health', undefined, { skipAuth: true });
    if (res.status === 0) {
      chip.className = 'health-chip chip-err';
      $('healthChipText').textContent = 'Sin conexión';
      setPill($('healthHttp'), 'RED ERROR', 'err');
      if (!silentBanner) {
        setStatus('error', 'SIN CONEXIÓN', 'No se pudo conectar al servidor de reservas.', true);
      }
      return;
    }

    const d = res.body || {};
    const dbOk = d.database === 'connected';
    const redisOk = d.redis === 'connected';
    const rabbitOk = d.rabbitmq === 'connected';

    setPill($('healthHttp'), `HTTP ${res.status}`, res.ok ? 'ok' : 'err');
    setPill($('healthDb'), d.database || '-', dbOk ? 'ok' : 'err');
    setPill($('healthRedis'), d.redis || '-', redisOk ? 'ok' : 'warn');
    setPill($('healthRabbit'), d.rabbitmq || '-', rabbitOk ? 'ok' : 'warn');

    if (res.ok && dbOk && redisOk && rabbitOk) {
      chip.className = 'health-chip chip-ok';
      $('healthChipText').textContent = 'Sistema operativo';
    } else if (res.ok) {
      chip.className = 'health-chip chip-warn';
      $('healthChipText').textContent = 'Operativo (parcial)';
    } else {
      chip.className = 'health-chip chip-err';
      $('healthChipText').textContent = 'Degradado';
    }

    if (!silentBanner) {
      setStatus(
        res.ok ? 'ok' : 'error',
        res.ok ? 'SISTEMA OPERATIVO' : `DEGRADADO (${res.status})`,
        `PostgreSQL: ${d.database || '-'} · Redis: ${d.redis || '-'} · RabbitMQ: ${d.rabbitmq || '-'}`,
        !res.ok,
        `${res.durationMs} ms`
      );
    }
  }

  // ==================== CLIENT VIEW LOGIC ====================

  function getActiveClientId() {
    if (state.decodedJwt && state.decodedJwt.sub && !isPrivilegedRole(state.userRoles)) {
      return state.decodedJwt.sub;
    }
    return $('cFilterClienteId').value.trim() || $('listClienteId').value.trim() || '11111111-1111-4111-8111-111111111111';
  }

  function setClientDateOffset(minutes) {
    const d = new Date(Date.now() + minutes * 60 * 1000);
    $('cFechaLocal').value = toDatetimeLocalValue(d);
  }

  function selectVehicle(v) {
    $('cTipoVehiculo').value = v;
    $('vehAuto').classList.toggle('active', v === 'AUTO');
    $('vehAuto').setAttribute('aria-pressed', String(v === 'AUTO'));
    $('vehMoto').classList.toggle('active', v === 'MOTO');
    $('vehMoto').setAttribute('aria-pressed', String(v === 'MOTO'));
  }

  async function handleClientCreate(e) {
    if (e) e.preventDefault();
    state.lastAction = () => handleClientCreate();

    if (!$('jwtToken').value.trim()) {
      setStatus('warn', 'INICIÁ SESIÓN', 'Necesitás cargar tu token JWT antes de confirmar una reserva.', false);
      openModal('modalSession');
      return;
    }

    const clienteId = getActiveClientId();
    const fechaIso = datetimeLocalToIso($('cFechaLocal').value);
    const origenDir = $('cOrigenDir').value.trim();
    const destinoDir = $('cDestinoDir').value.trim();

    const payload = {
      claveIdempotencia: generateUuid(),
      clienteId,
      origen: {
        direccion: origenDir,
        latitud: Number($('cOrigenLat').value),
        longitud: Number($('cOrigenLng').value),
        alias: $('cOrigenDir').dataset.alias || null
      },
      destino: {
        direccion: destinoDir,
        latitud: Number($('cDestinoLat').value),
        longitud: Number($('cDestinoLng').value),
        alias: $('cDestinoDir').dataset.alias || null
      },
      tipoVehiculo: $('cTipoVehiculo').value,
      fechaHora: fechaIso,
      zonaHoraria: $('cZonaHoraria').value
    };

    const btn = $('btnClientSubmit');
    btn.disabled = true;
    btn.textContent = 'Confirmando viaje...';
    setStatus('loading', 'PROCESANDO RESERVA', 'Validando tu cuenta, calculando recorrido y tarifa estimada...', false);

    const res = await apiRequest('POST', '/reservas', payload);
    btn.disabled = false;
    btn.textContent = 'Confirmar reserva';

    if (res.status === 201 || res.status === 200) {
      const r = res.body.reserva || res.body;
      renderSelectedReservation(r);
      setStatus(
        'ok',
        'RESERVA CONFIRMADA',
        `Viaje en ${r.tipoVehiculo === 'MOTO' ? 'Moto' : 'Auto'} para el ${formatHumanDate(r.fechaHora)} · Tarifa estimada: ${formatMoney(r.tarifaEstimada, r.moneda)}.`,
        false,
        `${res.durationMs} ms`
      );
      await loadClientReservations(1, true);
    } else {
      setStatus('error', 'NO SE PUDO RESERVAR', friendlyErrorMessage(res, 'No pudimos confirmar tu viaje.'), true, `HTTP ${res.status}`);
    }
  }

  async function loadClientReservations(page, silentBanner) {
    const targetPage = page || state.clientPage || 1;
    state.clientPage = targetPage;
    state.lastAction = () => loadClientReservations(targetPage, false);

    if (!$('jwtToken').value.trim()) {
      $('clientTripsList').textContent = '';
      $('clientEmptyState').classList.remove('hidden');
      $('clientPager').classList.add('hidden');
      return;
    }

    const clienteId = getActiveClientId();
    if (!silentBanner) {
      setStatus('loading', 'CARGANDO VIAJES', 'Consultando tus reservas...', false);
    }

    const res = await apiRequest('GET', `/reservas?clienteId=${encodeURIComponent(clienteId)}&page=${targetPage}&size=5`);
    if (res.ok && Array.isArray(res.body)) {
      state.clientReservations = res.body;
      state.clientTotalCount = Number(res.headers.get('x-total-count') || res.body.length);
      state.clientTotalPages = Math.max(1, Number(res.headers.get('x-total-pages') || 1));
      renderClientTrips(res.body);
      renderReservationsList(res.body);
      if (!silentBanner) {
        setStatus('ok', 'RESERVAS ACTUALIZADAS', `Mostrando ${res.body.length} de ${state.clientTotalCount} reserva(s).`, false, `${res.durationMs} ms`);
      }
    } else if (!silentBanner) {
      setStatus('error', 'ERROR AL CONSULTAR', friendlyErrorMessage(res, 'No pudimos cargar tus reservas.'), true, `HTTP ${res.status}`);
    }
  }

  function renderClientTrips(list) {
    const container = $('clientTripsList');
    container.textContent = '';

    if (!list || list.length === 0) {
      $('clientEmptyState').classList.remove('hidden');
      $('clientPager').classList.add('hidden');
      return;
    }

    $('clientEmptyState').classList.add('hidden');
    $('clientPager').classList.remove('hidden');
    $('clientPagerInfo').textContent = `Página ${state.clientPage} de ${state.clientTotalPages} · ${state.clientTotalCount} viaje(s)`;
    $('btnClientPrev').disabled = state.clientPage <= 1;
    $('btnClientNext').disabled = state.clientPage >= state.clientTotalPages;

    const isOp = isPrivilegedRole(state.userRoles);

    list.forEach((r) => {
      const card = document.createElement('article');
      card.className = 'trip-card';

      const statusLabels = {
        CONFIRMADA: 'Confirmada',
        ACTIVADA: 'En despacho',
        PENDIENTE: 'Pendiente',
        CANCELADA: 'Cancelada',
        VENCIDA: 'Vencida'
      };

      const canModify = (r.estado === 'CONFIRMADA' || r.estado === 'PENDIENTE') && !r.solicitudDespachoId;
      const canActivate = isOp && r.estado === 'CONFIRMADA';

      card.innerHTML = `
        <div class="trip-top">
          <div class="trip-badges">
            <span class="status-pill st-${r.estado}">${statusLabels[r.estado] || r.estado}</span>
            <span class="pill pill-muted">${r.tipoVehiculo === 'MOTO' ? 'Moto' : 'Auto'}</span>
            ${r.solicitudDespachoId ? '<span class="pill pill-ok">Despacho enviado</span>' : ''}
          </div>
          <div class="trip-price">${formatMoney(r.tarifaEstimada, r.moneda)}</div>
        </div>

        <div class="trip-route">
          <div class="trip-stop"><span class="mini-dot orig"></span><span>${escapeHtml(r.origen && r.origen.direccion)}</span></div>
          <div class="trip-stop"><span class="mini-dot dest"></span><span>${escapeHtml(r.destino && r.destino.direccion)}</span></div>
        </div>

        <div class="trip-meta">
          <span>Fecha: ${escapeHtml(formatHumanDate(r.fechaHora))}</span>
          <span>Zona: ${escapeHtml(r.zonaHoraria || '')}</span>
          <span>ID: <code>${escapeHtml((r.id || '').slice(0, 8))}</code></span>
          ${r.motivoCancelacion ? `<span>Motivo: ${escapeHtml(r.motivoCancelacion)}</span>` : ''}
        </div>

        <div class="trip-actions"></div>
      `;

      const actions = card.querySelector('.trip-actions');

      if (canModify) {
        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'btn btn-ghost btn-xs';
        btnEdit.textContent = 'Reprogramar';
        btnEdit.addEventListener('click', () => openRescheduleModal(r));
        actions.appendChild(btnEdit);

        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'btn btn-danger-outline btn-xs';
        btnCancel.textContent = 'Cancelar';
        btnCancel.addEventListener('click', () => openCancelModal(r));
        actions.appendChild(btnCancel);
      }

      if (canActivate) {
        const btnAct = document.createElement('button');
        btnAct.type = 'button';
        btnAct.className = 'btn btn-primary btn-xs';
        btnAct.textContent = r.solicitudDespachoId ? 'Re-verificar despacho M5' : 'Activar en M5';
        btnAct.addEventListener('click', () => activateFromClientCard(r));
        actions.appendChild(btnAct);
      }

      const btnHist = document.createElement('button');
      btnHist.type = 'button';
      btnHist.className = 'btn btn-ghost btn-xs';
      btnHist.textContent = 'Historial';
      btnHist.addEventListener('click', () => openHistoryModal(r));
      actions.appendChild(btnHist);

      container.appendChild(card);
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function openRescheduleModal(r) {
    $('mPatchId').value = r.id;
    const d = new Date(r.fechaHora);
    const formatted = isNaN(d.getTime()) ? '' : toDatetimeLocalValue(d);
    $('mPatchFechaLocal').value = formatted;
    $('mPatchFechaLocal').dataset.initialValue = formatted;
    $('mPatchVehiculo').value = '';
    $('mPatchZona').value = '';
    openModal('modalReschedule');
  }

  async function handleClientPatch(e) {
    e.preventDefault();
    const id = $('mPatchId').value;
    const payload = {};
    const fechaVal = $('mPatchFechaLocal').value;
    if (fechaVal && fechaVal !== $('mPatchFechaLocal').dataset.initialValue) {
      payload.fechaHora = datetimeLocalToIso(fechaVal);
    }
    if ($('mPatchVehiculo').value) payload.tipoVehiculo = $('mPatchVehiculo').value;
    if ($('mPatchZona').value) payload.zonaHoraria = $('mPatchZona').value;

    if (Object.keys(payload).length === 0) {
      setStatus('warn', 'SIN CAMBIOS', 'Modificá la fecha, el vehículo o la zona horaria antes de guardar.', false);
      closeModal('modalReschedule');
      return;
    }

    closeModal('modalReschedule');
    setStatus('loading', 'REPROGRAMANDO', 'Actualizando tu reserva y recalculando tarifa...', false);

    const res = await apiRequest('PATCH', `/reservas/${encodeURIComponent(id)}`, payload);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus(
        'ok',
        'RESERVA ACTUALIZADA',
        `Cambios guardados. Nueva tarifa estimada: ${formatMoney(res.body.tarifaEstimada, res.body.moneda)}.`,
        false,
        `${res.durationMs} ms`
      );
      await loadClientReservations(state.clientPage, true);
    } else {
      setStatus('error', 'NO SE PUDO MODIFICAR', friendlyErrorMessage(res, 'Error al reprogramar la reserva.'), true, `HTTP ${res.status}`);
    }
  }

  function openCancelModal(r) {
    $('mCancelId').value = r.id;
    $('mCancelMotivo').value = '';
    const diffMin = (new Date(r.fechaHora).getTime() - Date.now()) / 60000;
    $('mCancelWarning').classList.toggle('hidden', diffMin >= 60);
    openModal('modalCancel');
  }

  async function handleClientCancel(e) {
    e.preventDefault();
    const id = $('mCancelId').value;
    const motivo = $('mCancelMotivo').value.trim();
    closeModal('modalCancel');

    setStatus('loading', 'CANCELANDO', 'Procesando la cancelación de tu reserva...', false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/cancelar`, { motivo });
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('warn', 'RESERVA CANCELADA', 'Tu reserva fue cancelada correctamente.', false, `${res.durationMs} ms`);
      await loadClientReservations(state.clientPage, true);
    } else {
      setStatus('error', 'NO SE PUDO CANCELAR', friendlyErrorMessage(res, 'Error al cancelar.'), true, `HTTP ${res.status}`);
    }
  }

  async function activateFromClientCard(r) {
    setStatus('loading', 'ACTIVANDO EN DESPACHO', 'Enviando solicitud al Módulo 5 (Despacho)...', false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(r.id)}/activar`);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus(
        'ok',
        'DESPACHO INICIADO',
        `Solicitud M5 asignada: ${res.body.solicitudDespachoId || '-'}.`,
        false,
        `${res.durationMs} ms`
      );
      await loadClientReservations(state.clientPage, true);
    } else {
      setStatus('error', 'ERROR AL ACTIVAR', friendlyErrorMessage(res, 'No se pudo activar en M5.'), true, `HTTP ${res.status}`);
    }
  }

  async function openHistoryModal(r) {
    $('mHistoryTimeline').innerHTML = '<p class="subtitle">Cargando historial...</p>';
    openModal('modalHistory');
    const res = await apiRequest('GET', `/reservas/${encodeURIComponent(r.id)}/historial`);
    if (res.ok && Array.isArray(res.body)) {
      renderTimelineInto($('mHistoryTimeline'), res.body);
    } else {
      $('mHistoryTimeline').innerHTML = `<p class="subtitle">${escapeHtml(friendlyErrorMessage(res, 'No se pudo cargar el historial.'))}</p>`;
    }
  }

  function renderTimelineInto(container, events) {
    container.textContent = '';
    if (!events || events.length === 0) {
      container.innerHTML = '<p class="subtitle">No hay eventos registrados todavía.</p>';
      return;
    }

    const labels = {
      RESERVA_CREADA: 'Reserva creada',
      RESERVA_CONFIRMADA: 'Reserva confirmada',
      RESERVA_MODIFICADA: 'Reserva modificada',
      RESERVA_RECORDATORIO: 'Recordatorio enviado',
      RESERVA_ACTIVADA: 'Activada en despacho (M5)',
      RESERVA_CANCELADA: 'Reserva cancelada',
      RESERVA_VENCIDA: 'Reserva vencida'
    };

    events.forEach((ev) => {
      const item = document.createElement('div');
      item.className = 'timeline-item';
      const estado = `${ev.estadoAnterior || 'INICIO'} → ${ev.estadoNuevo || '-'}`;
      const actor = ev.rolActor ? `${ev.rolActor}` : ev.actor || 'SISTEMA';
      const detailObj = ev.valorNuevo || ev.detalles;

      item.innerHTML = `
        <div class="timeline-head">
          <span>${labels[ev.tipoEvento] || escapeHtml(ev.tipoEvento)}</span>
          <span class="timeline-time">${escapeHtml(formatHumanDate(ev.fechaHora || ev.creadoEn))}</span>
        </div>
        <div class="timeline-meta">Estado: <strong>${escapeHtml(estado)}</strong> · Actor: ${escapeHtml(actor)}</div>
        ${detailObj ? `<div class="timeline-detail">${escapeHtml(JSON.stringify(detailObj, null, 2))}</div>` : ''}
      `;
      container.appendChild(item);
    });
  }

  // ==================== QA / TECH VIEW LOGIC ====================

  function setOffsetFecha(minutesOffset) {
    const target = new Date(Date.now() + minutesOffset * 60 * 1000);
    $('createFechaHora').value = target.toISOString();
  }

  function renderSelectedReservation(r) {
    state.selectedReservation = r;
    const box = $('selectedSummary');
    if (!box) return;

    if (!r) {
      $('selectedIdBadge').textContent = 'Ninguna seleccionada';
      box.textContent = 'Seleccioná una reserva de la lista o ingresá un UUID arriba para operar.';
      return;
    }

    $('selectedIdBadge').textContent = r.id;
    $('lookupId').value = r.id;
    if (r.solicitudDespachoId) $('webhookSolicitudId').value = r.solicitudDespachoId;

    box.textContent = [
      `Estado: ${r.estado} | Vehículo: ${r.tipoVehiculo} | Tarifa: ${r.tarifaEstimada ?? '-'} ${r.moneda || 'ARS'}`,
      `Cliente: ${r.clienteId} | Fecha: ${r.fechaHora} (${r.zonaHoraria})`,
      `Origen: ${r.origen ? r.origen.direccion : '-'} -> Destino: ${r.destino ? r.destino.direccion : '-'}`,
      `Despacho M5: ${r.solicitudDespachoId || 'sin enviar'} | Motivo cancel.: ${r.motivoCancelacion || '-'}`
    ].join('\n');
  }

  function renderReservationsList(list) {
    const container = $('reservationsList');
    if (!container) return;
    container.textContent = '';

    if (!Array.isArray(list) || list.length === 0) {
      container.innerHTML = '<p class="subtitle">Sin reservas para mostrar.</p>';
      return;
    }

    list.forEach((r) => {
      const item = document.createElement('div');
      item.className = 'mini-item' + (state.selectedReservation && state.selectedReservation.id === r.id ? ' selected' : '');
      item.innerHTML = `
        <div><strong>${escapeHtml(r.estado)}</strong> · ${escapeHtml(r.tipoVehiculo)} · <code>${escapeHtml(r.id.slice(0, 8))}</code></div>
        <div>${formatMoney(r.tarifaEstimada, r.moneda)}</div>
      `;
      item.addEventListener('click', () => {
        renderSelectedReservation(r);
        renderReservationsList(list);
      });
      container.appendChild(item);
    });
  }

  function requireSelectedId() {
    const id = (state.selectedReservation && state.selectedReservation.id) || $('lookupId').value.trim();
    if (!id) {
      setStatus('warn', 'FALTA SELECCIÓN', 'Seleccioná una reserva de la lista o pegá un UUID primero.', false);
      return null;
    }
    return id;
  }

  async function handleTechCreate(e) {
    if (e) e.preventDefault();
    state.lastAction = () => handleTechCreate();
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
      setStatus('ok', 'CONFIRMADA (201)', `Reserva ${r.id} creada · Location: ${res.headers.get('location') || '-'}`, false, `${res.durationMs} ms`);
    } else if (res.status === 200) {
      const r = res.body.reserva || res.body;
      renderSelectedReservation(r);
      setStatus('warn', 'IDEMPOTENTE (200)', `Clave repetida: se devolvió reserva existente ${r.id}.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, friendlyErrorMessage(res, 'Error al crear reserva.'), true);
    }
  }

  async function handleTechList() {
    state.lastAction = handleTechList;
    const clienteId = encodeURIComponent($('listClienteId').value.trim());
    const page = $('listPage').value;
    const size = $('listSize').value;
    setStatus('loading', 'LISTANDO...', 'Consultando reservas paginadas...', false);

    const res = await apiRequest('GET', `/reservas?clienteId=${clienteId}&page=${page}&size=${size}`);
    if (res.ok) {
      renderReservationsList(res.body);
      const total = res.headers.get('x-total-count') || String(res.body.length);
      const curPage = res.headers.get('x-page') || page;
      const totalPages = res.headers.get('x-total-pages') || '1';
      state.techTotalPages = Number(totalPages) || 1;
      setPill($('paginationInfo'), `pág ${curPage}/${totalPages} · total ${total}`, 'ok');
      setStatus('ok', 'LISTADO OK', `Mostrando ${res.body.length} de ${total} reservas.`, false, `${res.durationMs} ms`);
    } else {
      setPill($('paginationInfo'), `HTTP ${res.status}`, 'err');
      setStatus('error', `ERROR (${res.status})`, friendlyErrorMessage(res, 'No se pudo listar.'), true);
    }
  }

  async function handleGetById() {
    state.lastAction = handleGetById;
    const id = $('lookupId').value.trim();
    if (!id) {
      setStatus('warn', 'FALTA ID', 'Ingresá un UUID en el campo de consulta.', false);
      return;
    }
    setStatus('loading', 'BUSCANDO...', `GET /reservas/${id}...`, false);
    const res = await apiRequest('GET', `/reservas/${encodeURIComponent(id)}`);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('ok', 'ENCONTRADA (200)', `Reserva ${res.body.id} obtenida.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `ERROR (${res.status})`, friendlyErrorMessage(res, 'No encontrada.'), true);
    }
  }

  async function handleTechPatch(emptyTest) {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = () => handleTechPatch(emptyTest);

    const payload = {};
    if (!emptyTest) {
      if ($('patchTipoVehiculo').value) payload.tipoVehiculo = $('patchTipoVehiculo').value;
      if ($('patchZonaHoraria').value.trim()) payload.zonaHoraria = $('patchZonaHoraria').value.trim();
      if ($('patchFechaHora').value.trim()) payload.fechaHora = $('patchFechaHora').value.trim();
    }

    setStatus('loading', 'MODIFICANDO...', `PATCH /reservas/${id}...`, false);
    const res = await apiRequest('PATCH', `/reservas/${encodeURIComponent(id)}`, payload);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('ok', 'MODIFICADA (200)', `Reserva ${id} actualizada.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, friendlyErrorMessage(res, 'Error al modificar.'), true);
    }
  }

  async function handleTechCancel() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleTechCancel;
    const motivo = $('cancelMotivo').value;
    setStatus('loading', 'CANCELANDO...', `POST /reservas/${id}/cancelar...`, false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/cancelar`, { motivo });
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('warn', 'CANCELADA (200)', `Reserva ${id} cancelada.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, friendlyErrorMessage(res, 'Error al cancelar.'), true);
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
    setStatus('ok', 'CONCURRENCIA', `Resultado paralelo: HTTP ${r1.status} y HTTP ${r2.status} (esperado: 200 y 409).`, false);
  }

  async function handleTechActivate() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleTechActivate;
    setStatus('loading', 'ACTIVANDO...', `POST /reservas/${id}/activar hacia M5...`, false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/activar`);
    if (res.ok) {
      renderSelectedReservation(res.body);
      setStatus('ok', 'DESPACHADA (200)', `Solicitud M5: ${res.body.solicitudDespachoId || '-'}.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `RECHAZADA (${res.status})`, friendlyErrorMessage(res, 'Error al activar.'), true);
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
    setStatus('ok', 'CONCURRENCIA', `Activación paralela: HTTP ${r1.status} y HTTP ${r2.status} (mismo solicitudDespachoId o 409 en vuelo).`, false);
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
    setStatus('loading', 'WEBHOOK M5...', `POST /reservas/${id}/despacho...`, false);
    const res = await apiRequest('POST', `/reservas/${encodeURIComponent(id)}/despacho`, payload);
    if (res.ok) {
      setStatus('ok', `WEBHOOK (${res.status})`, `${res.body.mensaje} Estado: ${res.body.estadoActual}.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `RECHAZADO (${res.status})`, friendlyErrorMessage(res, 'Error en webhook.'), true);
    }
  }

  async function handleTechHistory() {
    const id = requireSelectedId();
    if (!id) return;
    state.lastAction = handleTechHistory;
    setStatus('loading', 'HISTORIAL...', `GET /reservas/${id}/historial...`, false);
    const res = await apiRequest('GET', `/reservas/${encodeURIComponent(id)}/historial`);
    if (res.ok) {
      renderTimelineInto($('historyList'), res.body);
      setStatus('ok', 'HISTORIAL (200)', `${res.body.length} evento(s) recuperados.`, false, `${res.durationMs} ms`);
    } else {
      setStatus('error', `ERROR (${res.status})`, friendlyErrorMessage(res, 'Error al consultar historial.'), true);
    }
  }

  // ==================== INIT ====================

  async function init() {
    $('apiBaseUrl').value = window.location.protocol.startsWith('http') ? window.location.origin : 'http://localhost:8089';
    $('createIdempKey').value = generateUuid();
    setOffsetFecha(120);
    setClientDateOffset(120);

    const savedMode = localStorage.getItem('m9_ui_mode') || 'client';
    switchMode(savedMode);

    const savedToken = localStorage.getItem('m9_ui_token');
    if (savedToken) $('jwtToken').value = savedToken;
    updateJwtPreview();
    updateCurlPreview();

    await loadPublicOidcConfig();
    await handleKeycloakCallbackIfPresent();

    // Navbar
    $('btnModeClient').addEventListener('click', () => {
      switchMode('client');
      if ($('jwtToken').value.trim()) loadClientReservations(state.clientPage, true);
    });
    $('btnModeTech').addEventListener('click', () => switchMode('tech'));
    $('btnHealthPill').addEventListener('click', () => checkHealth(false));
    $('btnHealth').addEventListener('click', () => checkHealth(false));
    $('btnOpenSession').addEventListener('click', () => openModal('modalSession'));
    $('btnRetryLast').addEventListener('click', () => {
      if (typeof state.lastAction === 'function') state.lastAction();
    });

    // Modals close
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) bg.classList.add('hidden');
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      }
    });

    // Session modal
    $('btnKeycloakLogin').addEventListener('click', startKeycloakPkceLogin);
    $('jwtToken').addEventListener('input', updateJwtPreview);
    $('btnApplyToken').addEventListener('click', () => {
      updateJwtPreview();
      closeModal('modalSession');
      if ($('jwtToken').value.trim()) {
        setStatus('ok', 'SESIÓN CONECTADA', `Token cargado (${$('sessionLabel').textContent}).`, false);
        loadClientReservations(1, true);
      }
    });
    $('btnPasteToken').addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          $('jwtToken').value = text.trim();
          updateJwtPreview();
        }
      } catch {
        setStatus('warn', 'PORTAPAPELES', 'Pegá manualmente el token con Ctrl+V.', false);
      }
    });
    $('btnClearToken').addEventListener('click', () => {
      const idToken = sessionStorage.getItem('m9_oidc_id_token');
      sessionStorage.removeItem('m9_oidc_id_token');
      $('jwtToken').value = '';
      updateJwtPreview();
      closeModal('modalSession');
      $('clientTripsList').textContent = '';
      $('clientEmptyState').classList.remove('hidden');
      $('clientPager').classList.add('hidden');

      if (idToken && state.oidcConfig && state.oidcConfig.keycloakUrl) {
        const logoutUrl = new URL(
          `${state.oidcConfig.keycloakUrl.replace(/\/+$/, '')}/realms/${encodeURIComponent(state.oidcConfig.keycloakRealm)}/protocol/openid-connect/logout`
        );
        logoutUrl.searchParams.set('id_token_hint', idToken);
        logoutUrl.searchParams.set('post_logout_redirect_uri', `${window.location.origin}${window.location.pathname}`);
        window.location.assign(logoutUrl.toString());
        return;
      }

      setStatus('warn', 'SESIÓN CERRADA', 'Se eliminó el token JWT. Las operaciones protegidas devolverán 401.', false);
    });

    $('jwksMockUrl').addEventListener('input', () => {
      $('jwksMockUrl').dataset.edited = 'true';
      updateCurlPreview();
    });
    $('mockSub').addEventListener('input', updateCurlPreview);
    $('mockRolePreset').addEventListener('change', updateCurlPreview);
    $('btnCopyCurlToken').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('curlTokenPreview').textContent);
        setStatus('ok', 'COPIADO', 'Comando curl copiado. Ejecutalo en tu terminal para generar el JWT.', false);
      } catch {
        setStatus('warn', 'COPIAR', 'Copiá manualmente el comando curl mostrado.', false);
      }
    });

    // Client View events
    document.querySelectorAll('.chip-row[data-target] .place-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const target = chip.parentElement.getAttribute('data-target');
        if (target === 'origin') {
          $('cOrigenDir').value = chip.dataset.dir;
          $('cOrigenDir').dataset.alias = chip.dataset.alias || '';
          $('cOrigenLat').value = chip.dataset.lat;
          $('cOrigenLng').value = chip.dataset.lng;
        } else {
          $('cDestinoDir').value = chip.dataset.dir;
          $('cDestinoDir').dataset.alias = chip.dataset.alias || '';
          $('cDestinoLat').value = chip.dataset.lat;
          $('cDestinoLng').value = chip.dataset.lng;
        }
      });
    });

    $('vehAuto').addEventListener('click', () => selectVehicle('AUTO'));
    $('vehMoto').addEventListener('click', () => selectVehicle('MOTO'));

    document.querySelectorAll('[data-client-offset]').forEach((btn) => {
      btn.addEventListener('click', () => setClientDateOffset(Number(btn.getAttribute('data-client-offset'))));
    });

    $('formClientCreate').addEventListener('submit', handleClientCreate);
    $('btnClientRefresh').addEventListener('click', () => loadClientReservations(state.clientPage, false));
    $('btnClientFilterGo').addEventListener('click', () => loadClientReservations(1, false));
    $('btnClientPrev').addEventListener('click', () => loadClientReservations(Math.max(1, state.clientPage - 1), false));
    $('btnClientNext').addEventListener('click', () => loadClientReservations(Math.min(state.clientTotalPages, state.clientPage + 1), false));

    $('formClientPatch').addEventListener('submit', handleClientPatch);
    $('formClientCancel').addEventListener('submit', handleClientCancel);
    document.querySelectorAll('.reason-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('mCancelMotivo').value = chip.getAttribute('data-reason') || '';
      });
    });

    // QA / Tech View events
    $('btnNewIdemp').addEventListener('click', () => { $('createIdempKey').value = generateUuid(); });
    $('btnReuseIdemp').addEventListener('click', () => {
      if (state.lastIdempKey) {
        $('createIdempKey').value = state.lastIdempKey;
        setStatus('warn', 'CLAVE REUSADA', 'Se cargó la última claveIdempotencia (mismos datos → 200, distintos → 409).', false);
      }
    });

    document.querySelectorAll('[data-offset-min]').forEach((btn) => {
      btn.addEventListener('click', () => setOffsetFecha(Number(btn.getAttribute('data-offset-min'))));
    });

    $('btnPresetOutOfBounds').addEventListener('click', () => {
      $('origenLat').value = '15.0';
      $('origenLng').value = '-58.98';
      setStatus('warn', 'PRESET 422', 'Coordenadas fuera de cobertura cargadas (lat > 0).', false);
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

    $('formCreate').addEventListener('submit', handleTechCreate);
    $('btnList').addEventListener('click', handleTechList);
    $('btnPrevPage').addEventListener('click', () => {
      $('listPage').value = String(Math.max(1, Number($('listPage').value) - 1));
      handleTechList();
    });
    $('btnNextPage').addEventListener('click', () => {
      $('listPage').value = String(Math.min(state.techTotalPages, Number($('listPage').value) + 1));
      handleTechList();
    });
    $('btnGetById').addEventListener('click', handleGetById);

    $('btnPatch').addEventListener('click', () => handleTechPatch(false));
    $('btnPatchEmpty').addEventListener('click', () => handleTechPatch(true));
    $('btnCancel').addEventListener('click', handleTechCancel);
    $('btnCancelParallel').addEventListener('click', handleCancelParallel);
    $('btnActivate').addEventListener('click', handleTechActivate);
    $('btnActivateParallel').addEventListener('click', handleActivateParallel);
    $('btnWebhook').addEventListener('click', handleWebhook);
    $('btnHistory').addEventListener('click', handleTechHistory);

    $('btnClearLog').addEventListener('click', () => { $('httpConsole').textContent = ''; });
    $('btnToggleLogOrder').addEventListener('click', () => {
      state.logNewestBottom = !state.logNewestBottom;
      $('btnToggleLogOrder').textContent = state.logNewestBottom ? 'Nuevos abajo' : 'Nuevos arriba';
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

    checkHealth(true);
    if ($('jwtToken').value.trim()) {
      loadClientReservations(1, true);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
