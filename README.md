# Módulo 9 (M9 — Reservas de Viajes)
**Trabajo Práctico Integrador (TP1 & TP2) — Desarrollo de Software — UTN FRRe 2026**  
**Grupo 8**

---

## 📋 Descripción del Proyecto
El **Módulo 9 (Reservas de Viajes)** administra el ciclo de vida completo de viajes programados con reserva anticipada dentro de la plataforma distribuida de movilidad urbana. Implementa validaciones de anticipación, idempotencia estricta, concurrencia con bloqueos distribuidos, caché con Redis, mensajería asíncrona con RabbitMQ, seguridad federada con Keycloak (OIDC/JWKS RS256 + OAuth2 Client Credentials), resiliencia con Circuit Breaker, observabilidad con OpenTelemetry y auditoría histórica no destructiva.

---

## 🏗️ Arquitectura General (TP2)

```mermaid
flowchart LR
    Client["Cliente / Operador / Servicios"] -->|JWT RS256| API["M9 Backend (Express + TS)"]
    API -->|JWKS / OAuth2 M2M| KC["Keycloak (M1)"]
    API -->|SQL + UPDATE Condicional| PG["PostgreSQL 16"]
    API -->|Caché TTL + Locks NX| RD["Redis 7"]
    API -->|Topic Exchange: reservas.events| RMQ["RabbitMQ 3"]
    RMQ -->|Consumo Asíncrono| M8["M8 Notificaciones"]
    API -->|Circuit Breaker + Backoff| EXT["M2 / M4 / M5 / M7"]
    API -->|Trazas + Métricas OTLP| OTEL["Grafana / OpenTelemetry"]
```

---

## 🛠️ Stack Tecnológico y Requerimientos Cubiertos

- **Runtime y Lenguaje (RNF-01 / RNF-02):** Node.js 24 (LTS), TypeScript 5, Express.js en arquitectura por capas (`routes`, `controllers`, `services`, `repositories`, `clients`, `middlewares`, `config`, `telemetry`).
- **Persistencia Propia (RNF-05):** PostgreSQL 16 (`sql/01_init_schema.sql`) con tablas `reservas`, `historial_reservas` y `registro_idempotencia`, con `UPDATE` atómicos condicionales.
- **Caché y Bloqueos Distribuidos (RNF-08 / RNF-11):** Redis (`ioredis`) para cacheo de cotizaciones de tarifas M7 (TTL 10 min, clave normalizada por franja horaria), lecturas por ID (TTL 60s con invalidación automática) y locks distribuidos atómicos (`SET NX EX`) para prevenir race conditions y doble cobro.
- **Mensajería Asíncrona (RNF-10 / RF-8.8 / RF-9.8):** RabbitMQ (`amqplib`) publicando eventos persistentes con `evento_id` UUID al exchange topic `reservas.events` (`reserva.creada`, `reserva.confirmada`, `reserva.modificada`, `reserva.recordatorio`, `reserva.cancelada`, `reserva.activada`, `reserva.vencida`).
- **Scheduler Automático (RF-9.8 / RF-9.9 / RF-9.11):** Proceso en segundo plano configurable (`SCHEDULER_INTERVAL_MS`, `ACTIVACION_VENTANA_MINUTOS`, `RECORDATORIO_VENTANA_MINUTOS`) que:
  1. Expira automáticamente reservas vencidas sin despacho (`RF-9.11`).
  2. Emite recordatorios previos una sola vez hacia M8 (`RF-9.8`).
  3. Activa reservas próximas hacia M5 con `Idempotency-Key` (`RF-9.9`).
- **Seguridad (RNF-06 / RNF-12):**
  - Verificación asimétrica **RS256** mediante **Keycloak JWKS** (`jwks-rsa`) con caché de claves públicas y normalización de roles (`roles`, `realm_access.roles`, `resource_access[clientId].roles`).
  - Obtención de tokens M2M salientes vía **OAuth2 `client_credentials`** (`src/clients/serviceToken.ts`).
  - Control RBAC con principio de mínimo privilegio para service accounts `*-be`, protección anti-IDOR y encabezados de seguridad HTTP.
