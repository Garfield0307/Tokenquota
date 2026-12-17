param(
    [ValidateSet('all', 'installer', 'portable', 'dir')]
    [string]$Target = 'all',
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$backendExe = Join-Path $backend 'dist\tokenquota-backend.exe'

function Fail([string]$message, [int]$code = 1) {
    Write-Host "[错误] $message" -ForegroundColor Red
    exit $code
}

function Assert-ExitCode([string]$step) {
    if ($LASTEXITCODE -ne 0) {
        Fail "$step 失败（退出码 $LASTEXITCODE）"
    }
}

foreach ($command in @('node', 'npm', 'uv')) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        Fail "缺少命令 $command，请先按 README 安装开发环境"
    }
}

Write-Host '==> 检查版本一致性' -ForegroundColor Cyan
& node (Join-Path $root 'scripts\version-check.mjs')
Assert-ExitCode '版本一致性检查'

$version = (Get-Content (Join-Path $frontend 'package.json') -Raw | ConvertFrom-Json).version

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
    if (-not (Test-Path $backendExe)) {
        Fail "未生成后端可执行文件: $backendExe"
    }
} finally {
    Pop-Location
}

Push-Location $frontend
try {
    if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
        Write-Host '==> 安装前端依赖' -ForegroundColor Cyan
        & npm install
        Assert-ExitCode 'npm install'
    }
    if (-not $SkipTests) {
        Write-Host '==> 前端静态检查' -ForegroundColor Cyan
        & npm run lint
        Assert-ExitCode 'npm run lint'
        Write-Host '==> 前端测试' -ForegroundColor Cyan
        & npm test
        Assert-ExitCode 'npm test'
    }
    if (-not $env:ELECTRON_MIRROR) {
        $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
    }
    if (-not $env:ELECTRON_BUILDER_BINARIES_MIRROR) {
        $env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
    }
    Write-Host "==> 构建 Electron 应用（目标: $Target）" -ForegroundColor Cyan
    switch ($Target) {
        'all' { & npx electron-builder --win --x64 }
        'installer' { & npx electron-builder --win nsis --x64 }
        'portable' { & npx electron-builder --win portable --x64 }
        'dir' { & npx electron-builder --win --x64 --dir }
    }
    Assert-ExitCode 'electron-builder 打包'
} finally {
    Pop-Location
}

$release = Join-Path $frontend 'release'
$expected = @()
if ($Target -in @('all', 'dir')) {
    $expected += Join-Path $release 'win-unpacked\TokenQuota.exe'
}
if ($Target -in @('all', 'installer')) {
    $expected += Join-Path $release "TokenQuota-$version-x64-setup.exe"
}
if ($Target -in @('all', 'portable')) {
    $expected += Join-Path $release "TokenQuota-$version-x64-portable.exe"
}
foreach ($artifact in $expected) {
    if (-not (Test-Path $artifact)) {
        Fail "打包完成但未找到预期产物: $artifact"
    }
}

Write-Host ''
Write-Host '打包完成，产物如下：' -ForegroundColor Green
Write-Host ("  后端可执行文件: {0} ({1:N1} MB)" -f $backendExe, ((Get-Item $backendExe).Length / 1MB))
foreach ($artifact in $expected) {
    Write-Host ("  {0} ({1:N1} MB)" -f $artifact, ((Get-Item $artifact).Length / 1MB))
}
if ($Target -in @('all', 'installer')) {
    Write-Host ("  安装包产物: {0}" -f (Join-Path $release "TokenQuota-$version-x64-setup.exe"))
}
Write-Host ''
Write-Host '提示：未配置代码签名，首次运行安装包/便携版可能出现 SmartScreen 提示；详见 开发文档\打包与本地测试说明.md'
