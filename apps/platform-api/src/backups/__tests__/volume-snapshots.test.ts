/**
 * OPS-06 step 6: the volume snapshot scheduler with a fake `VolumeSnapshots` and a fake clock. Thirty simulated days of
 * 15-minute cycles keep exactly the snapshots the table promises; a failing provider is retried with backoff and then
 * counted; 500 volumes run through a bounded number of workers.
 */
import { describe, expect, test } from 'bun:test'
import { JobRegistry } from '../../jobs/registry.ts'
import { createLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { checkSnapshotTags, newestFirst, SnapshotError, type SnapshotReason, type SnapshotRef, type VolumeSnapshots } from '../../modules/runners/volume-snapshots.ts'
import {
  CLOCK_SKEW_MS,
  COPY_OVERDUE_AFTER_MS,
  copyDue,
  copyOverdue,
  createBackupMetrics,
  KEEP,
  overdue,
  prunable,
  registerBackupJobs,
  RETRY_DELAYS_MS,
  runSnapshotCycle,
  SNAPSHOT_CYCLE_SECONDS,
  snapshotDue,
  VOLUME_SNAPSHOTS_JOB,
  type SnapshotCycleDeps,
  type SnapshotWorkspace,
} from '../volume-snapshots.ts'

const HOUR = 3_600_000
const START = Date.parse('2026-12-01T00:00:00Z')
const HOME = 'local'
const BACKUP = 'backup-1'
const ORG = '01934f5e-7a1b-7c3d-8e9f-0000000000a1'
const wsId = (n: number) => `01934f5e-7a1b-7c3d-8e9f-${String(n).padStart(12, '0')}`
const volumeOf = (id: string) => `nexgile-ws-${id}`

type Failure = { op: 'listSnapshots' | 'snapshotVolume' | 'copySnapshotToRegion' | 'deleteSnapshot'; volumeRef?: string; code?: SnapshotError['code']; times: number }

/** An in-memory `VolumeSnapshots`: snapshots per volume, a clock, injected failures and latency. */
class FakeSnapshots implements VolumeSnapshots {
  readonly all = new Map<string, SnapshotRef & { tags: Record<string, string> }>()
  readonly calls: string[] = []
  failures: Failure[] = []
  latencyMs = 0
  inFlight = 0
  maxInFlight = 0
  private n = 0
  constructor(private readonly clock: { now: number }) {}

  private async enter(op: Failure['op'], volumeRef?: string): Promise<void> {
    this.calls.push(`${op}:${volumeRef ?? ''}`)
    this.inFlight++
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
    try {
      if (this.latencyMs) await Bun.sleep(this.latencyMs)
    } finally {
      this.inFlight--
    }
    const f = this.failures.find((x) => x.op === op && x.times > 0 && (!x.volumeRef || x.volumeRef === volumeRef))
    if (f) {
      f.times--
      throw new SnapshotError(f.code ?? 'failed', `${op} failed`)
    }
  }

  async snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef> {
    await this.enter('snapshotVolume', volumeRef)
    checkSnapshotTags(tags, reason)
    const ref = { id: `snap-${++this.n}`, volumeRef, takenAt: new Date(this.clock.now).toISOString(), region: HOME, reason, tags }
    this.all.set(ref.id, ref)
    return ref
  }
  async restoreVolume(): Promise<{ volumeRef: string }> {
    throw new Error('not used')
  }
  async listSnapshots(volumeRef: string): Promise<SnapshotRef[]> {
    await this.enter('listSnapshots', volumeRef)
    return [...this.all.values()].filter((s) => s.volumeRef === volumeRef).map(({ tags: _t, ...s }) => s).sort(newestFirst)
  }
  async deleteSnapshot(id: string): Promise<void> {
    await this.enter('deleteSnapshot', this.all.get(id)?.volumeRef)
    this.all.delete(id)
  }
  async copySnapshotToRegion(id: string, region: string): Promise<SnapshotRef> {
    const src = this.all.get(id)
    await this.enter('copySnapshotToRegion', src?.volumeRef)
    if (!src) throw new SnapshotError('not_found', 'no such snapshot')
    const ref = { ...src, id: `snap-${++this.n}`, region }
    this.all.set(ref.id, ref)
    return ref
  }
  of(volumeRef: string, filter: (s: SnapshotRef) => boolean = () => true): SnapshotRef[] {
    return [...this.all.values()].filter((s) => s.volumeRef === volumeRef && filter(s)).sort(newestFirst)
  }
}

function world(backupRegion: string | null = BACKUP) {
  const clock = { now: START }
  const fake = new FakeSnapshots(clock)
  const registry = new MetricsRegistry()
  const metrics = createBackupMetrics(registry)
  const lines: Array<Record<string, unknown>> = []
  const log = createLogger({ env: 'test', version: 't', level: 'debug', format: 'json', write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) })
  const sleeps: number[] = []
  let workspaces: SnapshotWorkspace[] = []
  const deps = (): SnapshotCycleDeps => ({
    snapshots: fake,
    listWorkspaces: async () => workspaces.map((w) => ({ ...w })),
    backupRegion,
    metrics,
    log,
    now: () => new Date(clock.now),
    sleep: async (ms) => void sleeps.push(ms),
  })
  return { clock, fake, metrics, lines, sleeps, deps, set: (ws: SnapshotWorkspace[]) => void (workspaces = ws) }
}

