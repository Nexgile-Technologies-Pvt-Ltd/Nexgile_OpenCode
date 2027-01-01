/**
 * What is left when things break around the machines of threads (MCH-1): instances of the platform that end between any two
 * steps, machines that are killed, hosts that answer late or not at all, and copies that a worker left behind. The measure is
 * always the same: every thread has one machine with the whole disk, the workspace goes on, and in the end nothing costs money.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { FakeRunnerProvider } from '../../providers/fake.ts'
import { keepCopies, sweepCopies } from '../../copies-sweep.ts'
import { copiesOfThreads, ThreadCopies } from '../copies.ts'
import { HOUR, MINUTE, threadsWorld, type ThreadsWorld } from './threads-world.ts'

const { HOLD, RELEASE } = RPC_CHANNELS.machine

let x: ThreadsWorld
const owner = () => x.ctx.members.A.owner
const A = () => x.ctx.orgA.id
const NOTHING = { machines: 0, disks: 0, copies: 0 }

beforeAll(async () => {
  x = await threadsWorld()
})
afterAll(async () => {
  await x?.close()
})
beforeEach(async () => {
  for (const point of ['beginCopy', 'cutCopy', 'settleCopy'] as const) x.provider.release(point)
  await x.later(2 * HOUR)
  x.runner.heal()
  x.runner.onHold = null
})

const end = (ws: string, id: string, now = true) => x.call(owner(), 'DELETE', x.path(ws, `/${id}`), { now })
const copies = async (ws: string) => (await x.w.t.admin`select id, state, copy_ref, attempts from workspace_copies where workspace_id = ${ws} order by created_at`) as Array<{ id: string; state: string; copy_ref: string | null; attempts: number }>

/** Waits for what other work of this process does: long enough for a machine that is busy with something else. */
async function soon(what: () => unknown): Promise<void> {
  for (const end = Date.now() + 25_000; !(await what()); await Bun.sleep(5)) if (Date.now() > end) throw new Error('it did not come about')
}

