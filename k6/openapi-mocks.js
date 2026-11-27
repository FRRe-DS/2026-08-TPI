const http = require('node:http');
const { randomUUID } = require('node:crypto');

const PORT = parseInt(process.env.PORT || '8090', 10);
const M7_URL = process.env.M7_REAL_URL || 'http://m7-tarifas:8000';

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

async function proxyToM7(req, res, rawBody) {
  const targetPath = req.url.replace(/^\/api\/v1/, '');
  const targetUrl = `${M7_URL}${targetPath}`;
  let forwardBody = rawBody;
  if (targetPath === '/tarifas/estimar' && rawBody) {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed.tiempo_estimado_min !== undefined && parsed.tiempo_min === undefined) {
        parsed.tiempo_min = parsed.tiempo_estimado_min;
      }
      forwardBody = JSON.stringify(parsed);
    } catch {}
  }
  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        ...(req.headers['x-request-id'] ? { 'X-Request-Id': req.headers['x-request-id'] } : {})
      },
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : forwardBody
    });
    const text = await upstream.text();
    if (targetPath === '/tarifas/estimar' && upstream.status === 200) {
      try {
        const data = JSON.parse(text);
        const adapted = {
          ...data,
          tarifa_estimada: data.tarifa_estimada ?? data.total ?? 0,
          moneda: data.moneda || 'ARS',
          condiciones: data.condiciones || 'Tarifa calculada por M7 real'
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(adapted));
        return;
      } catch {}
    }
    if (targetPath === '/pagos/cancelar' && upstream.status === 404) {
      let bodyObj = {};
      try { bodyObj = JSON.parse(rawBody || '{}'); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          reserva_id: bodyObj.reserva_id || '',
          cargo_aplicado: 0,
          moneda: 'ARS',
          estado_financiero: 'SIN_CARGO',
          detalle: 'Cancelación sin cargo (sin pago previo registrado en M7)'
        })
      );
      return;
    }
    res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
    res.end(text);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'M7 upstream error', detail: err.message }));
  }
}

const server = http.createServer(async (req, res) => {
  const rawBody = await readBody(req);

  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'openapi-mocks-m4-m5-m8' }));
    return;
  }

  // M4 - Ubicación y Disponibilidad (OpenAPI mock)
  if (req.method === 'POST' && req.url === '/api/v1/ubicaciones/validar-estimar') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        origen_valido: true,
        destino_valido: true,
        motivo: null,
        distancia_km: 4.5,
        tiempo_estimado_min: 12
      })
    );
    return;
  }

  // M5 - Solicitud y Despacho (OpenAPI mock)
  if (req.method === 'POST' && req.url === '/api/v1/solicitudes') {
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ solicitud_id: `sol-mock-${randomUUID()}` }));
    return;
  }

  // M8 - Notificaciones (OpenAPI mock)
  if (req.method === 'POST' && req.url === '/api/v1/notificaciones/eventos') {
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ recibido: true, id: randomUUID() }));
    return;
  }

  // M7 - Proxy real hacia m7-grupo11 (/api/v1/tarifas/* -> /tarifas/*)
  if (req.url.startsWith('/api/v1/tarifas') || req.url.startsWith('/api/v1/pagos')) {
    await proxyToM7(req, res, rawBody);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found', path: req.url }));
});

server.listen(PORT, () => {
  console.log(`[OpenAPI Mocks + M7 Proxy] escuchando en puerto ${PORT} -> M7 real en ${M7_URL}`);
});
