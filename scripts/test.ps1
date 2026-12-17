param(
    [switch]$SkipBackend,
    [switch]$SkipFrontend
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'

function Fail([string]$message) {
    Write-Host "[失败] $message" -ForegroundColor Red
    exit 1
}

function Assert-ExitCode([string]$step) {
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[失败] $step（退出码 $LASTEXITCODE）" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

if (-not $SkipBackend) {
    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
        Fail '缺少命令 uv，请先安装 uv 并加入 PATH'
    }
    Push-Location $backend
    try {
        Write-Host '==> 后端静态检查 ruff check' -ForegroundColor Cyan
        & uv run ruff check .
        Assert-ExitCode 'ruff check'
        Write-Host '==> 后端类型检查 mypy app' -ForegroundColor Cyan
        & uv run mypy app
        Assert-ExitCode 'mypy app'
        Write-Host '==> 后端测试 pytest' -ForegroundColor Cyan
        & uv run pytest
        Assert-ExitCode 'pytest'
    } finally {
        Pop-Location
    }
}

if (-not $SkipFrontend) {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        Fail '缺少命令 node，请安装 Node.js 20+'
    }
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Fail '缺少命令 npm，请安装 Node.js 20+'
    }
    Push-Location $frontend
    try {
        if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
            Write-Host '==> 安装前端依赖' -ForegroundColor Cyan
            & npm install
            Assert-ExitCode 'npm install'
        }
        Write-Host '==> 前端静态检查 lint' -ForegroundColor Cyan
        & npm run lint
        Assert-ExitCode 'npm run lint'
        Write-Host '==> 前端单元测试' -ForegroundColor Cyan
        & npm test
        Assert-ExitCode 'npm test'
    } finally {
        Pop-Location
    }
}

Write-Host '全部检查通过' -ForegroundColor Green
