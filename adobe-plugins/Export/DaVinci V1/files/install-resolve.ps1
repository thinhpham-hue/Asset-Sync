# Cài LT Library cho DaVinci Resolve Studio (Windows).
# Chạy:            powershell -ExecutionPolicy Bypass -File install-resolve.ps1
# Đóng gói bộ cài: powershell -ExecutionPolicy Bypass -File install-resolve.ps1 -Pack "Export\DaVinci V1"
param([string]$Pack)
$ErrorActionPreference = 'Stop'
$id = 'com.ltstudio.library.resolve'
$root = $PSScriptRoot

# Gộp phần riêng của Resolve với giao diện dùng chung của bản Premiere.
function New-PluginFolder([string]$to) {
  if (Test-Path -LiteralPath $to) { Remove-Item -LiteralPath $to -Recurse -Force }
  $ready = Join-Path $root $id
  if (Test-Path -LiteralPath $ready) { Copy-Item -LiteralPath $ready $to -Recurse; return }
  Copy-Item -LiteralPath (Join-Path $root 'lt-library-resolve') $to -Recurse
  Copy-Item -LiteralPath (Join-Path $root 'lt-library-ppro\client') (Join-Path $to 'client') -Recurse
  Copy-Item -LiteralPath (Join-Path $root 'shared\cep.js') (Join-Path $to 'client\lib\cep.js') -Force
  Copy-Item -LiteralPath (Join-Path $root 'shared\style.css') (Join-Path $to 'client\lib\style.css') -Force
}

if ($Pack) {
  $files = Join-Path $Pack 'files'
  New-Item -ItemType Directory -Force $files | Out-Null
  New-PluginFolder (Join-Path $files $id)
  Copy-Item -LiteralPath $PSCommandPath (Join-Path $files 'install-resolve.ps1') -Force
  Write-Host "Đã đóng gói: $Pack"
  exit 0
}

try {
  $support = Join-Path $env:ProgramData 'Blackmagic Design\DaVinci Resolve\Support'
  if (-not (Test-Path -LiteralPath $support)) { throw 'Máy này chưa cài DaVinci Resolve.' }
  # Module nối với Resolve là của Blackmagic, lấy từ chính bản Resolve trên máy.
  $node = Join-Path $support 'Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node'
  if (-not (Test-Path -LiteralPath $node)) { throw "Không thấy WorkflowIntegration.node của Resolve. Cập nhật DaVinci Resolve rồi cài lại." }
  if (-not (Get-ChildItem (Join-Path $env:ProgramFiles 'Adobe\Adobe After Effects*\Support Files\AfterFX.com') -ErrorAction SilentlyContinue)) {
    Write-Warning 'Không thấy After Effects. Panel cần After Effects để render lower third.'
  }
  $plugins = Join-Path $support 'Workflow Integration Plugins'
  New-Item -ItemType Directory -Force $plugins | Out-Null
  $dst = Join-Path $plugins $id
  New-PluginFolder $dst
  Copy-Item -LiteralPath $node $dst -Force
  Write-Host "Đã cài: $dst"
  Write-Host ''
  Write-Host 'Xong. Khởi động lại DaVinci Resolve Studio, rồi mở: Workspace > Workflow Integrations > LT Library'
} catch {
  Write-Host "LỖI: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Nếu panel LT Library đang mở thì đóng lại rồi cài lại.'
  exit 1
}
