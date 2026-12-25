const { spawnSync } = require('node:child_process');
const path = require('node:path');
require('./test-env.cjs');

function run(file, args) {
  const result = spawnSync(process.execPath, [path.resolve(file), ...args], {
    stdio: 'inherit',
    env: process.env
  });
  if (result.error) console.error(result.error.message);
  return result.status ?? 1;
}

const migration = run('node_modules/prisma/build/index.js', ['migrate', 'deploy']);
if (migration !== 0) process.exit(migration);
process.exit(run('node_modules/jest/bin/jest.js', ['--runInBand', '--testTimeout=60000', ...process.argv.slice(2)]));
