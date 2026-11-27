# Copia os binários verificados do FFmpeg/FFprobe instalados no sistema para src-tauri/binaries/
# permitindo gerar um instalador .exe/.msi único pronto para editores leigos (sob GPL-3.0).
$ErrorActionPreference = "Stop"
$dest = Join-Path $PSScriptRoot "..\src-tauri\binaries"
New-Item -ItemType Directory -Force -Path $dest | Out-Null

$wingetPkg = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
$ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $ffmpeg) {
    $ffmpeg = Get-ChildItem -Path "$wingetPkg\Gyan.FFmpeg*" -Filter "ffmpeg.exe" -Recurse | Select-Object -First 1 -ExpandProperty FullName
}
$ffprobe = (Get-Command ffprobe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $ffprobe) {
    $ffprobe = Get-ChildItem -Path "$wingetPkg\Gyan.FFmpeg*" -Filter "ffprobe.exe" -Recurse | Select-Object -First 1 -ExpandProperty FullName
}

if (-not $ffmpeg -or -not $ffprobe) {
    throw "ffmpeg.exe / ffprobe.exe não encontrados. Rode: winget install Gyan.FFmpeg"
}

Copy-Item $ffmpeg (Join-Path $dest "ffmpeg.exe") -Force
Copy-Item $ffprobe (Join-Path $dest "ffprobe.exe") -Force

Write-Host "Hashes SHA-256 dos binários empacotados (para auditoria):" -ForegroundColor Cyan
Get-FileHash (Join-Path $dest "ffmpeg.exe"), (Join-Path $dest "ffprobe.exe") -Algorithm SHA256 | Format-Table -AutoSize