- **Resiliencia (RNF-13):** Circuit Breakers independientes por servicio (`opossum`), timeouts con `AbortController` cubriendo lectura de body y reintentos con backoff exponencial.
- **Observabilidad y Diagnóstico (RNF-14):** OpenTelemetry (`src/telemetry/sdk.ts`, `src/telemetry/metrics.ts`), logs estructurados en JSON con correlación `X-Request-Id` (`src/config/logger.ts`), dashboard Grafana (`observability/m9-dashboard.json`) y `GET /health` reportando estado de PostgreSQL, Redis y RabbitMQ.
- **CI/CD, SAST y Carga (RNF-07 / RNF-17):** GitHub Actions con PostgreSQL, Redis, RabbitMQ, Jest coverage, build Docker, Semgrep SAST (`.github/workflows/ci.yml`), publicación en GHCR (`.github/workflows/docker-publish.yml`) y pruebas de carga locales con Grafana k6 (`k6/reservas-load.js`).

---

## 🌐 Endpoints de la API (Puerto 8089)

| Método | Endpoint | Roles Permitidos | Descripción |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Público | Estado de PostgreSQL, Redis y RabbitMQ. |
| `GET` | `/docs` | Público | Documentación interactiva con Swagger UI. |
| `GET` | `/openapi.yaml` | Público | Contrato OpenAPI en formato YAML. |
| `POST` | `/reservas` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Crea reserva con idempotencia estricta y header `Location` (201). |
| `GET` | `/reservas?clienteId=...&page=1&size=10` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Lista reservas con paginación y headers `X-Total-Count`, `X-Page`, `X-Page-Size`, `X-Total-Pages`. |
| `GET` | `/reservas/:id` | `CLIENTE`, `CONDUCTOR` *(solo en despacho/activadas)*, `OPERADOR`, `SERVICIO`, `*-be` | Consulta detalle por UUID (cacheado en Redis). |
| `PATCH` | `/reservas/:id` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Modifica/reprograma reserva activa, recalcula tarifa y registra valores anteriores/nuevos. |
| `POST` | `/reservas/:id/cancelar` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Cancela reserva (mín. 3 caracteres de motivo) y evalúa cargo tardío en M7. |
| `GET` | `/reservas/:id/historial` | `CLIENTE`, `OPERADOR`, `SERVICIO`, `reservas-be`, `clientes-be` | Historial inmutable de auditoría (`RF-9.12`). |
| `POST` | `/reservas/:id/activar` | `OPERADOR`, `SERVICIO`, `reservas-be`, `solicitud-be` | Activa la reserva hacia M5 con lock distribuido e `Idempotency-Key`. |
| `POST` | `/reservas/:id/despacho` | `SERVICIO`, `solicitud-be`, `reservas-be` | Webhook idempotente desde M5 (`CONFIRMADA` -> `ACTIVADA` / `VENCIDA`). |

---

## 🚀 Puesta en Marcha

### Opción 1: Docker Compose Completo (PostgreSQL + Redis + RabbitMQ + M9)
```bash
cp .env.example .env
# Configurar KEYCLOAK_URL / KEYCLOAK_CLIENT_SECRET y credenciales en .env
docker compose up --build -d
```

- **API / Swagger UI:** `http://localhost:8089/docs`
- **Healthcheck:** `http://localhost:8089/health`
- **RabbitMQ Management:** `http://localhost:15672`
- **Redis:** `localhost:6379`
- **PostgreSQL:** `localhost:5432`

### Opción 2: Desarrollo Local
```bash
npm install
cp .env.example .env
npm run dev
```

### Opción 3: Pruebas de Carga con Grafana k6 y Observabilidad OpenTelemetry
```bash
# Carga local k6 (con jwks-mock integrado)
docker compose -f docker-compose.k6.yml --profile run run --rm k6

# Stack local Grafana + Tempo + Prometheus (http://localhost:3005)
docker compose -f docker-compose.otel.yml up --build -d
```

---

## 🧪 Ejecución de Pruebas Automatizadas

```bash
npm run build
npm test
```

La suite cubre **16 suites de pruebas** (unitarias e integración):
- Autenticación Keycloak JWKS RS256, normalización de roles y mínimo privilegio RBAC.
- Obtención y caché de tokens M2M OAuth2 `client_credentials`.
- Circuit Breaker (`opossum`), backoff exponencial y preservación de errores HTTP 4xx.
- Caché Redis (M7 y reservas por ID) e invalidación.
- Publicación de eventos RabbitMQ (incluyendo `RESERVA_RECORDATORIO` y anti doble envío).
- Scheduler automático (RF-9.8 recordatorios, RF-9.9 activación, RF-9.11 vencimiento automático).
- Ciclo de vida completo, paginación REST, header `Location`, cancelación tardía M7, anti-IDOR, máquina de estados y concurrencia paralela (activación y cancelación simultáneas).
