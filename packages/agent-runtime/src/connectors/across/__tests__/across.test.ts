/** One question to several sources, with sources that only say what they are told to say. With real ones it is tested in `gateway/__tests__/across.integration.ts`. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { askableOf, type Askable, checkQuestion } from '@nexgile/agent-spec/asked'
import { connectionsOfRead } from '@nexgile/agent-spec/schema'
import type { PartsTaken, ToolOutcome } from '../../../contracts/index.ts'
import { FIGURES_TODAY, figureMap, figureRows } from '../../../testing/figures.ts'
import { inThreeSystems } from '../../../testing/figures-across.ts'
import type { AskedOperation } from '../../sql/operation.ts'
import { type Answered, askAcross, type AskedAcross, planOf, type Sources, whyNotAcross } from '../index.ts'

const pkg = inThreeSystems(figureMap(), figureRows(10))
const read = pkg.reads['ask-figures']!
if (!('question' in read.call)) throw new Error('"ask-figures" asks no question')
const askable: Askable = askableOf(pkg, read.call.question, () => true, ['finance-lead'], { things: [], connections: connectionsOfRead(read) })
const BOTH = 'select c.name, count(*) from order o join customer c on o.customer = c.customer_no group by c.name'

function asking(query: string, more: Partial<AskedAcross> = {}): AskedAcross {
  const found = checkQuestion(query, askable, { today: FIGURES_TODAY, limit: 100 })
  if (!found.ok) throw new Error(JSON.stringify(found.problems))
  return { question: found.question, tables: askable.tables, matches: {}, asker: { id: 'mia', email: 'mia@acme.test' }, limit: 100, others: () => ({}), seesAll: () => true, outputSchema: null, ...more }
}
const TAKES: PartsTaken = { mostKeys: 1_000, readsWhole: false, anyCapitals: false, canChoose: true, rows: new Map() }
/** The orders come first, and then the other two at the same time. */
const SIZES: PartsTaken = { ...TAKES, rows: new Map([['order', 1], ['customer', 1_000_000], ['complaint', 1_000_000]]) }
const THREE = "select count(*) from order o join customer c on o.customer = c.customer_no join complaint k on k.about_no = o.order_no where k.about = 'order'"
type Ask = Sources['ask']
interface Heard { connection: string; signal: AbortSignal; operation: AskedOperation }
/** `says`: what a connection answers. The others give no row. */
async function ask(query: string, says: Record<string, Ask> = {}, { about = {}, signal = new AbortController().signal, ...more }: { about?: Record<string, Awaited<ReturnType<Sources['about']>>>; signal?: AbortSignal } & Partial<AskedAcross> = {}): Promise<Answered & { heard: Heard[] }> {
  const all = asking(query, more)
  const planned = planOf(all)
  if (!planned.ok) throw new Error(planned.message)
  const heard: Heard[] = []
  const sources: Sources = {
    about: async (connection) => about[connection] ?? TAKES,
    ask: (connection, part, operation, into, until) => {
      heard.push({ connection, signal: until, operation })
      return (says[connection] ?? NOTHING)(connection, part, operation, into, until)
    },
  }
  return { ...(await askAcross(all, planned.plan, sources, { signal })), heard }
}
const done = (more: Partial<Extract<ToolOutcome, { kind: 'done' }>> = {}): ToolOutcome => ({ kind: 'done', at: '2027-06-01T09:00:00Z', version: null, more: false, output: {}, notes: [], used: { statedBytes: 10, readBytes: 20, ms: 1 }, ...more }) as ToolOutcome
const NOTHING: Ask = async () => done()
const until = (signal: AbortSignal): Promise<never> => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }))

beforeAll(async () => expect(await whyNotAcross()).toBeNull())

test('each source is asked its own part, and what they say of their work is added up', async () => {
  const { outcome, told, failed, heard } = await ask(BOTH)
  expect(outcome).toMatchObject({ kind: 'done', used: { statedBytes: 10 * heard.length, readBytes: 20 * heard.length } })
  expect([failed, told!.code, told!.rows]).toEqual([null, null, 0])
  for (const { connection, operation } of heard) expect([connection, ...operation.tables.map(({ id }) => id)]).toEqual(connection === 'crm' ? ['crm', 'customer'] : ['warehouse', 'order'])
  // one that does not say it makes the sum unknown, and not smaller
  const { connection } = heard[0]!
  expect((await ask(BOTH, { [connection]: async () => done({ used: { statedBytes: null, readBytes: 5, ms: 1 } }) })).outcome).toMatchObject({ used: { statedBytes: null } })
  expect((await ask(BOTH, { [connection]: async () => done({ used: null } as never) })).told!.parts.find((part) => part.connection === connection)).toMatchObject({ readBytes: null })
})

