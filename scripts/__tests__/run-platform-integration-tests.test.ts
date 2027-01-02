import { describe, expect, test } from 'bun:test'
import { join, relative } from 'node:path'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { COUNT_THE_SAME, doTurn, findIntegrationTests, jobsOf, keepCaptures, KEPT_CAPTURE_DIR, leakedSecrets, LOG_CAPTURE_FILE_VAR, LONG_FILES, OTHER_FILE, PLATFORM_TEST_FOLDERS, readGuardedValues, ROOT, RUNS_ALONE, SECRET_GUARD_FILE_VAR, secretsToFind, shardOf, testCommand, TRACE_CAPTURE_FILE_VAR, turnsOf } from '../run-platform-integration-tests.ts'
import { SECRET_GUARD_FILE_VAR as HELPER_VAR } from '../../apps/platform-api/test/helpers/secret-guard.ts'
import { LOG_CAPTURE_FILE_VAR as LOGGER_VAR } from '../../apps/platform-api/src/observability/logger.ts'
import { TRACE_CAPTURE_FILE_VAR as TRACER_VAR } from '../../apps/platform-api/src/observability/tracing.ts'

const SCRIPT = join(ROOT, 'scripts/run-platform-integration-tests.ts')

async function run(env: Record<string, string>, args: string[] = []) {
  const proc = Bun.spawn([process.execPath, SCRIPT, ...args], { cwd: ROOT, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

describe('test:platform runner', () => {
  test('searches packages/db, the agent Runtime and apps/platform-api', () => {
    expect(PLATFORM_TEST_FOLDERS).toEqual(['packages/db', 'packages/agent-runtime', 'apps/agent-runtime', 'apps/platform-api', 'infra/dev/company', 'infra/dev/company-network', 'infra/dr', 'infra/load/agents', 'infra/load/company-map', 'infra/load/cowork', 'infra/load/specs', 'scripts/company-map', 'scripts/deploy']) // gitleaks:allow: names of folders, not a secret (OPS-05)
  })

  test('finds the integration test files, sorted, and nothing else', () => {
    const files = findIntegrationTests()
    expect(files).toContain('packages/db/test/rls.integration.ts')
    expect(files).toContain('packages/db/test/migrate.integration.ts')
    expect(files).toContain('packages/agent-runtime/src/__tests__/postgres.integration.ts')
    expect(files.every((f) => f.endsWith('.integration.ts'))).toBe(true)
    expect(files.some((f) => f.includes('node_modules'))).toBe(false)
    expect([...files].sort()).toEqual(files)
  })

  test('a hook and a test without a time of their own may take longer than five seconds', async () => {
    const dir = mkdtempSync(join(ROOT, 'scripts/__tests__/.slow-'))
    try {
      writeFileSync(join(dir, 'slow.test.ts'), `import { beforeAll, expect, test } from 'bun:test'\nbeforeAll(() => Bun.sleep(5_200))\ntest('slow', () => expect(1).toBe(1))\n`)
      const proc = Bun.spawn(testCommand(relative(ROOT, join(dir, 'slow.test.ts'))), { cwd: ROOT, stdout: 'ignore', stderr: 'ignore' })
      expect(await proc.exited).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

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

  test('--shard: each file is in exactly one shard; anything else than i/n is refused', async () => {
    const files = findIntegrationTests()
    const shards = ['1/3', '2/3', '3/3'].map((shard) => shardOf(files, shard))
    expect(shards.flat().sort()).toEqual(files)
    expect(shardOf(files, undefined)).toEqual(files)
    for (const shard of ['0/2', '3/2', '1', '', 'a/b', '1/0']) expect(() => shardOf(files, shard)).toThrow('--shard is <i>/<n>')
    const listed = await run({}, ['--list', '--shard=2/3'])
    expect(listed.stdout.trim().split('\n')).toEqual(shards[1]!)
  })

  test('--without: the two halves of Cloud CI are all files, and none is in both', async () => {
    const [runtime, others] = [await run({}, ['--list', 'agent-runtime']), await run({}, ['--list', '--without=agent-runtime'])].map((listed) => listed.stdout.trim().split('\n'))
    expect([...runtime!, ...others!].sort()).toEqual(findIntegrationTests())
    expect(others!.filter((file) => file.includes('agent-runtime'))).toEqual([])
    expect(others!.length).toBeGreaterThan(900)
  })

  test('--shard: the longest files are divided first, so that no part takes much longer than another', () => {
    const files = findIntegrationTests()
    // a file that was renamed or taken away leaves the list too
    expect(Object.keys(LONG_FILES).filter((file) => !files.includes(file))).toEqual([])
    const parts = Array.from({ length: 8 }, (_, i) => shardOf(files, `${i + 1}/8`))
    for (const part of parts) expect(part).toEqual(files.filter((file) => part.includes(file)))
    const longest = Object.entries(LONG_FILES).sort(([, a], [, b]) => b - a).slice(0, 8).map(([file]) => file)
    expect(parts.map((part) => part.filter((file) => longest.includes(file)).length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
    const minutes = parts.map((part) => part.reduce((sum, file) => sum + (LONG_FILES[file] ?? OTHER_FILE), 0) / 60)
    expect(Math.max(...minutes) - Math.min(...minutes)).toBeLessThan(1)
  })

  test('--jobs: one file at a time without it; anything but a number is refused', () => {
    expect([jobsOf(undefined), jobsOf('1'), jobsOf('3')]).toEqual([1, 1, 3])
    for (const jobs of ['0', '-1', '1.5', '', 'all']) expect(() => jobsOf(jobs)).toThrow('--jobs is a number')
  })

  test('the file that drops every test database runs by itself, after the others', () => {
    const files = findIntegrationTests()
    expect(readFileSync(join(ROOT, RUNS_ALONE), 'utf8')).toContain('dropAll(')
    const [beside, alone] = turnsOf(files)
    expect(alone).toEqual([RUNS_ALONE])
    expect([...beside!, RUNS_ALONE].sort()).toEqual(files)
    expect(beside).not.toContain(RUNS_ALONE)
  })

  test('files that count the same databases of the server never run beside each other, and every file is done once', async () => {
    const counting = findIntegrationTests().filter((file) => /like 'nexgile_tests_/.test(readFileSync(join(ROOT, file), 'utf8')))
    expect([...COUNT_THE_SAME].sort()).toEqual(counting)

    const others = Array.from({ length: 6 }, (_, i) => `other-${i}`)
    // the ones that count come first, in the middle, last and alone
    for (const files of [[...counting, ...others], [...others.slice(3), ...counting, ...others.slice(0, 3)], [...others, ...counting], counting, others, []])
      for (const jobs of [1, 2, 3, 8]) {
        const done: string[] = []
        const now = new Set<string>()
        let most = 0
        await doTurn(files, jobs, async (file) => {
          now.add(file)
          most = Math.max(most, now.size)
          expect([...now].filter((one) => COUNT_THE_SAME.has(one)).length).toBeLessThanOrEqual(1)
          await Bun.sleep(file.length % 4)
          now.delete(file)
          done.push(file)
        })
        expect([...done].sort()).toEqual([...files].sort())
        expect(most).toBe(Math.min(jobs, files.filter((file) => !COUNT_THE_SAME.has(file)).length + (files.includes(counting[0]!) ? 1 : 0)))
        if (jobs === 1) expect(done).toEqual(files)
      }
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

  test('OPS-07: the captures are kept for scan-logs in infra/.data/logs/test-platform, replacing the last run\'s; a missing one is skipped', () => {
    expect([LOG_CAPTURE_FILE_VAR, TRACE_CAPTURE_FILE_VAR]).toEqual([LOGGER_VAR, TRACER_VAR])
    expect(KEPT_CAPTURE_DIR.split(/[\\/]/)).toEqual(['infra', '.data', 'logs', 'test-platform'])
    const dir = mkdtempSync(join(tmpdir(), 'keep-captures-'))
    try {
      const kept = join(dir, 'kept')
      mkdirSync(kept)
      writeFileSync(join(kept, 'from-the-last-run.log'), 'old\n')
      writeFileSync(join(dir, 'lines.jsonl'), '{"msg":"a"}\n')
      const written = keepCaptures([[join(dir, 'lines.jsonl'), 'platform-api.log'], [join(dir, 'no-spans.jsonl'), 'platform-api.traces.jsonl']], kept)
      expect(written).toEqual([join(kept, 'platform-api.log')])
      expect(readFileSync(join(kept, 'platform-api.log'), 'utf8')).toBe('{"msg":"a"}\n')
      expect(existsSync(join(kept, 'from-the-last-run.log'))).toBe(false)
      expect(existsSync(join(kept, 'platform-api.traces.jsonl'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
