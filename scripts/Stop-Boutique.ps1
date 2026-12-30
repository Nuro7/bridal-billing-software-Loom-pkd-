$ErrorActionPreference='Stop'
$projectRoot=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$processFile=Join-Path $projectRoot '.runtime\app-processes.json'
if (Test-Path -LiteralPath $processFile) {
  $records=Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json
  foreach ($name in @('api','worker')) {
    $processId=$records.$name
    if (-not $processId) { continue }
    $process=Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
    $expected=Join-Path $projectRoot $(if ($name -eq 'api') { 'apps\api\dist\server.js' } else { 'apps\api\dist\worker.js' })
    if ($process -and $process.CommandLine -like "*$expected*") { Stop-Process -Id $processId; Write-Host "Stopped $name." }
  }
}
Write-Host 'The local database is left running to preserve other open connections.'
