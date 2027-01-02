/**
 * Helpers of the platform-api `*.integration.ts` tests (run by `bun run test:platform` with TEST_DATABASE_URL):
 * a fresh database per test file and the fixture process connected to it.
 */
import { SQL } from 'bun'
import { createTestDatabase, type TestDatabase, type TestDatabaseOptions } from '@nexgile/db/src/testing.ts'
import { OWN_SETTINGS } from '@nexgile/db/src/pool.ts'
import { databasePassword } from '@nexgile/db/src/url.ts'
import { expect } from 'bun:test'
import { baseEnv, spawnPlatform, type PlatformProcess } from './process.ts'

export const FIXTURE = ['bun', 'test/fixtures/platform-process.ts']

export interface PlatformTestDb extends TestDatabase {
  /** Superuser connection to the test database, for setting up and reading rows. */
  admin: SQL
}

export async function platformTestDb(options: TestDatabaseOptions = {}): Promise<PlatformTestDb> {
  const t = await createTestDatabase({ report: false, ...options })
  // as the service itself, so that a server whose administrator has set it up in another way fails only where the service does
  const admin = new SQL(t.url, { max: 2, connection: OWN_SETTINGS })
  return {
    ...t,
    admin,
    async drop() {
      await admin.close().catch(() => {})
      await t.drop()
    },
  }
}

/**
 * The fixture process on a real database (NEXGILE_ENV=test unless given). DATABASE_POOL_MAX is 4 by default: Bun's
 * pool opens connections ahead of need, and several processes on one local server would pass its 100 connections.
 */
export function spawnOnDb(url: string, env: Record<string, string> = {}, cmd: string[] = FIXTURE): PlatformProcess {
  return spawnPlatform(cmd, { env: baseEnv({ NEXGILE_ENV: 'test', NEXGILE_TEST_FAKE_DB: '0', DATABASE_URL: url, DATABASE_POOL_MAX: '4', ...env }) })
}

/** The process output holds neither the local password nor the password of `urls`. */
export function expectNoPassword(p: PlatformProcess, ...urls: string[]): void {
  const text = p.lines.join('\n')
  expect(text).not.toContain('nexgile-dev')
  for (const url of urls) {
    const pw = databasePassword(url)
    if (pw) expect(text).not.toContain(pw)
  }
}

export async function getJson(url: string, init?: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, init)
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(text) as Record<string, unknown>
  } catch {
    body = { text }
  }
  return { status: res.status, body }
}

/** Poll `check` every `stepMs` until it is true or `timeoutMs` passes; returns the elapsed ms or null. */
export async function within(timeoutMs: number, check: () => Promise<boolean>, stepMs = 100): Promise<number | null> {
  const started = performance.now()
  while (performance.now() - started < timeoutMs) {
    if (await check().catch(() => false)) return performance.now() - started
    await Bun.sleep(stepMs)
  }
  return null
}
