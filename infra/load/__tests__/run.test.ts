/**
 * OPS-08 "How to evaluate": `run.ts`. The production refusal (acceptance criterion: `--env production` refuses naming
 * the production host), production hosts told apart from a staging domain inside the production one, generators
 * destroyed after a failure, the usage errors, and a whole local run with a stand-in scenario: the result file has the
 * commit and the log's file:// link, and check.ts decides the exit code.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { LoadResult } from '../result.ts'
import { SCENARIOS } from '../result.ts'
import { isProductionHost, parseDuration, parseRunArgs, productionRefusal, runLoad, SCENARIO_RUNNERS, withGenerators, type Generator, type GeneratorProvisioner, type RunDeps } from '../run.ts'
import type { Scenario } from '../scenarios/types.ts'

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'load-run-'))
  dirs.push(d)
  return d
}

const PROD = { NEXGILE_PRODUCTION_DOMAIN: 'example.com', NEXGILE_PRODUCTION_FRAMES_DOMAIN: 'example-frames.com', NEXGILE_STAGING_DOMAIN: 'staging.example.com' }

function deps(over: Partial<RunDeps> = {}): RunDeps & { lines: string[] } {
  const lines: string[] = []
  let t = Date.parse('2026-12-01T03:00:00Z')
  return {
    env: {},
    reachable: async () => true,
    commit: () => 'c0ffee'.padEnd(40, '0'),
    localChanges: () => [],
    now: () => new Date((t += 1000)),
    print: (l) => lines.push(l),
    scenarios: {},
    store: async () => ({ store: null, why: 'no store in this test' }),
    machine: () => ({ cpus: 4, memoryGiB: 16 }),
    sleep: async () => {},
    lines,
    ...over,
  }
}

/** A stand-in L1 that reports the given metrics without sending anything. */
const fakeL1 = (metrics: Record<string, number | null>, onRun?: () => void): Scenario => ({
  id: 'L1',
  title: 'stand-in',
  defaultDurationSeconds: { local: 60, staging: 1800 },
  plan: () => ({ ratePerSecond: 10 }),
  async run(ctx) {
    onRun?.()
    ctx.log('sending nothing')
    return { load: { ratePerSecond: 10 }, limits: {}, environment: { web: 'x' }, metrics, notCollected: { 'api.cpu.max_ratio': 'local' }, notes: ['a note'] }
  },
})
const passing = { 'api.latency.p95_ms': 20, 'api.latency.p99_ms': 40, 'api.errors.ratio': 0, 'api.rate_limited.ratio': 0, 'api.cpu.max_ratio': null }

describe('production is refused', () => {
  it('--env production exits 2 naming the production host, and runs nothing', async () => {
    let ran = false
    const d = deps({ env: PROD, scenarios: { L1: fakeL1(passing, () => (ran = true)) } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'production'], d)).code).toBe(2)
    expect(d.lines.join('\n')).toBe('refusing to load production (app.example.com): load runs go to staging or the local stack only')
    expect(ran).toBe(false)
    const unset = deps()
    await runLoad(['--scenario', 'L1', '--env', 'production'], unset)
    expect(unset.lines[0]).toContain('app.{NEXGILE_PRODUCTION_DOMAIN}')
  })

  it('a target under the production domain is refused; one under the staging domain inside it is not', () => {
    expect(isProductionHost('app.example.com', PROD)).toBe(true)
    expect(isProductionHost('example.com', PROD)).toBe(true)
    expect(isProductionHost('API.Example.com.', PROD)).toBe(true)
    expect(isProductionHost('frames.example-frames.com', PROD)).toBe(true)
    expect(isProductionHost('app.staging.example.com', PROD)).toBe(false)
    expect(isProductionHost('notexample.com', PROD)).toBe(false)
    expect(isProductionHost('localhost', PROD)).toBe(false)
    expect(isProductionHost('app.example.com', {})).toBe(false)
    expect(productionRefusal({ env: 'local' }, 'https://app.example.com', PROD)).toContain('refusing to load app.example.com: it is a production host')
    expect(productionRefusal({ env: 'staging' }, 'https://app.staging.example.com', PROD)).toBeNull()
  })

  it('a local run pointed at a production host is refused too', async () => {
    const d = deps({ env: { ...PROD, NEXGILE_LOAD_WEB_URL: 'https://app.example.com' }, scenarios: { L1: fakeL1(passing) } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'local'], d)).code).toBe(2)
  })
})

