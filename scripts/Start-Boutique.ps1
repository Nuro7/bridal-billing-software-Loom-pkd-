param([switch]$NoBrowser,[switch]$SkipInstall)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $projectRoot
$runtime = Join-Path $projectRoot '.runtime'
New-Item -ItemType Directory -Force -Path $runtime | Out-Null

function Invoke-Checked([string]$Command,[string[]]$Arguments) {
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Command failed: $Command (exit $LASTEXITCODE)" }
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$pnpmCommand = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpmCommand) {
  $bundled = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd'
  if (Test-Path -LiteralPath $bundled) { $pnpmPath = $bundled }
  else { throw 'pnpm is required. Install pnpm 10, then run this launcher again.' }
} else { $pnpmPath = $pnpmCommand.Source }

$envFile = Join-Path $projectRoot '.env'
if (-not (Test-Path -LiteralPath $envFile)) {
  $bytes = New-Object byte[] 32
  $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $random.GetBytes($bytes); $random.Dispose()
  $secret = ([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant()
  @"
NODE_ENV=development
API_PORT=4000
WEB_ORIGIN=http://localhost:5173
DATABASE_URL=postgresql://boutique_local@127.0.0.1:16437/boutique_os
TEST_DATABASE_URL=postgresql://boutique_local@127.0.0.1:16437/boutique_os_test
SESSION_SECRET=$secret
SAMPLE_MODE=true
LOCAL_STORAGE_PATH=./storage/private
WORKER_POLL_INTERVAL_MS=15000
"@ | Set-Content -LiteralPath $envFile -Encoding UTF8
  Write-Host 'Created local sample configuration. Existing configuration is never overwritten.'
}

$configuration = @{}
Get-Content -LiteralPath $envFile | ForEach-Object {
  if ($_ -match '^([A-Z_]+)=(.*)$') { $configuration[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'") }
}
# Only initialize the launcher's dedicated local cluster. Respect custom databases.
if ($configuration['DATABASE_URL'] -eq 'postgresql://boutique_local@127.0.0.1:16437/boutique_os') {
  $pgBin = if ($env:PG_BIN) { $env:PG_BIN } else { Join-Path $env:ProgramFiles 'PostgreSQL\17\bin' }
  if (-not (Test-Path -LiteralPath (Join-Path $pgBin 'initdb.exe'))) { throw 'PostgreSQL 17 is required. Set PG_BIN to its bin directory.' }
  $dbPath = Join-Path $runtime 'postgres'
  if (-not (Test-Path -LiteralPath (Join-Path $dbPath 'PG_VERSION'))) {
    Invoke-Checked (Join-Path $pgBin 'initdb.exe') @('-D',$dbPath,'-U','boutique_local','-A','trust','--encoding=UTF8','--locale=C')
  }
  & (Join-Path $pgBin 'pg_ctl.exe') -D $dbPath status *> $null
  if ($LASTEXITCODE -ne 0) {
    Invoke-Checked (Join-Path $pgBin 'pg_ctl.exe') @('-D',$dbPath,'-l',(Join-Path $runtime 'postgres.log'),'-o','-h 127.0.0.1 -p 16437','-w','start')
  }
  foreach ($databaseName in @('boutique_os','boutique_os_test')) {
    $exists = & (Join-Path $pgBin 'psql.exe') -h 127.0.0.1 -p 16437 -U boutique_local -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$databaseName'"
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the local database cluster.' }
    if ($exists -ne '1') { Invoke-Checked (Join-Path $pgBin 'createdb.exe') @('-h','127.0.0.1','-p','16437','-U','boutique_local',$databaseName) }
  }
}

if (-not $SkipInstall) {
  Write-Host 'Installing locked dependencies...'
  Invoke-Checked $pnpmPath @('--config.manage-package-manager-versions=false','install','--frozen-lockfile','--config.confirmModulesPurge=false')
}
Write-Host 'Building the application...'
Invoke-Checked $pnpmPath @('--config.manage-package-manager-versions=false','build')
Invoke-Checked $node @((Join-Path $projectRoot 'apps\api\dist\shared\db\migrate.js'))
Invoke-Checked $node @((Join-Path $projectRoot 'apps\api\dist\shared\db\seed.js'))

$processFile = Join-Path $runtime 'app-processes.json'
$existing = if (Test-Path -LiteralPath $processFile) { Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json } else { $null }
$processIds = @{}
foreach ($entry in @(@{ Name='api'; Script='apps\api\dist\server.js' },@{ Name='worker'; Script='apps\api\dist\worker.js' })) {
  $scriptPath = Join-Path $projectRoot $entry.Script
  $oldId = if ($existing) { $existing.($entry.Name) } else { $null }
  $oldProcess = if ($oldId) { Get-CimInstance Win32_Process -Filter "ProcessId = $oldId" -ErrorAction SilentlyContinue } else { $null }
  if ($oldProcess -and $oldProcess.CommandLine -like "*$scriptPath*") { $processIds[$entry.Name] = [int]$oldId; continue }
  $child = Start-Process -FilePath $node -ArgumentList ('"' + $scriptPath + '"') -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime ($entry.Name+'.log')) -RedirectStandardError (Join-Path $runtime ($entry.Name+'.error.log'))
  $processIds[$entry.Name] = $child.Id
}
$processIds | ConvertTo-Json | Set-Content -LiteralPath $processFile
$apiPort = if ($configuration['API_PORT']) { $configuration['API_PORT'] } else { '4000' }
$address = "http://localhost:$apiPort"
$healthy = $false
for ($attempt=0; $attempt -lt 40; $attempt++) {
  try { $raw=& curl.exe --noproxy '*' --max-time 2 --silent --fail "$address/health"; if ($LASTEXITCODE -eq 0) { $health=$raw | ConvertFrom-Json; if ($health.status -eq 'ok') { $healthy=$true; break } } } catch { }
  Start-Sleep -Milliseconds 500
}
if (-not $healthy) { throw 'The API did not become ready. Review .runtime/api.error.log and .runtime/worker.error.log.' }
Write-Host "Boutique OS is ready: $address"
Write-Host 'The API and notification worker are running in the background. Stop them using scripts/Stop-Boutique.ps1.'
if (-not $NoBrowser) { Start-Process $address }
