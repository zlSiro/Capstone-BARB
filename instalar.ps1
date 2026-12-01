# Instalador BARB (Windows): uv + deps backend + deps frontend + DB local.
# Uso:  powershell -ExecutionPolicy Bypass -File .\instalar.ps1 [-SinDb]
param([switch]$SinDb)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot

function Paso($m)  { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Ok($m)    { Write-Host "[ok] $m" -ForegroundColor Green }
function Warn($m)  { Write-Host "[!] $m" -ForegroundColor Yellow }
function Falla($m) { Write-Host "[x] $m" -ForegroundColor Red; exit 1 }
function Tiene($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Ejecuta($cmd) {
    & $cmd @args
    if ($LASTEXITCODE -ne 0) { Falla "Fallo: $cmd $($args -join ' ')" }
}
function Refresca-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path','User')
}

# ---------- uv ----------
Paso 'Verificando uv'
if (-not (Tiene uv)) {
    Warn 'uv no encontrado, instalando...'
    Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
    Refresca-Path
    $env:Path = "$env:USERPROFILE\.local\bin;$env:Path"
    if (-not (Tiene uv)) { Falla 'uv instalado pero no esta en PATH. Abre una terminal nueva y reintenta.' }
}
Ok (uv --version)

# ---------- Node ----------
Paso 'Verificando Node.js (>= 20)'
if (-not (Tiene node) -or -not (Tiene npm)) {
    if (Tiene winget) {
        Warn 'Node no encontrado, instalando con winget (LTS)...'
        winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
        Refresca-Path
    }
    if (-not (Tiene node)) { Falla 'Node.js no encontrado. Instala Node 20+ (recomendado 24) desde https://nodejs.org y reintenta.' }
}
$major = [int]((node -p 'process.versions.node.split(".")[0]').Trim())
if ($major -lt 20) { Falla "Node $(node -v) muy antiguo. Se requiere >= 20 (recomendado 24)." }
if ($major -ne 24) { Warn "Node $(node -v); el proyecto usa 24 (frontend/.node-version)" }
Ok "node $(node -v), npm $(npm -v)"

# ---------- Backend ----------
Paso 'Backend: uv sync (instala Python 3.12+ si falta)'
Push-Location "$Root\backend"
try {
    Ejecuta uv sync
    Ok 'dependencias backend instaladas'
    if (-not (Test-Path .env)) {
        Copy-Item .env.example .env
        Ok 'backend\.env creado desde .env.example (agrega tus API keys: DEEPSEEK_API_KEY, etc.)'
    } else { Ok 'backend\.env ya existe, no se toca' }
} finally { Pop-Location }

# ---------- Frontend ----------
Paso 'Frontend: npm install'
Push-Location "$Root\frontend"
try {
    if (Test-Path package-lock.json) {
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { Ejecuta npm.cmd install }
    } else { Ejecuta npm.cmd install }
    Ok 'node_modules instalados'
} finally { Pop-Location }

# ---------- DB ----------
if ($SinDb) {
    Warn '-SinDb: saltando base de datos'
} else {
    Paso 'Base de datos local'
    $dbUrl = (Select-String -Path "$Root\backend\.env" -Pattern '^DATABASE_URL=(.*)$' |
              Select-Object -First 1).Matches.Groups[1].Value
    if ($dbUrl -and $dbUrl -notmatch 'localhost|127\.0\.0\.1') {
        Warn 'DATABASE_URL de backend\.env NO es local (¿Supabase/prod?). Salto migraciones y seed por seguridad.'
    } elseif (-not (Tiene docker)) {
        Warn 'Docker no encontrado. Instala Docker Desktop, luego: docker compose up -d db; cd backend; uv run alembic upgrade head; uv run python scripts/seed.py'
    } else {
        docker info *> $null
        if ($LASTEXITCODE -ne 0) {
            Warn 'Docker instalado pero no esta corriendo. Inicia Docker Desktop y reejecuta instalar.ps1'
        } else {
            Push-Location $Root
            try {
                Ejecuta docker compose up -d db
                Write-Host -NoNewline 'Esperando Postgres'
                $st = ''
                for ($i = 0; $i -lt 40; $i++) {
                    $st = (docker inspect -f '{{.State.Health.Status}}' barb_capstone_postgres 2>$null)
                    if ($st -eq 'healthy') { break }
                    Write-Host -NoNewline '.'; Start-Sleep 2
                }
                Write-Host ''
                if ($st -ne 'healthy') { Falla 'Postgres no quedo healthy a tiempo' }
            } finally { Pop-Location }
            Push-Location "$Root\backend"
            try {
                Ejecuta uv run alembic upgrade head
                Ejecuta uv run python scripts/seed.py
                Ok 'DB migrada y con datos demo'
            } finally { Pop-Location }
        }
    }
}

Write-Host @"

Listo. Para levantar:
  Backend : cd backend;  uv run fastapi dev src/barb/main.py --port 9000
  Frontend: cd frontend; npm start        (http://localhost:4200)
Login demo: admin@mineradelnorte.cl / mineria123  |  super@barb.com / super123
"@