describe('what runs where', () => {
  it('staging says what it needs from #580; every scenario runs locally', async () => {
    const d = deps({ env: PROD })
    expect((await runLoad(['--scenario', 'L1', '--env', 'staging'], d)).code).toBe(1)
    expect(d.lines[0]).toContain('staging runs wait for #580 A; they need:')
    expect(d.lines[0]).toContain('NEXGILE_LOAD_USER_PASSWORD')
    for (const id of SCENARIOS) expect(SCENARIO_RUNNERS[id]).toBeDefined()
  })
})

describe('a scenario that starts its own installation', () => {
  const own = (onRun?: () => void): Scenario => ({ ...fakeL1(passing, onRun), startsItsOwn: true })

  it('runs with no stack and no metrics store beside it', async () => {
    const asked: string[] = []
    const d = deps({ reachable: async () => (asked.push('stack'), false), store: async () => (asked.push('store'), { store: null, why: 'x' }), scenarios: { L1: own() } })
    const { code, resultFile } = await runLoad(['--scenario', 'L1', '--env', 'local', '--out', tempDir()], d)
    expect(code).toBe(0)
    expect(asked).toEqual([])
    expect(d.lines[0]).toContain('against an installation of its own')
    expect((JSON.parse(readFileSync(resultFile!, 'utf8')) as LoadResult).environment.metricsStore).toBe('none (the scenario measures its own installation)')
  })

  it('has no staging run, and production stays refused', async () => {
    let ran = false
    const d = deps({ env: PROD, scenarios: { L1: own(() => (ran = true)) } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'staging'], d)).code).toBe(64)
    expect(d.lines[0]).toContain('run it with --env local')
    expect((await runLoad(['--scenario', 'L1', '--env', 'production'], d)).code).toBe(2)
    expect(ran).toBe(false)
  })
})

describe('the command line', () => {
  it('reads scenario, env, scale and duration, with local defaults', () => {
    expect(parseRunArgs(['--scenario', 'l3', '--env', 'local'])).toEqual({ scenario: 'L3', env: 'local', scale: 0.05, durationSeconds: null, out: null })
    expect(parseRunArgs(['--scenario', 'L1', '--env', 'staging']).scale).toBe(1)
    expect(parseRunArgs(['--scenario', 'GA', '--env', 'staging', '--scale', '0.2', '--duration', '1h']).durationSeconds).toBe(3600)
    expect([parseDuration('90'), parseDuration('90s'), parseDuration('5m')]).toEqual([90, 90, 300])
    // a week, for A2
    expect(parseDuration('168h')).toBe(7 * 86_400)
    // and the cases of that week in an hour
    expect(parseRunArgs(['--scenario', 'A2', '--env', 'local', '--scale', '168', '--duration', '1h']).scale).toBe(168)
  })

  it('refuses an unknown scenario, env, option, a bad scale or duration (exit 64)', async () => {
    for (const argv of [[], ['--scenario', 'L0', '--env', 'local'], ['--scenario', 'L1', '--env', 'prod'], ['--scenario', 'L1', '--env', 'local', '--scale', '0'], ['--scenario', 'L1', '--env', 'local', '--scale', '6'], ['--scenario', 'A1', '--env', 'local', '--scale', '6'], ['--scenario', 'A2', '--env', 'local', '--scale', '169'], ['--scenario', 'L1', '--env', 'local', '--duration', '2s'], ['--scenario', 'L1', '--env', 'local', '--duration', 'soon'], ['--scenario', 'L1', '--env', 'local', '--fast', 'yes'], ['--scenario']]) {
      const d = deps()
      expect([argv.join(' '), (await runLoad(argv, d)).code]).toEqual([argv.join(' '), 64])
    }
  })
})

