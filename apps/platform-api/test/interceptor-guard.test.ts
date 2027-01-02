/**
 * platform-api must never run with the AI fetch interceptor that the repository root's bunfig.toml preloads.
 * Started from the root it exits 1 with a fatal line and opens no port; started from apps/platform-api it serves.
 * `bun run local:dev` starts it from the root with Bun settings of its own instead of the root's, and it serves too.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { INTERCEPTOR_FILE, loadedInterceptor } from '../src/interceptor-guard.ts'
import { baseEnv, DUMMY_DATABASE_URL, REPO_ROOT, spawnPlatform, type PlatformProcess } from './helpers/process.ts'

const processes: PlatformProcess[] = []
afterAll(() => {
  for (const p of processes) p.kill('SIGKILL')
})

/** The service has thousands of files to read when it starts from its source: about ten seconds of a processor, and more than twice that beside other tests. */
const STARTS_MS = 90_000

describe('interceptor guard', () => {
  test('started from the repository root (root bunfig.toml preload), the service exits 1 with a fatal line and opens no port', async () => {
    const p = spawnPlatform(['bun', 'apps/platform-api/src/index.ts'], { cwd: REPO_ROOT, env: baseEnv() })
    processes.push(p)
    const timer = setTimeout(() => p.kill('SIGKILL'), STARTS_MS - 5_000)
    const code = await p.exited
    clearTimeout(timer)
    expect(code).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('interceptor_loaded')
    expect(String(fatal?.msg)).toContain(INTERCEPTOR_FILE)
    expect(String(fatal?.path)).toBe('packages/shared/src/unified-network-interceptor.ts')
    expect(p.entries().some((e) => e.event === 'listening' || e.event === 'startup')).toBe(false)
  }, STARTS_MS)

  test('`bun run --cwd apps/platform-api start` from the root passes the guard and gets to the database check', async () => {
    // No PostgreSQL in plain `bun test`: the real entry stops at the database with its own fatal line, which shows
    // the interceptor guard let it through. test/start.integration.ts serves /healthz and /readyz with a database.
    const p = spawnPlatform(['bun', 'run', '--cwd', 'apps/platform-api', 'start'], { cwd: REPO_ROOT, env: baseEnv() })
    processes.push(p)
    const timer = setTimeout(() => p.kill('SIGKILL'), STARTS_MS - 5_000)
    const code = await p.exited
    clearTimeout(timer)
    expect(code).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('database_unavailable')
    expect(p.entries().some((e) => e.event === 'interceptor_loaded')).toBe(false)
    expect(p.lines.join('\n')).not.toContain(DUMMY_DATABASE_URL)
  }, STARTS_MS)

  test('started from the root the way `bun run local:dev` starts it, with settings of its own, it passes the guard and gets to the database check', async () => {
    // `apiWatchCommand` of scripts/local-dev.ts (scripts/__tests__/local-dev.test.ts holds its exact arguments),
    // here without --watch, so that the process ends, and without the .env files of a developer's machine. Bun
    // starts in the root so that watch mode sees packages/*; --config keeps the root's preload out.
    const p = spawnPlatform(['bun', '--config=infra/dev/local-api.bunfig.toml', '--no-env-file', 'apps/platform-api/scripts/local-watch.ts'], { cwd: REPO_ROOT, env: baseEnv() })
    processes.push(p)
    const timer = setTimeout(() => p.kill('SIGKILL'), STARTS_MS - 5_000)
    const code = await p.exited
    clearTimeout(timer)
    expect(code).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('database_unavailable')
    expect(p.entries().some((e) => e.event === 'interceptor_loaded')).toBe(false)
    expect(p.lines.join('\n')).not.toContain(DUMMY_DATABASE_URL)
  }, STARTS_MS)

  test('loadedInterceptor reads the module cache', () => {
    expect(loadedInterceptor({})).toBeNull()
    // Without an argument it reads this process's own cache, which holds the interceptor once an earlier test file
    // of the run imported it (DSK-13: --randomize put such a file first)
    const own = Object.keys(require.cache).find((key) => key.endsWith(INTERCEPTOR_FILE)) ?? null
    expect(loadedInterceptor(undefined)).toBe(own)
    expect(loadedInterceptor({ '/x/packages/shared/src/unified-network-interceptor.ts': {} })).toBe('/x/packages/shared/src/unified-network-interceptor.ts')
    expect(loadedInterceptor({ '/x/unified-network-interceptor.ts.bak': {} })).toBeNull()
  })
})
