# Bitácora DevOps — Módulo 9 (M9: Reservas de Viajes)

- **Asignaturas:** DevOps (Cultura, Herramientas y Procesos) & Desarrollo de Software — UTN FRRe 2026
- **Módulo asignado:** M9 — Reservas de Viajes
- **Equipo DevOps:** Grupo 03
- **Equipo Desarrollo de Software:** Grupo 8
- **Repositorio:** https://github.com/FRRe-DS/2026-08-TPI

---

## Registro Cronológico

### Entrada 1 — Semana del 11/11/2026 (Hito 1 y avance de Hito 2: Diagnóstico y CI + SAST)

- **Fecha:** Semana del 11/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes
- **Objetivo:** Realizar el relevamiento técnico del repositorio existente e incorporar un pipeline de Integración Continua (CI) con compilación, pruebas automáticas y análisis estático de seguridad (SAST).
- **Tarea ejecutada:**
  1. **Relevamiento del código y arquitectura:** Se analizó el proyecto en Node.js 24 + TypeScript 5 + Express + PostgreSQL 16 (puerto `8089`). Se identificaron las capas (`routes`, `controllers`, `services`, `repositories`, `clients`, `middlewares`), el esquema SQL (`sql/01_init_schema.sql`), la contenerización (`Dockerfile` multi-stage y `docker-compose.yml`), la suite de pruebas con Jest + Supertest (`tests/unit` y `tests/integration`) y el uso de `USE_EXTERNAL_MOCKS` para aislar integraciones con M2, M4, M5, M7 y M8. Se constató la ausencia previa de pipelines CI, análisis SAST, instrumentación OpenTelemetry y scripts de carga k6.
  2. **Implementación de pipeline CI y SAST:** Se creó la rama `devops/ci-pipeline` y el archivo `.github/workflows/ci.yml` con disparo automático en `pull_request` hacia `main` y `push` a `main` y `devops/**`, incluyendo dos jobs:
     - `build-and-test`: levanta un servicio `postgres:16-alpine` con healthcheck, instala dependencias (`npm ci`), compila TypeScript (`npm run build`), inicializa el esquema `sql/01_init_schema.sql`, ejecuta `npm test -- --coverage` (unitarios e integración/E2E) subiendo el reporte como artifact, y valida la construcción de la imagen Docker (`docker build`).
     - `sast`: ejecuta **Semgrep** con los rulesets `p/typescript`, `p/nodejs` y `p/secrets`, exporta `semgrep-report.json` como artifact y aplica un Quality Gate que falla ante hallazgos de severidad `ERROR`.
- **Decisiones / acuerdos con Desarrollo:**
  - Trabajar sobre ramas dedicadas y validar cada incorporación mediante Pull Requests hacia `main` sin modificar la lógica funcional del módulo.
  - Utilizar Semgrep en GitHub Actions como herramienta SAST para evitar dependencias de configuración externa sobre el repositorio.
  - Acordar como criterio de aceptación (Quality Gate) que ningún PR se mergee si falla la compilación, los tests o si existen hallazgos SAST de severidad `ERROR`.
