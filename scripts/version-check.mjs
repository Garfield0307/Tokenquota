import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

const problems = [];

const frontendPackage = JSON.parse(read('frontend/package.json'));
const frontendVersion = String(frontendPackage.version || '').trim();

const pyproject = read('backend/pyproject.toml');
const pyprojectMatch = pyproject.match(/^version\s*=\s*"([^"]+)"/m);
const backendVersion = pyprojectMatch ? pyprojectMatch[1] : '';

const initSource = read('backend/app/__init__.py');
const initMatch = initSource.match(/__version__\s*=\s*"([^"]+)"/);
const initVersion = initMatch ? initMatch[1] : '';

if (!/^\d+\.\d+\.\d+$/.test(frontendVersion)) {
  problems.push(`frontend/package.json 版本格式不合法: ${frontendVersion || '(空)'}`);
}
if (frontendVersion !== backendVersion) {
  problems.push(`frontend/package.json (${frontendVersion}) 与 backend/pyproject.toml (${backendVersion}) 不一致`);
}
if (frontendVersion !== initVersion) {
  problems.push(`frontend/package.json (${frontendVersion}) 与 backend/app/__init__.py (${initVersion}) 不一致`);
}

const desktopPackage = JSON.parse(read('desktop/package.json'));
const desktopVersion = String(desktopPackage.version || '').trim();
if (desktopVersion !== frontendVersion) {
  problems.push(`desktop/package.json (${desktopVersion || '(空)'}) 与 frontend/package.json (${frontendVersion}) 不一致`);
}
const tauriConfig = JSON.parse(read('desktop/src-tauri/tauri.conf.json'));
const tauriVersion = String(tauriConfig.version || '').trim();
if (tauriVersion !== frontendVersion) {
  problems.push(`desktop/src-tauri/tauri.conf.json (${tauriVersion || '(空)'}) 与 frontend/package.json (${frontendVersion}) 不一致`);
}
const cargoToml = read('desktop/src-tauri/Cargo.toml');
const cargoPackage = cargoToml.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);
const cargoVersion = cargoPackage ? cargoPackage[1] : '';
if (cargoVersion !== frontendVersion) {
  problems.push(`desktop/src-tauri/Cargo.toml (${cargoVersion || '(空)'}) 与 frontend/package.json (${frontendVersion}) 不一致`);
}

const versionInfo = read('backend/packaging/version_info.txt');
const [major, minor, patch] = frontendVersion.split('.').map((part) => Number(part));
const tuplePattern = `\\(\\s*${major}\\s*,\\s*${minor}\\s*,\\s*${patch}\\s*,\\s*0\\s*\\)`;
if (!new RegExp(`filevers=${tuplePattern}`).test(versionInfo)) {
  problems.push(`backend/packaging/version_info.txt 的 filevers 与 ${frontendVersion} 不一致`);
}
if (!new RegExp(`prodvers=${tuplePattern}`).test(versionInfo)) {
  problems.push(`backend/packaging/version_info.txt 的 prodvers 与 ${frontendVersion} 不一致`);
}
for (const field of ['FileVersion', 'ProductVersion']) {
  if (!versionInfo.includes(`StringStruct('${field}', '${frontendVersion}')`)) {
    problems.push(`backend/packaging/version_info.txt 的 ${field} 应为 ${frontendVersion}`);
  }
}

if (problems.length > 0) {
  console.error('版本一致性检查失败：');
  for (const problem of problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}

console.log(`版本一致: ${frontendVersion}`);
