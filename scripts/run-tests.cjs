'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Every test process gets this preload. Tests must inject a mock fetch; an
// accidentally constructed live client cannot reach the tax portal or a proxy.
if (process.env.BBPOS_TEST_CHILD === '1') {
  const blocked = () => { throw new Error('NETWORK_DISABLED_IN_OFFLINE_TESTS'); };
  globalThis.fetch = blocked;
  require('node:net').Socket.prototype.connect = blocked;
  require('node:tls').connect = blocked;
  require('node:http').request = blocked;
  require('node:http').get = blocked;
  require('node:https').request = blocked;
  require('node:https').get = blocked;
} else {
  const root = path.resolve(__dirname, '..');
  const testDirectory = path.join(root, '.test-build', 'test');
  const files = fs.readdirSync(testDirectory).filter((name) => name.endsWith('.test.js')).sort();
  if (!files.length) throw new Error('No compiled tests found. Run npm test.');

  let failures = 0;
  let passed = 0;
  for (const name of files) {
    const result = spawnSync(process.execPath, ['--unhandled-rejections=strict', '--require', __filename, path.join(testDirectory, name)], {
      cwd: root,
      env: { ...process.env, BBPOS_TEST_CHILD: '1' },
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
    });
    process.stdout.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    if (result.error || result.status !== 0) {
      failures++;
      console.error(`FAIL ${name}: ${result.error ? result.error.message : `exit ${result.status}`}`);
    } else {
      passed += (result.stdout.match(/^ok - /gm) || []).length;
    }
  }
  console.log(`\nOffline verification: ${files.length} test files, ${passed} checks passed, ${failures} failing files.`);
  process.exitCode = failures ? 1 : 0;
}
