const http = require('node:http');
const { createPublicKey, randomUUID, verify } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const solicitudes = new Map();
const eventos = new Map();
const vehiculos = new Set(['AUTO', 'MOTO']);
const tiposEvento = new Set([
  'RESERVA_CREADA', 'RESERVA_CONFIRMADA', 'RESERVA_MODIFICADA', 'RESERVA_RECORDATORIO',
  'RESERVA_CANCELADA', 'RESERVA_ACTIVADA', 'RESERVA_VENCIDA'
]);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
let clave;

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function problema(res, status, title) {
  json(res, status, { type: 'about:blank', title, status }, { 'Content-Type': 'application/problem+json' });
}

async function autenticarServicio(req) {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return 401;
  const parts = token.split('.');
  if (parts.length !== 3) return 401;
  const [header, payload, signature] = parts;
  let jwtHeader;
  let claims;
  try {
    jwtHeader = JSON.parse(Buffer.from(header, 'base64url'));
    claims = JSON.parse(Buffer.from(payload, 'base64url'));
  } catch {
    return 401;
  }
  if (jwtHeader?.alg !== 'RS256' || typeof jwtHeader.kid !== 'string' ||
      !claims || claims.iss !== process.env.JWT_ISSUER ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) return 401;
  if (clave?.kid !== jwtHeader.kid) {
    const response = await fetch(process.env.JWKS_URL, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return 503;
    const jwk = (await response.json()).keys.find((key) => key.kid === jwtHeader.kid);
    if (!jwk) return 401;
    clave = { kid: jwk.kid, key: createPublicKey({ key: jwk, format: 'jwk' }) };
  }
  if (!verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), clave.key, Buffer.from(signature, 'base64url'))) return 401;
  return Array.isArray(claims.roles) && claims.roles.includes('SERVICIO') ? 200 : 403;
}

function coordenadasValidas(datos) {
  return ['origen', 'destino'].every((extremo) =>
    [['latitud', 90], ['longitud', 180]].every(([eje, limite]) => {
      const valor = datos[`${extremo}_${eje}`];
      return Number.isFinite(valor) && Math.abs(valor) <= limite;
    })
  );
}

function estimarRuta(url, res) {
  const datos = {};
  for (const campo of ['origen_latitud', 'origen_longitud', 'destino_latitud', 'destino_longitud']) {
    const valor = url.searchParams.get(campo);
    datos[campo] = valor?.trim() ? Number(valor) : NaN;
  }
  const vehiculo = url.searchParams.get('tipo_vehiculo');
  if (!coordenadasValidas(datos) || (vehiculo !== null && !vehiculos.has(vehiculo))) {
    return problema(res, 400, 'Coordenadas o tipo de vehículo inválidos');
  }
  json(res, 200, {
    distancia_estimada_km: 4.5, eta_minutos: 12,
    calculado_en: new Date().toISOString(), fuente: 'estimacion_local'
  });
}

function activarSolicitud(datos, res) {
  const { tarifa_estimada: tarifa, ...trayecto } = datos;
  const campos = ['reserva_id', 'cliente_id', 'origen_latitud', 'origen_longitud',
    'destino_latitud', 'destino_longitud', 'tipo_vehiculo'];
  if (Object.keys(trayecto).some((campo) => !campos.includes(campo)) ||
      !uuid.test(trayecto.reserva_id) || !uuid.test(trayecto.cliente_id) ||
      !coordenadasValidas(trayecto) || !vehiculos.has(trayecto.tipo_vehiculo) ||
      (tarifa !== undefined && (!tarifa || !/^[A-Z]{3}$/.test(tarifa.moneda) ||
        !Number.isFinite(tarifa.total_estimado) || tarifa.total_estimado < 0))) {
    return problema(res, 400, 'Solicitud desde reserva inválida');
  }
  const anterior = solicitudes.get(trayecto.reserva_id);
  if (anterior) {
    return isDeepStrictEqual(anterior.trayecto, trayecto)
      ? json(res, 200, anterior.respuesta)
      : problema(res, 409, 'La reserva ya tiene una solicitud con otros datos');
  }
  const respuesta = { reserva_id: trayecto.reserva_id, solicitud_id: randomUUID(), estado: 'pendiente' };
  solicitudes.set(trayecto.reserva_id, { trayecto, respuesta });
  json(res, 201, respuesta, { Location: `/solicitudes/${respuesta.solicitud_id}` });
}

function recibirEvento(datos, res) {
  if (!uuid.test(datos.eventoId) || !uuid.test(datos.reservaId) || datos.origen !== 'M9' ||
      !tiposEvento.has(datos.tipo) || !Number.isFinite(Date.parse(datos.ocurridoEn)) ||
      !Array.isArray(datos.destinatarios) || datos.destinatarios.length < 1 || datos.destinatarios.length > 5 ||
      !datos.destinatarios.every((d) => d && uuid.test(d.usuarioId) && ['CLIENTE', 'CONDUCTOR'].includes(d.rol))) {
    return problema(res, 400, 'Evento de reserva inválido');
  }
  const anterior = eventos.get(datos.eventoId);
  if (anterior) {
    return isDeepStrictEqual(anterior.datos, datos)
      ? json(res, 202, anterior.respuesta)
      : problema(res, 422, 'El evento ya existe con otro contenido');
  }
  const respuesta = { eventoId: datos.eventoId, recibidoEn: new Date().toISOString() };
  eventos.set(datos.eventoId, { datos, respuesta });
  json(res, 202, respuesta);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const requestId = req.headers['x-request-id'] || randomUUID();
  res.setHeader('X-Request-Id', requestId);
  const endpoint = `${req.method} ${url.pathname}`;
  if (endpoint === 'GET /health') return json(res, 200, { status: 'ok' });

  const handler = {
    'GET /api/v1/rutas/estimacion': estimarRuta,
    'POST /solicitudes/desde-reserva': activarSolicitud,
    'POST /api/v1/eventos': recibirEvento
  }[endpoint];
  if (!handler) return problema(res, 404, 'Operación no implementada por el mock');
  res.on('finish', () => console.log(JSON.stringify({ endpoint, requestId, status: res.statusCode })));

  try {
    const auth = await autenticarServicio(req);
    if (auth !== 200) return problema(res, auth, 'Se requiere un token de servicio válido');
    if (req.method === 'GET') return handler(url, res);

    let body = '';
    for await (const chunk of req) body += chunk.toString('utf8');
    let datos;
    try {
      datos = JSON.parse(body);
    } catch {
      return problema(res, 400, 'JSON inválido');
    }
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return problema(res, 400, 'Se esperaba un objeto JSON');
    handler(datos, res);
  } catch (error) {
    console.error(error.message);
    problema(res, 503, 'El mock no pudo procesar la solicitud');
  }
});

server.listen(Number(process.env.PORT || 8090));
