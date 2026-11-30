# BARB

Plataforma web multiempresa de **gestión de mantenimiento industrial** con asistente de IA. Reúne órdenes de trabajo (OT), avisos de falla desde planta, topología de plantas/máquinas, dashboard de KPIs, reportes, y un chat con RAG sobre los manuales de cada empresa (texto e imágenes).

Proyecto Capstone. Monorepo con dos proyectos independientes (`backend/`, `frontend/`) y una base Postgres.

## Funcionalidades

- **Órdenes de trabajo**: creación, asignación, flujo de estados con doble cierre (técnico → supervisor valida), tiempo real por SSE.
- **Avisos de falla**: operadores/técnicos reportan desde planta; el supervisor genera OT o descarta.
- **Dashboard y Reportes**: MTBF, MTTR, SLA, disponibilidad, costos (solo gerente), top 5 máquinas; 10 reportes con filtros por periodo/planta/disciplina/máquina.
- **Topología y mantenedor** de plantas, máquinas, SLA y costo de inactividad por máquina.
- **Chat IA (LangGraph)**: RAG con pgvector sobre documentos de la empresa, análisis de imágenes, consulta y propuesta de OT (la creación siempre requiere confirmación del usuario y solo el rol supervisor).
- **Multiempresa** con `super_usuario` (contraparte comercial de BARB) y bitácora de transacciones/auditoría.
- **Notificaciones**: correo de OT atrasadas vía job externo (cron).
- **Ayuda «Aprende BARB»**: guías y recorridos guiados por rol, sin backend. UI en español e inglés.

## Arquitectura

```
Angular 22 (Cloudflare Pages) ──HTTP/SSE──▶ FastAPI (Render) ──▶ PostgreSQL 17 + pgvector (Supabase)
                                                  ├──▶ Supabase Storage (documentos, opcional)
                                                  ├──▶ Redis (cache, opcional)
                                                  └──▶ LLM: DeepSeek / OpenAI / OpenRouter / Groq / NVIDIA NIM
```

```
backend/    API FastAPI, migraciones Alembic, seeds, scripts, tests
frontend/   SPA Angular
docs/       referencias técnicas (docs/referencias) e informe de conciliación (docs/reportes)
DEPLOY.md   despliegue Supabase + Render + Cloudflare Pages
render.yaml blueprint de Render
docker-compose.yml  solo Postgres local (pgvector/pgvector:pg17)
```

## Backend (`backend/`)

| Tema | Detalle |
|---|---|
| Stack | Python 3.12, FastAPI + Uvicorn, **psycopg3 async** (pool, SQL crudo, sin ORM), Alembic, pydantic-settings, `uv` |
| LLM | LangChain + LangGraph; proveedor configurable con fallbacks |
| RAG | Chunks de ~1000 caracteres, embeddings NVIDIA (2048 dim) en pgvector; fallback a búsqueda full-text `spanish`; siempre filtrado por `empresa_id` |
| Seguridad | Sesión por token Bearer re-resuelta en cada request; RBAC con matrices `RUTAS`/`ACCIONES` en `core/permissions.py` |
| Roles | `operador`, `tecnico`, `supervisor`, `engineer`, `gerente`, `admin`, `super_usuario` (ver `docs/referencias/matriz_rol.md`) |
| Tiempo real | SSE en memoria por empresa con replay (`Last-Event-ID`) |
| Opcionales | Redis, Supabase Storage, SMTP: si faltan, la app sigue funcionando |

Estructura: `src/barb/{core,routers,schemas,services}`, `migrations/`, `seeds/`, `scripts/`, `tests/`.

## Frontend (`frontend/`)

Angular 22 con componentes standalone y signals, Tailwind v4, tests con Vitest. Organización por features en `src/app/features/` (`dashboard`, `reportes`, `work-orders`, `avisos`, `plantas`, `topology`, `chat`, `documentos`, `empresas`, `usuarios`, `transacciones`, `ayuda`, …). Rutas lazy protegidas con `authGuard`/`roleGuard`; `core/permissions.ts` espeja el RBAC del backend (los tests verifican que estén alineados). Markdown y KaTeX en el chat.

## Base de datos

