import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { findIntegrationTests, leakedSecrets, PLATFORM_TEST_FOLDERS, readGuardedValues, ROOT, SECRET_GUARD_FILE_VAR, secretsToFind } from '../run-platform-integration-tests.ts'
import { SECRET_GUARD_FILE_VAR as HELPER_VAR } from '../../apps/platform-api/test/helpers/secret-guard.ts'

const SCRIPT = join(ROOT, 'scripts/run-platform-integration-tests.ts')

async function run(env: Record<string, string>, args: string[] = []) {
  const proc = Bun.spawn([process.execPath, SCRIPT, ...args], { cwd: ROOT, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

describe('test:platform runner', () => {
  test('searches packages/db and apps/platform-api', () => {
    expect(PLATFORM_TEST_FOLDERS).toEqual(['packages/db', 'apps/platform-api', 'infra/dr'])
  })

  test('finds the integration test files, sorted, and nothing else', () => {
    const files = findIntegrationTests()
    expect(files).toContain('packages/db/test/rls.integration.ts')
    expect(files).toContain('packages/db/test/migrate.integration.ts')
    expect(files.every((f) => f.endsWith('.integration.ts'))).toBe(true)
    expect(files.some((f) => f.includes('node_modules'))).toBe(false)
    expect([...files].sort()).toEqual(files)
  })

  test('without TEST_DATABASE_URL it exits 1 with the message', async () => {
    const r = await run({})
    expect(r.code).toBe(1)
    expect(r.stderr.trim()).toBe('TEST_DATABASE_URL is not set or not reachable; start PostgreSQL (docs/cloud/database.md)')
  })

  test('with an unreachable TEST_DATABASE_URL it exits 1 with the same message', async () => {
    const r = await run({ TEST_DATABASE_URL: 'postgres://nexgile:nexgile-dev@127.0.0.1:1/postgres' })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('TEST_DATABASE_URL is not set or not reachable')
    expect(r.stdout + r.stderr).not.toContain('nexgile-dev')
  })

  test('--list prints the files without a database', async () => {
    const r = await run({}, ['--list'])
    expect(r.code).toBe(0)
    expect(r.stdout.trim().split('\n')).toEqual(findIntegrationTests())
  })

  test('looks for the local password and the password of each database URL', () => {
    const secrets = secretsToFind({
      TEST_DATABASE_URL: 'postgres://admin:s3cret-admin@h/postgres',
      DATABASE_URL: 'postgres://app:app-pass@h/db',
      DATABASE_SYSTEM_URL: 'postgres://sys@h/db',
      OTHER: 'postgres://x:not-a-db-var@h/db',
    })
    expect(secrets.sort()).toEqual(['app-pass', 'nexgile-dev', 's3cret-admin'])
    expect(leakedSecrets('connected as app:app-pass@h', secrets)).toEqual(['app-pass'])
    expect(leakedSecrets('all clean', secrets)).toEqual([])
  })

  test('the log guard file: one value per line, short lines ignored, the same variable as the test helper (PLT-09)', () => {
    expect(SECRET_GUARD_FILE_VAR).toBe(HELPER_VAR)
    const dir = mkdtempSync(join(tmpdir(), 'guard-test-'))
    try {
      const file = join(dir, 'values.txt')
      expect(readGuardedValues(file)).toEqual([])
      const v = 'Zq8xLr2mNw4vBp6tYk0sHc3jFg5dAe7uWi9oQl1n'
      writeFileSync(file, `${v}\n${v}\nshort\n\n`)
      expect(readGuardedValues(file)).toEqual([v])
      expect(leakedSecrets(`log line with ${v}`, readGuardedValues(file))).toEqual([v])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
