#!/usr/bin/env node
/**
 * Hard quality gate for every agent change.
 *
 * Runs the repo's real checks (lint, typecheck, tests) and exits non-zero on
 * ANY error. Warnings are allowed (the repo's lint gate is 0 errors). This is
 * the guarantee that a change is not a "fake commit": it must build, typecheck
 * and pass the suite before it can be pushed.
 *
 *   node scripts/quality-gate.mjs            # all workspaces
 *   node scripts/quality-gate.mjs --quick    # lint + typecheck only
 */
import { spawnSync } from 'node:child_process'

const quick = process.argv.includes('--quick')
const steps = quick
  ? [['lint', 'npm', ['run', 'lint']], ['typecheck', 'npm', ['run', 'typecheck']]]
  : [['lint', 'npm', ['run', 'lint']], ['typecheck', 'npm', ['run', 'typecheck']], ['test', 'npm', ['run', 'test']]]

let failed = 0
for (const [name, cmd, args] of steps) {
  process.stdout.write(`\n[gated] ${name}\n`)
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) {
    process.stderr.write(`[gated] FAILED: ${name} (exit ${r.status})\n`)
    failed++
  }
}
if (failed) {
  process.stderr.write(`\n[gated] ${failed} step(s) failed. Nothing was pushed.\n`)
  process.exit(1)
}
process.stdout.write('\n[gated] all checks passed.\n')