PostgreSQL 17 con extensión `pgvector`. El esquema vive **solo en migraciones Alembic** (`backend/migrations/versions/`, 0001 → 0016, una única head).

Tablas principales: `empresa`, `planta`, `maquina`, `disciplina`, `usuario`, `sesion`, `orden_trabajo`, `aviso_falla`, `documento`, `documento_chunk`, `documento_embedding`, `chat_session`, `notificacion_config`, `transacciones` y `auditoria_cambio` (alimentadas por triggers).

Alcance multiempresa: las OT derivan su empresa vía `orden_trabajo → maquina → planta.empresa_id`; documentos, chunks y chat llevan `empresa_id`.

Seeds (`backend/seeds/01_estructura`, `02_maestros`, `03_operativos`): 3 empresas (Minera del Norte, Planta de Alimentos, Manufactura Automotriz), 25 usuarios, 11 máquinas y 528 OT. Son idempotentes y nunca borran datos.

## Reproducir el proyecto en local

### Requisitos

- Docker (para Postgres)
- [uv](https://docs.astral.sh/uv/) (gestiona Python 3.12 y el venv)
- Node.js 22.22.3+ y npm

### 1. Base de datos

```bash
docker compose up -d db
```

Credenciales por defecto: `barb_admin` / `barb_password123`, DB `barb_database`, puerto 5432.

### 2. Backend

```bash
cd backend
cp .env.example .env          # Windows: copy .env.example .env
uv sync
uv run alembic upgrade head
uv run python scripts/seed.py
uv run fastapi dev src/barb/main.py --port 9000
```

Verifica que `DATABASE_URL` en `.env` apunte a `localhost` antes de migrar o sembrar. API en http://localhost:9000 (docs en `/docs`).

El chat IA necesita al menos una key de LLM (`DEEPSEEK_API_KEY` u otra, ver `.env.example`); embeddings y multimodal usan `NVIDIA_API_KEY`. Sin ellas el resto de la aplicación funciona.

### 3. Frontend

```bash
cd frontend
npm install
npm start                     # http://localhost:4200, proxy /api → localhost:9000
```

### Usuarios demo

| Rol | Usuario | Clave |
|---|---|---|
| Super usuario | `super@barb.com` | `super123` |
| Admin / Supervisor / Gerente / Técnico | `<rol>@mineradelnorte.cl` | `mineria123` |
| Idem, otras empresas | `<rol>@alimentos.cl` · `<rol>@automotriz.cl` | `alimentos123` · `automotriz123` |

Ejemplo: `supervisor@mineradelnorte.cl` / `mineria123`.

## Tests y calidad

```bash
cd backend
uv run pytest                 # usa la Postgres real del .env: necesita db + migraciones + seed
uv run ruff check

cd frontend
npm test
npm run build
```

**Conciliación de Reportes**: `backend/scripts/conciliar_reportes.py` compara cada cifra de los reportes (frontend vs API vs SQL de solo lectura) y escribe `docs/reportes/CONCILIACION.md`. Solo corre contra base local; requiere el backend levantado y variables `BARB_CRED_*` (detalle en el docstring del script).

## Despliegue

Supabase (Postgres + Storage) + Render (backend, `render.yaml`) + Cloudflare Pages (frontend). Pasos completos en [`DEPLOY.md`](DEPLOY.md). Con cambios de esquema, aplicar la migración a Supabase **antes** de mergear a `main`.

El job de OT atrasadas lo dispara un cron externo (`.github/workflows/overdue-report.yml`) contra `POST /api/jobs/ot-atrasadas`.

## Documentación

Todo en `docs/referencias/`: `MULTIEMPRESA.md`, `WORK_ORDERS.md`, `AVISOS_FALLA.md`, `DASHBOARD_KPIS.md`, `NOTIFICACIONES.md`, `HU-10-REALTIME_OT.md`, `RAG_ARCHITECTURE.md`, `AI_ARCHITECTURE.md`, `MULTIMODAL_ARCHITECTURE.md`, `TOPOLOGIA.md`, `MIGRACIONES.md`, `matriz_rol.md` y contratos de API (`contrato_api_*.md`). Informe de Reportes: `docs/reportes/CONCILIACION.md`.
