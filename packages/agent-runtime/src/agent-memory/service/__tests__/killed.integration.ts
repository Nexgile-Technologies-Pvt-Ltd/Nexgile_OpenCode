/**
 * The memory of an area goes to a service, changes there and comes back while the programs that carry it are killed at a random moment
 * (#2083): each entry stands there once with its newest text, what was deleted is gone, and in the end nothing is left there and nothing is lost here.
 */
import { expect, test } from 'bun:test'
import { connect, createServer, type Socket } from 'node:net'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { countMemoryOutside, getMemoryService } from '../../../store/index.ts'
import type { Json } from '../../../contracts/index.ts'
import { fillMemory, putServiceKey } from '../../index.ts'
import { fastClock, type ServiceWorld, serviceWorld } from './world.ts'

const OF_EACH = 4
/** How often. The numbers of the plan are for 50 (`KILLS=50`). */
const kills = (usual: number): number => Number(process.env.KILLS ?? usual)
const DAY_MS = 86_400_000
/** What was written at a kill is deleted so many kills later. */
const LATER = 5
const OLGA = { kind: 'person', id: 'olga' } as const
/** What a program had in its hands is free after three minutes, and what was lost on the way is looked for after two: here after two seconds. */
const TIMES = 100
/** `AWAY_MS=30000` lets it last as long as somebody needs to start it again. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)

/** A program that carries, with the clock of the test. */
async function carrierProgram(w: RecordWorld, clock: { from: number; times: number }, { url = w.t.ownerUrl, key = 'm0-first' } = {}) {
  const started = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/carrier-program.ts`], { env: { ...process.env, CARRIER: JSON.stringify({ url, folder: w.t.folder, clock, key }) }, stdout: 'pipe', stderr: 'ignore' })
  await started.stdout.getReader().read()
  return started
}
async function until(is: () => Promise<boolean>, within: number): Promise<boolean> {
  for (const last = performance.now() + within; performance.now() < last; await Bun.sleep(10)) if (await is()) return true
  return false
}
/** How the service stands, and how many entries have something left to be done. */
const settled = (w: RecordWorld) => w.t.store.inArea('finance', async (tx) => {
  const service = (await getMemoryService(tx))!
  const { there, waits, doubt, goes } = await countMemoryOutside(tx, service.id)
  return { state: service.state, there, open: waits + doubt + goes }
})
/** What stands here, as the service has to show it. */
const here = async (w: RecordWorld) => ((await w.sql`select e.text from agent_memory_state s join agent_memory_entries e using (area_id, memory_id, number, version) where s.deletion_id is null`) as Array<{ text: string }>).map(({ text }) => text).toSorted()
const fill = (one: ServiceWorld, texts: ReadonlyArray<readonly [string, string]>) => fillMemory(one.options, 'finance', texts.map(([value, text]) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer', value }, text, keepMs: 90 * DAY_MS })))

test.each([['mem0', 120, kills(16)], ['supermemory', 60, kills(8)], ['own', 60, kills(8)], ['mcp', 60, kills(8)]] as const)(`%s, %d times ${OF_EACH} entries and %d kills: nothing is lost, and nothing stands there twice`, async (kind, SUBJECTS, KILLS) => {
  /** So many of them on the way there. The others are on the way back. */
  const THERE = Math.round(KILLS * 0.7)
  const w = await recordWorld({ connections: 20 })
  const fast = { from: Date.now(), times: TIMES }
  const one = await serviceWorld(w, { kind, clock: fastClock(fast) })
  const { made, cloud, desk } = one
  const key = one.key.now!
  ;(cloud ?? made).service.answersAfterMs = 4
  one.does.showsLateMs = 5_000
  const program = () => carrierProgram(w, fast, { key })
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  const kill = async () => {
    await Bun.sleep(Math.random() * 60)
    const killed = programs.shift()!
    killed.kill('SIGKILL')
    await killed.exited
    programs.push(await program())
  }
  try {
    await fill(one, Array.from({ length: SUBJECTS * OF_EACH }, (_one, at) => [`C-${at % SUBJECTS}`, `Fact ${at}.`]))
    await w.t.store.inArea('finance', (tx) => putServiceKey(tx, { keys: w.keys, clock: one.clock }, { kind, value: key, actor: OLGA }))
    // the programs reach nobody outside, so they have the address of this machine
    await one.connect(cloud ? (cloud.setting({ isDirect: true }) as Json) : undefined)
    programs = await Promise.all([program(), program()])
    const memories = (await desk.list('finance', { text: null, package: null, agent: null, after: null, limit: THERE + 1 })).memories
    const entriesOf = async (at: number) => (await desk.get('finance', memories[at]!.id))!.entries.map(({ number, versions }) => ({ number, version: Math.max(...versions.map(({ version }) => version)) }))
    let [kills, all] = [0, 0]
    // the way there, while people write, correct and delete
    for (; kills < THERE; kills++) {
      await fill(one, [[`C-${kills}`, `Late ${kills}.`]])
      expect(await desk.correct('finance', memories[kills]!.id, (await entriesOf(kills))[0]!, { text: `Corrected ${kills}.`, reason: 'It was wrong.' }, OLGA)).toBe('done')
      if (kills >= LATER) expect(await desk.delete('finance', memories[kills - LATER]!.id, (await entriesOf(kills - LATER)).at(-1)!, 'It was wrong.', OLGA)).toBe('done')
      await kill()
      if (kills !== Math.floor(THERE / 2)) continue
      all = (await entriesOf(THERE)).length
      expect(await desk.deleteAll('finance', memories[THERE]!.id, 'She asked for it.', OLGA)).toBe('done')
    }
    expect(await until(async () => (await settled(w)).state === 'used' && (await settled(w)).open === 0, 60_000)).toBe(true)
    const kept = await here(w)
    expect(kept).toHaveLength(SUBJECTS * OF_EACH + THERE - (THERE - LATER) - all)
    expect(one.there()).toEqual(kept)
    expect(await settled(w)).toEqual({ state: 'used', there: kept.length, open: 0 })

    // and the way back, while the last ones are still on their way there
    for (; kills < KILLS; kills++) {
      await fill(one, [[`C-${kills}`, `Last ${kills}.`]])
      if (kills === Math.floor((THERE + KILLS) / 2)) await one.leave()
      await kill()
    }
    expect(await until(async () => (await settled(w)).state === 'over', 40_000)).toBe(true)
    expect([cloud ? one.there().length : made.memories.size, (await here(w)).length]).toEqual([0, kept.length + KILLS - THERE])
    const events = (await w.sql`select type, count(*)::int as count from area_events where type in ('memory.moved', 'memory.moved_back', 'memory.service_key_removed') group by type order by type`) as object[]
    expect(events).toEqual([{ type: 'memory.moved', count: 1 }, { type: 'memory.moved_back', count: 1 }, { type: 'memory.service_key_removed', count: 1 }])
    expect((await w.sql`select count(*)::int as count from memory_outside`) as object[]).toEqual([{ count: 0 }])
  } finally {
    for (const started of programs) started.kill('SIGKILL')
    await one.close()
    await w.drop()
  }
}, 150_000 + kills(16) * 3_000)

test('the database is away for a while in the middle of the way there: the rest goes when it is back, and what was sent meanwhile is not sent again', async () => {
  const w = await recordWorld({ connections: 20 })
  const fast = { from: Date.now(), times: TIMES }
  const one = await serviceWorld(w, { clock: fastClock(fast) })
  one.made.service.answersAfterMs = 10
  // the program reaches the database through this door alone
  const lines = new Set<Socket>()
  const database = new URL(w.t.ownerUrl)
  let isOpen = true
  const door = createServer((line) => {
    if (!isOpen) return void line.destroy()
    const behind = connect(Number(database.port || 5432), database.hostname)
    for (const [from, to] of [[line, behind], [behind, line]] as const) {
      lines.add(from)
      from.on('error', () => {}).on('close', () => (lines.delete(from), to.destroy())).pipe(to)
    }
  })
  await new Promise<void>((resolve) => door.listen(0, '127.0.0.1', resolve))
  const through = new URL(database)
  through.host = `127.0.0.1:${(door.address() as { port: number }).port}`
  let program: Awaited<ReturnType<typeof carrierProgram>> | null = null
  try {
    await fill(one, Array.from({ length: 300 }, (_one, at) => [`C-${at % 50}`, `Fact ${at}.`]))
    await one.connect()
    program = await carrierProgram(w, fast, { url: through.href })
    expect(await until(async () => one.made.memories.size >= 60, 20_000)).toBe(true)
    isOpen = false
    for (const line of lines) line.destroy()
    await Bun.sleep(AWAY_MS)
    const sent = one.made.memories.size
    expect(sent).toBeLessThan(200)
    expect((await settled(w)).there).toBeLessThan(sent)
    isOpen = true
    expect(await until(async () => (await settled(w)).state === 'used', 60_000)).toBe(true)
    expect(one.there()).toEqual(await here(w))
    expect(await settled(w)).toEqual({ state: 'used', there: 300, open: 0 })
  } finally {
    program?.kill('SIGKILL')
    door.close()
    await one.close()
    await w.drop()
  }
}, 120_000)
