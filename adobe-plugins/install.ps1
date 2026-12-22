# Cài 2 extension LT Publisher (After Effects) và LT Library (Premiere Pro) cho user hiện tại.

# Chạy:  powershell -ExecutionPolicy Bypass -File install.ps1

# Tùy chọn -Dev: tạo liên kết (junction) tới thư mục mã nguồn thay vì copy, để sửa code là thấy ngay.

param([switch]$Dev)

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot



$exts = @(

  @{ Folder = 'lt-publisher-ae'; Id = 'com.ltstudio.publisher' },

  @{ Folder = 'lt-library-ppro'; Id = 'com.ltstudio.library' }

)



# 1. Chép phần dùng chung vào từng extension

foreach ($e in $exts) {

  $src = Join-Path $root $e.Folder

  New-Item -ItemType Directory -Force (Join-Path $src 'client\lib') | Out-Null

  Copy-Item (Join-Path $root 'shared\cep.js') (Join-Path $src 'client\lib\cep.js') -Force

  Copy-Item (Join-Path $root 'shared\style.css') (Join-Path $src 'client\lib\style.css') -Force

  Copy-Item (Join-Path $root 'shared\json.jsx') (Join-Path $src 'host\json.jsx') -Force

}



# 2. Cho phép extension chưa ký chạy (PlayerDebugMode) cho các phiên bản CEP

foreach ($v in 9..14) {

  $key = "HKCU:\Software\Adobe\CSXS.$v"

  if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }

  Set-ItemProperty -Path $key -Name 'PlayerDebugMode' -Value '1' -Type String

}



# 3. Cài vào thư mục extension của CEP

$target = Join-Path $env:APPDATA 'Adobe\CEP\extensions'

New-Item -ItemType Directory -Force $target | Out-Null

foreach ($e in $exts) {

  $src = Join-Path $root $e.Folder

  $dst = Join-Path $target $e.Id

  if (Test-Path -LiteralPath $dst) {
    # Bản cài dạng liên kết (junction): chỉ gỡ liên kết, không xoá mã nguồn mà nó trỏ tới.
    if ((Get-Item -LiteralPath $dst -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { [IO.Directory]::Delete($dst, $false) }
    else { Remove-Item -LiteralPath $dst -Recurse -Force }
  }

  if ($Dev) {

    New-Item -ItemType Junction -Path $dst -Target $src | Out-Null

    Write-Host "Liên kết: $dst -> $src"

  } else {

    Copy-Item $src $dst -Recurse -Force

    Write-Host "Đã cài: $dst"

  }

}



Write-Host ''

Write-Host 'Xong. Khởi động lại After Effects / Premiere Pro, rồi mở:'

Write-Host '  After Effects: Window > Extensions > LT Publisher'

Write-Host '  Premiere Pro:  Window > Extensions > LT Library'

