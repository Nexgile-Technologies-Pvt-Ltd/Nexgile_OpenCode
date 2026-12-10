/**
 * The check half of the restore drill (OPS-06 step 10) with a fake verify: what it checks, what it logs and pushes, and
 * that no password is printed. No AWS account, no database.
 */
import { describe, expect, it } from 'bun:test'
import { drillTarget, onHost, readDrillConfig, runDrill, type DrillConfig, type DrillDeps } from '../drill.ts'

const CONFIG: DrillConfig = {
  env: 'staging',
  version: 'abc123',
  backupUrl: 'postgres://nexgile_backup:pw-SECRET@nexgile-staging.x.rds.amazonaws.com:5432/nexgile?sslmode=verify-full',
  verifyHost: 'nexgile-staging-drill-202612101500.x.rds.amazonaws.com',
  target: 'drill_202612101500',
  restoreSeconds: 1800,
  rpoSeconds: 240,
  otlp: { endpoint: 'https://otlp.example.invalid', headers: {} },
}
const NOW = new Date('2026-12-10T15:40:00Z')

function deps(over: Partial<DrillDeps> = {}) {
  const lines: string[] = []
  const pushed: unknown[] = []
  const verified: string[] = []
  const d: DrillDeps = {
    verify: async (endpoint) => (verified.push(endpoint), { ok: true, checks: [{ name: 'tables', ok: true, detail: '60 tables, all listed' }] }),
    pushMetrics: async (m) => void pushed.push(m),
    log: (l) => lines.push(l),
    now: () => NOW,
    ...over,
  }
  return { d, lines, pushed, verified }
}

describe('runDrill', () => {
  it('checks the copy as nexgile_backup, pushes the restore time and logs dr.restore.done', async () => {
    const { d, lines, pushed, verified } = deps()
    expect(await runDrill(CONFIG, d)).toEqual({ ok: true, reason: '' })
    expect(verified).toEqual(['postgres://nexgile_backup:pw-SECRET@nexgile-staging-drill-202612101500.x.rds.amazonaws.com:5432/nexgile?sslmode=verify-full'])
    const metrics = pushed[0] as Array<{ name: string; points: Array<{ value: number; attributes: Record<string, string> }> }>
    expect(metrics.map((m) => m.name)).toEqual(['dr_restore_seconds', 'dr_drill_last_success_timestamp'])
    expect(metrics[0]!.points[0]).toMatchObject({ value: 1800, attributes: { kind: 'pitr' } })
    expect(metrics[1]!.points[0]!.value).toBe(Math.floor(NOW.getTime() / 1000))
    const done = JSON.parse(lines.at(-1)!)
    expect(done).toMatchObject({ level: 'info', service: 'nexgile-backup', env: 'staging', event: 'dr.restore.done', kind: 'pitr', seconds: 1800, rpo_seconds: 240, target: 'drill_202612101500' })
    for (const key of ['ts', 'level', 'service', 'env', 'version', 'msg']) expect(done).toHaveProperty(key)
    expect(lines.join('\n')).not.toContain('pw-SECRET')
  })

  it('counts a failure when a check fails', async () => {
    const { d, lines, pushed } = deps({ verify: async () => ({ ok: false, checks: [{ name: 'foreign keys', ok: false, detail: '3 orphaned rows' }] }) })
    expect((await runDrill(CONFIG, d)).ok).toBe(false)
    expect((pushed[0] as Array<{ name: string }>).map((m) => m.name)).toEqual(['dr_drill_failures_total'])
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ level: 'error', event: 'dr.drill.failed', stage: 'verify', reason: 'verify-db failed: foreign keys' })
  })

  it('never prints a password from an error', async () => {
    const { d, lines } = deps({ verify: async () => { throw new Error('connect to postgres://nexgile_backup:pw-SECRET@host failed') } })
    expect((await runDrill(CONFIG, d)).ok).toBe(false)
    expect(lines.join('\n')).not.toContain('pw-SECRET')
  })

  it('still reports when the collector refuses the metrics', async () => {
    const { d, lines } = deps({ pushMetrics: async () => { throw new Error('HTTP 503') } })
    expect((await runDrill(CONFIG, d)).ok).toBe(true)
    expect(lines.some((l) => JSON.parse(l).event === 'dr.drill.metrics_failed')).toBe(true)
  })
})

describe('the drill settings', () => {
  const good = {
    NEXGILE_ENV: 'staging',
    DATABASE_BACKUP_URL: 'postgres://nexgile_backup:pw@h:5432/nexgile',
    DR_VERIFY_HOST: 'nexgile-staging-drill-202612101500.x.us-east-2.rds.amazonaws.com',
    DR_TARGET: 'drill_202612101500',
    DR_RESTORE_SECONDS: '1800',
    DR_RPO_SECONDS: '240',
    OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.invalid',
    OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer x',
  }

  it('reads the environment', () => {
    const { config, problems } = readDrillConfig(good)
    expect(problems).toEqual([])
    expect(config).toMatchObject({ env: 'staging', restoreSeconds: 1800, rpoSeconds: 240, target: 'drill_202612101500', otlp: { headers: { authorization: 'Bearer x' } } })
  })

  it('refuses the local stack, another role, a bad host or target, no collector, naming each variable', () => {
    expect(readDrillConfig({ ...good, NEXGILE_ENV: 'development' }).problems.join()).toContain('NEXGILE_ENV')
    expect(readDrillConfig({ ...good, DATABASE_BACKUP_URL: 'postgres://nexgile_admin:pw@h/nexgile' }).problems.join()).toContain('nexgile_backup')
    expect(readDrillConfig({ ...good, DR_VERIFY_HOST: 'evil host/x' }).problems.join()).toContain('DR_VERIFY_HOST')
    expect(readDrillConfig({ ...good, DR_TARGET: 'nexgile' }).problems.join()).toContain('DR_TARGET')
    expect(readDrillConfig({ ...good, DR_RESTORE_SECONDS: 'soon' }).problems.join()).toContain('DR_RESTORE_SECONDS')
    expect(readDrillConfig({ ...good, OTEL_EXPORTER_OTLP_ENDPOINT: '' }).problems.join()).toContain('OTEL_EXPORTER_OTLP_ENDPOINT')
  })

  it('names the target by the minute, and keeps the credentials on the copy', () => {
    expect(drillTarget(new Date('2026-12-10T09:07:31Z'))).toBe('drill_202612100907')
    expect(onHost('postgres://u:p@old:5432/nexgile?sslmode=require', 'new.example:6543')).toBe('postgres://u:p@new.example:6543/nexgile?sslmode=require')
    expect(onHost('postgres://u:p@old:6000/nexgile', 'new.example')).toBe('postgres://u:p@new.example:5432/nexgile')
  })
})
