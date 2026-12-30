/**
 * Many entries on their way there, on to another service, and back (REM-1, #2165): each with its texts of before, who wrote them, out of which run and until
 * when. `ENTRIES=10000` measures it as the task asks for; without it a few hundred go.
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
const WAYS: Array<[first: MemoryServiceName, second: Exclude<MemoryServiceName, 'mem0'>]> = [['mem0', 'agentcore'], ['azurefoundry', 'vertex']]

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
    const { runId } = await w.newRun()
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
    async function reach(wanted: string[]): Promise<void> {
      for (let round = 0; JSON.stringify(await states()) !== JSON.stringify(wanted); round++) {
        if (round === 500) throw new Error(`After ${round} rounds: ${await states()}`)
        w.clock.at += 90_000
        await world.round()
      }
      expect(world.errors).toEqual([])
    }
    const atSecond = (): string[] => world.other!.shown().map(({ text }) => text).toSorted()

    const began = performance.now()
    await world.connect()
    await reach([`${first} used`])
    expect(world.there()).toEqual(texts)
    await world.connect(world.other!.setting() as Json, second)
    await reach([`${second} used`])
    expect(atSecond()).toEqual(texts)
    expect(world.there()).toEqual([])
    await world.leave(second)
    await reach([])
    expect(atSecond()).toEqual([])
    expect(await all()).toEqual(before)
    if (process.env.ENTRIES) console.log(`${ENTRIES} entries to ${first}, on to ${second} and back: ${Math.round((performance.now() - began) / 1000)} s`)
    await world.close()
    one = undefined
  }, 1_500_000)
})