const ws = (n: number, state: string, changedAt: number, volume = true): SnapshotWorkspace => ({ orgId: ORG, id: wsId(n), state, volumeRef: volume ? volumeOf(wsId(n)) : null, stateChangedAt: new Date(changedAt) })
const ref = (id: string, takenAt: number, reason: SnapshotReason, region = HOME): SnapshotRef => ({ id, volumeRef: 'v', takenAt: new Date(takenAt).toISOString(), region, reason })

describe('the rules, one decision at a time', () => {
  test('a stopped workspace gets one stop snapshot per stop', () => {
    const stopped = ws(1, 'stopped', START)
    expect(snapshotDue(stopped, [], new Date(START + 60_000), BACKUP)).toBe('stop')
    expect(snapshotDue(stopped, [ref('a', START - HOUR, 'stop')], new Date(START + 60_000), BACKUP)).toBe('stop')
    expect(snapshotDue(stopped, [ref('a', START + 1000, 'stop')], new Date(START + 10 * HOUR), BACKUP)).toBeNull()
    // The provider's clock may run up to a minute behind the database's: that snapshot still counts for this stop
    expect(snapshotDue(stopped, [ref('a', START - 30_000, 'stop')], new Date(START + HOUR), BACKUP)).toBeNull()
    expect(snapshotDue(stopped, [ref('a', START - CLOCK_SKEW_MS, 'stop')], new Date(START + HOUR), BACKUP)).toBeNull()
    expect(snapshotDue(stopped, [ref('a', START - CLOCK_SKEW_MS - 1, 'stop')], new Date(START + HOUR), BACKUP)).toBe('stop')
    // A scheduled snapshot or a copy in the backup region does not stand in for the stop snapshot
    expect(snapshotDue(stopped, [ref('a', START + 1000, 'scheduled'), ref('b', START + 2000, 'stop', BACKUP)], new Date(START + HOUR), BACKUP)).toBe('stop')
  })

  test('a running workspace gets a scheduled snapshot 6 h after its newest one, or 6 h after it started', () => {
    const running = ws(1, 'running', START)
    expect(snapshotDue(running, [], new Date(START + 6 * HOUR - 1), BACKUP)).toBeNull()
    expect(snapshotDue(running, [], new Date(START + 6 * HOUR), BACKUP)).toBe('scheduled')
    expect(snapshotDue(running, [ref('a', START + 5 * HOUR, 'stop')], new Date(START + 10 * HOUR), BACKUP)).toBeNull()
    expect(snapshotDue(running, [ref('a', START + 5 * HOUR, 'manual')], new Date(START + 11 * HOUR), BACKUP)).toBe('scheduled')
    // Copies do not count: they are of an older snapshot
    expect(snapshotDue(running, [ref('a', START, 'scheduled'), ref('b', START + 7 * HOUR, 'scheduled', BACKUP)], new Date(START + 7 * HOUR), BACKUP)).toBe('scheduled')
  })

  test('passing states, deleted workspaces and workspaces without a volume get nothing', () => {
    for (const state of ['pending', 'provisioning', 'starting', 'stopping', 'failed', 'deleting', 'deleted']) {
      expect(snapshotDue(ws(1, state, START - 100 * HOUR), [], new Date(START), BACKUP)).toBeNull()
    }
    expect(snapshotDue(ws(1, 'running', START - 100 * HOUR, false), [], new Date(START), BACKUP)).toBeNull()
    expect(snapshotDue(ws(1, 'stopped', START - 100 * HOUR, false), [], new Date(START), BACKUP)).toBeNull()
  })

  test('a copy goes to the backup region once a day, only when the volume has a newer snapshot', () => {
    const s1 = ref('s1', START, 'scheduled')
    expect(copyDue([s1], new Date(START), BACKUP)).toEqual(s1)
    expect(copyDue([s1], new Date(START), null)).toBeNull()
    expect(copyDue([], new Date(START), BACKUP)).toBeNull()
    const c1 = { ...s1, id: 'c1', region: BACKUP }
    const s2 = ref('s2', START + 6 * HOUR, 'scheduled')
    expect(copyDue([s1, c1, s2], new Date(START + 23 * HOUR), BACKUP)).toBeNull()
    expect(copyDue([s1, c1, s2], new Date(START + 24 * HOUR), BACKUP)).toEqual(s2)
    // Nothing new since the copy: a volume that did not change is not copied again
    expect(copyDue([s1, c1], new Date(START + 100 * HOUR), BACKUP)).toBeNull()
  })

  test('pruning keeps 3 stop, 4 scheduled, 7 copies and every manual snapshot', () => {
    const snaps: SnapshotRef[] = []
    for (let i = 0; i < 6; i++) snaps.push(ref(`stop${i}`, START + i * HOUR, 'stop'))
    for (let i = 0; i < 6; i++) snaps.push(ref(`sch${i}`, START + i * HOUR + 1, 'scheduled'))
    for (let i = 0; i < 9; i++) snaps.push(ref(`copy${i}`, START + i * HOUR + 2, i % 2 ? 'stop' : 'scheduled', BACKUP))
    snaps.push(ref('man-old', START - 1000 * HOUR, 'manual'), ref('man-copy', START - 999 * HOUR, 'manual', BACKUP))
    expect(prunable(snaps, BACKUP).map((s) => s.id).sort()).toEqual(['copy0', 'copy1', 'sch0', 'sch1', 'stop0', 'stop1', 'stop2'])
    // The disks that new workspaces start from are nobody's copies: they stay, however many there are (MCH-3)
    expect(prunable(Array.from({ length: 12 }, (_, i) => ref(`env${i}`, START + i * HOUR, 'environment', i % 2 ? BACKUP : HOME)), BACKUP)).toEqual([])
    // Without a backup region every snapshot is a home snapshot
    expect(prunable([ref('c', START, 'scheduled', BACKUP), ...snaps.filter((s) => s.region === HOME)], null).map((s) => s.id)).toContain('sch1')
  })

  test('overdue: a running workspace whose newest snapshot, or start, is more than 7 h old', () => {
    const running = ws(1, 'running', START)
    expect(overdue(running, [], new Date(START + 7 * HOUR), BACKUP)).toBe(false)
    expect(overdue(running, [], new Date(START + 7 * HOUR + 1), BACKUP)).toBe(true)
    expect(overdue(running, [ref('a', START + 6 * HOUR, 'scheduled')], new Date(START + 13 * HOUR), BACKUP)).toBe(false)
    expect(overdue(running, [ref('a', START + 6 * HOUR, 'scheduled', BACKUP)], new Date(START + 13 * HOUR), BACKUP)).toBe(true)
    expect(overdue(ws(1, 'stopped', START), [], new Date(START + 100 * HOUR), BACKUP)).toBe(false)
  })

  test('copyOverdue: a home snapshot that no copy covers 26 h after it was taken', () => {
    const at = new Date(START + COPY_OVERDUE_AFTER_MS)
    // Not yet 26 h, or covered by a copy at least as new, or no backup region: not overdue
    expect(copyOverdue([ref('a', START, 'stop')], at, BACKUP)).toBe(false)
    expect(copyOverdue([ref('a', START - 1, 'stop'), ref('c', START - 1, 'stop', BACKUP)], at, BACKUP)).toBe(false)
    expect(copyOverdue([ref('a', START - 1, 'stop')], at, null)).toBe(false)
    expect(copyOverdue([], at, BACKUP)).toBe(false)
    // Never copied, or newer than the newest copy, and older than 26 h: overdue
    expect(copyOverdue([ref('a', START - 1, 'stop')], at, BACKUP)).toBe(true)
    expect(copyOverdue([ref('c', START - 30 * HOUR, 'scheduled', BACKUP), ref('a', START - 1, 'scheduled'), ref('b', START + 6 * HOUR, 'scheduled')], at, BACKUP)).toBe(true)
    // An old home snapshot the newest copy is newer than does not count
    expect(copyOverdue([ref('old', START - 100 * HOUR, 'stop'), ref('c', START + HOUR, 'stop', BACKUP), ref('n', START + 2 * HOUR, 'stop')], at, BACKUP)).toBe(false)
  })
})

