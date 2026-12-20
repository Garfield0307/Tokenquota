param(
    [switch]$SkipTests,
    [switch]$SkipBackend
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$desktop = Join-Path $root 'desktop'
$tauriDir = Join-Path $desktop 'src-tauri'
$backendExe = Join-Path $backend 'dist\tokenquota-backend.exe'
$resourceDir = Join-Path $tauriDir 'resources\backend'
$resourceExe = Join-Path $resourceDir 'tokenquota-backend.exe'

function Fail([string]$message, [int]$code = 1) {
    Write-Host "[错误] $message" -ForegroundColor Red
    exit $code
}

function Assert-ExitCode([string]$step) {
    if ($LASTEXITCODE -ne 0) {
        Fail "$step 失败（退出码 $LASTEXITCODE）"
    }
}

foreach ($command in @('node', 'npm')) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        Fail "缺少命令 $command，请先安装 Node.js 20+"
    }
}

Write-Host '==> 检查版本一致性' -ForegroundColor Cyan
& node (Join-Path $root 'scripts\version-check.mjs')
Assert-ExitCode '版本一致性检查'

$version = (Get-Content (Join-Path $root 'frontend\package.json') -Raw | ConvertFrom-Json).version

if (-not $SkipBackend) {
    if (-not (Get-Command 'uv' -ErrorAction SilentlyContinue)) {
        Fail '缺少命令 uv，请先安装后端开发环境'
    }
    Push-Location $backend
    try {
        if (-not (Test-Path (Join-Path $backend '.venv\Scripts\python.exe'))) {
            Write-Host '==> 同步后端依赖' -ForegroundColor Cyan
            & uv sync --group dev
            Assert-ExitCode 'uv sync'
        }
        if (-not $SkipTests) {
            Write-Host '==> 后端静态检查' -ForegroundColor Cyan
            & uv run ruff check .
            Assert-ExitCode 'ruff check'
            Write-Host '==> 后端类型检查' -ForegroundColor Cyan
            & uv run mypy app
            Assert-ExitCode 'mypy app'
            Write-Host '==> 后端测试' -ForegroundColor Cyan
            & uv run pytest -q
            Assert-ExitCode 'pytest'
        }
        Write-Host '==> 构建后端可执行文件（PyInstaller）' -ForegroundColor Cyan
        & uv run pyinstaller --clean --noconfirm packaging\tokenquota-backend.spec
        Assert-ExitCode 'PyInstaller 打包'
    } finally {
        Pop-Location
    }
}

if (-not $SkipTests) {
    $frontend = Join-Path $root 'frontend'
    Push-Location $frontend
    try {
        if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
            Write-Host '==> 安装前端依赖' -ForegroundColor Cyan
            & npm install
            Assert-ExitCode 'npm install'
        }
        Write-Host '==> 前端静态检查' -ForegroundColor Cyan
        & npm run lint
        Assert-ExitCode 'npm run lint'
        Write-Host '==> 前端单元测试' -ForegroundColor Cyan
        & npm test
        Assert-ExitCode 'npm test'
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path $backendExe)) {
    Fail "未找到后端可执行文件: $backendExe（请先构建后端或去掉 -SkipBackend）"
}

New-Item -ItemType Directory -Force -Path $resourceDir | Out-Null
Copy-Item -Force $backendExe $resourceExe

Push-Location $desktop
try {
    if (-not (Test-Path (Join-Path $desktop 'node_modules'))) {
        Write-Host '==> 安装桌面壳依赖' -ForegroundColor Cyan
        & npm install
        Assert-ExitCode 'npm install'
    }
    Write-Host '==> 构建 Tauri 应用（NSIS）' -ForegroundColor Cyan
    & npm run build
    Assert-ExitCode 'Tauri 打包'
} finally {
    Pop-Location
}

$installer = Join-Path $tauriDir "target\release\bundle\nsis\TokenQuota_$version`_x64-setup.exe"
$appExe = Join-Path $tauriDir 'target\release\tokenquota.exe'
foreach ($artifact in @($installer, $appExe)) {
    if (-not (Test-Path $artifact)) {
        Fail "打包完成但未找到预期产物: $artifact"
    }
}

$releaseDir = Join-Path $root 'release'
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$setupOut = Join-Path $releaseDir "TokenQuota-$version-x64-setup.exe"
Copy-Item -Force $installer $setupOut

$portableRoot = Join-Path $tauriDir 'target\portable'
$portableApp = Join-Path $portableRoot 'TokenQuota'
if (Test-Path $portableRoot) {
    Remove-Item -Recurse -Force $portableRoot
}
New-Item -ItemType Directory -Force -Path (Join-Path $portableApp 'backend') | Out-Null
Copy-Item -Force $appExe (Join-Path $portableApp 'tokenquota.exe')
Copy-Item -Force $backendExe (Join-Path $portableApp 'backend\tokenquota-backend.exe')
$portableZip = Join-Path $releaseDir "TokenQuota-$version-x64-portable.zip"
Compress-Archive -Path $portableApp -DestinationPath $portableZip -Force

foreach ($artifact in @($setupOut, $portableZip)) {
    if (-not (Test-Path $artifact)) {
        Fail "打包完成但未找到预期产物: $artifact"
    }
}

Write-Host ''
Write-Host '打包完成，产物如下：' -ForegroundColor Green
Write-Host ("  后端可执行文件: {0} ({1:N1} MB)" -f $backendExe, ((Get-Item $backendExe).Length / 1MB))
Write-Host ("  Tauri 主程序: {0} ({1:N1} MB)" -f $appExe, ((Get-Item $appExe).Length / 1MB))
Write-Host ("  安装包产物: {0} ({1:N1} MB)" -f $setupOut, ((Get-Item $setupOut).Length / 1MB))
Write-Host ("  便携版 ZIP: {0} ({1:N1} MB)" -f $portableZip, ((Get-Item $portableZip).Length / 1MB))
