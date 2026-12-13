# Desktop Billing — Installer Local AI (Ollama) Setup & Hardware Check (Windows PowerShell)
# Multitasking-aware: reserves >= 60% of system RAM (minimum 4 GB) for OS & other apps.
$ErrorActionPreference = "Stop"

$ConfigDir = Join-Path $env:APPDATA "desktop-billing"
$ConfigFile = Join-Path $ConfigDir "ai-install.json"
New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null

function Write-AiState([bool]$Enabled, [string]$Choice, [string]$Model) {
    $Json = @{
        aiEnabled = $Enabled
        aiInstallChoice = $Choice
        aiModel = $Model
    } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($ConfigFile, $Json + "`n", [System.Text.UTF8Encoding]::new($false))
}

Write-Host "============================================================"
Write-Host "  Desktop Billing — Optional Local AI Assistant Setup"
Write-Host "============================================================"
Write-Host "Local AI runs privately on your computer via Ollama (no cloud fees)."
Write-Host "You can turn it ON or OFF anytime later in Settings -> General."
Write-Host ""

$WantAi = Read-Host "Do you want Local AI help enabled on this computer? [y/N]"
if ($WantAi -notmatch '^(y|yes)$') {
    Write-AiState -Enabled $false -Choice "disabled" -Model ""
    Write-Host ""
    Write-Host "Local AI is turned OFF. Your billing app will run with minimal RAM."
    Write-Host "Tip: You can enable Local AI anytime in Settings -> General."
    exit 0
}

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Write-AiState -Enabled $false -Choice "enabled" -Model ""
    Write-Host ""
    Write-Host "Ollama is not installed on this computer."
    Write-Host "Please download and install Ollama from: https://ollama.com/download"
    Write-Host "  Windows winget option: winget install Ollama.Ollama"
    Write-Host "After installing Ollama, re-run this script or enable AI in Settings -> General."
    exit 0
}

$TotalRamMb = [math]::Floor((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1MB)
$SystemDriveName = ($env:SystemDrive.TrimEnd(':'))
$FreeDiskMb = [math]::Floor((Get-PSDrive -Name $SystemDriveName).Free / 1MB)
$CpuCores = (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors

$SixtyPct = [math]::Ceiling($TotalRamMb * 0.60)
$HeadroomMb = [math]::Max(4096, $SixtyPct)
$SafeAiMb = [math]::Max(0, $TotalRamMb - $HeadroomMb)

Write-Host ""
Write-Host "Detected System Specs:"
Write-Host "  Total RAM              : $TotalRamMb MB"
Write-Host "  Reserved for Multitask : $HeadroomMb MB (>= 60% / min 4 GB)"
Write-Host "  Safe AI RAM Budget     : $SafeAiMb MB"
Write-Host "  CPU Cores              : $CpuCores"
Write-Host "  Free Disk Space (${SystemDriveName}:)   : $FreeDiskMb MB"
Write-Host ""

$Model = ""
if ($TotalRamMb -lt 6144 -or $SafeAiMb -lt 1536) {
    Write-Host "Recommendation: Keep Local AI OFF (less than 6 GB RAM detected)."
    Write-Host "Running a local LLM here would slow down multitasking with other apps."
    Write-AiState -Enabled $false -Choice "disabled" -Model ""
    exit 0
} elseif ($FreeDiskMb -lt 3072) {
    Write-Host "Recommendation: Free at least 3 GB of disk space before downloading a local model."
    Write-AiState -Enabled $false -Choice "disabled" -Model ""
    exit 0
} elseif ($SafeAiMb -ge 5600 -and $FreeDiskMb -ge 8192) {
    $Model = "qwen2.5:7b"
    Write-Host "Recommended Model: $Model (Standard Multitasking Tier, ~4.8 GB RAM)"
} elseif ($SafeAiMb -ge 3400 -and $FreeDiskMb -ge 5120) {
    $Model = "qwen2.5:3b"
    Write-Host "Recommended Model: $Model (Balanced Multitasking Tier, ~2.2 GB RAM)"
} else {
    $Model = "qwen2.5:1.5b"
    Write-Host "Recommended Model: $Model (Ultra-Light Multitasking Tier, ~1.1 GB RAM)"
}

Write-Host ""
$ConfirmPull = Read-Host "Download '$Model' with Ollama now? [Y/n]"
if ($ConfirmPull -match '^(n|no)$') {
    Write-AiState -Enabled $false -Choice "disabled" -Model ""
    Write-Host "Skipped model download. You can enable Local AI anytime in Settings -> General."
    exit 0
}

Write-Host "Downloading $Model via Ollama..."
& ollama pull $Model
if ($LASTEXITCODE -ne 0) {
    Write-AiState -Enabled $false -Choice "enabled" -Model ""
    Write-Host "Download failed (exit code $LASTEXITCODE). Please ensure Ollama is running and retry in Settings -> General."
    exit 1
}

Write-AiState -Enabled $true -Choice "enabled" -Model $Model
Write-Host ""
Write-Host "Local AI is ready with '$Model'."
Write-Host "Tip: You can disable Local AI anytime in Settings -> General."
