/**
 * OPS-08's committed results: `keep.ts` keeps a result with the log that produced it, and every result file in
 * `infra/load/results/` names its release and the run that produced it (acceptance criterion: "every committed result
 * file has both"), its link reaches the committed log, and that log is the same run's.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { keepResult, keptName, REPOSITORY_URL, RESULTS_DIR } from '../keep.ts'
import { checkResult, readBudgets, refusal, type LoadResult } from '../result.ts'

const budgets = readBudgets()
const REPO = join(import.meta.dir, '..', '..', '..')
const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'load-keep-'))
  dirs.push(d)
  return d
}

function localRun(dir: string, over: Partial<LoadResult> = {}): string {
  const log = join(dir, '2026-12-10T20-00-00-000Z-L1.log')
  writeFileSync(log, '2026-12-10T20:00:00.000Z load:run L1 (API mix) --env local --scale 0.05 for 60 s against http://localhost:5180 at 0123456789ab\n')
  const result: LoadResult = {
    scenario: 'L1',
    env: 'local',
    scale: 0.05,
    durationSeconds: 60,
    release: { sha: '0123456789ab'.padEnd(40, '0') },
    run: { link: pathToFileURL(log).href, startedAt: '2026-12-10T20:00:00.000Z', finishedAt: '2026-12-10T20:01:00.000Z' },
    environment: { web: 'http://localhost:5180', machine: { cpus: 4, memoryGiB: 15.7 } },
    limits: {},
    load: { ratePerSecond: 10 },
    metrics: { 'api.latency.p95_ms': 9, 'api.latency.p99_ms': 12, 'api.errors.ratio': 0, 'api.rate_limited.ratio': 0, 'api.cpu.max_ratio': 0.05 },
    ...over,
  }
  const file = join(dir, 'result.json')
  writeFileSync(file, JSON.stringify(result))
  return file
}

describe('keep.ts', () => {
  it('copies the result and its log, and points run.link at the committed log on GitHub', () => {
    const from = temp()
    const to = temp()
    const kept = keepResult(localRun(from), { to })
    expect(kept.json).toBe(join(to, '2026-12-10-L1-local.json'))
    expect(readFileSync(kept.log!, 'utf8')).toContain('load:run L1')
    const json = JSON.parse(readFileSync(kept.json, 'utf8')) as LoadResult & { run: { localLink: string } }
    expect(json.run.link).toBe(`${REPOSITORY_URL}/blob/main/infra/load/results/2026-12-10-L1-local.log`)
    expect(json.run.localLink).toStartWith('file:///')
    expect(json.metrics).toEqual(JSON.parse(readFileSync(join(from, 'result.json'), 'utf8')).metrics)
    expect(refusal(json, budgets)).toBeNull()
  })

  it('refuses a result without its SHA, one whose log is gone, a second one of the same day without a label, and a bad label', () => {
    const from = temp()
    const to = temp()
    expect(() => keepResult(localRun(from, { release: { sha: '' } }), { to })).toThrow('not kept: no release manifest SHA')
    // A log that is not there, by a file URL this OS reads (Windows wants a drive in it)
    const gone = localRun(from, { run: { link: pathToFileURL(join(from, 'nowhere', 'run.log')).href, startedAt: '2026-12-10T20:00:00.000Z', finishedAt: '' } })
    expect(() => keepResult(gone, { to })).toThrow('is gone')
    keepResult(localRun(from), { to })
    expect(() => keepResult(localRun(from), { to })).toThrow('already kept; give this one a --label')
    expect(keepResult(localRun(from), { to, label: 'slowed-handler' }).json).toEndWith('2026-12-10-L1-local-slowed-handler.json')
    expect(() => keptName({ scenario: 'L1', env: 'local', run: { link: '', startedAt: '2026-12-10T00:00:00Z', finishedAt: '' } }, '../x')).toThrow('--label')
  })

  it('keeps a staging result that links its workflow run as it is, with no log copied', () => {
    const from = temp()
    const to = temp()
    const link = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/1'
    const kept = keepResult(localRun(from, { env: 'staging', run: { link, startedAt: '2026-12-11T04:00:00Z', finishedAt: '' } }), { to })
    expect(kept.log).toBeNull()
    expect(JSON.parse(readFileSync(kept.json, 'utf8')).run.link).toBe(link)
  })
})

describe('the committed results (infra/load/results/)', () => {
  const files = existsSync(RESULTS_DIR) ? readdirSync(RESULTS_DIR).filter((f) => f.endsWith('.json')) : []

  it('each names its release and the run that produced it, and a local one the machine it ran on', () => {
    for (const f of files) {
      const result = JSON.parse(readFileSync(join(RESULTS_DIR, f), 'utf8')) as LoadResult
      expect([f, refusal(result, budgets)]).toEqual([f, null])
      expect([f, f.startsWith(`${result.run.startedAt.slice(0, 10)}-${result.scenario}-${result.env}`)]).toEqual([f, true])
      if (result.env === 'local') expect([f, typeof (result.environment.machine as { cpus?: unknown })?.cpus]).toEqual([f, 'number'])
      // The verdict is recomputed, never read from the file
      expect(checkResult(result, budgets).refused).toBeNull()
    }
  })

  it("each link to a committed log reaches a log of the same run (its first line names the scenario and the release)", () => {
    for (const f of files) {
      const result = JSON.parse(readFileSync(join(RESULTS_DIR, f), 'utf8')) as LoadResult
      const prefix = `${REPOSITORY_URL}/blob/main/`
      if (!result.run.link.startsWith(prefix)) continue
      const path = join(REPO, result.run.link.slice(prefix.length))
      expect([f, existsSync(path)]).toEqual([f, true])
      const first = readFileSync(path, 'utf8').split('\n')[0]!
      expect([f, first.includes(`load:run ${result.scenario} `), first.includes(result.release.sha.slice(0, 12))]).toEqual([f, true, true])
    }
  })
})
