/**
 * OPS-04 step 1: the metric names of docs/cloud/observability.md against what the services register.
 * - "The names SLOs and alerts use": a row marked "on main" names series platform-api or the runner registers; a row
 *   marked "not on main" names series neither registers yet (so the table goes stale loudly when one lands).
 * - "Names two services share": exactly the names both platform-api and the runner register, so a new shared name, which
 *   every query would have to select by job, cannot slip in unseen.
 * - OPS-06's dump job (infra/dr/dump-job.ts) pushes backup names platform-api registers too, always with
 *   kind="dump", which platform-api never uses; and one of its own, backup_size_bytes.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { METRICS } from '../../apps/cloud-runner/src/telemetry/metrics.ts'
import { platformMetricCatalogue } from '../../apps/platform-api/src/observability/catalogue.ts'
import { DUMP_JOB_METRICS } from '../../infra/dr/dump-job.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const DOC = readFileSync(join(ROOT, 'docs', 'cloud', 'observability.md'), 'utf8')

/** The table rows between `<!-- name:start -->` and `<!-- name:end -->`, as cells, header and rule left out. */
export function tableRows(markdown: string, name: string): string[][] {
  const start = markdown.indexOf(`<!-- ${name}:start -->`)
  const end = markdown.indexOf(`<!-- ${name}:end -->`)
  if (start < 0 || end < start) throw new Error(`no ${name} table`)
  return markdown
    .slice(start, end)
    .split('\n')
    .filter((l) => l.startsWith('|'))
    .slice(2)
    .map((l) => l.slice(1, -1).split('|').map((c) => c.trim()))
}

const backticked = (cell: string) => [...cell.matchAll(/`([a-z_][a-z0-9_]*)`/g)].map((m) => m[1]!)

const platform = new Set(platformMetricCatalogue().map((m) => m.name))
const runner = new Set(Object.keys(METRICS))
// OPS-06's dump job pushes its own series (job="nexgile-backup"); its names are platform-api's backup names with
// kind="dump", so they are not a third service's new names
const dumpJob = new Set(Object.keys(DUMP_JOB_METRICS))
const registered = (name: string) => platform.has(name) || runner.has(name) || dumpJob.has(name)

describe('docs/cloud/observability.md', () => {
  test('the SLO table: "on main" series are registered, "not on main" ones are not yet', () => {
    const rows = tableRows(DOC, 'slo-metrics')
    expect(rows.length).toBeGreaterThanOrEqual(14)
    for (const [sloName, series, , status] of rows) {
      const names = backticked(series!)
      expect([sloName, names.length > 0]).toEqual([sloName, true])
      if (status!.startsWith('on main')) for (const n of names) expect([sloName, n, registered(n)]).toEqual([sloName, n, true])
      else {
        expect([sloName, status!.startsWith('not on main')]).toEqual([sloName, true])
        for (const n of names) expect([sloName, n, registered(n)]).toEqual([sloName, n, false])
      }
    }
  })

  test('the shared-names table lists exactly the names both platform-api and the runner register', () => {
    const shared = [...platform].filter((n) => runner.has(n)).sort()
    const listed = tableRows(DOC, 'shared-metric-names').map((r) => backticked(r[0]!)[0]!).sort()
    expect(listed).toEqual(shared)
    expect(shared).toEqual(['runner_start_seconds', 'runner_wake_seconds'])
  })

  test("the dump job's names: platform-api's two backup names (kind=\"dump\" only) and backup_size_bytes", () => {
    expect([...dumpJob].filter((n) => platform.has(n)).sort()).toEqual(['backup_failures_total', 'backup_last_success_timestamp'])
    expect([...dumpJob].filter((n) => !platform.has(n) && !runner.has(n))).toEqual(['backup_size_bytes'])
    const kinds = readFileSync(join(ROOT, 'apps', 'platform-api', 'src', 'backups', 'volume-snapshots.ts'), 'utf8')
    expect(kinds).not.toMatch(/kind: 'dump'|kind="dump"/)
  })

  test('tableRows reads cells and fails without its markers', () => {
    expect(tableRows('<!-- t:start -->\n| a | b |\n|---|---|\n| `x_total` | y |\n<!-- t:end -->', 't')).toEqual([['`x_total`', 'y']])
    expect(() => tableRows('nothing', 't')).toThrow('no t table')
  })
})
