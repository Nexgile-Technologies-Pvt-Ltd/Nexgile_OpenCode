/**
 * The DR account's clean-up (OPS-06 step 4) on a fake RDS: only `nexgile:drill` resources older than the limit are
 * deleted. No AWS account.
 */
import { describe, expect, it } from 'bun:test'
import { parseCleanupArgs, runCleanup } from '../cleanup-drill.ts'
import type { AwsApi } from '../providers/aws.ts'

const NOW = new Date('2026-12-10T15:00:00Z')
const drill = [{ Key: 'nexgile:drill', Value: 'true' }]

function rds(calls: Array<{ name: string; input: any }>, failOn?: string): AwsApi {
  return {
    async send(cmd) {
      const c = cmd as { input: any; constructor: { name: string } }
      calls.push({ name: c.constructor.name, input: c.input })
      switch (c.constructor.name) {
        case 'DescribeDBInstancesCommand':
          return c.input.Marker
            ? { DBInstances: [{ DBInstanceIdentifier: 'nexgile-dr-drill-page2', DBInstanceStatus: 'available', InstanceCreateTime: '2026-12-08T00:00:00Z', TagList: drill }] }
            : {
                Marker: 'p2',
                DBInstances: [
                  { DBInstanceIdentifier: 'nexgile-dr-drill-old', DBInstanceStatus: 'available', InstanceCreateTime: '2026-12-09T10:00:00Z', TagList: drill },
                  { DBInstanceIdentifier: 'nexgile-dr-drill-new', DBInstanceStatus: 'available', InstanceCreateTime: '2026-12-10T10:00:00Z', TagList: drill },
                  { DBInstanceIdentifier: 'nexgile-dr-incident', DBInstanceStatus: 'available', InstanceCreateTime: '2026-12-01T00:00:00Z', TagList: [{ Key: 'nexgile:dr-restore', Value: 'incident' }] },
                  { DBInstanceIdentifier: 'nexgile-dr-drill-going', DBInstanceStatus: 'deleting', InstanceCreateTime: '2026-12-01T00:00:00Z', TagList: drill },
                  { DBInstanceIdentifier: 'nexgile-dr-false', DBInstanceStatus: 'available', InstanceCreateTime: '2026-12-01T00:00:00Z', TagList: [{ Key: 'nexgile:drill', Value: 'false' }] },
                ],
              }
        case 'DescribeDBSnapshotsCommand':
          expect(c.input.SnapshotType).toBe('manual')
          return { DBSnapshots: [{ DBSnapshotIdentifier: 'drill-snap', Status: 'available', SnapshotCreateTime: '2026-12-09T00:00:00Z', TagList: drill }, { DBSnapshotIdentifier: 'keep-snap', Status: 'available', SnapshotCreateTime: '2026-12-01T00:00:00Z', TagList: [] }] }
        case 'DeleteDBInstanceCommand':
        case 'DeleteDBSnapshotCommand':
          if (failOn && JSON.stringify(c.input).includes(failOn)) throw new Error('InvalidDBInstanceState')
          return {}
      }
      throw new Error(`unexpected ${c.constructor.name}`)
    },
  }
}

describe('cleanup-drill', () => {
  it('deletes the drill instances and snapshots older than 24 h, and nothing else', async () => {
    const calls: Array<{ name: string; input: any }> = []
    const lines: string[] = []
    const r = await runCleanup({ dryRun: false, maxAgeHours: 24 }, { rds: rds(calls), log: (l) => lines.push(l), now: () => NOW, env: 'dr', version: 'v' })
    expect(r.deleted.map((d) => d.id)).toEqual(['nexgile-dr-drill-old', 'nexgile-dr-drill-page2', 'drill-snap'])
    expect(calls.filter((c) => c.name.startsWith('Delete')).map((c) => c.input)).toEqual([
      { DBInstanceIdentifier: 'nexgile-dr-drill-old', SkipFinalSnapshot: true, DeleteAutomatedBackups: true },
      { DBInstanceIdentifier: 'nexgile-dr-drill-page2', SkipFinalSnapshot: true, DeleteAutomatedBackups: true },
      { DBSnapshotIdentifier: 'drill-snap' },
    ])
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 'info', service: 'nexgile-backup', env: 'dr', event: 'dr.cleanup.deleted', kind: 'instance', id: 'nexgile-dr-drill-old', age_hours: 29 })
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ event: 'dr.cleanup.done', deleted: 3, failed: 0 })
  })

  it('only lists with --dry-run', async () => {
    const calls: Array<{ name: string; input: any }> = []
    const lines: string[] = []
    await runCleanup({ dryRun: true, maxAgeHours: 24 }, { rds: rds(calls), log: (l) => lines.push(l), now: () => NOW, env: 'dr', version: 'v' })
    expect(calls.some((c) => c.name.startsWith('Delete'))).toBe(false)
    expect(lines.filter((l) => JSON.parse(l).event === 'dr.cleanup.would_delete')).toHaveLength(3)
  })

  it('goes on after a failed delete and reports it', async () => {
    const lines: string[] = []
    const r = await runCleanup({ dryRun: false, maxAgeHours: 24 }, { rds: rds([], 'nexgile-dr-drill-old'), log: (l) => lines.push(l), now: () => NOW, env: 'dr', version: 'v' })
    expect(r.failed.map((f) => f.id)).toEqual(['nexgile-dr-drill-old'])
    expect(r.deleted).toHaveLength(2)
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ level: 'error', failed: 1 })
  })

  it('takes --dry-run and --max-age-hours only', () => {
    expect(parseCleanupArgs([])).toEqual({ dryRun: false, maxAgeHours: 24 })
    expect(parseCleanupArgs(['--dry-run', '--max-age-hours', '2'])).toEqual({ dryRun: true, maxAgeHours: 2 })
    expect(() => parseCleanupArgs(['--max-age-hours', '0'])).toThrow('--max-age-hours')
    expect(() => parseCleanupArgs(['--all'])).toThrow('unknown option')
  })
})
