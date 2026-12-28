param(
  [int]$Port = 8765,
  [switch]$DevFrontend
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Python = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $Python)) {
  throw '未找到 .venv。请先运行：uv sync'
}
if (-not (Test-Path (Join-Path $Root 'apps\web\dist\index.html'))) { throw '前端未构建。请进入 apps\web，运行 npm ci 和 npm run build。' }
if ($DevFrontend -and $Port -ne 8765) { throw '开发代理目前使用 8765，请保持默认端口。' }

$env:PYTHONPATH = Join-Path $Root 'apps\server'
Write-Host "启动 EdgeNote 本机服务：http://127.0.0.1:$Port/"
Write-Host '按 Ctrl+C 停止。服务默认只监听本机，不接受局域网访问。'

if ($DevFrontend) {
  $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $npm) { throw '未找到 npm，无法启动 Vite 开发服务器。' }
  $frontend = Join-Path $Root 'apps\web'
  Start-Process -FilePath $npm.Source -ArgumentList 'run','dev' -WorkingDirectory $frontend -WindowStyle Hidden | Out-Null
  Write-Host 'Vite 开发服务器：http://127.0.0.1:5173/（API 代理到 8765）'
}

& $Python -m uvicorn edgenote.app:create_app --factory --host 127.0.0.1 --port $Port
