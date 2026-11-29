/**
 * RUN-01 step 7: /health and /ready, the readiness conditions and registered checks.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearReadinessChecks, evaluateReadiness, isReadyForUpgrades, registerReadinessCheck, startHealthServer, type HealthServer, type RunnerState } from '../health.ts'
import { setLogWriters } from '../log.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
afterEach(() => { clearReadinessChecks(); lines = [] })

const ready = (): RunnerState => ({ bootstrapDone: true, sessionManagerReady: true, stopping: false })
const configDir = () => mkdtempSync(join(tmpdir(), 'health-cfg-'))

describe('evaluateReadiness', () => {
  it('is ready only when every built-in condition holds', async () => {
    expect(await evaluateReadiness(configDir(), ready())).toEqual({ ready: true, failing: [] })
    expect(await evaluateReadiness(configDir(), { bootstrapDone: false, sessionManagerReady: false, stopping: false }))
      .toEqual({ ready: false, failing: ['bootstrap', 'session_manager'] })
    expect((await evaluateReadiness(configDir(), { ...ready(), stopping: true })).failing).toEqual(['stopping'])
  })

  it('fails config_dir when the config folder is gone', async () => {
    const dir = configDir()
    rmSync(dir, { recursive: true })
    expect((await evaluateReadiness(dir, ready())).failing).toEqual(['config_dir'])
  })

  it('names a registered check that returns false, throws or takes longer than 2 s', async () => {
    registerReadinessCheck('ok_check', () => true)
    registerReadinessCheck('false_check', () => false)
    registerReadinessCheck('throwing_check', () => { throw new Error('boom') })
    registerReadinessCheck('slow_check', () => new Promise<boolean>(r => setTimeout(() => r(true), 2_500)))
    const started = performance.now()
    const result = await evaluateReadiness(configDir(), ready())
    expect(performance.now() - started).toBeLessThan(2_400)
    expect(result.ready).toBe(false)
    expect(result.failing.sort()).toEqual(['false_check', 'slow_check', 'throwing_check'])
  }, 5_000)

  it('refuses bad or duplicate check names', () => {
    expect(() => registerReadinessCheck('Bad Name', () => true)).toThrow()
    expect(() => registerReadinessCheck('/etc/passwd', () => true)).toThrow()
    registerReadinessCheck('jwks', () => true)
    expect(() => registerReadinessCheck('jwks', () => true)).toThrow('already registered')
  })
})

describe('health server', () => {
  let server: HealthServer | null = null
  afterEach(() => { server?.stop(); server = null })

  it('answers /health from the start, /ready 503 until ready, then 200; other paths 404', async () => {
    const state: RunnerState = { bootstrapDone: false, sessionManagerReady: false, stopping: false }
    const dir = configDir()
    server = startHealthServer({ hostname: '127.0.0.1', port: 0, configDir: dir, state, intervalMs: 50 })
    const base = `http://127.0.0.1:${server.port}`

    const health = await fetch(`${base}/health`)
    expect(health.status).toBe(200)
    const healthBody = await health.json() as { status: string; uptimeMs: number }
    expect(healthBody.status).toBe('ok')
    expect(typeof healthBody.uptimeMs).toBe('number')

    const notReady = await fetch(`${base}/ready`)
    expect(notReady.status).toBe(503)
    const text = await notReady.text()
    expect(JSON.parse(text)).toEqual({ status: 'not_ready', failing: ['bootstrap', 'session_manager'] })
    expect(text).not.toContain(dir)
    expect(notReady.headers.get('cache-control')).toBe('no-store')
    await server.refresh()
    expect(isReadyForUpgrades(state)).toBe(false)

    state.bootstrapDone = true
    state.sessionManagerReady = true
    const ok = await fetch(`${base}/ready`)
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ status: 'ok' })
    expect(isReadyForUpgrades(state)).toBe(true)

    // Stopping: not ready at once for upgrades, and /ready says why
    state.stopping = true
    expect(isReadyForUpgrades(state)).toBe(false)
    expect(await (await fetch(`${base}/ready`)).json()).toEqual({ status: 'not_ready', failing: ['stopping'] })

    expect((await fetch(`${base}/`)).status).toBe(404)
    expect((await fetch(`${base}/metrics`)).status).toBe(404)
    expect((await fetch(`${base}/ready`, { method: 'POST' })).status).toBe(405)
  })

  it('logs runner.ready_changed only when the result changes', async () => {
    const state: RunnerState = { bootstrapDone: false, sessionManagerReady: false, stopping: false }
    server = startHealthServer({ hostname: '127.0.0.1', port: 0, configDir: configDir(), state, intervalMs: 20 })
    await Bun.sleep(150)
    state.bootstrapDone = true
    state.sessionManagerReady = true
    await Bun.sleep(150)
    const changes = lines.filter(l => l.includes('runner.ready_changed'))
    expect(changes).toHaveLength(2)
    expect(changes[0]).toContain('"ready":false')
    expect(changes[1]).toContain('"ready":true')
  })

  it('updates the upgrade check without a request to /ready', async () => {
    const state = ready()
    let jwksOk = false
    registerReadinessCheck('jwks', () => jwksOk)
    server = startHealthServer({ hostname: '127.0.0.1', port: 0, configDir: configDir(), state, intervalMs: 20 })
    await Bun.sleep(80)
    expect(isReadyForUpgrades(state)).toBe(false)
    jwksOk = true
    await Bun.sleep(80)
    expect(isReadyForUpgrades(state)).toBe(true)
  })

  it('answers /health in under 50 ms (p95 over 200 requests)', async () => {
    server = startHealthServer({ hostname: '127.0.0.1', port: 0, configDir: configDir(), state: ready() })
    const url = `http://127.0.0.1:${server.port}/health`
    const times: number[] = []
    for (let i = 0; i < 200; i++) {
      const t = performance.now()
      const res = await fetch(url)
      await res.arrayBuffer()
      times.push(performance.now() - t)
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.floor(times.length * 0.95)]!
    console.log(`[health] 200 requests: p95 ${p95.toFixed(2)} ms`)
    expect(p95).toBeLessThan(50)
  })
})