- **Repositorio / Issue / PR:**
  - Rama: `devops/ci-pipeline` (mergeada en `main`)
  - Archivo agregado: `.github/workflows/ci.yml`
  - PR / Issue: *[https://github.com/FRRe-DS/2026-08-TPI/pull/48]*
- **Evidencia (URL, captura o reporte):**
  - *[https://github.com/FRRe-DS/2026-08-TPI/actions/runs/43795001363]*
- **Resultado:** Pipeline de CI y SAST ejecutado con éxito sobre el Pull Request (compilación, tests unitarios/integración con PostgreSQL 16, build Docker y Semgrep en verde) y mergeado a `main`.
- **Dificultad o bloqueo:** Los tests de integración se conectan a una instancia real de PostgreSQL pero no inicializan las tablas por sí mismos; se resolvió incorporando un paso previo en el workflow que ejecuta `sql/01_init_schema.sql` contra el contenedor de servicio `postgres:16-alpine`.
- **Siguiente acción:**
  1. Actualizar la rama `main` local (`git pull origin main`) y crear una nueva rama para observabilidad.
  2. Acordar con Desarrollo las 3 métricas de negocio de M9 e implementar la instrumentación con OpenTelemetry + dashboard (Hito 2).

---

### Entrada 2 — 16/11/2026 (Hito 1 y avance de Hito 3: Propuesta de métricas y pruebas locales de k6 en Docker)

- **Fecha:** 16/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes
- **Objetivo:** Formalizar la propuesta de métricas y flujo de carga para acordar con Desarrollo, e implementar y validar el entorno local de pruebas de carga con Grafana k6 en Docker.
- **Tarea ejecutada:**
  1. **Propuesta de métricas y escenario de carga:** Se elaboró el documento `Propuesta_Metricas_M9_DevOps.pdf` detallando las 3 métricas de negocio propuestas para M9 (`reservas.creadas.total`, `reservas.activaciones.total` / `reservas.activacion.duracion_ms`, `reservas.cancelaciones.total` / `reservas.modificaciones.total`), los indicadores técnicos complementarios y el flujo de 4 pasos para k6.
  2. **Entorno local de Grafana k6 en Docker:** Se creó la rama `devops/k6-local` incorporando:
     - `k6/jwks-mock.js`: servidor liviano en Node.js que emula el endpoint JWKS de Keycloak y emite tokens RS256 válidos para aislar las pruebas locales.
     - `k6/reservas-load.js`: script de carga que ejecuta el flujo completo (`GET /health` → `POST /reservas` → `GET /reservas/:id` → `POST /reservas/:id/cancelar`).
     - `docker-compose.k6.yml`: orquesta `db-k6` (PostgreSQL 16 con `sql/01_init_schema.sql`), `jwks-mock`, `api-k6` (con `USE_EXTERNAL_MOCKS="true"`) y `grafana/k6`.
  3. **Prueba de humo local (10 VUs · 15s):** Se ejecutó `docker compose -f docker-compose.k6.yml --profile run run --rm k6` obteniendo **1250/1250 checks exitosos (100%)**, **0.00% de errores** sobre 1010 requests (`65.56 req/s`), latencia promedio de `26.15 ms` y `p95 = 71.9 ms`.
- **Decisiones / acuerdos con Desarrollo:**
  - Enviar el documento de métricas al equipo de Desarrollo para su validación antes de instrumentar OpenTelemetry.
  - Utilizar `USE_EXTERNAL_MOCKS="true"` y un mock JWKS local para validar el rendimiento aislado de M9 sin depender de otros módulos ni de Keycloak externo en esta etapa.
- **Repositorio / Issue / PR:**
  - Rama: `devops/k6-local` (mergeada en `main`)
  - Archivos agregados: `k6/reservas-load.js`, `k6/jwks-mock.js`, `docker-compose.k6.yml`
- **Evidencia (URL, captura o reporte):**
  - Salida local de Grafana k6 (10 VUs, 15s): `1250/1250` checks OK, `0.00%` `http_req_failed`, `65.56 req/s`, `avg=26.15ms`, `p95=71.9ms`.
- **Resultado:** Entorno local de k6 en Docker operativo y verificado al 100% sobre la API de M9.
- **Dificultad o bloqueo:** El middleware de autenticación (`src/middlewares/auth.ts`) exige JWT RS256 validado contra Keycloak JWKS; se resolvió agregando `k6/jwks-mock.js` en el compose de pruebas para generar claves RSA y firmar tokens en local.
- **Siguiente acción:**
  1. Confirmar las 3 métricas con el equipo de Desarrollo.
  2. Instrumentar OpenTelemetry + dashboard en plataforma APM (Hito 2) y preparar el despliegue cloud para los escenarios de 50, 100, 500 y 1000 VUs (Hito 3).

---

### Entrada 3 — 20/11/2026 (Hito 3: Corridas locales de carga con Grafana k6 a 50, 100 y 500 VUs)

- **Fecha:** 20/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes
- **Objetivo:** Ejecutar pruebas de carga progresivas en entorno Docker local (50, 100 y 500 VUs, 20s c/u) para observar el comportamiento de latencia, throughput y punto de saturación antes del despliegue cloud.
- **Tarea ejecutada:**
  - Se levantó el stack completo (`db-k6`, `jwks-mock`, `api-k6`) mediante `docker-compose.k6.yml` y se ejecutaron tres corridas consecutivas con `grafana/k6:latest`:
    - **50 VUs (20s):** `2490` requests (`117.94 req/s`), `0.00%` errores, `100%` checks (`3050/3050`), `avg = 293.65 ms`, `p95 = 829.75 ms`, `max = 1.87 s`.
    - **100 VUs (20s):** `4416` requests (`208.43 req/s`), `0.00%` errores, `100%` checks (`5395/5395`), `avg = 345.77 ms`, `p95 = 854.23 ms`, `max = 1.68 s`.
    - **500 VUs (20s):** `5408` requests (`213.21 req/s`), `0.00%` errores, `100%` checks (`6135/6135`), `avg = 2.04 s`, `p95 = 5.33 s`, `max = 8.04 s` (se cruzó el umbral `p95 < 2000 ms`).
- **Decisiones / acuerdos con Desarrollo:**
  - Documentar los resultados comparativos en `Resultados_k6_Local_M9_DevOps.pdf` para compartir con Desarrollo.
- **Repositorio / Issue / PR:**
  - Rama: `devops/k6-local`
- **Evidencia (URL, captura o reporte):**
  - Reporte comparativo local: `Resultados_k6_Local_M9_DevOps.pdf`.
- **Resultado:** El servicio soportó hasta 500 VUs sin errores HTTP (`0.00%`), observándose saturación del throughput alrededor de `~213 req/s` a 500 VUs (con aumento de `p95` a `5.33 s`).
- **Dificultad o bloqueo:** Ninguna en la ejecución local; queda pendiente la ejecución en entorno cloud incluyendo el escenario de 1000 VUs.
- **Siguiente acción:**
  1. Cerrar acuerdo de métricas con Desarrollo, instrumentar OpenTelemetry y ejecutar los 4 escenarios (50, 100, 500, 1000 VUs) en cloud.

---

### Entrada 4 — 20/11/2026 (Hito 2: Instrumentación OpenTelemetry y Dashboard en Grafana)

- **Fecha:** 20/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes
- **Objetivo:** Instrumentar el backend con OpenTelemetry (trazas y las 3 métricas propias de M9), configurar la exportación OTLP hacia Grafana y validar en vivo el dashboard durante una ejecución de Grafana k6.
- **Tarea ejecutada:**
  1. **SDK OpenTelemetry y auto-instrumentación:** Se agregaron `src/telemetry/sdk.ts` y `src/telemetry/metrics.ts`, inicializando `@opentelemetry/sdk-node` al arranque (`src/index.ts`) con exportación OTLP/HTTP (cada 10s), auto-instrumentación para Express, PostgreSQL (`pg`) y HTTP, y correlación de `X-Request-Id` en `src/middlewares/requestId.ts` (`http.request_id`).
  2. **Tres métricas de negocio de M9:** Se instrumentaron en `ReservationService` y `ActivationService`:
     - `reservas_creadas_total` (`creada` / `repetida`, por `tipoVehiculo`).
     - `reservas_activaciones_total` y `reservas_activacion_duracion_ms` (hacia M5 y webhook).
     - `reservas_cancelaciones_total` y `reservas_modificaciones_total`.
  3. **Stack local Grafana + OTel y Dashboard:** Se creó `docker-compose.otel.yml` (`grafana/otel-lgtm` + PostgreSQL + `jwks-mock` + API) y `observability/m9-dashboard.json` con 8 paneles (las 3 métricas propias, RPS por ruta, latencia `p95`, errores HTTP y utilización del Event Loop de Node.js).
  4. **Validación en vivo con k6:** Con el stack levantado, se corrió una carga con k6 (`50 VUs`, `30s` → `1.400` iteraciones, `5.650` requests a `184,74 req/s`, `0,00%` errores, `p95 = 461,78 ms`) verificando la actualización en tiempo real del dashboard (`1.531` reservas creadas/canceladas totales) y trazas en Tempo.
- **Decisiones / acuerdos con Desarrollo:**
  - La telemetría se desactiva automáticamente en `NODE_ENV=test` para no afectar los tests unitarios/integración de Jest (`54/54` tests unitarios en verde).
  - La configuración usa variables estándar OTLP (`OTEL_EXPORTER_OTLP_ENDPOINT` y `OTEL_EXPORTER_OTLP_HEADERS`), permitiendo migrar a Grafana Cloud sin cambiar código.
- **Repositorio / Issue / PR:**
  - Rama: `devops/opentelemetry` (mergeada en `main`)
  - Archivos agregados/modificados: `src/telemetry/sdk.ts`, `src/telemetry/metrics.ts`, `src/index.ts`, `src/middlewares/requestId.ts`, `src/services/reservationService.ts`, `src/services/activationService.ts`, `docker-compose.otel.yml`, `observability/m9-dashboard.json`, `package.json`, `package-lock.json`.
- **Evidencia (URL, captura o reporte):**
  - Dashboard `M9 - Reservas de Viajes (Observabilidad DevOps)` operativo en Grafana (`http://localhost:3005`) recibiendo métricas de negocio, métricas HTTP/Node.js y trazas distribuidas en Tempo.
- **Resultado:** Instrumentación OpenTelemetry y tablero de observabilidad operativos, validados en vivo bajo carga de k6 y mergeados en `main`.
- **Dificultad o bloqueo:** Inicialmente se usó la propiedad `metricReader` en `NodeSDK`, que falló en TypeScript por cambio de API en la versión instalada; se corrigió a `metricReaders: [...]`.
- **Siguiente acción:**
  1. Desplegar el servicio en entorno cloud conectado a Grafana Cloud y ejecutar la batería final de k6 (50, 100, 500 y 1000 VUs).

---

### Entrada 5 — 27/11/2026 (CD en GitHub Container Registry + Logs OTLP hacia Loki)

- **Fecha:** 27/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes
- **Objetivo:** Publicar automáticamente la imagen Docker del módulo en GitHub Container Registry (`ghcr.io`) y completar la observabilidad en Grafana incorporando la exportación de logs vía OpenTelemetry hacia Loki.
- **Tarea ejecutada:**
  1. **CD en GitHub Container Registry (GHCR):** Se incorporó `.github/workflows/docker-publish.yml` para compilar y publicar automáticamente la imagen `ghcr.io/frre-ds/m9_g8:latest` (y por `sha`) en cada push o merge a `main`.
  2. **Exportación de Logs OTLP hacia Loki:** Se instalaron `@opentelemetry/api-logs`, `@opentelemetry/sdk-logs` y `@opentelemetry/exporter-logs-otlp-http`, actualizando `src/telemetry/sdk.ts` con `BatchLogRecordProcessor` y puenteo de `console.log`/`warn`/`error` hacia OpenTelemetry Logs (correlacionados con `trace_id`/`span_id` del contexto activo).
  3. **Panel de Logs en Dashboard:** Se actualizó `observability/m9-dashboard.json` agregando el Panel 9 de logs en Loki (`{service_name=~"m9-reservas.*"}`), y se verificó la compilación TypeScript (`npm run build`) y los 73 tests unitarios tras los cambios de TP2 (Redis/RabbitMQ/seguridad) de Grupo 8.
- **Decisiones / acuerdos con Desarrollo:**
  - Publicar la imagen en `ghcr.io/frre-ds/m9_g8` en minúsculas (requerimiento de Docker/GHCR) para facilitar la integración con otros módulos y el despliegue en la nube.
- **Repositorio / Issue / PR:**
  - Rama: `main` (workflows `docker-publish.yml` integrado por PR y logs OTLP pusheados en `24b7a55`).
- **Evidencia (URL, captura o reporte):**
  - Imagen `ghcr.io/frre-ds/m9_g8:latest`, compilación `tsc` exitosa y dashboard completo con métricas, trazas y logs en `observability/m9-dashboard.json`.
- **Resultado:** Pipeline de CD hacia GHCR y tríada completa de observabilidad (métricas, trazas y logs) listos para el despliegue en cloud.
- **Dificultad o bloqueo:** `BatchLogRecordProcessor` requirió pasar `{ exporter: new OTLPLogExporter() }` en la versión instalada de `@opentelemetry/sdk-logs`; se corrigió y validó con `tsc`.
- **Siguiente acción:**
  1. Desplegar la imagen en entorno cloud conectada a Grafana Cloud y ejecutar las pruebas finales de k6 (50, 100, 500 y 1000 VUs) para la presentación del 30/11.

---

### Entrada 6 — 27/11/2026 (Integración con imágenes reales de M2 y M7 + mocks OpenAPI de M4, M5 y M8)

- **Fecha:** 27/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes (integrado con M2 y M7)
- **Objetivo:** Validar M9 (`ghcr.io/frre-ds/m9_g8:latest`) con `USE_EXTERNAL_MOCKS="false"` conectado a las imágenes Docker reales publicadas de **M2 (Clientes)** y **M7 (Tarifas)**, cubriendo M4, M5 y M8 mediante un servicio de mocks externos según contrato OpenAPI.
- **Tarea ejecutada:**
  1. **Inspección de imágenes GHCR externas:** Se descargaron e inspeccionaron `ghcr.io/frre-ds/2026-01-tpi-api:sha-294248e` (M2: FastAPI + MongoDB + JWKS) y `ghcr.io/frre-ds/2026-11-tpi/m7-grupo11:7f0d5f278dbd34a22def7870df630d740d2b351f` (M7: FastAPI + MySQL).
  2. **Orquestación integrada (`docker-compose.integrado.yml`):** Se configuró el stack completo con:
     - `m9-reservas` (`m9_g8:latest`) + PostgreSQL 16 + Redis 7 + RabbitMQ 3 + `otel-lgtm` (Grafana).
     - `m2-clientes` + `m2-mongo` + `jwks-mock` (con endpoint `/token` OAuth2 `client_credentials` para tokens M2M entre M9 y M2).
     - `m7-tarifas` + `m7-mysql` (con `k6/m7-init.sql` para inicializar tablas y parámetros de tarifa `auto`/`moto`).
     - `openapi-mocks` (`k6/openapi-mocks.js`): mocks OpenAPI para M4 (`/api/v1/ubicaciones/validar-estimar`), M5 (`/api/v1/solicitudes`) y M8 (`/api/v1/notificaciones/eventos`), además de proxy adaptador `/api/v1/tarifas/*` hacia M7 real.
  3. **Prueba integrada end-to-end:** Se creó el perfil del cliente en M2 (`POST /api/v1/clientes` → `201`), y se ejecutó `POST /reservas` en M9 (`201 CONFIRMADA` con `tarifaEstimada: 4965 ARS` calculada por M7 real) y `GET /reservas/:id` (`200`).
- **Decisiones / acuerdos con Desarrollo:**
  - Acordar con la cátedra el uso de imágenes reales para los módulos ya publicados (M2 y M7) y mocks externos del contrato OpenAPI para los módulos aún sin imagen (M4, M5 y M8).
- **Repositorio / Issue / PR:**
  - Rama: `main`
  - Archivos agregados/modificados: `docker-compose.integrado.yml`, `k6/openapi-mocks.js`, `k6/m7-init.sql`, `k6/jwks-mock.js`, `bitacora.md`.
- **Evidencia (URL, captura o reporte):**
  - Respuestas verificadas en stack integrado: `M2 create: 201`, `POST /reservas: 201 (tarifaEstimada: 4965 ARS)`, `GET /reservas/:id: 200`.
- **Resultado:** Integración real de M9 con M2 (MongoDB) y M7 (MySQL) + mocks OpenAPI externos funcionando en Docker Compose.
- **Dificultad o bloqueo:** M2 exige `clienteId` UUID y validación JWT M2M (resuelto añadiendo `/token` en `jwks-mock.js`), y M7 no inicializaba sus tablas ni parámetros en MySQL al arrancar y exponía `/tarifas/estimar` con `tiempo_min` en lugar de `/api/v1/tarifas/estimar` con `tiempo_estimado_min` (resuelto con `k6/m7-init.sql` y el adaptador en `k6/openapi-mocks.js`).
- **Siguiente acción:**
  1. Utilizar `docker-compose.integrado.yml` como base para el despliegue en cloud y la demostración del lunes 30/11.

---

### Entrada 7 — 29/11/2026 (Hito 3: Despliegue en Azure, Grafana Cloud y pruebas finales de k6 hasta 1.000 VUs)

- **Fecha:** 29/11/2026
- **Responsable/s:** Equipo DevOps (Grupo 03)
- **Módulo:** M9 — Reservas de Viajes (integrado en Azure)
- **Objetivo:** Desplegar el stack integrado en entorno cloud real (Azure), conectarlo por OTLP a Grafana Cloud (métricas, trazas y logs) y ejecutar la batería final de pruebas de carga con k6 (50, 100, 500 y 1.000 VUs).
- **Tarea ejecutada:**
  1. **Despliegue en Azure (Chile Central):** Se levantó la VM (`vm-m9-demo`) publicando la API integrada bajo HTTPS en `https://m9-demo-g8.chilecentral.cloudapp.azure.com/integracion/` (conectada a M2 y M7 reales en GHCR, más mocks externos OpenAPI para M4, M5 y M8). Se verificó `/health` en estado `UP` (`database: connected`, `redis: connected`).
  2. **Observabilidad en Grafana Cloud:** Se conectó el servicio vía OTLP hacia Grafana Cloud (`m9-reservas-grupo-08-contratos`), validando en vivo las 3 métricas propias de M9, métricas técnicas (RPS, p95, Event Loop), trazas en **Tempo** (buscables por `http.request_id`) y logs en **Loki** (correlacionados por `requestId`).
  3. **Batería final de Grafana k6 en Cloud (corridas de 30s):**
     - **50 VUs (Base):** `p95` general `0,65 s` · `p95` creación `0,83 s` · `0%` errores HTTP.
     - **100 VUs (Intermedio):** `p95` general `1,59 s` · `p95` creación `3,42 s` · `0%` errores HTTP.
     - **500 VUs (Alto):** `p95` general `6,80 s` · `p95` creación `7,00 s` · `0%` errores HTTP.
     - **1.000 VUs (Extremo):** `p95` general `14,73 s` · `p95` creación `21,15 s` · `0,01%` errores HTTP.
- **Decisiones / acuerdos con Desarrollo:**
  - Utilizar un acceso de cliente demo autenticado contra el endpoint de token para ejecutar k6 y la consola web de forma segura en la nube.
- **Repositorio / Issue / PR:**
  - Rama: `main`
  - Entorno Cloud: `https://m9-demo-g8.chilecentral.cloudapp.azure.com/integracion/`
- **Evidencia (URL, captura o reporte):**
  - Healthcheck en vivo (`/integracion/health`), tablero de Grafana Cloud (métricas, Tempo y Loki) y reportes `resultados-k6/` de 50, 100, 500 y 1.000 VUs.
- **Resultado:** Despliegue en nube real, observabilidad completa en Grafana Cloud y pruebas de carga hasta 1.000 VUs completadas exitosamente. A partir de 100–500 VUs se observa degradación progresiva de latencia (hipótesis principal: contención en PostgreSQL / pool de conexiones), manteniendo prácticamente 0% de errores hasta 1.000 VUs.
- **Dificultad o bloqueo:** Ninguno; la creación superó el umbral de `p95 < 2 s` a partir de 100 VUs, quedando documentado como oportunidad de mejora (ajuste de pool de conexiones, índices y escalado de recursos).
- **Siguiente acción:**
  1. Presentación y defensa conjunta en el coloquio del lunes 30/11/2026.