/** Numbers from a seed, so a run that fails can be run again. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

describe('a worker that ends in the middle of a copy', () => {
  const ends = ['before it is begun', 'while the workspace stands still', 'after the workspace went on', 'before it says that it is done'] as const
  for (const [i, where] of ends.entries()) {
    test(`${where}: another one takes a new copy, and the first is deleted`, async () => {
      const ws = await x.workspace()
      const other = x.instance()
      const point = (['beginCopy', 'cutCopy', 'settleCopy', 'settleCopy'] as const)[i]!
      x.provider.hang(point)
      const { id } = await x.start(ws, `crash-${i}`)
      // The first instance hangs in the copy, which is all that others can see of one that ended.
      const hanging = x.main.drain({ maxMs: 60_000 })
      await soon(() => x.provider.waitsAt(point))
      const [first] = await copies(ws)
      expect(first).toMatchObject({ state: 'taking' })
      if (where === 'while the workspace stands still') expect(x.runner.held.has(ws)).toBe(true)
      // The claim is over after its time, and not before.
      await other.drain()
      expect((await copies(ws))[0]!.copy_ref).toBe(first!.copy_ref)
      x.w.clock.now += 5 * MINUTE
      const again = (async () => {
        await other.app.deps.threadMachines.sweep({ orgId: A(), workspaceId: ws })
        await soon(async () => {
          await other.drain().catch(() => undefined)
          return (await copies(ws))[0]?.copy_ref !== first!.copy_ref
        })
      })()
      await Bun.sleep(50)
      x.provider.release(point)
      await Promise.all([hanging, again])
      await x.until(async () => (await x.machine(ws, id))?.state === 'running', { instances: [other] })
      expect(x.provider.readFile(id, 'README.md')).toBe(`the files of ${ws}`)
      expect(x.provider.runnersOf(id)).toHaveLength(1)
      expect(x.runner.held.has(ws)).toBe(false)
      await end(ws, id)
      await x.until(async () => (await x.machine(ws, id)) === null)
      x.w.clock.now += 5 * MINUTE
      await x.sweep()
      expect(await x.left(ws)).toEqual(NOTHING)
      expect(await copies(ws)).toEqual([])
    }, 60_000)
  }

  test('a worker that comes back late cannot say that its old copy is ready', async () => {
    const ws = await x.workspace()
    const other = x.instance()
    const { id } = await x.start(ws, 'late')
    x.provider.hang('settleCopy')
    const late = x.main.drain({ maxMs: 60_000 })
    // Not before it is there: until then each of its steps says that it still works.
    await soon(() => x.provider.waitsAt('settleCopy'))
    const first = (await copies(ws))[0]!
    x.w.clock.now += 5 * MINUTE
    // The second one has the copy now, and waits at the same place.
    const taking = new ThreadCopies({ ...(other.app.deps.threadCopies as unknown as { o: ConstructorParameters<typeof ThreadCopies>[0] }).o }).take(A(), first.id)
    await soon(async () => (await copies(ws))[0]?.copy_ref !== first.copy_ref)
    const second = (await copies(ws))[0]!
    expect(second.copy_ref).not.toBe(first.copy_ref)
    x.provider.release('settleCopy')
    expect(await taking).toBe('ready')
    await late
    expect((await copies(ws))[0]).toMatchObject({ state: 'ready', copy_ref: second.copy_ref })
    await x.running(ws, id)
    await x.sweep()
    expect((await x.left(ws)).copies).toBe(0)
  }, 60_000)
})

describe('a host that does not do what it should', () => {
  test('copies that fail are tried again with a new copy each, five times at the most, and none of them stays', async () => {
    const ws = await x.workspace()
    x.provider.failNext('beginCopy').failNext('cutCopy').failNext('settleCopy')
    const { id } = await x.start(ws, 'flaky')
    await x.running(ws, id)
    expect(x.runner.held.size).toBe(0)
    // From the third one on without what is in the databases, which may be why they do not go through.
    expect(x.provider.copySources.filter((source) => source.workspaceId === ws).map((source) => source.withoutDatabases ?? false)).toEqual([false, false, true, true])
    // Every hold had its release.
    expect(x.runner.calls.filter((c) => c.workspaceId === ws && c.channel === HOLD)).toHaveLength(3)
    expect(x.runner.calls.filter((c) => c.workspaceId === ws && c.channel === RELEASE)).toHaveLength(3)
    await x.sweep()
    expect((await x.left(ws)).copies).toBe(0)
    x.provider.failAlways('cutCopy')
    const second = await x.start(ws, 'never')
    await x.until(async () => (await x.machine(ws, second.id))?.state === 'failed', { stepMs: 5_000 })
    expect((await x.machine(ws, second.id))!.problem).toBe('copy_failed')
    x.provider.heal('cutCopy')
    await x.sweep()
    expect(await x.left(ws)).toEqual({ machines: 1, disks: 1, copies: 0 })
    // A press begins again
    await x.start(ws, 'never')
    await x.running(ws, second.id)
  }, 60_000)

  test('a copy that somebody removed at the host is taken again', async () => {
    const ws = await x.workspace()
    const real = x.provider.ensureVolume.bind(x.provider)
    let n = 0
    x.provider.ensureVolume = (async (spec: Parameters<typeof real>[0]) => {
      if (spec.volume.from && n++ === 0) x.provider.copied.delete(spec.volume.from.copyRef)
      return real(spec)
    }) as typeof real
    const { id } = await x.start(ws, 'removed')
    await x.running(ws, id)
    x.provider.ensureVolume = real
    expect(n).toBe(2)
    expect(x.provider.readFile(id, 'README.md')).toBe(`the files of ${ws}`)
  })

  test('a disk and a copy that could not be deleted are deleted later, and the machine is on the list until then', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'stuck')
    await x.running(ws, id)
    x.provider.failAlways('deleteCopy').failAlways('deleteVolume')
    await end(ws, id)
    await x.main.drain({ maxMs: 3_000 }).catch(() => undefined)
    expect((await x.machine(ws, id))?.state).toBe('deleting')
    expect((await x.left(ws)).disks).toBe(1)
    x.provider.heal('deleteCopy').heal('deleteVolume')
    x.w.clock.now += 11 * MINUTE
    await x.w.t.admin`delete from jobs where kind = 'workspace.volume_delete'`
    await x.sweep()
    x.w.clock.now += 11 * MINUTE
    await x.sweep()
    expect(await x.machine(ws, id)).toBeNull()
    expect(await x.left(ws)).toEqual(NOTHING)
  })

  test('a copy at the host that no row names goes when the copies are looked at, a new one and one that a thread waits for stay', async () => {
    const at = (ms: number) => ({ createdAt: new Date(x.w.clock.now + ms).toISOString(), files: new Map() })
    x.provider.copied.set('nexgile-copy-00000000000000000001', at(-2 * HOUR))
    x.provider.copied.set('nexgile-copy-00000000000000000002', at(-MINUTE))
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'strays')
    await x.running(ws, id)
    const undo = keepCopies('threads', copiesOfThreads)
    // One that a row names, however old it is
    x.provider.copied.set('nexgile-copy-00000000000000000003', at(-2 * HOUR))
    await x.w.t.admin`insert into workspace_copies (id, org_id, workspace_id, state, copy_ref, created_at) values (${Bun.randomUUIDv7()}, ${A()}, ${ws}, 'deleting', 'nexgile-copy-00000000000000000003', ${new Date(x.w.clock.now)})`
    expect((await sweepCopies({ db: x.w.t.db, copies: x.provider.copies!, logger: x.main.app.deps.logger, now: () => x.w.clock.now })).deleted).toBe(1)
    undo()
    expect(x.provider.copied.has('nexgile-copy-00000000000000000001')).toBe(false)
    expect(x.provider.copied.has('nexgile-copy-00000000000000000003')).toBe(true)
    expect([...x.provider.copied.keys()]).toContain('nexgile-copy-00000000000000000002')
    expect([...x.provider.copied.keys()]).not.toContain('nexgile-copy-00000000000000000001')
    x.provider.copied.delete('nexgile-copy-00000000000000000002')
  })
})

describe('a hundred threads', () => {
  test('of which 20 are killed at random, with two instances that end in the middle of every tenth step: nothing is left', async () => {
    const seed = Number(process.env.THREADS_SEED ?? 20_326)
    const next = random(seed)
    const other = x.instance()
    const instances = [x.main, other]
    const crashes = () => next() < 0.1
    const workspaces = [await x.workspace(), await x.workspace({ running: false }), await x.workspace(), await x.workspace(), await x.workspace()]
    const machines: Array<{ ws: string; id: string }> = []
    for (let round = 0; round < 5; round++) {
      const these = await Promise.all(workspaces.flatMap((ws) => Array.from({ length: 4 }, (_, i) => x.start(ws, `r${round}-${i}`).then((m) => ({ ws, id: m.id })))))
      machines.push(...these)
      // Some are killed while they start, some while they run.
      const early = these.filter(() => next() < 0.2)
      for (const m of early) if (next() < 0.5) await end(m.ws, m.id)
      await x.until(async () => {
        for (const m of early) {
          const runner = x.provider.activeRunnerOf(m.id)
          if (runner?.phase === 'running' && next() < 0.3) x.provider.kill(runner.providerRef)
        }
        const states = await Promise.all(these.map((m) => x.machine(m.ws, m.id)))
        return states.every((m) => m === null || m.state === 'running' || m.state === 'failed' || m.state === 'deleting')
      }, { instances, crashes })
      for (const m of these) {
        const files = x.provider.readFile(m.id, 'README.md')
        if ((await x.machine(m.ws, m.id))?.state === 'running') expect(files, `seed ${seed}`).toBe(`the files of ${m.ws}`)
        expect(x.provider.runnersOf(m.id).filter((r) => r.phase !== 'stopped' && r.phase !== 'failed').length, `seed ${seed}`).toBeLessThanOrEqual(1)
      }
      for (const m of these) await end(m.ws, m.id, next() < 0.5)
      await x.later(7 * HOUR)
    }
    expect(machines).toHaveLength(100)
    await x.until(async () => {
      await Promise.all(instances.map((i) => i.app.deps.threadMachines.sweep().catch(() => undefined)))
      return (await Promise.all(workspaces.map((ws) => x.left(ws)))).every((l) => l.machines + l.disks + l.copies === 0)
    }, { instances, crashes, stepMs: 2 * MINUTE })
    const [rows] = (await x.w.t.admin`
      select count(*)::int as all, count(*) filter (where t.gone_at is null)::int as open, count(*) filter (where w.state <> 'deleted')::int as alive
      from thread_machines t join workspaces w on w.id = t.workspace_id where t.parent_id = any(${`{${workspaces.join(',')}}`}::uuid[])`) as Array<{ all: number; open: number; alive: number }>
    expect(rows).toEqual({ all: 100, open: 0, alive: 0 })
    for (const ws of workspaces) expect(await copies(ws)).toEqual([])
    expect((await x.w.t.admin`select 1 from workspace_line where workspace_id = any(${`{${machines.map((m) => m.id).join(',')}}`}::uuid[]) and state = 'waiting'`).length).toBe(0)
    expect(x.runner.held.size).toBe(0)
  }, 180_000)
})

describe('a host whose disks lie on their copy', () => {
  test('the copy stays as long as a disk needs it, and goes with the last one', async () => {
    const y = await threadsWorld({ provider: new FakeRunnerProvider({ copiesNeededUntil: 'volume_deleted' }) })
    try {
      const ws = await y.workspace()
      y.runner.fail(HOLD, 'timeout', 1)
      const a = await y.start(ws, 'a')
      await y.main.drain()
      const b = await y.start(ws, 'b')
      await y.running(ws, a.id)
      await y.running(ws, b.id)
      await y.sweep()
      expect(await y.left(ws)).toEqual({ machines: 2, disks: 2, copies: 1 })
      const go = (id: string) => y.call(y.ctx.members.A.owner, 'DELETE', y.path(ws, `/${id}`), { now: true })
      await go(a.id)
      await y.until(async () => (await y.machine(ws, a.id)) === null)
      await y.sweep()
      expect(await y.left(ws)).toEqual({ machines: 1, disks: 1, copies: 1 })
      await go(b.id)
      await y.until(async () => (await y.machine(ws, b.id)) === null)
      await y.sweep()
      expect(await y.left(ws)).toEqual(NOTHING)
    } finally {
      await y.close()
    }
  }, 60_000)
})
