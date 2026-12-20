$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $root 'desktop'

function Fail([string]$message) {
    Write-Host "[错误] $message" -ForegroundColor Red
    exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Fail '缺少命令 node，请安装 Node.js 20+'
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Fail '缺少命令 npm，请安装 Node.js 20+'
}

Push-Location $desktop
try {
    if (-not (Test-Path (Join-Path $desktop 'node_modules'))) {
        Write-Host '==> 安装 Tauri CLI 依赖' -ForegroundColor Cyan
        & npm install
        if ($LASTEXITCODE -ne 0) {
            Fail "npm install 失败（退出码 $LASTEXITCODE）"
        }
    }
    Write-Host '==> 启动 Tauri 开发模式' -ForegroundColor Cyan
    & npm run dev
    if ($LASTEXITCODE -ne 0) {
        Fail "npm run dev 失败（退出码 $LASTEXITCODE）"
    }
} finally {
    Pop-Location
}
