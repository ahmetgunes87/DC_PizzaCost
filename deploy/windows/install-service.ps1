<#
  Maliyet Yönetimi uygulamasını Windows servisi olarak kurar (NSSM ile).
  Yönetici PowerShell'de, proje klasöründen çalıştırın:
    powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1

  - NSSM (Non-Sucking Service Manager) yoksa nssm.cc'den indirir.
  - Servis adı: CostApp · bilgisayar açılınca otomatik başlar · çökerse yeniden başlar.
  - Günlükler: <proje>\logs\
  Kaldırmak için:  nssm stop CostApp; nssm remove CostApp confirm
#>
param(
  [string]$ServiceName = 'CostApp',
  [string]$AppDir = (Resolve-Path "$PSScriptRoot\..\..").Path
)

$ErrorActionPreference = 'Stop'

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Bu betiği yönetici olarak çalıştırın.'
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Node.js bulunamadı. https://nodejs.org adresinden LTS sürümünü kurun.' }
Write-Host "Node: $node ($(node -v))"

if (-not (Test-Path "$AppDir\.env")) { throw ".env bulunamadı: $AppDir\.env  (.env.example'dan kopyalayıp doldurun)" }
if (-not (Test-Path "$AppDir\dist\index.html")) { throw "Derleme yok. Önce 'npm run build' çalıştırın." }

# NSSM
$nssm = (Get-Command nssm -ErrorAction SilentlyContinue).Source
if (-not $nssm) {
  $toolDir = "$AppDir\deploy\windows\tools"
  $nssm = "$toolDir\nssm.exe"
  if (-not (Test-Path $nssm)) {
    Write-Host 'NSSM indiriliyor...'
    New-Item -ItemType Directory -Force -Path $toolDir | Out-Null
    $zip = "$env:TEMP\nssm.zip"
    Invoke-WebRequest -Uri 'https://nssm.cc/release/nssm-2.24.zip' -OutFile $zip
    Expand-Archive -Path $zip -DestinationPath "$env:TEMP\nssm" -Force
    Copy-Item "$env:TEMP\nssm\nssm-2.24\win64\nssm.exe" $nssm
  }
}

$logDir = "$AppDir\logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

if (Get-Service $ServiceName -ErrorAction SilentlyContinue) {
  Write-Host "Mevcut '$ServiceName' servisi güncelleniyor..."
  & $nssm stop $ServiceName | Out-Null
} else {
  & $nssm install $ServiceName $node 'server\index.js' | Out-Null
}

& $nssm set $ServiceName Application $node | Out-Null
& $nssm set $ServiceName AppParameters 'server\index.js' | Out-Null
& $nssm set $ServiceName AppDirectory $AppDir | Out-Null
& $nssm set $ServiceName DisplayName 'Maliyet Yönetimi (cost-app)' | Out-Null
& $nssm set $ServiceName Description 'Restoran maliyet yönetimi web uygulaması (Node.js + MS SQL)' | Out-Null
& $nssm set $ServiceName Start SERVICE_AUTO_START | Out-Null
& $nssm set $ServiceName AppStdout "$logDir\app.log" | Out-Null
& $nssm set $ServiceName AppStderr "$logDir\app-error.log" | Out-Null
& $nssm set $ServiceName AppRotateFiles 1 | Out-Null
& $nssm set $ServiceName AppRotateBytes 10485760 | Out-Null
& $nssm set $ServiceName AppExit Default Restart | Out-Null
& $nssm set $ServiceName AppEnvironmentExtra 'NODE_ENV=production' | Out-Null

& $nssm start $ServiceName | Out-Null
Start-Sleep -Seconds 3
Get-Service $ServiceName | Format-Table Name, Status, StartType

try {
  $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3001/api/health' -TimeoutSec 10
  Write-Host "Uygulama çalışıyor: $($r.Content)" -ForegroundColor Green
} catch {
  if ($_.Exception.Response.StatusCode.value__ -eq 401) {
    Write-Host 'Uygulama çalışıyor (Basic Auth koruması açık).' -ForegroundColor Green
  } else {
    Write-Warning "Uygulamaya ulaşılamadı. Günlüklere bakın: $logDir"
  }
}
