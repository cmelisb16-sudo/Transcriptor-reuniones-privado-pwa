[CmdletBinding()]
param(
    [string]$WhisperBin = ".\modelos-whisper\whisper-server.exe",
    [string]$ModelPath = ".\modelos-whisper\ggml-large-v3-turbo-q5_0.bin",
    [string]$HostAddr = "127.0.0.1",
    [int]$Port = 8178,
    [string]$Language = "es"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $WhisperBin)) {
    Write-Host "No se encontró el binario de whisper-server en: $WhisperBin" -ForegroundColor Red
    Write-Host "Descarga la versión CUDA para Windows (compatible con NVIDIA RTX 3060) desde los lanzamientos oficiales de ggml-org/whisper.cpp." -ForegroundColor Yellow
    exit 1
}

if (-not (Test-Path -LiteralPath $ModelPath)) {
    Write-Host "No se encontró el modelo GGML en: $ModelPath" -ForegroundColor Red
    Write-Host "Descarga, por ejemplo, ggml-large-v3-turbo-q5_0.bin o ggml-medium.bin y colócalo en .\modelos-whisper\" -ForegroundColor Yellow
    exit 1
}

if ($HostAddr -ne "127.0.0.1" -and $HostAddr -ne "localhost") {
    Write-Warning "Por privacidad, se recomienda mantener -HostAddr en 127.0.0.1 para que solo el servidor Node local acceda a Whisper."
}

$hora = Get-Date -Format "HH:mm:ss"
Write-Host "[$hora] Iniciando whisper-server local (idioma: $Language) en http://${HostAddr}:${Port}" -ForegroundColor Cyan
Write-Host "[$hora] Modelo: $ModelPath" -ForegroundColor Gray
Write-Host "[$hora] Privacidad: sin persistencia de audio en disco." -ForegroundColor Green

& $WhisperBin -m $ModelPath --host $HostAddr --port $Port -l $Language