describe('a local run', () => {
  it('exits 1 with "start the stack" when the web origin does not answer', async () => {
    const d = deps({ reachable: async () => false, scenarios: { L1: fakeL1(passing) } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'local'], d)).code).toBe(1)
    expect(d.lines[0]).toContain('does not answer; start the stack: bun run cloud:dev')
  })

  it('writes the result with the commit and the log as a file:// link, then checks it: 0 when it passes', async () => {
    const out = tempDir()
    const d = deps({ scenarios: { L1: fakeL1(passing) } })
    const { code, resultFile } = await runLoad(['--scenario', 'L1', '--env', 'local', '--duration', '30s', '--out', out], d)
    expect(code).toBe(0)
    const result = JSON.parse(readFileSync(resultFile!, 'utf8')) as LoadResult
    expect(result).toMatchObject({ scenario: 'L1', env: 'local', scale: 0.05, durationSeconds: 30, release: { sha: 'c0ffee'.padEnd(40, '0') }, notes: ['a note'] })
    const log = fileURLToPath(result.run.link)
    expect(existsSync(log)).toBe(true)
    expect(readFileSync(log, 'utf8')).toContain('sending nothing')
    expect(readFileSync(log, 'utf8')).toContain('L1 passed (local, scale 0.05')
  })

  it('exits 1 when a threshold is missed (a slowed handler), and 1 when the scenario cannot run', async () => {
    const out = tempDir()
    const slow = deps({ scenarios: { L1: fakeL1({ ...passing, 'api.latency.p95_ms': 412 }) } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'local', '--out', out], slow)).code).toBe(1)
    expect(slow.lines.find((l) => l.includes('api-p95'))).toContain('measured 412 ms, budget <= 300 ms')
    const broken: Scenario = { ...fakeL1(passing), run: async () => { throw new Error('the workspace failed') } }
    const b = deps({ scenarios: { L1: broken } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'local', '--out', out], b)).code).toBe(1)
    expect(b.lines.at(-1)).toBe('the run failed: the workspace failed')
  })

  it('records tracked files that differ from the commit, so a result never passes for the commit as it is', async () => {
    const d = deps({ localChanges: () => ['apps/platform-api/src/modules/runners/env.ts'], scenarios: { L1: fakeL1(passing) } })
    const { resultFile } = await runLoad(['--scenario', 'L1', '--env', 'local', '--out', tempDir()], d)
    expect((JSON.parse(readFileSync(resultFile!, 'utf8')) as LoadResult).release.localChanges).toEqual(['apps/platform-api/src/modules/runners/env.ts'])
    expect(d.lines[0]).toContain('with local changes to apps/platform-api/src/modules/runners/env.ts')
  })

  it('refuses to write a result without the checked-out commit', async () => {
    const d = deps({ commit: () => null, scenarios: { L1: fakeL1(passing) } })
    expect((await runLoad(['--scenario', 'L1', '--env', 'local', '--out', tempDir()], d)).code).toBe(1)
  })
})

describe('load generators', () => {
  function provisioner(over: Partial<GeneratorProvisioner> = {}) {
    const destroyed: string[][] = []
    const p: GeneratorProvisioner & { destroyed: string[][] } = {
      destroyed,
      create: async (n) => Array.from({ length: n }, (_, i) => ({ id: `gen-${i}`, address: `10.0.0.${i}` })),
      destroy: async (g) => void destroyed.push(g.map((x) => x.id)),
      ...over,
    }
    return p
  }

  it('are destroyed after the run, and after a run that fails (whose error is thrown again)', async () => {
    const ok = provisioner()
    expect(await withGenerators(ok, 2, async (g) => g.length)).toBe(2)
    expect(ok.destroyed).toEqual([['gen-0', 'gen-1']])
    const failing = provisioner()
    await expect(withGenerators(failing, 3, async () => { throw new Error('scenario crashed') })).rejects.toThrow('scenario crashed')
    expect(failing.destroyed).toEqual([['gen-0', 'gen-1', 'gen-2']])
  })

  it('those a failed create made are destroyed; a failed destroy is reported with the ones left', async () => {
    const partial = provisioner({
      create: async () => {
        throw Object.assign(new Error('quota reached'), { created: [{ id: 'gen-0', address: 'a' }] satisfies Generator[] })
      },
    })
    await expect(withGenerators(partial, 2, async () => 1)).rejects.toThrow('quota reached')
    expect(partial.destroyed).toEqual([['gen-0']])
    const stuck = provisioner({ destroy: async () => { throw new Error('API down') } })
    await expect(withGenerators(stuck, 2, async () => { throw new Error('scenario crashed') })).rejects.toThrow('left running: gen-0, gen-1; remove them by their tag nexgile:purpose=load; the run had failed first: scenario crashed')
  })
})