describe('thirty days of 15-minute cycles', () => {
  test('each volume holds exactly what the table promises, with the right tags, and no volume is ever overdue', async () => {
    const w = world()
    const always = 1 // running the whole time
    const daily = 2 // runs 09:00-17:00 every day, then stops (an idle stop)
    const idle = 3 // stopped before the simulation and never started
    const gone = 4 // running, deleted on day 10
    const v = (n: number) => volumeOf(wsId(n))
    w.fake.all.set('manual-1', { id: 'manual-1', volumeRef: v(always), takenAt: new Date(START - 48 * HOUR).toISOString(), region: HOME, reason: 'manual', tags: {} })
    const stateAt = (t: number): SnapshotWorkspace[] => {
      const h = (t - START) / HOUR
      const day = Math.floor(h / 24)
      const hourOfDay = h - day * 24
      const list = [ws(always, 'running', START - HOUR), ws(idle, 'stopped', START - 72 * HOUR)]
      const dayStart = START + day * 24 * HOUR
      list.push(hourOfDay >= 9 && hourOfDay < 17 ? ws(daily, 'running', dayStart + 9 * HOUR) : ws(daily, 'stopped', hourOfDay >= 17 ? dayStart + 17 * HOUR : dayStart - 7 * HOUR))
      if (day < 10) list.push(ws(gone, 'running', START - HOUR))
      return list
    }
    const cycles = (30 * 24 * 3600) / SNAPSHOT_CYCLE_SECONDS
    let overdueSeen = 0
    let copiesOverdueSeen = 0
    for (let i = 0; i < cycles; i++) {
      w.clock.now = START + i * SNAPSHOT_CYCLE_SECONDS * 1000
      w.set(stateAt(w.clock.now))
      const r = await runSnapshotCycle(w.deps())
      overdueSeen += r.overdue
      copiesOverdueSeen += r.copiesOverdue
      expect(r.failures).toBe(0)
      for (const n of [always, daily, idle, gone]) {
        const home = w.fake.of(v(n), (s) => s.region === HOME)
        expect(home.filter((s) => s.reason === 'stop').length).toBeLessThanOrEqual(KEEP.stop)
        expect(home.filter((s) => s.reason === 'scheduled').length).toBeLessThanOrEqual(KEEP.scheduled)
        expect(w.fake.of(v(n), (s) => s.region === BACKUP).length).toBeLessThanOrEqual(KEEP.copies)
      }
    }
    expect(overdueSeen).toBe(0)
    expect(copiesOverdueSeen).toBe(0)
    expect(w.metrics.volumesOverdue.get()).toBe(0)
    expect(w.metrics.copiesOverdue.get()).toBe(0)
    const end = w.clock.now

    // Always running: 4 six-hourly snapshots, the newest within 6 h 15 min, 6 h apart; 7 daily copies about a day apart
    const sched = w.fake.of(v(always), (s) => s.region === HOME && s.reason === 'scheduled')
    expect(sched).toHaveLength(KEEP.scheduled)
    expect(end - Date.parse(sched[0]!.takenAt)).toBeLessThan(6 * HOUR + 15 * 60_000)
    for (let i = 1; i < sched.length; i++) expect(Date.parse(sched[i - 1]!.takenAt) - Date.parse(sched[i]!.takenAt)).toBe(6 * HOUR)
    const copies = w.fake.of(v(always), (s) => s.region === BACKUP)
    expect(copies).toHaveLength(KEEP.copies)
    for (let i = 1; i < copies.length; i++) {
      const gap = Date.parse(copies[i - 1]!.takenAt) - Date.parse(copies[i]!.takenAt)
      expect(gap).toBeGreaterThanOrEqual(24 * HOUR)
      expect(gap).toBeLessThanOrEqual(30 * HOUR)
    }
    expect(w.fake.all.has('manual-1')).toBe(true)

    // Daily: the last 3 stops (at 17:00 on the last three days), and copies of the changed days only
    const stops = w.fake.of(v(daily), (s) => s.reason === 'stop' && s.region === HOME)
    expect(stops.map((s) => s.takenAt.slice(11, 16))).toEqual(['17:00', '17:00', '17:00'])
    expect(stops.map((s) => s.takenAt.slice(0, 10))).toEqual(['2026-12-30', '2026-12-29', '2026-12-28'])
    expect(w.fake.of(v(daily), (s) => s.region === BACKUP)).toHaveLength(KEEP.copies)

    // Never started: one stop snapshot and one copy, in thirty days
    expect(w.fake.of(v(idle)).map((s) => `${s.reason}@${s.region}`).sort()).toEqual([`stop@${BACKUP}`, `stop@${HOME}`])
    expect(w.fake.of(v(idle), (s) => s.region === HOME)).toHaveLength(1)
    expect(w.fake.of(v(idle), (s) => s.region === BACKUP)).toHaveLength(1)

    // Deleted on day 10: nothing taken after it
    const last = w.fake.of(v(gone))[0]!
    expect(Date.parse(last.takenAt)).toBeLessThan(START + 10 * 24 * HOUR)

    // Every snapshot the scheduler took carries the three id tags of its workspace and its reason
    for (const s of w.fake.all.values()) {
      if (s.reason === 'manual') continue
      expect(Object.keys(s.tags).sort()).toEqual(['nexgile:org-id', 'nexgile:reason', 'nexgile:workspace-id'])
      expect(volumeOf(s.tags['nexgile:workspace-id']!)).toBe(s.volumeRef)
      expect(s.tags['nexgile:org-id']).toBe(ORG)
      expect(s.tags['nexgile:reason']).toBe(s.reason)
    }
    expect(w.metrics.lastSuccess.get({ kind: 'volume' })).toBeGreaterThan(0)
    expect(w.metrics.lastSuccess.get({ kind: 'volume_copy' })).toBeGreaterThan(0)
  })

  test('without BACKUP_REGION nothing is copied, and snapshots are still taken and pruned', async () => {
    const w = world(null)
    w.set([ws(1, 'running', START - HOUR)])
    for (let i = 0; i < 4 * 24 * 4; i++) {
      w.clock.now = START + i * SNAPSHOT_CYCLE_SECONDS * 1000
      await runSnapshotCycle(w.deps())
    }
    expect(w.fake.of(volumeOf(wsId(1))).map((s) => s.region)).toEqual([HOME, HOME, HOME, HOME])
    expect(w.fake.calls.some((c) => c.startsWith('copySnapshotToRegion'))).toBe(false)
  })
})

