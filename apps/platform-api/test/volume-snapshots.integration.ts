/**
 * OPS-06 step 6 against PostgreSQL: the snapshot scheduler's workspace list (`Db.system('backups.snapshots')`) across
 * organisations, and one `backups.volume_snapshots` job run through its registered handler with an in-memory
 * `VolumeSnapshots`. The retention rules over 30 days are unit tests (src/backups/__tests__/volume-snapshots.test.ts).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createBackupMetrics, registerBackupJobs, snapshotWorkspaces, VOLUME_SNAPSHOTS_JOB } from '../src/backups/volume-snapshots.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import type { SnapshotReason, SnapshotRef, VolumeSnapshots } from '../src/modules/runners/volume-snapshots.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let n = 0
const HOUR = 3_600_000

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'bak')
})

afterAll(async () => {
  await w?.close()
})

/** A workspace in `state`, with a volume unless `volume` is false, last changed `hoursAgo` before the world's clock. */
async function workspace(orgId: string, state: string, opts: { volume?: boolean; hoursAgo?: number; deleted?: boolean } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const owner = orgId === ctx.orgA.id ? ctx.members.A.owner : ctx.members.B.owner
  const changed = new Date(w.clock.now - (opts.hoursAgo ?? 8) * HOUR)
  await w.t.db.withOrg(orgId, async (tx) => {
    await insertWorkspace(tx, { id, name: `bak-${++n}`, ownerUserId: owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: changed })
    await tx.sql`update workspaces set state = ${state}, state_changed_at = ${changed}, volume_ref = ${opts.volume === false ? null : `nexgile-ws-${id}`},
      deleted_at = ${opts.deleted ? changed : null} where id = ${id}`
  })
  return id
}

test('the list holds the running and stopped workspaces with a volume, of every organisation, and nothing else', async () => {
  const runningA = await workspace(ctx.orgA.id, 'running')
  const stoppedB = await workspace(ctx.orgB.id, 'stopped', { hoursAgo: 1 })
  await workspace(ctx.orgA.id, 'running', { volume: false })
  await workspace(ctx.orgA.id, 'starting')
  await workspace(ctx.orgA.id, 'stopping')
  await workspace(ctx.orgA.id, 'failed')
  await workspace(ctx.orgB.id, 'deleted', { deleted: true })
  await workspace(ctx.orgB.id, 'deleting', { deleted: true })
  const list = await snapshotWorkspaces(w.t.db)
  expect(list.map((x) => x.id).sort()).toEqual([runningA, stoppedB].sort())
  const a = list.find((x) => x.id === runningA)!
  expect(a).toEqual({ orgId: ctx.orgA.id, id: runningA, state: 'running', volumeRef: `nexgile-ws-${runningA}`, stateChangedAt: new Date(w.clock.now - 8 * HOUR) })
  expect(list.find((x) => x.id === stoppedB)!.orgId).toBe(ctx.orgB.id)
})

test('one job run: the running workspace gets a scheduled snapshot, the stopped one a stop snapshot, both a copy', async () => {
  const taken: Array<{ volumeRef: string; reason: SnapshotReason; tags: Record<string, string> }> = []
  const store: SnapshotRef[] = []
  const snapshots: VolumeSnapshots = {
    async snapshotVolume(volumeRef, reason, tags) {
      taken.push({ volumeRef, reason, tags })
      const ref = { id: `snap-${store.length + 1}`, volumeRef, takenAt: new Date(w.clock.now).toISOString(), region: 'local', reason }
      store.push(ref)
      return ref
    },
    restoreVolume: async () => ({ volumeRef: '' }),
    listSnapshots: async (volumeRef) => store.filter((s) => s.volumeRef === volumeRef),
    deleteSnapshot: async () => {},
    async copySnapshotToRegion(id, region) {
      const ref = { ...store.find((s) => s.id === id)!, id: `copy-${id}`, region }
      store.push(ref)
      return ref
    },
  }
  const registry = new JobRegistry()
  const metricsRegistry = new MetricsRegistry()
  registerBackupJobs(registry, { snapshots, backupRegion: 'backup-1', metrics: createBackupMetrics(metricsRegistry) })
  const captured = createCapturingLogger()
  const jobCtx = { jobId: 'j1', kind: VOLUME_SNAPSHOTS_JOB, orgId: null, attempt: 1, maxAttempts: 1, log: captured.logger, signal: new AbortController().signal, db: w.t.db, now: () => new Date(w.clock.now) } as unknown as JobContext
  await registry.get(VOLUME_SNAPSHOTS_JOB)!.handler({}, jobCtx)
  const list = await snapshotWorkspaces(w.t.db)
  expect(taken.map((t) => [t.volumeRef, t.reason]).sort()).toEqual(list.map((x) => [x.volumeRef!, x.state === 'running' ? 'scheduled' : 'stop']).sort())
  for (const t of taken) expect(t.tags['nexgile:workspace-id']).toBe(t.volumeRef.replace('nexgile-ws-', ''))
  const done = captured.entries().find((e) => e.event === 'backup.snapshot.cycle')!
  expect(done).toMatchObject({ workspaces: 2, stop_snapshots: 1, scheduled_snapshots: 1, copies: 2, deleted: 0, failures: 0, overdue: 0, copies_enabled: true })
  expect(metricsRegistry.render()).toContain('backup_volumes_overdue 0')
})
