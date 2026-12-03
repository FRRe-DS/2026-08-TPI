# Módulo 9 (M9 — Reservas de Viajes)
**Trabajo Práctico Integrador (TP1, TP2 y TP3) — Desarrollo de Software — UTN FRRe 2026**  
**Grupo 8**

🌐 **Deploy Cloud en vivo (Render + Neon TLS):** [App & Consola QA](https://two026-08-tpi-m9-reservas.onrender.com/) · [Healthcheck (`/health`)](https://two026-08-tpi-m9-reservas.onrender.com/health) · [Swagger UI (`/docs`)](https://two026-08-tpi-m9-reservas.onrender.com/docs)

---

## 📋 Descripción del Proyecto
El **Módulo 9 (Reservas de Viajes)** administra el ciclo de vida completo de viajes programados con reserva anticipada dentro de la plataforma distribuida de movilidad urbana. Implementa validaciones de anticipación, idempotencia estricta, concurrencia con bloqueos distribuidos, caché con Redis, mensajería asíncrona con RabbitMQ, seguridad federada con Keycloak (OIDC/JWKS RS256, OAuth2 Client Credentials y PKCE S256), resiliencia con Circuit Breaker, observabilidad, interfaz web responsiva (`RNF-15`) y pruebas automatizadas unitarias, de integración y End-to-End (`RNF-07`).

---

## 🏗️ Arquitectura General

```mermaid
flowchart LR
    Front["Frontend Web M9 (Vista Cliente + Consola QA)"] -->|OIDC PKCE S256| KC["Keycloak (M1)"]
    Front -->|REST + JWT Bearer| API["M9 Backend (Express + TS)"]
    API -->|JWKS RS256 / OAuth2 M2M| KC
    API -->|SQL + UPDATE Condicional + SSL| PG["PostgreSQL 16"]
    API -->|Caché TTL + Locks NX| RD["Redis 7"]
    API -->|Topic Exchange: movilidad.eventos| RMQ["RabbitMQ 3"]
    RMQ -->|Consumo Asíncrono| M8["M8 Notificaciones"]
    API -->|Circuit Breaker + Backoff| EXT["M2 / M4 / M5 / M7 / M8 HTTP"]
```

---

## 🛠️ Stack Tecnológico y Requerimientos Cubiertos

- **Runtime y Lenguaje (`RNF-01` / `RNF-02`):** Node.js 24 (LTS), TypeScript 5, Express.js en arquitectura por capas (`routes`, `controllers`, `services`, `repositories`, `clients`, `middlewares`, `config`).
- **Persistencia Propia y Portabilidad Cloud (`RNF-05` / `RNF-18`):** PostgreSQL 16 (`sql/01_init_schema.sql`) con tablas `reservas`, `historial_reservas` y `registro_idempotencia`, `UPDATE` atómicos condicionales y soporte `DB_SSL=true` para bases gestionadas (Supabase / Neon / Render).
- **Caché y Bloqueos Distribuidos (`RNF-08` / `RNF-11`):** Redis (`ioredis`) para cacheo de cotizaciones M7 (TTL 10 min), lecturas por ID (TTL 60s con invalidación automática) y locks distribuidos atómicos (`SET NX EX` + Lua `releaseLock`) para prevenir race conditions y doble cobro.
- **Mensajería Asíncrona (`RNF-10` / `RF-8.8` / `RF-9.8`):** RabbitMQ (`amqplib`) con reconexión automática en `/health` y eventos persistentes con `evento_id` UUID y `appId: "M9"` al exchange topic `movilidad.eventos` (`reserva.creada`, `reserva.confirmada`, `reserva.modificada`, `reserva.recordatorio`, `reserva.cancelada`, `reserva.activada`, `reserva.vencida`).
- **Scheduler Automático (`RF-9.8` / `RF-9.9` / `RF-9.11`):**
  1. Expira automáticamente reservas vencidas sin despacho (`RF-9.11`).
  2. Emite recordatorios previos una sola vez hacia M8 (`RF-9.8`).
  3. Activa reservas próximas hacia M5 con `Idempotency-Key` (`RF-9.9`).
- **Seguridad (`RNF-06` / `RNF-12`):**
  - Verificación asimétrica **RS256** mediante **Keycloak JWKS** (`jwks-rsa`) y normalización de roles (`roles`, `realm_access.roles`, `resource_access[clientId].roles`).
  - Tokens M2M salientes vía **OAuth2 `client_credentials`** (`src/clients/serviceToken.ts`).
  - Control RBAC con mínimo privilegio para service accounts `*-be`, protección anti-IDOR, `trust proxy`, HSTS tras TLS y encabezados HTTP seguros.
- **Resiliencia (`RNF-13`):** Circuit Breakers independientes por servicio (`opossum`), timeouts con `AbortController` y backoff exponencial.
- **Observabilidad (`RNF-14` / `RNF-19`):** Instrumentación OpenTelemetry (`src/telemetry/sdk.ts`, `src/telemetry/metrics.ts`), propagación y trazabilidad `X-Request-Id`, logging JSON estructurado y dashboard de Grafana (`observability/m9-dashboard.json`).
- **Interfaz Web Responsiva (`RNF-15`):** Servida en `GET /` desde `public/` con dos modos:
  - **Vista Cliente:** flujo simple para programar, reprogramar, cancelar y ver historial de viajes, con login **Keycloak OIDC PKCE S256** configurado dinámicamente vía `GET /config` (más pegado manual de JWT para pruebas).
  - **Consola QA:** inspección de headers (`X-Request-Id`, `Location`, paginación `DS-04`), pruebas de idempotencia (`200`/`409`), concurrencia paralela (`⚡ 2x Cancelar`, `⚡ 2x Activar`) y simulador de webhook M5.

---

## 🔗 Contratos Reales de Integración Consorcio

| Módulo | Endpoint utilizado por M9 | Detalle de integración |
| :--- | :--- | :--- |
| **M1 (Identidad)** | JWKS + `/token` + PKCE `/auth` | Verificación RS256, `client_credentials` (`grupo-08`) y login web PKCE S256 (`m9-front`). |
| **M2 (Clientes)** | `GET /api/v1/clientes/:id/estado-cuenta` | Valida estado `ACTIVO` / `BLOQUEADO` antes de confirmar o modificar. |
| **M4 (Ubicación)** | `GET /api/v1/rutas/estimacion` | Obtiene `distancia_estimada_km` y `eta_minutos` por query params. |
| **M5 (Despacho)** | `POST /solicitudes/desde-reserva` | Envía activación idempotente y recibe callback en `POST /reservas/:id/despacho`. |
| **M7 (Tarifas)** | `POST /api/v1/tarifas/estimaciones`<br>`POST /api/v1/cargos-cancelacion` | Cotiza con `tipo_vehiculo` (`auto`/`moto`) y registra cargo tardío tolerando `409`/`422`. |
| **M8 (Notificaciones)** | RabbitMQ `movilidad.eventos` + `POST /api/v1/eventos` | Publica eventos en formato `EventoEntrada` camelCase (`appId: 'M9'`). |

---

## 🌐 Endpoints de la API (Puerto 8089)

| Método | Endpoint | Roles Permitidos | Descripción |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | Público | Frontend web responsivo (`Vista Cliente` + `Consola QA`). |
| `GET` | `/config` | Público | Configuración pública no sensible para OIDC PKCE en el frontend. |
| `GET` | `/health` | Público | Estado de PostgreSQL, Redis y RabbitMQ (con reconexión activa). |
| `GET` | `/docs` | Público | Documentación interactiva Swagger UI. |
| `GET` | `/openapi.yaml` | Público | Contrato OpenAPI en formato YAML. |
| `POST` | `/reservas` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Crea reserva con idempotencia estricta y header `Location` (`201`). |
| `GET` | `/reservas?clienteId=...&page=1&size=10` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Lista reservas paginadas (`X-Total-Count`, `X-Page`, `X-Page-Size`, `X-Total-Pages`). |
| `GET` | `/reservas/:id` | `CLIENTE`, `CONDUCTOR` *(solo activadas)*, `OPERADOR`, `SERVICIO`, `*-be` | Consulta detalle por UUID (cacheado en Redis). |
| `PATCH` | `/reservas/:id` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Reprograma/modifica reserva y registra `valorAnterior`/`valorNuevo`. |
| `POST` | `/reservas/:id/cancelar` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Cancela reserva (motivo mín. 3 chars) y evalúa cargo tardío en M7. |
| `GET` | `/reservas/:id/historial` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Historial inmutable de auditoría (`RF-9.12`). |
| `POST` | `/reservas/:id/activar` | `OPERADOR`, `SERVICIO`, `reservas-be`, `solicitud-be` | Activa reserva hacia M5 con lock distribuido e `Idempotency-Key`. |
| `POST` | `/reservas/:id/despacho` | `SERVICIO`, `solicitud-be`, `reservas-be` | Webhook idempotente desde M5 (`CONFIRMADA` -> `ACTIVADA` / `VENCIDA`). |

---

## ☁️ Despliegue Cloud en Vivo y Preparación Cloud (`RNF-18` / `RNF-12`)

### Entorno Cloud en Producción (Render + Neon PostgreSQL TLS)

- **Aplicación + Frontend Web (`Vista Cliente` / `Consola QA`):** [https://two026-08-tpi-m9-reservas.onrender.com/](https://two026-08-tpi-m9-reservas.onrender.com/)
- **Healthcheck (`HTTP 200`, `database: "connected"`):** [https://two026-08-tpi-m9-reservas.onrender.com/health](https://two026-08-tpi-m9-reservas.onrender.com/health)
- **Documentación Swagger UI:** [https://two026-08-tpi-m9-reservas.onrender.com/docs](https://two026-08-tpi-m9-reservas.onrender.com/docs)

> Desplegado usando la imagen Docker construida desde este repositorio ([`Dockerfile`](./Dockerfile) / `ghcr.io/frre-ds/m9_g8:latest`) en **Render Free** (HTTPS + header `Strict-Transport-Security` HSTS automático detrás de `trust proxy`) conectado a **Neon PostgreSQL gestionado** (`DB_SSL=true` / `sslmode=require`, creando automáticamente las tablas mediante `db.initDb()`).  
> En producción mantiene validación estricta de JWT `RS256` contra Keycloak (M1) vía JWKS sin bypasses (`/reservas` sin token responde `401`). Para la integración completa con los demás módulos locales y Grafana se ejecuta **exactamente la misma imagen Docker** cambiando únicamente variables de entorno.

### Variables de Entorno Cloud

El servicio se ejecuta sin cambios de código en entornos locales o cloud configurando variables de entorno externas (ver [.env.example](./.env.example)):

| Variable | Uso en Cloud |
| :--- | :--- |
| `DATABASE_URL` + `DB_SSL=true` | Habilita TLS para PostgreSQL gestionado (Supabase, Neon, Render, RDS). |
| `REDIS_URL` / `RABBITMQ_URL` | URLs `rediss://` y `amqps://` gestionadas (ej. Upstash / CloudAMQP). |
| `KEYCLOAK_URL` / `KEYCLOAK_PUBLIC_URL` | URL interna (si aplica) y URL pública HTTPS para redirección PKCE del navegador. |
| `KEYCLOAK_FRONT_CLIENT_ID` | Client público OIDC para el frontend (por defecto `m9-front`). |
| `CORS_ORIGIN` | Orígenes permitidos separados por coma. |
| `M2_CLIENTES_URL`, `M4_UBICACION_URL`, `M5_DESPACHO_URL`, `M7_TARIFAS_URL`, `M8_NOTIFICACIONES_URL` | URLs HTTPS públicas de los demás módulos del consorcio (`USE_EXTERNAL_MOCKS=false`). |

---

## 🚀 Puesta en Marcha Local

### Opción 1: Docker Compose Completo (PostgreSQL + Redis + RabbitMQ + M9)
```bash
cp .env.example .env
# Configurar credenciales en .env
docker compose up --build -d
```

- **Frontend Web:** `http://localhost:8089/`
- **Swagger UI:** `http://localhost:8089/docs`
- **Healthcheck:** `http://localhost:8089/health`

### Opción 2: Desarrollo Local
```bash
npm install
cp .env.example .env
npm run dev
```

---

## 🧪 Ejecución de Pruebas Automatizadas (`RNF-07`)

### 1. Compilación + Unitarias + Integración (Jest)
```bash
npm run build
npm test
```

### 2. Pruebas End-to-End en Navegador (Playwright + Chromium)
Levanta un entorno autocontenido (`tests/e2e/e2e-server.ts` con JWKS RS256 mock en `:18080` y M9 en `:18089`) y ejecuta los 5 flujos de navegador (`tests/e2e/reservas.spec.ts`):
```bash
npm run test:e2e
```
Para correrlas contra un entorno ya desplegado (local o cloud HTTPS):
```bash
E2E_BASE_URL=http://localhost:8089 E2E_JWKS_URL=http://localhost:8080 npm run test:e2e
```
