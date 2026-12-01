#!/usr/bin/env bash
# Instalador BARB (Linux / macOS): uv + deps backend + deps frontend + DB local.
# Uso: ./instalar.sh [--sin-db]   (--sin-db salta Docker/migraciones/seed)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SIN_DB=0
[[ "${1:-}" == "--sin-db" ]] && SIN_DB=1

paso() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m[ok]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[!]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[x]\033[0m %s\n' "$*"; exit 1; }
tiene() { command -v "$1" >/dev/null 2>&1; }

# ---------- uv ----------
paso "Verificando uv"
if ! tiene uv; then
  warn "uv no encontrado, instalando..."
  if tiene curl; then
    curl -LsSf https://astral.sh/uv/install.sh | sh
  elif tiene wget; then
    wget -qO- https://astral.sh/uv/install.sh | sh
  else
    fail "Se necesita curl o wget para instalar uv"
  fi
  export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
  tiene uv || fail "uv instalado pero no esta en PATH. Abre una terminal nueva y reintenta."
fi
ok "$(uv --version)"

# ---------- Node ----------
paso "Verificando Node.js (>= 20)"
if ! tiene node || ! tiene npm; then
  if [[ "$(uname)" == "Darwin" ]] && tiene brew; then
    warn "Node no encontrado, instalando con brew..."
    brew install node
  else
    fail "Node.js no encontrado. Instala Node 20+ (recomendado 24): https://nodejs.org o nvm (frontend/.node-version)"
  fi
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 20 )) || fail "Node $(node -v) muy antiguo. Se requiere >= 20 (recomendado 24)."
(( NODE_MAJOR == 24 )) || warn "Node $(node -v); el proyecto usa 24 (frontend/.node-version)"
ok "node $(node -v), npm $(npm -v)"

# ---------- Backend ----------
paso "Backend: uv sync (instala Python 3.12+ si falta)"
cd "$ROOT/backend"
uv sync
ok "dependencias backend instaladas"

if [[ ! -f .env ]]; then
  cp .env.example .env
  ok "backend/.env creado desde .env.example (agrega tus API keys: DEEPSEEK_API_KEY, etc.)"
else
  ok "backend/.env ya existe, no se toca"
fi

# ---------- Frontend ----------
paso "Frontend: npm install"
cd "$ROOT/frontend"
if [[ -f package-lock.json ]]; then npm ci || npm install; else npm install; fi
ok "node_modules instalados"

# ---------- DB ----------
if (( SIN_DB )); then
  warn "--sin-db: saltando base de datos"
else
  paso "Base de datos local"
  DB_URL="$(grep -E '^DATABASE_URL=' "$ROOT/backend/.env" | head -1 | cut -d= -f2- || true)"
  if [[ -n "$DB_URL" && "$DB_URL" != *localhost* && "$DB_URL" != *127.0.0.1* ]]; then
    warn "DATABASE_URL de backend/.env NO es local (¿Supabase/prod?). Salto migraciones y seed por seguridad."
  elif ! tiene docker; then
    warn "Docker no encontrado. Instala Docker Desktop/Engine, luego: docker compose up -d db && cd backend && uv run alembic upgrade head && uv run python scripts/seed.py"
  elif ! docker info >/dev/null 2>&1; then
    warn "Docker instalado pero no esta corriendo. Inicialo y reejecuta ./instalar.sh"
  else
    cd "$ROOT"
    docker compose up -d db
    printf 'Esperando Postgres'
    for _ in $(seq 1 40); do
      st="$(docker inspect -f '{{.State.Health.Status}}' barb_capstone_postgres 2>/dev/null || echo starting)"
      [[ "$st" == "healthy" ]] && break
      printf '.'; sleep 2
    done
    echo
    [[ "$st" == "healthy" ]] || fail "Postgres no quedo healthy a tiempo"
    cd "$ROOT/backend"
    uv run alembic upgrade head
    uv run python scripts/seed.py
    ok "DB migrada y con datos demo"
  fi
fi

cat <<EOF

Listo. Para levantar:
  Backend : cd backend  && uv run fastapi dev src/barb/main.py --port 9000
  Frontend: cd frontend && npm start        (http://localhost:4200)
Login demo: admin@mineradelnorte.cl / mineria123  |  super@barb.com / super123
EOF
