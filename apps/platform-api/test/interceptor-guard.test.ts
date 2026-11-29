/**
 * platform-api must never run with the AI fetch interceptor that the repository root's bunfig.toml preloads.
 * Started from the root it exits 1 with a fatal line and opens no port; started from apps/platform-api it serves.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { INTERCEPTOR_FILE, loadedInterceptor } from '../src/interceptor-guard.ts'
import { baseEnv, REPO_ROOT, spawnPlatform, type PlatformProcess } from './helpers/process.ts'

const processes: PlatformProcess[] = []
afterAll(() => {
  for (const p of processes) p.kill('SIGKILL')
})

describe('interceptor guard', () => {
  test('started from the repository root (root bunfig.toml preload), the service exits 1 with a fatal line and opens no port', async () => {
    const p = spawnPlatform(['bun', 'apps/platform-api/src/index.ts'], { cwd: REPO_ROOT, env: baseEnv() })
    processes.push(p)
    const timer = setTimeout(() => p.kill('SIGKILL'), 15_000)
    const code = await p.exited
    clearTimeout(timer)
    expect(code).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('interceptor_loaded')
    expect(String(fatal?.msg)).toContain(INTERCEPTOR_FILE)
    expect(String(fatal?.path)).toBe('packages/shared/src/unified-network-interceptor.ts')
    expect(p.entries().some((e) => e.event === 'listening' || e.event === 'startup')).toBe(false)
  }, 20_000)

  test('`bun run --cwd apps/platform-api start` from the root serves /healthz', async () => {
    const p = spawnPlatform(['bun', 'run', '--cwd', 'apps/platform-api', 'start'], { cwd: REPO_ROOT, env: baseEnv() })
    processes.push(p)
    const { publicPort } = await p.waitForListening()
    const res = await fetch(`http://127.0.0.1:${publicPort}/healthz`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', version: 'dev' })
    p.kill('SIGTERM')
    expect(await p.exited).toBe(0)
    expect(p.entries().some((e) => e.level === 'fatal')).toBe(false)
  }, 20_000)

  test('loadedInterceptor reads the module cache', () => {
    expect(loadedInterceptor({})).toBeNull()
    expect(loadedInterceptor(undefined)).toBeNull()
    expect(loadedInterceptor({ '/x/packages/shared/src/unified-network-interceptor.ts': {} })).toBe('/x/packages/shared/src/unified-network-interceptor.ts')
    expect(loadedInterceptor({ '/x/unified-network-interceptor.ts.bak': {} })).toBeNull()
  })
})
