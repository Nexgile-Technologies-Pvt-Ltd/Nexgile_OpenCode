/**
 * Many entries on their way there, on to another service, and back (REM-1, #2165): each with its texts of before, who wrote them, out of which run and until
 * when. On each way programs end in the middle, several times. `ENTRIES=10000` measures it as the epic asks for (#2119: 21 moves); without it a few
 * hundred go.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Json } from '../../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { getMemoryServices } from '../../../store/index.ts'
import type { MemoryServiceName } from '../../index.ts'
import { type ServiceWorld, serviceWorld } from './world.ts'

const ENTRIES = Number(process.env.ENTRIES ?? 400)
/** Of one customer. */
const EACH = 100
const DAY_MS = 86_400_000
type Outside = Exclude<MemoryServiceName, 'mem0'>
/** So that each service is once the one that is left for another one, and once the one after it. */
const WAYS: Array<[first: MemoryServiceName, second: Outside]> = [['mem0', 'agentcore'], ['agentcore', 'azurefoundry'], ['azurefoundry', 'vertex'], ['vertex', 'supermemory'], ['supermemory', 'own'], ['own', 'mcp'], ['mcp', 'supermemory']]
/** How often a program ends on each way. */
const BREAKS = 5

let w: RecordWorld
let one: ServiceWorld | undefined
beforeAll(async () => void (w = await recordWorld({ connections: 30 })))
afterAll(async () => {
  await one?.close()
  await w?.drop()
})

describe.each(WAYS)('to %s, on to %s and back', (first, second) => {
  test(`${ENTRIES} entries: none is lost, none is there twice, and each has its history and its source`, async () => {
    w.clock.at += DAY_MS
    for (const table of ['agent_memories', 'memory_outside', 'memory_services', 'troubles']) await w.sql`delete from ${w.sql(table)}`
    one = await serviceWorld(w, { kind: first, second })
    const world = one
    const scope = await w.newRun()
    const { runId } = scope
    const at = new Date(w.clock.at)
    const until = new Date(at.getTime() + 300 * DAY_MS)
    await w.sql`insert into agent_memories (area_id, id, package, agent, field, subject, last_number)
      select 'finance', 'memory-' || md5(${first} || one)::uuid, 'refunds', 'helper', 'customer', 'C-' || one, ${EACH} from generate_series(1, ${Math.ceil(ENTRIES / EACH)}::int) one`
    const place = w.sql`'memory-' || md5(${first} || ((one - 1) / ${EACH} + 1))::uuid, (one - 1) % ${EACH} + 1`
    // each fifth one was corrected by a person, who has said why
    await w.sql`insert into agent_memory_entries (area_id, memory_id, number, version, text, run_id, request_key, written_at, until)
      select 'finance', ${place}, 1, 'Fact ' || one || ': wants mail, 5 % off & "quotes" – ü 日本.', ${runId}, ${first} || '/' || one, ${at}::timestamptz - one * interval '1 minute', ${until} from generate_series(1, ${ENTRIES}::int) one`
    await w.sql`insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until)
      select 'finance', ${place}, 2, 'Fact ' || one || ', as it is right.', 'olga', 'It was wrong.', ${at}, ${until} from generate_series(1, ${ENTRIES}::int) one where one % 5 = 0`
    const all = async () => ({
      memories: await w.sql`select * from agent_memories order by id`,
      entries: await w.sql`select * from agent_memory_entries order by memory_id, number, version`,
    })
    const before = await all()
    expect(before.entries).toHaveLength(ENTRIES + Math.floor(ENTRIES / 5))
    const texts = (await w.sql<Array<{ text: string }>>`select distinct on (memory_id, number) text from agent_memory_entries order by memory_id, number, version desc`).map(({ text }) => text).toSorted()
    const states = () => w.t.store.inArea('finance', async (tx) => (await getMemoryServices(tx)).map(({ kind, state }) => `${kind} ${state}`))
    let broken = 0
    async function reach(wanted: string[]): Promise<void> {
      for (let round = 0; JSON.stringify(await states()) !== JSON.stringify(wanted); round++) {
        if (round === 500) throw new Error(`After ${round} rounds: ${await states()}`)
        w.clock.at += 90_000
        if (round >= BREAKS) await world.round()
        else {
          // a program ends at any place, with requests on their way there, and what it held is for the next one to find out
          const ends = AbortSignal.timeout(Math.round(5 + (Math.random() * 60 * ENTRIES) / 400))
          await world.newCarrier().round('finance', ends).catch(() => {})
          if (ends.aborted) broken++
        }
      }
      expect(world.errors).toEqual([])
    }
    const atSecond = (): string[] => world.other!.shown().map(({ text }) => text).toSorted()

    let got = 0
    /** Agents ask for customers, all in the same words: nobody gets what is about another one. */
    async function ask(): Promise<void> {
      const customers = Math.ceil(ENTRIES / EACH)
      for (let at = 0; at < 50; at++) {
        const customer = at < customers ? at + 1 : 1 + Math.floor(Math.random() * customers)
        const { entries } = await world.memory.recall({ scope, package: 'refunds', agent: 'helper', about: { field: 'customer', value: `C-${customer}` } }, 'Fact mail quotes right')
        expect(entries.map(({ text }) => Math.ceil(Number(/^Fact (\d+)/.exec(text)![1]) / EACH)).filter((of) => of !== customer)).toEqual([])
        got += entries.length
      }
    }

    const began = performance.now()
    await world.connect()
    await reach([`${first} used`])
    expect(world.there()).toEqual(texts)
    await ask()
    await world.connect(world.other!.setting() as Json, second)
    await reach([`${second} used`])
    expect(atSecond()).toEqual(texts)
    expect(world.there()).toEqual([])
    await ask()
    await world.leave(second)
    await reach([])
    expect(atSecond()).toEqual([])
    expect(await all()).toEqual(before)
    expect(got).toBeGreaterThanOrEqual(1_000)
    expect(broken).toBeGreaterThan(0)
    if (process.env.ENTRIES) console.log(`${ENTRIES} entries to ${first}, on to ${second} and back, ${broken} programs ended on the way, ${got} entries found and all of the right customer: ${Math.round((performance.now() - began) / 1000)} s`)
    await world.close()
    one = undefined
  }, 1_500_000)
})
