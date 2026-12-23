import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, '..');
const outDir = path.join(appRoot, '.tmp-test-build');
const tscScript = path.join(appRoot, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });

let exitCode = 0;
try {
  const compileArgs = [
    tscScript,
    'src/lib/surahs.ts',
    'src/lib/contracts.ts',
    'src/lib/payoutIdempotency.ts',
    'src/lib/circleQueueDraftStore.ts',
    'src/lib/offlineQueueLogic.ts',
    '--outDir',
    outDir,
    '--module',
    'commonjs',
    '--target',
    'es2020',
    '--moduleResolution',
    'node',
    '--esModuleInterop',
    '--skipLibCheck',
  ];

  const compile = spawnSync(process.execPath, compileArgs, {
    cwd: appRoot,
    stdio: 'inherit',
  });
  if (compile.status !== 0) {
    exitCode = compile.status || 1;
  } else {
    const run = spawnSync(process.execPath, ['--test', 'tests/contracts.test.mjs', 'tests/payoutIdempotency.test.mjs'], {
      cwd: appRoot,
      stdio: 'inherit',
    });
    exitCode = run.status || 0;
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

process.exit(exitCode);
