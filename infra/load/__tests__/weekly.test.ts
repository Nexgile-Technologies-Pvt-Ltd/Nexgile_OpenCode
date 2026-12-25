import { describe, expect, it } from 'bun:test'
import { runWeekly, ticketBody, type WeeklyDeps } from '../weekly.ts'

const result = (scenario: 'L1' | 'L2', startedAt: string, p95: number) => ({
  scenario,
  env: 'local',
  scale: 0.2,
  durationSeconds: 60,
  release: { sha: 'a'.repeat(40), manifest: 'local checkout', localChanges: [] },
  run: { link: 'file:///x.log', startedAt, finishedAt: startedAt },
  environment: {},
  load: {},
  limits: {},
  metrics: scenario === 'L1' ? { 'api.latency.p95_ms': p95, 'api.latency.p99_ms': p95, 'api.errors.ratio': 0, 'api.rate_limited.ratio': 0 } : { 'gateway.rpc_rtt.p95_ms': p95, 'gateway.unexpected_disconnects': 0, 'gateway.rpc_errors.ratio': 0 },
  notes: [],
})

function fake(p95: { L1: number; L2: number }, files: Map<string, string>, runCode = 0) {
  const lines: string[] = []
  let n = 0
  const deps: WeeklyDeps = {
    run: async (argv) => {
      const scenario = argv[1] as 'L1' | 'L2'
      if (runCode) return { code: runCode }
      const startedAt = `2026-12-1${n++}T10:00:00.000Z`
      const file = `/h/${startedAt.replace(/[:.]/g, '-')}-${scenario}.json`
      files.set(file, JSON.stringify(result(scenario, startedAt, p95[scenario])))
      return { code: 0, resultFile: file }
    },
    // the real check, on the fake files
    check: (argv, out) => {
      const { checkResult, readBudgets, regressions } = require('../result.ts')
      const r = JSON.parse(files.get(argv[0]!)!)
      const earlier = [...files.values()].map((t) => JSON.parse(t))
      const budgets = readBudgets()
      const outcome = checkResult(r, budgets)
      const reg = regressions(r, earlier, budgets)
      for (const o of reg) out(`${o.regressed ? 'regression' : 'no regression'} ${o.metric} ${o.measured} vs ${o.median}`)
      return !outcome.passed || reg.some((o: { regressed: boolean }) => o.regressed) ? 1 : 0
    },
    print: (line) => lines.push(line),
    readText: (file) => files.get(file) ?? '',
    writeText: (file, text) => files.set(file, text),
    listJson: () => [...files.keys()].filter((f) => f.endsWith('.json')),
  }
  return { deps, lines }
}

describe('the weekly regression (OPS-08 step 7)', () => {
  it('passes when L1 and L2 stay within 20 percent of the median of the earlier runs', async () => {
    const files = new Map<string, string>()
    for (const [i, v] of [20, 22, 21, 19].entries()) {
      files.set(`/h/early-${i}-L1.json`, JSON.stringify(result('L1', `2026-12-0${i + 1}T10:00:00.000Z`, v)))
      files.set(`/h/early-${i}-L2.json`, JSON.stringify(result('L2', `2026-12-0${i + 1}T10:00:00.000Z`, 20)))
    }
    const { deps, lines } = fake({ L1: 23, L2: 21 }, files)
    expect(await runWeekly(['--env', 'local', '--history', '/h', '--ticket', '/t.md'], deps)).toBe(0)
    expect(lines.at(-1)).toContain('within budget')
    expect(files.has('/t.md')).toBe(false)
  })

  it('writes a ticket with both result files when a p95 is more than 20 percent worse', async () => {
    const files = new Map<string, string>()
    for (const [i, v] of [20, 22, 21, 19].entries()) files.set(`/h/2026-12-0${i + 1}T10-00-00-000Z-L1.json`, JSON.stringify(result('L1', `2026-12-0${i + 1}T10:00:00.000Z`, v)))
    const { deps, lines } = fake({ L1: 120, L2: 5 }, files)
    expect(await runWeekly(['--env', 'local', '--history', '/h', '--ticket', '/t.md'], deps)).toBe(1)
    const ticket = files.get('/t.md')!
    expect(ticket).toContain('found L1 worse')
    expect(ticket).toContain('regression api.latency.p95_ms 120 vs 20.5')
    expect(ticket).toContain('New result: 2026-12-10T10-00-00-000Z-L1.json')
    expect(ticket.match(/Earlier result: /g)).toHaveLength(4)
    expect(lines.at(-1)).toContain('/t.md')
  })

  it('stops with 3 and no ticket while staging cannot run the scenarios', async () => {
    const files = new Map<string, string>()
    const { deps, lines } = fake({ L1: 1, L2: 1 }, files, 1)
    expect(await runWeekly(['--env', 'staging', '--history', '/h', '--ticket', '/t.md'], deps)).toBe(3)
    expect(lines.at(-1)).toContain('cannot run in staging yet')
    expect(files.size).toBe(0)
  })

  it('runs the scenarios that it is told, and refuses one that does not exist', async () => {
    const { deps, lines } = fake({ L1: 20, L2: 20 }, new Map())
    const ran: string[] = []
    const run: WeeklyDeps['run'] = (argv) => (ran.push(argv[1]!), deps.run(argv))
    expect(await runWeekly(['--env', 'local', '--scenarios', 'L2', '--history', '/h'], { ...deps, run })).toBe(0)
    expect(ran).toEqual(['L2'])
    expect(await runWeekly(['--env', 'local', '--scenarios', 'L2,A9', '--history', '/h'], { ...deps, run })).toBe(64)
    expect(ran).toEqual(['L2'])
    expect(lines.at(-1)).toContain('no such scenario: A9')
  })

  it('refuses a usage error', async () => {
    const { deps } = fake({ L1: 1, L2: 1 }, new Map())
    expect(await runWeekly(['--env', 'local'], deps)).toBe(64)
    expect(await runWeekly(['--bogus', 'x', '--history', '/h'], deps)).toBe(64)
  })

  it("the ticket names the environment and quotes each failing scenario's check lines", () => {
    const body = ticketBody('staging', [{ scenario: 'L2', file: '/n.json', code: 1, lines: ['regression x'], compared: ['/e.json'] }], (f) => `{"f":"${f}"}`)
    expect(body).toContain('in staging found L2 worse')
    expect(body).toContain('regression x')
    expect(body).toContain('{"f":"/e.json"}')
  })
})
