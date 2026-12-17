'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const scripts = [
  'p5_accounts_flow.js',
  'p5_lifecycle_data.js',
  'p5_notifications.js',
];

let failed = 0;
for (const name of scripts) {
  console.log(`\n===== ${name} =====`);
  const started = Date.now();
  const result = spawnSync(process.execPath, [path.join(__dirname, name)], {
    cwd: path.resolve(__dirname, '..', '..'),
    stdio: 'inherit',
    timeout: 180000,
  });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status !== 0) {
    failed += 1;
    console.error(`FAILED ${name} (${elapsed}s, status=${result.status}, signal=${result.signal})`);
  } else {
    console.log(`PASSED ${name} (${elapsed}s)`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} integration script(s) failed`);
  process.exit(1);
}
console.log('\nAll Phase 5 integration flows passed.');
