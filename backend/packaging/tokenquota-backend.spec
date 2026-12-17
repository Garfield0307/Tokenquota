# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path

from PyInstaller.utils.hooks import collect_submodules

spec_dir = Path(SPECPATH)
backend_dir = spec_dir.parent
alembic_dir = backend_dir / "alembic"

datas = []
for source in sorted(alembic_dir.rglob("*")):
    if not source.is_file() or "__pycache__" in source.parts or source.suffix == ".pyc":
        continue
    relative = source.relative_to(alembic_dir)
    dest_dir = (Path("alembic") / relative.parent).as_posix()
    datas.append((str(source), dest_dir))

hiddenimports = [
    "app.models",
    "alembic.runtime.migration",
    "sqlalchemy.dialects.sqlite",
    "sqlalchemy.dialects.sqlite.pysqlite",
    *collect_submodules("uvicorn"),
]

a = Analysis(
    [str(backend_dir / "app" / "sidecar.py")],
    pathex=[str(backend_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "app.testing",
        "tests",
        "pytest",
        "_pytest",
        "respx",
        "mypy",
        "ruff",
    ],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

icon_path = backend_dir.parent / "frontend" / "build" / "icon.ico"

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="tokenquota-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    version=str(spec_dir / "version_info.txt"),
    icon=str(icon_path) if icon_path.exists() else None,
)
