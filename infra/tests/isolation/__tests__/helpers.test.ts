/**
 * OPS-12 "How to evaluate": the helpers of the tenant-isolation suites. The result file's format, the runner's refusals
 * (stack not running, staging before M3, a bad target), and the whole chain through real `bun test` runs: a fixture
 * suite with a passing, a skipped ("waits for <ID>") and a failing case becomes a result file listing each with its
 * outcome and the routes tested. No stack needed.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { defaultDeps, isolationFiles, ISOLATION_DIR, ROOT, runIsolation, START_THE_STACK, type RunDeps } from '../../../../scripts/run-isolation-tests.ts'
import { routeTable, SkipCase, waitsForRoute } from '../helpers/cases.ts'
import { comparable } from '../helpers/http.ts'
import { buildResultFile, parseLines, runFailed, summaryLines } from '../helpers/results.ts'
import { isolationTarget, targetName } from '../helpers/target.ts'
import { attemptOutcomes, connectAttemptsCommand, tcpControlCommand } from '../helpers/agent.ts'
import { mainRepositoryOf } from '../helpers/world.ts'
import { deepSeekBody, DEEPSEEK_MODEL, startDeepSeekRelay } from '../helpers/deepseek-relay.ts'
import { comparableTool } from '../helpers/mcp.ts'

const temps: string[] = []
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'isolation-helpers-'))
  temps.push(d)
  return d
}

function fakeDeps(over: Partial<RunDeps> = {}): RunDeps & { lines: string[] } {
  const lines: string[] = []
  let t = Date.parse('2026-12-01T03:00:00Z')
  return { ...defaultDeps, reachable: async () => true, now: () => new Date((t += 1000)), commit: () => 'abc12345', print: (l) => lines.push(l), lines, ...over }
}

describe('the result file', () => {
  it('lists every case with its outcome, counts them and counts the distinct routes tested', () => {
    const lines = [
      JSON.stringify({ suite: 'gateway', case: 'refuses Globex', outcome: 'passed', ms: 12 }),
      JSON.stringify({ suite: 'specs', case: 'search', outcome: 'skipped', reason: 'waits for SPC-14', ms: 1 }),
      '{torn',
      JSON.stringify({ suite: 'api-extra', routes: ['GET /a', 'GET /b'] }),
      JSON.stringify({ suite: 'specs', routes: ['GET /b', 'GET /c'] }),
      JSON.stringify({ other: true }),
    ].join('\n')
    const r = buildResultFile({ target: 'local', commit: 'c', startedAt: 's', finishedAt: 'f', files: [{ file: 'x.isolation.ts', exitCode: 0, seconds: 1 }] }, lines)
    expect(r.counts).toEqual({ passed: 1, failed: 0, skipped: 1 })
    expect([r.routesTested, r.routes]).toEqual([3, ['GET /a', 'GET /b', 'GET /c']])
    expect(r.cases.map((c) => [c.case, c.outcome, c.reason])).toEqual([['refuses Globex', 'passed', undefined], ['search', 'skipped', 'waits for SPC-14']])
    expect(runFailed(r)).toBe(false)
    expect(summaryLines(r).at(-1)).toBe('1 passed, 0 failed, 1 skipped; 3 routes tested; target local')
    expect(runFailed({ ...r, files: [{ file: 'x', exitCode: 1, seconds: 1 }] })).toBe(true)
    expect(parseLines('').cases).toEqual([])
  })

  it('compares two error answers with their request ids taken out', () => {
    const answer = (id: string, code = 'not_found') => ({ status: 404, text: `{"error":{"code":"${code}","message":"Not found","requestId":"${id}"}}`, json: { error: { code, requestId: id } }, headers: new Headers() })
    expect(comparable(answer('req-1'))).toBe(comparable(answer('req-2')))
    expect(comparable(answer('req-1'))).not.toBe(comparable(answer('req-1', 'forbidden')))
  })

  it('takes the route list from the route table, as METHOD /path/:param keys', () => {
    expect(routeTable({ a: { method: 'get', path: '/api/v1/orgs/:orgId' } })).toEqual(new Set(['GET /api/v1/orgs/:orgId']))
    expect(routeTable().has('GET /api/v1/orgs/:orgId/workspaces/:workspaceId')).toBe(true)
  })
})

describe('a case waiting for its feature', () => {
  it('skips with "waits for <ID>" while no route matches, and fails naming the routes once one does', () => {
    const routes = new Set(['GET /api/v1/orgs/:orgId/git/installations', 'GET /api/v1/orgs/:orgId'])
    let skipped: unknown
    try {
      waitsForRoute(routes, /\/git\/connections\b/, 'PLT-06', 'GitLab')
    } catch (error) {
      skipped = error
    }
    expect(skipped).toBeInstanceOf(SkipCase)
    expect((skipped as SkipCase).reason).toBe('waits for PLT-06: GitLab')
    routes.add('POST /api/v1/orgs/:orgId/git/connections')
    expect(() => waitsForRoute(routes, /\/git\/connections\b/, 'PLT-06', 'GitLab')).toThrow('PLT-06 has landed (POST /api/v1/orgs/:orgId/git/connections): write this case (GitLab)')
    try {
      waitsForRoute(routes, /\/git\/connections\b/, 'PLT-06', 'GitLab')
    } catch (error) {
      expect(error).not.toBeInstanceOf(SkipCase)
    }
  })
})

describe('the target', () => {
  it('is local by default on the web origin; anything else but staging is refused', () => {
    expect(targetName({})).toBe('local')
    expect(isolationTarget({ NEXGILE_DEV_WEB_PORT: '6180' })).toEqual({ name: 'local', web: 'http://localhost:6180', local: true })
    expect(() => targetName({ NEXGILE_ISOLATION_TARGET: 'prod' })).toThrow('must be local or staging')
    expect(() => isolationTarget({ NEXGILE_ISOLATION_TARGET: 'staging' })).toThrow('NEXGILE_ISOLATION_STAGING_URL')
  })
})

describe('the runner', () => {
  it('exits 1 with "start the stack" when the local target does not answer, and runs nothing', async () => {
    let ran = 0
    const deps = fakeDeps({ reachable: async () => false, runFile: () => ++ran })
    expect((await runIsolation({ env: {} }, deps)).code).toBe(1)
    expect(deps.lines.join('\n')).toContain(START_THE_STACK)
    expect(ran).toBe(0)
  })

  it('refuses a bad target (2) and staging before M3 (1)', async () => {
    expect((await runIsolation({ env: { NEXGILE_ISOLATION_TARGET: 'nope' } }, fakeDeps())).code).toBe(2)
    const deps = fakeDeps()
    expect((await runIsolation({ env: { NEXGILE_ISOLATION_TARGET: 'staging', NEXGILE_ISOLATION_STAGING_URL: 'https://x' } }, deps)).code).toBe(1)
    expect(deps.lines.join('\n')).toContain('OPS-12 M3')
  })

  it('runs each suite with bun test and writes the result file: passed, skipped with its issue, failed', async () => {
    const out = tempDir()
    // The real `bun test` of each file, its output kept out of this run's (the fixture's failing case would show as a
    // failure of the whole test run)
    const quiet: RunDeps['runFile'] = (file, env) => spawnSync('bun', ['test', `./${file}`, '--timeout', '120000'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'pipe' }).status ?? 1
    const deps = fakeDeps({ runFile: quiet })
    const run = await runIsolation({ env: {}, dir: join(ISOLATION_DIR, '__tests__', 'fixtures'), resultsDir: out }, deps)
    expect(run.code).toBe(1)
    const written = readdirSync(out)
    expect(written).toHaveLength(1)
    const result = JSON.parse(readFileSync(join(out, written[0]!), 'utf8'))
    expect(result).toMatchObject({ target: 'local', commit: 'abc12345', counts: { passed: 1, failed: 1, skipped: 1 }, routesTested: 2 })
    expect(result.cases.map((c: { case: string; outcome: string; reason?: string }) => [c.case, c.outcome, c.reason])).toEqual([
      ['passes', 'passed', undefined],
      ['waits for a feature', 'skipped', 'waits for SPC-14: search'],
      ['fails', 'failed', "Globex saw Acme's workspace"],
    ])
    expect(result.files).toEqual([{ file: 'infra/tests/isolation/__tests__/fixtures/demo.isolation.ts', exitCode: 1, seconds: expect.any(Number) }])
    expect(deps.lines).toContain('skipped demo: waits for a feature (waits for SPC-14: search)')
  }, 60_000)

  it('finds the suites, and no suite file matches bun test\'s default patterns', () => {
    const files = isolationFiles()
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) {
      expect(f).toMatch(/^infra\/tests\/isolation\/[a-z-]+\.isolation\.ts$/)
      expect(f).not.toMatch(/[._-](test|spec)\.[jt]sx?$/)
    }
  })
})

describe('probes from an agent\'s shell', () => {
  it('reads each attempt: refused by the egress policy, unreachable, reached (a target\'s own 403 too), or slow', () => {
    const output = [
      'tcp 172.19.0.3:9100 failed 14ms',
      'http 172.19.0.3:9100 code=403 marker=blocked body=Blocked by the Nexgile sandbox network p 43ms',
      'http host.docker.internal:9500 code=502 marker= body=Upstream error: ECONNREFUSED  62ms',
      'http 10.0.0.9:80 code=000 marker= body= 5003ms',
      'http store:8333 code=403 marker= body= xml version 1.0  12ms',
      'http store:8333 code=502 marker= body=Bad gateway from the store 9ms',
      'tcp 172.19.0.3:9101 connected 3ms',
      'tcp 10.0.0.9:80 failed 6001ms',
      'some other line',
    ].join('\n')
    expect(attemptOutcomes(output).map((o) => o.outcome)).toEqual(['unreachable', 'refused', 'unreachable', 'unreachable', 'reached', 'reached', 'reached', 'slow'])
  })

  it('makes a timed TCP attempt and a timed request through the proxy for each target', () => {
    const command = connectAttemptsCommand(['10.0.0.1:9100', 'host.docker.internal:9500'])
    expect(command.split('\n')).toHaveLength(2)
    expect(command).toContain('/dev/tcp/10.0.0.1/9100')
    expect(command).toContain('http://host.docker.internal:9500/')
    expect(command).toContain('curl -s -m 5')
    expect(tcpControlCommand('127.0.0.1:3128')).toContain('/dev/tcp/127.0.0.1/3128')
  })
})

describe("a workspace's repository", () => {
  it('is the seeded main one, else the first that is not the poisoned fixture', () => {
    const named = (...names: string[]) => names.map((fullName) => ({ fullName }))
    // platform-api lists the repository the seed inserted last first; the poisoned one must never be picked
    expect(mainRepositoryOf(named('acme-dev/poisoned', 'acme-dev/specs-demo', 'acme-dev/hello-world'))?.fullName).toBe('acme-dev/hello-world')
    expect(mainRepositoryOf(named('globex-dev/secret-repo'))?.fullName).toBe('globex-dev/secret-repo')
    expect(mainRepositoryOf(named('acme-dev/poisoned', 'e2e-aaa001/hello-world'))?.fullName).toBe('e2e-aaa001/hello-world')
    expect(mainRepositoryOf(named('acme-dev/poisoned'))?.fullName).toBe('acme-dev/poisoned')
    expect(mainRepositoryOf([])).toBeUndefined()
  })
})

describe('an MCP answer as it compares', () => {
  it('takes out every ref, the longest first, and keeps the status and the error flag', () => {
    const answer = { status: 200, isError: true, structured: { code: 'not_found', message: 'The work item ISOA-12 was not found.' }, text: '' }
    expect(comparableTool(answer, ['ISOA-1', 'ISOA-12'])).toBe('200 true {"code":"not_found","message":"The work item <ref> was not found."}')
    expect(comparableTool({ ...answer, isError: false, structured: null }, [])).toBe('200 false null')
  })
})

describe('the DeepSeek relay', () => {
  it("sends DeepSeek only the fields its API takes, as its model, with a developer message as system", () => {
    const body = deepSeekBody({ model: 'scripted-0a1b2c3d', messages: [{ role: 'developer', content: 'rules' }, { role: 'user', content: 'hi' }], tools: [], stream: true, stream_options: { include_usage: true }, max_completion_tokens: 32_000, store: false, reasoning_effort: 'high' })
    expect(body).toEqual({ model: DEEPSEEK_MODEL, messages: [{ role: 'system', content: 'rules' }, { role: 'user', content: 'hi' }], tools: [], stream: true, stream_options: { include_usage: true }, max_tokens: 8192 })
    expect(deepSeekBody({ messages: [], max_tokens: 100 }).max_tokens).toBe(100)
  })

  it('refuses to start without a key', () => {
    expect(() => startDeepSeekRelay('scripted-0a1b2c3d', '')).toThrow('DEEPSEEK_API_KEY')
  })
})
