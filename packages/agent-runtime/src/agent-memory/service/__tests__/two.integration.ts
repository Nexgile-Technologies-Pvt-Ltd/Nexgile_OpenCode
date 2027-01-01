/** From one memory service to another one (REM-1, #2165): agents go on with the first until everything is in the second, and nothing is lost on the way. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { checkSeal } from '../../../area-settings/index.ts'
import type { Json } from '../../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { getMemoryServices, getNewestSetting, getSetting, listOpenMemoryDeletions, listTroubles } from '../../../store/index.ts'
import { deleteOnward, fillMemory, memoryServiceKind, memoryServiceSchema, type MemoryServiceName, type MemoryPlace, whyNotService } from '../../index.ts'
import { type ServiceWorld, serviceWorld } from './world.ts'

const MINUTE = 60_000
const DAY_MS = 86_400_000
const OLGA = { kind: 'person', id: 'olga' } as const
type Cloud = Exclude<MemoryServiceName, 'mem0'>
const WAYS: Array<[from: MemoryServiceName, to: Cloud]> = [['mem0', 'agentcore'], ['agentcore', 'azurefoundry'], ['azurefoundry', 'vertex'], ['vertex', 'agentcore'], ['mem0', 'supermemory'], ['supermemory', 'own']]

let w: RecordWorld
let one: ServiceWorld
let count = 0
beforeAll(async () => void (w = await recordWorld({ connections: 30 })))
afterAll(async () => {
  await one?.close()
  await w?.drop()
})

describe.each(WAYS)('from %s to %s', (from, to) => {
  beforeEach(async () => {
    w.clock.at += DAY_MS
    for (const table of ['agent_memories', 'memory_outside', 'memory_services', 'troubles']) await w.sql`delete from ${w.sql(table)}`
    await one?.close()
    one = await serviceWorld(w, { kind: from, second: to })
  })

  const fill = (texts: readonly string[], value = 'C-1') => fillMemory(one.options, 'finance', texts.map((text) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer', value }, text, keepMs: 90 * DAY_MS })))
  const place = async (value = 'C-1'): Promise<MemoryPlace> => ({ scope: await w.newRun(), package: 'refunds', agent: 'helper', about: { field: 'customer', value } })
  const recall = async (words: string | null = null, value = 'C-1') => one.memory.recall(await place(value), words)
  async function remember(text: string, replaces: { number: number; version: number } | null = null) {
    const kept = await one.memory.remember(await place(), { text, replaces, keepMs: 90 * DAY_MS, requestKey: `two-${++count}`, observationIds: [], personalReads: [] })
    if (kept.kind !== 'kept') throw new Error(kept.kind)
    return kept
  }
  const states = () => w.t.store.inArea('finance', async (tx) => (await getMemoryServices(tx)).map(({ kind, state }) => `${kind} ${state}`))
  const connectSecond = () => one.connect(one.other!.setting() as Json, to)
  const atSecond = () => one.other!.shown().map(({ text }) => text).toSorted()
  const atFirst = () => one.there()
  async function rounds(times: number, ms: number): Promise<void> {
    for (let at = 0; at < times; at++) {
      w.clock.at += ms
      await one.round()
    }
  }
  const details = async (type: string) => ((await w.sql`select details from area_events where area_id = 'finance' and type = ${type} order by number desc limit 1`) as Array<{ details: Record<string, unknown> }>)[0]?.details
  const setting = (kind: string) => w.t.store.inArea('finance', (tx) => getNewestSetting(tx, `memoryServices.${kind}`))
  const TEXTS = Array.from({ length: 60 }, (_, at) => `Fact ${String(at).padStart(2, '0')}.`)
  async function used(texts = TEXTS): Promise<void> {
    await fill(texts)
    await one.connect()
    await one.round()
    expect(one.errors).toEqual([])
    expect(await states()).toEqual([`${from} used`])
  }

  test('all of them, while agents go on with the first, and the first is empty at the end', async () => {
    await used()
    // the second takes nothing for a while: what was sent already stands there, and agents read from the first
    one.other!.does.next.push(...Array.from({ length: 20 }, () => ({ status: 503 })))
    await connectSecond()
    await one.round()
    expect(await states()).toEqual([`${from} used`, `${to} moving`])
    const meanwhile = await recall('Fact 07')
    expect([meanwhile.all, meanwhile.entries[0]!.text, meanwhile.how]).toEqual([60, 'Fact 07.', expect.objectContaining({ without: null, model: memoryServiceKind(from)!.title }) as never])
    // an entry that is new, one that is corrected and one that is deleted on the way
    const [first] = (await recall('Fact 11')).entries
    await remember('Fact 60, written on the way.')
    await remember('Fact 11, as it is right.', first!)
    one.other!.does.next.length = 0
    await rounds(6, 3 * MINUTE)
    const now = [...TEXTS.filter((text) => text !== 'Fact 11.'), 'Fact 11, as it is right.', 'Fact 60, written on the way.'].toSorted()
    expect(one.errors).toEqual([])
    expect(atSecond()).toEqual(now)
    await rounds(4, 3 * MINUTE)
    expect(atFirst()).toEqual([])
    expect(await states()).toEqual([`${to} used`])
    expect((await recall('Fact 07')).entries[0]!.text).toBe('Fact 07.')
    expect((await recall()).all).toBe(61)
  })

  test('the settings name the second alone afterwards, sealed, with who asked for it, and the record says from where', async () => {
    await used(TEXTS.slice(0, 3))
    await connectSecond()
    await rounds(3, 3 * MINUTE)
    const [old, now] = [await setting(from), await setting(to)]
    expect(old).toMatchObject({ value: null, by: 'adam', backTo: 0, reason: `Everything has moved to ${memoryServiceKind(to)!.title}.` })
    expect(checkSeal(w.keys, 'finance', old!)).toBe('right')
    expect(now!.value).not.toBeNull()
    expect(await details('memory.moved')).toEqual({ service: to, from, entries: 3, there: 3, stays: 0, differs: 0 })
    expect(await details('setting.changed')).toMatchObject({ name: `memoryServices.${from}`, replaces: old!.replaces, proposedBy: 'adam', backTo: 0 })
    expect(await w.t.store.inArea('finance', async (tx) => (await getSetting(tx, old!.replaces!))!.name)).toBe(`memoryServices.${from}`)
  })

  test('stopped in the middle: agents never notice, the second deletes what it has, and the first stays', async () => {
    await used()
    // it has taken them and does not show them yet
    Object.assign(one.other!.does, { showsLateMs: 100_000, listsLateMs: 100_000 })
    await connectSecond()
    await one.round()
    expect([one.other!.kept.size, await states()]).toEqual([60, [`${from} used`, `${to} moving`]])
    await one.leave(to)
    await rounds(8, 30_000)
    expect(await states()).toEqual([`${from} used`, ...(['agentcore', 'supermemory'].includes(to) ? [`${to} leaving`] : [])])
    await rounds(8, 5 * MINUTE)
    expect([await states(), atSecond(), atFirst()]).toEqual([[`${from} used`], [], TEXTS])
    expect((await recall('Fact 07')).entries[0]!.text).toBe('Fact 07.')
    expect((await setting(from))!.value).not.toBeNull()
  })

  test('both are brought back in the middle: everything is here, and nothing stays in either', async () => {
    await used()
    one.other!.does.next.push(...Array.from({ length: 8 }, () => ({ status: 503 })))
    await connectSecond()
    await one.round()
    await one.leave(to)
    await one.leave()
    expect((await recall()).all).toBe(60)
    one.other!.does.next.length = 0
    await rounds(6, 3 * MINUTE)
    expect([await states(), atSecond(), atFirst(), (await recall()).all]).toEqual([[], [], [], 60])
  })

  test('the first is away for good: everything goes to the second, and somebody gives the rest up', async () => {
    await used(TEXTS.slice(0, 5))
    if (one.cloud) one.cloud.does.next.push(...Array.from({ length: 5_000 }, () => ({ status: 503 })))
    else one.made.service.fault = { status: 503 }
    await connectSecond()
    await rounds(12, MINUTE)
    expect(atSecond()).toEqual(TEXTS.slice(0, 5))
    expect(await states()).toEqual([`${to} used`, `${from} leaving`])
    // the second is well: it is the first that people hear of, and agents have nothing to do with that
    expect((await w.t.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code, about }) => [code, about])).toEqual([['memory.service_away', { service: from }]])
    expect(await recall('Fact 03')).toMatchObject({ all: 5, how: { without: null } })
    expect(await one.serviceDesk.giveUp('finance', to, 'The wrong one.', OLGA)).toBeNull()
    expect(await one.serviceDesk.giveUp('finance', from, 'The contract has ended.', OLGA)).toEqual({ left: 5, conversations: 0 })
    expect([await states(), await w.t.store.inArea('finance', (tx) => listTroubles(tx))]).toEqual([[`${to} used`], []])
    expect((await recall('Fact 03')).entries[0]!.text).toBe('Fact 03.')
  })

  test('what else could be asked for meanwhile, and why not', async () => {
    const of = (kind: MemoryServiceName, value: unknown) => memoryServiceSchema(memoryServiceKind(kind)!).parse(value)
    const second = of(to, one.other!.setting())
    const third = WAYS.map(([, cloud]) => cloud).find((cloud) => cloud !== from && cloud !== to)!
    const why = (kind: MemoryServiceName, before = undefined as typeof second | undefined, after = second) => w.t.store.inArea('finance', (tx) => whyNotService(tx, kind, before, after))
    expect(await why(to)).toBeNull()
    await used(TEXTS.slice(0, 2))
    expect(await why(to)).toBeNull()
    one.other!.does.next.push(...Array.from({ length: 50 }, () => ({ status: 503 })))
    await connectSecond()
    await one.round()
    expect(await why(third)).toStartWith('The memory of this area is moving to another service')
    // the same place with another way to its key is no other place
    expect(await why(to, second, second)).toBeNull()
    await one.leave(to)
    expect(await why(to)).toStartWith('This service is still deleting')
    expect(await why(third)).toBeNull()
  })

  test('somebody is deleted on the way: it is over when both have deleted', async () => {
    await used(TEXTS.slice(0, 4))
    await fill(['Of another person.'], 'C-2')
    await rounds(1, 3 * MINUTE)
    // the second has them, and one more that is on its way there: agents read from the first still
    one.other!.does.listsLateMs = 10 * MINUTE
    await connectSecond()
    await one.round()
    const [memory] = (await w.sql`select id from agent_memories where area_id = 'finance' and subject = 'C-1'`) as Array<{ id: string }>
    await one.desk.deleteSubject('finance', memory!.id, 'She asked for it.', OLGA)
    await deleteOnward(one.options, 'finance')
    expect((await recall()).all).toBe(0)
    await rounds(8, 3 * MINUTE)
    await deleteOnward(one.options, 'finance')
    expect([atFirst(), atSecond(), await states()]).toEqual([[], ['Of another person.'], [`${to} used`]])
    expect(await w.t.store.inArea('finance', (tx) => listOpenMemoryDeletions(tx))).toEqual([])
  })
})
