import { test, expect } from '@playwright/test';

const JWKS_URL = process.env.E2E_JWKS_URL || 'http://127.0.0.1:18080';
const CLIENT_SUB = '11111111-1111-4111-8111-111111111111';
const OPERATOR_SUB = '99999999-9999-4999-8999-999999999999';

async function fetchMockToken(request: any, sub: string, roles: string): Promise<string> {
  const res = await request.get(`${JWKS_URL}/token?sub=${encodeURIComponent(sub)}&roles=${encodeURIComponent(roles)}`);
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  return body.token;
}

async function connectSession(page: any, token: string): Promise<void> {
  await page.getByRole('button', { name: /Conectar sesión|CLIENTE|OPERADOR|Sesión/i }).click();
  await expect(page.locator('#btnKeycloakLogin')).toBeVisible();
  await page.locator('#jwtToken').fill(token);
  await page.locator('#btnApplyToken').click();
}

test.describe('M9 Reservas — Pruebas End-to-End (RNF-07 / RNF-15)', () => {
  test('E2E-1: Carga inicial, verificación de config OIDC PKCE e inicio de sesión como CLIENTE', async ({ page, request }) => {
    const clientToken = await fetchMockToken(request, CLIENT_SUB, 'CLIENTE');

    await page.goto('/');
    await expect(page).toHaveTitle(/M9 Reservas/);
    await expect(page.locator('#btnModeClient')).toHaveClass(/active/);

    await page.locator('#btnOpenSession').click();
    await expect(page.locator('#btnKeycloakLogin')).toBeVisible();
    await expect(page.locator('#oidcConfigHint')).toContainText('ds-2026-realm');

    await page.locator('#jwtToken').fill(clientToken);
    await page.locator('#btnApplyToken').click();

    await expect(page.locator('#statusBadge')).toContainText('SESIÓN CONECTADA');
    await expect(page.locator('#sessionLabel')).toContainText('CLIENTE');
  });

  test('E2E-2: Crear reserva desde Vista Cliente seleccionando destino y vehículo Moto', async ({ page, request }) => {
    const clientToken = await fetchMockToken(request, CLIENT_SUB, 'CLIENTE');
    await page.goto('/');
    await connectSession(page, clientToken);

    await page.getByRole('button', { name: 'Aeropuerto' }).click();
    await expect(page.locator('#cDestinoDir')).toHaveValue(/Aeropuerto/i);

    await page.locator('#vehMoto').click();
    await expect(page.locator('#cTipoVehiculo')).toHaveValue('MOTO');

    await page.getByRole('button', { name: /En 2 horas/i }).click();
    await page.locator('#btnClientSubmit').click();

    await expect(page.locator('#statusBadge')).toContainText('RESERVA CONFIRMADA');
    await expect(page.locator('#clientTripsList .trip-card').first()).toBeVisible();
    await expect(page.locator('#clientTripsList .trip-card').first()).toContainText('Confirmada');
    await expect(page.locator('#clientTripsList .trip-card').first()).toContainText('Moto');
  });

  test('E2E-3: Manejo de error de negocio (422) y recuperación (RNF-15) desde Consola QA', async ({ page, request }) => {
    const clientToken = await fetchMockToken(request, CLIENT_SUB, 'CLIENTE');
    await page.goto('/');
    await connectSession(page, clientToken);

    await page.locator('#btnModeTech').click();
    await expect(page.locator('#viewTech')).toBeVisible();

    // Anticipación insuficiente (+15 min < 30 min) -> debe fallar con 422 y ofrecer Reintentar
    await page.getByRole('button', { name: '+15 min (422)' }).click();
    await page.locator('#formCreate button[type="submit"]').click();

    await expect(page.locator('#statusBadge')).toContainText('RECHAZADA (422)');
    await expect(page.locator('#btnRetryLast')).toBeVisible();

    // Recuperación: corregir ventana a +2 hs con nuevo UUID
    await page.locator('#btnNewIdemp').click();
    await page.getByRole('button', { name: '+2 hs (normal)' }).click();
    await page.locator('#formCreate button[type="submit"]').click();

    await expect(page.locator('#statusBadge')).toContainText('CONFIRMADA (201)');
  });

  test('E2E-4: Reprogramar reserva existente y consultar historial de cambios (RF-9.6 / RF-9.12)', async ({ page, request }) => {
    const clientToken = await fetchMockToken(request, CLIENT_SUB, 'CLIENTE');
    await page.goto('/');
    await connectSession(page, clientToken);

    await page.locator('#vehMoto').click();
    await page.getByRole('button', { name: /En 4 horas/i }).click();
    await page.locator('#btnClientSubmit').click();
    await expect(page.locator('#statusBadge')).toContainText('RESERVA CONFIRMADA');

    const firstCard = page.locator('#clientTripsList .trip-card').first();
    await expect(firstCard).toContainText('Moto');
    await firstCard.getByRole('button', { name: /Reprogramar/i }).click();
    await expect(page.locator('#modalReschedule')).toBeVisible();

    await page.locator('#mPatchVehiculo').selectOption('AUTO');
    await page.locator('#formClientPatch button[type="submit"]').click();

    await expect(page.locator('#statusBadge')).toContainText('RESERVA ACTUALIZADA');
    await expect(firstCard).toContainText('Auto');

    await firstCard.getByRole('button', { name: /Historial/i }).click();
    await expect(page.locator('#modalHistory')).toBeVisible();
    await expect(page.locator('#mHistoryTimeline')).toContainText('Reserva modificada');
  });

  test('E2E-5: Cancelar reserva como CLIENTE y activar otra en despacho como OPERADOR', async ({ page, request }) => {
    const clientToken = await fetchMockToken(request, CLIENT_SUB, 'CLIENTE');
    const operatorToken = await fetchMockToken(request, OPERATOR_SUB, 'OPERADOR');

    await page.goto('/');
    await connectSession(page, clientToken);

    // 1. Crear y cancelar primera reserva
    await page.getByRole('button', { name: /En 2 horas/i }).click();
    await page.locator('#btnClientSubmit').click();
    await expect(page.locator('#statusBadge')).toContainText('RESERVA CONFIRMADA');

    const firstCard = page.locator('#clientTripsList .trip-card').first();
    await firstCard.getByRole('button', { name: /Cancelar/i }).click();
    await page.getByRole('button', { name: 'Cambió mi horario' }).click();
    await page.locator('#formClientCancel button[type="submit"]').click();

    await expect(page.locator('#statusBadge')).toContainText('RESERVA CANCELADA');
    await expect(firstCard).toContainText('Cancelada');

    // 2. Crear una segunda reserva y activarla como OPERADOR
    await page.locator('#btnClientSubmit').click();
    await expect(page.locator('#statusBadge')).toContainText('RESERVA CONFIRMADA');

    await connectSession(page, operatorToken);
    await page.locator('#cFilterClienteId').fill(CLIENT_SUB);
    await page.locator('#btnClientFilterGo').click();

    const activeCard = page.locator('#clientTripsList .trip-card', { hasText: 'Confirmada' }).first();
    await activeCard.getByRole('button', { name: /Activar en M5/i }).click();

    await expect(page.locator('#statusBadge')).toContainText('DESPACHO INICIADO');
    await expect(activeCard).toContainText('Despacho enviado');
  });
});
