# Cài plugin LT cho người dùng Windows hiện tại (không cần quyền admin).
param([Parameter(Mandatory)][ValidateSet('ae','pre')][string]$App)
$ErrorActionPreference = 'Stop'
try {
  if ($App -eq 'ae') { $id = 'com.ltstudio.publisher'; $name = 'LT Publisher'; $adobe = 'After Effects' }
  else { $id = 'com.ltstudio.library'; $name = 'LT Library'; $adobe = 'Premiere Pro' }
  $src = Join-Path $PSScriptRoot $id
  if (-not (Test-Path -LiteralPath (Join-Path $src 'CSXS\manifest.xml'))) { throw "Thiếu thư mục $id. Hãy giải nén / chép lại đủ cả bộ cài." }

  # Cho phép plugin nội bộ (chưa ký số) chạy trong Adobe
  foreach ($v in 9..16) {
    $key = "HKCU:\Software\Adobe\CSXS.$v"
    if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
    Set-ItemProperty -Path $key -Name 'PlayerDebugMode' -Value '1' -Type String
  }

  $target = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
  New-Item -ItemType Directory -Force $target | Out-Null
  $dst = Join-Path $target $id
  if (Test-Path -LiteralPath $dst) {
    # Bản cài dạng liên kết (junction): chỉ gỡ liên kết, không xoá mã nguồn mà nó trỏ tới.
    if ((Get-Item -LiteralPath $dst -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { [IO.Directory]::Delete($dst, $false) }
    else { Remove-Item -LiteralPath $dst -Recurse -Force }
  }
  Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
  Get-ChildItem -LiteralPath $dst -Recurse -File | Unblock-File

  Write-Host ''
  Write-Host "Đã cài $name cho $adobe." -ForegroundColor Green
  Write-Host "Tắt hẳn rồi mở lại $adobe, sau đó vào: Window > Extensions > $name"
} catch {
  Write-Host ''
  Write-Host "Cài không thành công: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
