/**
 * `bun packages/db/src/testing.ts --drop-all`: drops every `nexgile_test_*` database (templates included) and nothing
 * else, refuses outside development and test, and fails with the harness message without a reachable database.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { join } from 'node:path'
import { NOT_REACHABLE_MESSAGE } from '../src/testing.ts'
import { withCredentials } from '../src/url.ts'
import { ADMIN_URL, PACKAGE_DIR } from './helpers.ts'

const CLI = join(PACKAGE_DIR, 'src/testing.ts')
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const KEEP = `nexgile_keep_${suffix}`
const admin = new SQL(ADMIN_URL, { max: 1 })

afterAll(async () => {
  await admin.unsafe(`drop database if exists "${KEEP}" with (force)`).catch(() => {})
  await admin.close()
})

async function dropAll(extraEnv: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }> {
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...extraEnv }
  const proc = Bun.spawn([process.execPath, CLI, '--drop-all'], { env, stdout: 'pipe', stderr: 'pipe', cwd: PACKAGE_DIR })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, stdout, stderr }
}

async function names(): Promise<string[]> {
  const rows = (await admin`select datname from pg_database where datname like 'nexgile\_%' order by datname`) as Array<{ datname: string }>
  return rows.map((r) => r.datname)
}

describe('testing.ts --drop-all', () => {
  test('drops every nexgile_test_* database, an open connection included, and keeps other databases', async () => {
    const created = [`nexgile_test_dropall_a_${suffix}`, `nexgile_test_dropall_b_${suffix}`, `nexgile_test_template_dropall${suffix}`]
    for (const name of [...created, KEEP]) await admin.unsafe(`create database "${name}"`)
    // A session still connected to one of them must not stop the drop (`with (force)`).
    const open = new SQL(withCredentials(ADMIN_URL, { database: created[0] }), { max: 1 })
    await open`select 1`

    const run = await dropAll({ TEST_DATABASE_URL: ADMIN_URL, NEXGILE_ENV: 'test' })
    await open.close().catch(() => {})
    expect(run.code).toBe(0)
    expect(run.stdout).toMatch(/^dropped \d+ test databases?\n$/)
    expect(Number(/dropped (\d+)/.exec(run.stdout)?.[1])).toBeGreaterThanOrEqual(created.length)
    const left = await names()
    for (const name of created) expect(left).not.toContain(name)
    expect(left.filter((n) => n.startsWith('nexgile_test_'))).toEqual([])
    expect(left).toContain(KEEP)
    expect(run.stdout + run.stderr).not.toContain('nexgile-dev')
  })

  test('refuses outside development and test, and without TEST_DATABASE_URL', async () => {
    await admin.unsafe(`create database "nexgile_test_dropall_prod_${suffix}"`)
    for (const env of ['staging', 'production']) {
      const run = await dropAll({ TEST_DATABASE_URL: ADMIN_URL, NEXGILE_ENV: env })
      expect(run.code).toBe(1)
      expect(run.stderr).toContain(`refusing to drop test databases with NEXGILE_ENV=${env}`)
    }
    expect(await names()).toContain(`nexgile_test_dropall_prod_${suffix}`)
    const dev = await dropAll({ TEST_DATABASE_URL: ADMIN_URL, NEXGILE_ENV: 'development' })
    expect(dev.code).toBe(0)
    expect(await names()).not.toContain(`nexgile_test_dropall_prod_${suffix}`)

    const none = await dropAll({})
    expect(none.code).toBe(1)
    expect(none.stderr.trim()).toBe(NOT_REACHABLE_MESSAGE)
    const unreachable = await dropAll({ TEST_DATABASE_URL: 'postgres://nexgile:nexgile-dev@127.0.0.1:1/postgres' })
    expect(unreachable.code).toBe(1)
    expect(unreachable.stderr.trim()).toBe(NOT_REACHABLE_MESSAGE)
    expect(unreachable.stdout + unreachable.stderr).not.toContain('nexgile-dev')
  })
})
