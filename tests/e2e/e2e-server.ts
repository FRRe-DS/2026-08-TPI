import http from 'node:http';
import crypto from 'node:crypto';

const JWKS_PORT = 18080;
const API_PORT = 18089;
const ISSUER = `http://127.0.0.1:${JWKS_PORT}/realms/ds-2026-realm`;
const AUDIENCE = 'grupo-08';
const KID = 'e2e-mock-kid';

// Configurar entorno antes de importar src/app y src/config/env
process.env.NODE_ENV = 'test';
process.env.PORT = String(API_PORT);
process.env.USE_EXTERNAL_MOCKS = 'true';
process.env.KEYCLOAK_URL = `http://127.0.0.1:${JWKS_PORT}`;
process.env.KEYCLOAK_PUBLIC_URL = `http://127.0.0.1:${JWKS_PORT}`;
process.env.KEYCLOAK_REALM = 'ds-2026-realm';
process.env.KEYCLOAK_CLIENT_ID = AUDIENCE;
process.env.KEYCLOAK_FRONT_CLIENT_ID = 'm9-front';
process.env.KEYCLOAK_CLIENT_SECRET = 'e2e-secret';
process.env.KEYCLOAK_ISSUER = ISSUER;
process.env.KEYCLOAK_JWKS_URI = `${ISSUER}/protocol/openid-connect/certs`;
process.env.KEYCLOAK_TOKEN_URI = `${ISSUER}/protocol/openid-connect/token`;
process.env.OTEL_ENABLED = 'false';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048
});

const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
publicJwk.kid = KID;
publicJwk.use = 'sig';
publicJwk.alg = 'RS256';

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signJwt(sub: string, roles: string[]): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID }));
  const payload = base64Url(
    JSON.stringify({
      iss: ISSUER,
      aud: AUDIENCE,
      sub,
      roles,
      realm_access: { roles },
      iat: now,
      exp: now + 3600
    })
  );
  const data = `${header}.${payload}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(data), privateKey);
  return `${data}.${base64Url(signature)}`;
}

async function start(): Promise<void> {
  const jwksServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${JWKS_PORT}`);
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (url.pathname.endsWith('/certs')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }

    if (url.pathname.endsWith('/token') && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: signJwt('service-account-grupo-08', ['SERVICIO', 'reservas-be']),
          expires_in: 3600,
          token_type: 'Bearer'
        })
      );
      return;
    }

    if (url.pathname === '/token') {
      const sub = url.searchParams.get('sub') || '11111111-1111-4111-8111-111111111111';
      const rolesParam = url.searchParams.get('roles') || 'CLIENTE';
      const roles = rolesParam
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: signJwt(sub, roles), iss: ISSUER, sub, roles }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    jwksServer.listen(JWKS_PORT, '127.0.0.1', () => resolve());
  });

  const { default: app } = await import('../../src/app');
  const apiServer = app.listen(API_PORT, '127.0.0.1', () => {
    console.log(`[E2E Server] M9 escuchando en http://127.0.0.1:${API_PORT} (JWKS :${JWKS_PORT})`);
  });

  const shutdown = (): void => {
    apiServer.close();
    jwksServer.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('[E2E Server] Error fatal al iniciar:', err);
  process.exit(1);
});
