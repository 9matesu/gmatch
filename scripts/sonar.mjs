#!/usr/bin/env node
/**
 * Run the SonarQube scanner when a server and token are configured.
 *
 *   SONAR_TOKEN=xxx SONAR_HOST=https://sonarcloud.io node scripts/sonar.mjs
 *
 * If SONAR_TOKEN is missing it prints what to do and exits 0 (the offline
 * quality gate is scripts/quality-gate.mjs).
 */
import { spawnSync } from 'node:child_process'

const token = process.env.SONAR_TOKEN
const host = process.env.SONAR_HOST || 'https://sonarcloud.io'
if (!token) {
  console.log('[sonar] SONAR_TOKEN not set. Create a project on SonarCloud, export SONAR_TOKEN, then rerun.')
  console.log('[sonar] Offline guarantee: node scripts/quality-gate.mjs')
  process.exit(0)
}
const scanner = process.platform === 'win32' ? 'sonar-scanner.bat' : 'sonar-scanner'
const r = spawnSync(scanner, [
  `-Dsonar.host.url=${host}`,
  `-Dsonar.token=${token}`,
], { stdio: 'inherit', shell: process.platform === 'win32' })
process.exit(r.status ?? 1)