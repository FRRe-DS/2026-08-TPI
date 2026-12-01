import request from 'supertest';
import { createApp } from '../../src/app';

describe('Health and Documentation Endpoints', () => {
  const app = createApp();

  it('GET /health debe responder con código 200 o 503 con encabezado X-Request-Id', async () => {
    const res = await request(app).get('/health');
    expect([200, 503]).toContain(res.status);
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.body.redis).toBeDefined();
    expect(res.body.rabbitmq).toBeDefined();
  });

  it('GET /docs debe responder con Swagger UI (200 o redirección 301)', async () => {
    const res = await request(app).get('/docs/');
    expect([200, 301]).toContain(res.status);
  });

  it('GET /openapi.yaml debe retornar el contrato OpenAPI', async () => {
    const res = await request(app).get('/openapi.yaml');
    expect(res.status).toBe(200);
    expect(res.text).toContain('openapi: 3.0.3');
  });

  it('GET / debe servir el frontend responsivo de pruebas (200 text/html)', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('M9 Reservas');
  });

  it('GET /config debe retornar configuración pública OIDC sin exponer secretos', async () => {
    const res = await request(app).get('/config');
    expect(res.status).toBe(200);
    expect(res.body.keycloakRealm).toBeDefined();
    expect(res.body.keycloakFrontClientId).toBeDefined();
    expect(res.body.keycloakUrl).toBeDefined();
    expect(res.body.clientSecret).toBeUndefined();
    expect(res.body.keycloakClientSecret).toBeUndefined();
  });

  it('Ruta inexistente debe retornar formato de error 404', async () => {
    const res = await request(app).get('/ruta-inexistente-xyz');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.codigo).toBe('NO_ENCONTRADA');
    expect(res.body.mensaje).toBe('Recurso no encontrado');
  });
});
