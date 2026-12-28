#!/usr/bin/env node
/**
 * Runs Vitest inside Electron (ELECTRON_RUN_AS_NODE=1) instead of plain Node.
 *
 * better-sqlite3 is a native module that must be compiled for a single ABI.
 * We rebuild it for Electron (electron-rebuild) so the app can load it, which
 * means plain `node` — and therefore a plain `vitest` run — can no longer
 * dlopen it. Running the tests as Electron-as-Node keeps both the dev app and
 * the test suite working with one build.
 *
 * All arguments are forwarded to vitest:
 *
 *   node scripts/run-tests.mjs            # watch mode
 *   node scripts/run-tests.mjs run        # single run
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

const electronBin = require('electron') // absolute path to the electron binary
const vitestBin = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs')

const child = spawn(electronBin, [vitestBin, ...process.argv.slice(2)], {
  cwd: projectRoot,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  stdio: 'inherit',
  windowsHide: true
})

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 1)
})