describe('a failing provider', () => {
  test('is tried 4 times, 1, 2 and 4 s apart, then counted and logged; the other workspaces still get theirs', async () => {
    const w = world()
    w.clock.now = START + 7 * HOUR + 60_000
    w.set([ws(1, 'running', START), ws(2, 'running', START)])
    const bad = volumeOf(wsId(1))
    w.fake.failures = [{ op: 'snapshotVolume', volumeRef: bad, times: 99 }]
    const r = await runSnapshotCycle(w.deps())
    expect(r.failures).toBe(1)
    expect(r.taken.scheduled).toBe(1)
    expect(w.sleeps).toEqual([...RETRY_DELAYS_MS])
    expect(w.fake.calls.filter((c) => c === `snapshotVolume:${bad}`)).toHaveLength(4)
    expect(w.metrics.failures.get({ kind: 'volume' })).toBe(1)
    const failed = w.lines.filter((l) => l.event === 'backup.snapshot.failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({ level: 'error', org_id: ORG, workspace_id: wsId(1), op: 'snapshot', error_code: 'failed', attempt: 4 })
    // Nothing of the provider's message or the volume ref reaches the line
    expect(JSON.stringify(failed[0])).not.toContain('nexgile-ws-')
    // Overdue: running 7 h without a snapshot
    expect(r.overdue).toBe(1)
    expect(w.metrics.volumesOverdue.get()).toBe(1)
  })

  test('a call that fails twice then works is not a failure', async () => {
    const w = world()
    w.clock.now = START + 7 * HOUR
    w.set([ws(1, 'running', START)])
    w.fake.failures = [{ op: 'snapshotVolume', times: 2 }]
    const r = await runSnapshotCycle(w.deps())
    expect([r.failures, r.taken.scheduled, r.overdue]).toEqual([0, 1, 0])
    expect(w.sleeps).toEqual([1000, 2000])
    expect(w.metrics.failures.get({ kind: 'volume' })).toBe(0)
  })

  test('a final error (invalid, not_found, exists) is not retried', async () => {
    for (const code of ['invalid', 'not_found', 'exists'] as const) {
      const w = world()
      w.clock.now = START + 7 * HOUR
      w.set([ws(1, 'running', START)])
      w.fake.failures = [{ op: 'snapshotVolume', code, times: 99 }]
      const r = await runSnapshotCycle(w.deps())
      expect([r.failures, w.sleeps.length]).toEqual([1, 0])
      expect(w.lines.find((l) => l.event === 'backup.snapshot.failed')).toMatchObject({ error_code: code, attempt: 1 })
    }
  })

  test('list, copy and prune failures are counted under their own kinds; a failed prune is done by a later cycle', async () => {
    const w = world()
    const v1 = volumeOf(wsId(1))
    w.set([ws(1, 'running', START - HOUR), ws(2, 'running', START - HOUR)])
    // Six scheduled snapshots already: two too many
    for (let i = 0; i < 6; i++) w.fake.all.set(`old${i}`, { id: `old${i}`, volumeRef: v1, takenAt: new Date(START - (10 - i) * HOUR).toISOString(), region: HOME, reason: 'scheduled', tags: {} })
    w.fake.failures = [
      { op: 'listSnapshots', volumeRef: volumeOf(wsId(2)), times: 99 },
      { op: 'copySnapshotToRegion', times: 99 },
      { op: 'deleteSnapshot', times: 4 },
    ]
    w.clock.now = START
    const r = await runSnapshotCycle(w.deps())
    expect(r.failures).toBe(3)
    expect(w.metrics.failures.get({ kind: 'volume' })).toBe(1)
    expect(w.metrics.failures.get({ kind: 'volume_copy' })).toBe(1)
    expect(w.metrics.failures.get({ kind: 'volume_prune' })).toBe(1)
    expect(r.deleted).toBe(1)
    expect(w.fake.of(v1, (s) => s.reason === 'scheduled')).toHaveLength(5)
    w.fake.failures = []
    w.clock.now = START + SNAPSHOT_CYCLE_SECONDS * 1000
    await runSnapshotCycle(w.deps())
    expect(w.fake.of(v1, (s) => s.reason === 'scheduled' && s.region === HOME).map((s) => s.id)).toEqual(['old5', 'old4', 'old3', 'old2'])
    expect(w.fake.of(v1, (s) => s.region === BACKUP)).toHaveLength(1)
  })

  test('copies failing for more than 26 h make the volume\'s copy overdue; the next copy clears it', async () => {
    const w = world()
    w.set([ws(1, 'stopped', START - HOUR)])
    w.fake.failures = [{ op: 'copySnapshotToRegion', times: 9999 }]
    let r = await runSnapshotCycle({ ...w.deps(), sleep: async () => {} })
    expect([r.taken.stop, r.copied, r.copiesOverdue]).toEqual([1, 0, 0])
    for (let i = 1; i <= (27 * 3600) / SNAPSHOT_CYCLE_SECONDS; i++) {
      w.clock.now = START + i * SNAPSHOT_CYCLE_SECONDS * 1000
      r = await runSnapshotCycle({ ...w.deps(), sleep: async () => {} })
    }
    expect(r.copiesOverdue).toBe(1)
    expect(w.metrics.copiesOverdue.get()).toBe(1)
    expect(w.metrics.failures.get({ kind: 'volume_copy' })).toBeGreaterThan(100)
    w.fake.failures = []
    w.clock.now += SNAPSHOT_CYCLE_SECONDS * 1000
    r = await runSnapshotCycle(w.deps())
    expect([r.copied, r.copiesOverdue, w.metrics.copiesOverdue.get()]).toEqual([1, 0, 0])
  })

  test('an aborted job takes no further workspace', async () => {
    const w = world()
    w.clock.now = START + 7 * HOUR
    w.set(Array.from({ length: 20 }, (_, i) => ws(i + 1, 'running', START)))
    const ctl = new AbortController()
    ctl.abort()
    const r = await runSnapshotCycle({ ...w.deps(), signal: ctl.signal })
    expect([r.workspaces, r.taken.scheduled, w.fake.calls.length]).toEqual([20, 0, 0])
  })
})

describe('scale and the job', () => {
  test('500 volumes run through 8 workers at once, never more', async () => {
    const w = world()
    w.clock.now = START + 7 * HOUR
    w.set(Array.from({ length: 500 }, (_, i) => ws(i + 1, 'running', START)))
    w.fake.latencyMs = 5
    const r = await runSnapshotCycle(w.deps())
    expect([r.workspaces, r.taken.scheduled, r.copied, r.failures]).toEqual([500, 500, 500, 0])
    expect(w.fake.maxInFlight).toBe(8)
    // 3 calls of 5 ms per volume over 8 workers: about 1 s; at 100 ms a call that is about 19 s, far under the 15-minute period
    expect(r.ms).toBeLessThan(10_000)
  })

  test('backups.volume_snapshots runs every 15 minutes with one attempt, registered once', () => {
    const registry = new JobRegistry()
    const deps = { snapshots: new FakeSnapshots({ now: START }), backupRegion: BACKUP, metrics: createBackupMetrics(new MetricsRegistry()) }
    registerBackupJobs(registry, deps)
    registerBackupJobs(registry, deps)
    const def = registry.get(VOLUME_SNAPSHOTS_JOB)!
    expect(def.schedule).toEqual({ everySeconds: 900 })
    expect(def.maxAttempts).toBe(1)
    expect(def.samplePayload).toEqual({})
    // The table of docs/cloud/backups.md
    expect(KEEP).toEqual({ stop: 3, scheduled: 4, copies: 7 })
    expect(RETRY_DELAYS_MS).toEqual([1000, 2000, 4000])
  })
})