describe('a source that gives no rows', () => {
  const first = async (): Promise<string> => (await ask(BOTH)).heard[0]!.connection

  test('is named with the words of the map and its own sentence, and there is no answer', async () => {
    const from = await first()
    for (const [code, kind, isTooMuch] of [['not_reachable', 'failed', false], ['no_right', 'refused', false], ['timeout', 'not_known', true], ['too_expensive', 'refused', true], ['too_much', 'refused', true]] as const) {
      const { outcome, failed, told } = await ask(BOTH, { [from]: async () => ({ kind, code, message: 'It says no.' }) as never })
      const message = (outcome as { message: string }).message
      expect([outcome.kind, (outcome as { code: string }).code, failed, told!.rows, told!.together, told!.code]).toEqual([kind, code, from, null, null, code])
      expect(message).toStartWith(`"${from === 'crm' ? 'Customers' : 'Orders'}" in the connection "${from}": It says no.`)
      // what the other one holds of the question is named, and only for one that had too much to do how to ask for less
      const rest = ` Without it can be asked: "${from === 'crm' ? 'Orders' : 'Customers'}" in the connection "${from === 'crm' ? 'warehouse' : 'crm'}".`
      expect([code, message.endsWith(rest), message.endsWith(`It says no.${rest}`)]).toEqual([code, true, !isTooMuch])
    }
  })

  test('stops the work of the others, and nobody waits for them', async () => {
    const seen: AbortSignal[] = []
    const { outcome, failed } = await ask(THREE, {
      warehouse: async (_, __, ___, into) => { void into.take([['C-1', 'O-1']]); return done() },
      // it has given something, and would go on for ever
      crm: (_, __, ___, into, signal) => { seen.push(signal); void into.take([]); return until(signal) },
      files: async () => { await Bun.sleep(50); return { kind: 'failed', code: 'not_reachable', message: 'Away.' } as never },
    }, { about: { warehouse: SIZES, crm: SIZES, files: SIZES } })
    expect([outcome, failed]).toMatchObject([{ kind: 'failed', code: 'not_reachable' }, 'files'])
    expect(seen.map((signal) => signal.aborted)).toEqual([true])
  }, 5_000)

  test('before it is asked for a row leaves the others alone', async () => {
    for (const connection of ['warehouse', 'crm']) {
      const { outcome, failed, told, heard } = await ask(BOTH, {}, { about: { [connection]: { kind: 'failed', code: 'not_reachable', message: 'Away.' } as never } })
      expect([outcome, failed, heard]).toMatchObject([{ kind: 'failed', code: 'not_reachable' }, connection, []])
      // the record says all the same which of them would have been asked
      expect(told).toMatchObject({ rows: null, together: null, code: 'not_reachable', parts: [{ connection: 'warehouse', times: 0 }, { connection: 'crm', times: 0 }], partners: [] })
    }
  })

  test('because of a mistake in our own program is no answer of a source', async () => {
    const from = await first()
    await expect(ask(BOTH, { [from]: async () => { throw new Error('a mistake of ours') } })).rejects.toThrow('a mistake of ours')
  })
})

test('a question that is ended or takes too long says which of the two it was', async () => {
  const wait: Ask = (_, __, ___, ____, signal) => until(signal)
  const from = (await ask(BOTH)).heard[0]!.connection
  const ended = new AbortController()
  setTimeout(() => ended.abort(), 50)
  expect((await ask(BOTH, { [from]: wait }, { signal: ended.signal })).outcome).toMatchObject({ kind: 'not_known', code: 'canceled' })
  expect((await ask(BOTH, { [from]: wait }, { signal: AbortSignal.timeout(50) })).outcome).toMatchObject({ kind: 'not_known', code: 'timeout', message: expect.stringContaining('The question took too long.') })
})

test('a source gets what the package says for it beside the question, and not what it says for another one', async () => {
  const { heard } = await ask(BOTH, {}, { others: (connection) => (connection === 'crm' ? { person: 'row_rules' } : {}) })
  for (const { connection, operation } of heard) expect([connection, operation.person]).toEqual([connection, connection === 'crm' ? 'row_rules' : undefined] as never)
  expect(heard.length).toBeGreaterThan(0)
})

test('whoever sees only their own rows of a source hears that something can be there which looks as if it were not', async () => {
  const WITHOUT = 'select count(*) as n from customer c where not exists (select 1 from order o where o.customer = c.customer_no)'
  const notes = async (query: string, sees: (connection: string) => boolean) => ((await ask(query, {}, { seesAll: sees })).outcome as Extract<ToolOutcome, { kind: 'done' }>).notes
  const says = (one: string): boolean => one.includes('there can be one that the person who asks may not see')
  expect((await notes(WITHOUT, (connection) => connection !== 'warehouse')).filter(says)).toEqual(['Where a row of "Customers" has no "Orders" here, there can be one that the person who asks may not see: they see only some rows of "Orders".'])
  expect((await notes(WITHOUT, () => true)).filter(says)).toEqual([])
  // who is not in the answer without a partner is another matter, and is said already
  expect((await notes(BOTH, (connection) => connection !== 'crm')).filter(says)).toEqual([])
})
