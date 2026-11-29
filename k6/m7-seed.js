const M7 = 'http://m7-tarifas:8000';
const TOKEN = 'http://jwks-mock:8080/realms/ds-2026-realm/protocol/openid-connect/token';

async function main() {
  // Seed de demo: el emisor mock entrega un JWT de prueba dentro del proyecto Compose.
  // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
  const tokenResponse = await fetch(TOKEN, { method: 'POST' });
  if (!tokenResponse.ok) throw new Error(`JWKS respondió ${tokenResponse.status}`);
  const { access_token: token } = await tokenResponse.json();
  const reglas = [
    { tipo_vehiculo: 'auto', tarifa_base: 1500, precio_por_km: 450, precio_por_minuto: 120, tarifa_minima: 2000, cargo_cancelacion: 500 },
    { tipo_vehiculo: 'moto', tarifa_base: 1000, precio_por_km: 300, precio_por_minuto: 80, tarifa_minima: 1400, cargo_cancelacion: 350 }
  ];

  for (const regla of reglas) {
    // El JWT de prueba y las reglas sintéticas se envían al contenedor M7 del mismo proyecto.
    // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
    const response = await fetch(`${M7}/api/v1/tarifas/reglas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(regla)
    });
    if (response.status !== 201 && response.status !== 409) {
      throw new Error(`No se pudo preparar la tarifa ${regla.tipo_vehiculo}: HTTP ${response.status} ${await response.text()}`);
    }
  }
  console.log('Reglas de prueba de M7 preparadas');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
