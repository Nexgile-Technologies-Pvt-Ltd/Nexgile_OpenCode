/** The check of a number that is made of several sources (#2462): its known answer, and the same number a second time as the sum of its groups. The sources are rows in the memory. */
import { describe, expect, test } from 'bun:test'
import type { PackageNumber } from '@nexgile/agent-spec/schema'
import type { BusinessMap, EntryContent, MapEntry } from '../../entry/index.ts'
import { ConnectionLost } from '../../from-sql/index.ts'
import { memoryDatabase, table, type MadeTable } from '../../from-sql/__tests__/memory-database.ts'
import { company, number } from '../../numbers/__tests__/company.ts'
import { rows as fewRows } from '../../numbers/__tests__/few-rows.ts'
import { Memory, type Rows } from '../../numbers/__tests__/memory.ts'
import { type Ask, NoNumber, type PartLine, type PartQuestion } from '../../numbers/index.ts'
import { type AskSeveral, checkMap, type CheckOptions, type DatabaseToCheck, NotHeard, resultsFile, type RowQuestions } from '../index.ts'

type Made = ReturnType<typeof company>
const AT = '2027-01-02T08:00:00.000Z'
/** The made-up company, with other numbers beside its own. */
const withNumbers = (numbers: Record<string, Partial<PackageNumber>> = {}, map = company()): Made => { for (const [id, more] of Object.entries(numbers)) map.numbers[id] = number(id, { ...map.numbers[id], ...more }); return map }
const mapOf = ({ objects, things, links, numbers }: Made): BusinessMap => {
  const of = (kind: MapEntry['kind'], all: object): MapEntry[] => Object.values(all).map(({ state: _, ...content }): MapEntry => ({ kind, content: content as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: AT }))
  return { removed: [], entries: [...of('object', objects), ...of('thing', things), ...of('link', links), ...of('number', numbers)] }
}

const no = async () => ({ ok: false, why: 'failed' }) as const
const noRows: RowQuestions = { fill: no, twice: no, partners: no, number: no, lines: no }
const sortOf = ({ type, format }: { type?: string; format?: string }): string => (type === 'boolean' || type === 'integer' ? type : format === 'decimal' ? 'decimal' : format === 'date' ? 'date' : format === 'date-time' ? 'timestamp' : 'text')
/** Each source with the tables that the map has in it. */
function databasesOf({ objects }: Made, { away = [], without = [] }: { away?: string[]; without?: string[] } = {}): Map<string, DatabaseToCheck> {
  const tables = new Map<string, MadeTable[]>()
  for (const { id, table: name, fields, key, questions } of Object.values(objects)) {
    const all = tables.get(questions!.connection) ?? []
    tables.set(questions!.connection, all)
    if (without.includes(id)) continue
    all.push(table(`public.${name as string}`, Object.fromEntries(Object.entries(fields).map(([field, schema]) => [field, `${sortOf(schema as never)}?`])), { primaryKey: [key].flat() }))
  }
  return new Map([...tables].map(([name, own]) => [name, { rows: noRows, reader: memoryDatabase(own, away.includes(name) ? { failAfter: 0, error: () => new ConnectionLost('10.0.0.7 is gone') } : {}) }]))
}

interface Tried extends Partial<CheckOptions> { made?: Made; rows?: Rows; of?: string; ask?: (memory: Memory) => Partial<Ask> }
async function check({ made = company(), rows = fewRows(), of = 'turnover', ask = () => ({}), ...more }: Tried = {}) {
  const given: Parameters<AskSeveral>[0][] = []
  const memories: Memory[] = []
  const several: AskSeveral = (one) => {
    given.push(one)
    const memory = new Memory(one.map, rows, one.today)
    memories.push(memory)
    const other = ask(memory)
    return { today: one.today, part: other.part ?? ((question) => memory.part(question)), rates: other.rates ?? ((question) => memory.rates(question)), firstDay: other.firstDay ?? ((field) => memory.firstDay(field)) }
  }
  const looks = await checkMap({ map: mapOf(made), databases: databasesOf(made), today: '2027-01-02', only: ({ kind, content }) => kind === 'number' && content.id === of, several, ...more })
  const look = looks.get(`number/${of}`)!
  return { given, memories, looks, numbers: look.number, said: Object.fromEntries(look.results.map(({ name, outcome, note }) => [name, note === undefined ? outcome : `${outcome}: ${note}`])) }
}
const KNOWN = { is: '497.87' } as PackageNumber['known']
const known = (is: string, more: object = {}) => withNumbers({ turnover: { known: { ...KNOWN!, is, ...more } } })
/** Asked for groups. A question for the whole has keys too, where amounts have to be changed: the currency and the month. */
const isSplit = ({ keys }: PartQuestion): boolean => keys.some(({ field, by }) => by === 'field' && field.field !== 'currency')
/** Rows of a group twice, as a link to a thing with two rows makes them. */
const twice = (memory: Memory): Partial<Ask> => ({
  part: async (question: PartQuestion): Promise<PartLine[]> => {
    const lines = await memory.part(question)
    return isSplit(question) ? lines.map((line, at) => (at === 0 ? { ...line, values: line.values.map((value) => (value === null ? null : String(Number(value) * 2))) } : line)) : lines
  },
})

describe('a number of several sources is held against its known answer', () => {
  test('and it is the sum of its groups', async () => {
    const { said, numbers, memories } = await check({ made: known('497.87') })
    expect(said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': 'passed' })
    expect(numbers).toEqual({ value: '497.87' })
    // once without groups, and once with them. Before each of them, which currencies there are in which month
    expect(memories[0]!.asked.map(isSplit)).toEqual([false, false, false, true])
    // by a field with few values that lies on a way
    expect(memories[0]!.asked.at(-1)!.keys[0]).toEqual({ by: 'field', field: { object: 'account', field: 'is_test', over: 'customer' } })
  })
  test('without a known answer it says what it comes to, and is added up all the same', async () => {
    const { said, numbers } = await check()
    expect(Object.keys(said)).toEqual(['formula', 'second way'])
    expect(said['second way']).toBe('passed')
    expect(numbers!.value).toBe('497.87')
  })
  test('another answer is wrong, with both of them, and with no value of a row where none may be named', async () => {
    const made = known('500.00')
    expect((await check({ made })).said).toMatchObject({ 'known answer': expect.stringMatching(/^failed: .*497\.87 EUR.*500\.00 EUR|^failed: .*500\.00 EUR.*497\.87 EUR/), 'second way': 'passed' })
    const { said } = await check({ made, examples: false })
    expect(said['known answer']).toStartWith('failed: ')
    expect(said['known answer']).not.toContain('497')
  })
  test('the days of the known answer hold for both ways', async () => {
    const { said, memories } = await check({ made: known('340.00', { from: '2026-10-31', to: '2026-11-01' }) })
    expect(said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': 'passed' })
    expect(memories[0]!.asked.every(({ days }) => days?.spans[0]?.from === '2026-10-31')).toBe(true)
  })
  test('each table is given once, with its own source, and every row of it counts', async () => {
    const { given } = await check({ of: 'claims-per-thousand' })
    const tables = Object.fromEntries(given[0]!.tables.map(({ asked }) => [asked.id, [asked.connection, asked.seen!.where]]))
    expect(tables).toEqual({ account: ['crm', null], buyer: ['erp', null], order: ['erp', null], letter: ['support', null] })
    expect(given[0]!.today).toBe('2027-01-02')
    expect(given[0]!.tables.find(({ asked }) => asked.id === 'account')!.table.name).toBe('account')
  })
})

describe('groups that do not add up', () => {
  test('a row that counts twice on the way to a field', async () => {
    const { said } = await check({ made: known('497.87'), ask: twice })
    expect(said['known answer']).toBe('passed')
    expect(said['second way']).toMatch(/^failed: Split by ".+", "Turnover" does not add up to the whole: its groups come to \d+(\.\d+)?, and without groups it is 497\.87\. On the way to that field a row is counted twice, or left out\.$/)
    const quiet = await check({ made: known('497.87'), ask: twice, examples: false })
    expect(quiet.said['second way']).toMatch(/^failed: Split by ".+", "Turnover" does not add up to the whole\. On the way/)
  })
  test('a group that is left out, in a part of a number that is made of two', async () => {
    const { said } = await check({ of: 'claims-per-thousand', ask: (memory) => ({ part: async (question) => { const lines = await memory.part(question); return question.object === 'letter' && isSplit(question) ? lines.slice(1) : lines } }) })
    // claims are counted as different numbers of a claim, which do not add up. The orders do
    expect(said['second way']).toBe('passed')
    const orders = await check({ of: 'claims-per-thousand', ask: (memory) => ({ part: async (question) => { const lines = await memory.part(question); return question.object === 'order' && isSplit(question) ? lines.slice(1) : lines } }) })
    expect(orders.said['second way']).toMatch(/^failed: Split by ".+", "Orders" does not add up to the whole: its groups come to \d+, and without groups it is \d+\./)
  })
  test('the last digits of a column of the sort "double" are no mistake, and a cent of a small number is one', async () => {
    const off = (by: number) => (memory: Memory): Partial<Ask> => ({ part: async (question) => { const lines = await memory.part(question); return isSplit(question) ? lines.map((line, at) => (at === 0 ? { ...line, values: line.values.map((value) => (value === null ? null : (Number(value) + by).toFixed(12))) } : line)) : lines } })
    expect((await check({ made: known('497.87'), ask: off(1e-9) })).said['second way']).toBe('passed')
    expect((await check({ made: known('497.87'), ask: off(0.01) })).said['second way']).toStartWith('failed: ')
  })
  test('rows that somebody wrote in between are no mistake of the map', async () => {
    let isLater = false
    const { said } = await check({ made: known('497.87'), ask: (memory) => ({ part: async (question) => {
      const lines = await memory.part(question)
      // an order of 10 euros comes when the whole is counted
      isLater ||= isSplit(question)
      return !isLater ? lines : lines.map((line, at) => (at === 0 ? { ...line, values: line.values.map((value) => (value === null ? null : String(Number(value) + 10))) } : line))
    } }) })
    expect(said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': 'not_run: The rows changed while they were counted. Check it once more, at a time when less is written.' })
  })
  test('a split with too many groups gives way to the next one, and without one nothing is said', async () => {
    const tooMany = (most: number) => { const seen = new Set<string>(); return (memory: Memory): Partial<Ask> => ({ part: async (question) => { if (isSplit(question)) { seen.add(JSON.stringify(question.keys)); if (seen.size <= most) throw new NoNumber('Too many groups.', 'too_much') } return memory.part(question) } }) }
    expect((await check({ made: known('497.87'), ask: tooMany(1) })).said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': 'passed' })
    expect((await check({ made: known('497.87'), ask: tooMany(1_000) })).said).toEqual({ formula: 'passed', 'known answer': 'passed' })
  })
  test('what is no sum has no groups that add up', async () => {
    const { said, memories } = await check({ of: 'claims' })
    expect(Object.keys(said)).toEqual(['formula'])
    expect(memories[0]!.asked.every(({ keys }) => keys.length === 0)).toBe(true)
  })
})

describe('a number that cannot be worked out', () => {
  const NOT = 'not_run: The number could not be worked out.'
  test('the map is wrong', async () => {
    const { said, given } = await check({ made: withNumbers({ turnover: { formula: 'sum(net_amout)', known: KNOWN } }) })
    expect(said).toEqual({ formula: expect.stringMatching(/^failed: .*net_amout/), 'known answer': NOT })
    expect(given).toEqual([])
  })
  test('a source that nobody named, that is away, or whose table is gone', async () => {
    const made = known('497.87')
    const all = databasesOf(made)
    all.delete('erp')
    expect((await check({ made, databases: all })).said).toEqual({ formula: 'not_run: Nobody said where the database of "Orders" is.', 'known answer': NOT })
    expect((await check({ made, databases: databasesOf(made, { away: ['erp'] }) })).said).toEqual({ formula: expect.stringMatching(/^not_run: ".+" cannot be looked at\. The database does not answer any more\.$/), 'known answer': NOT })
    expect((await check({ made, databases: databasesOf(made, { without: ['rate'] }) })).said).toEqual({ formula: expect.stringMatching(/^(failed|not_run): "Rates" cannot be looked at\. ./), 'known answer': NOT })
  })
  test('a source that is not asked in SQL', async () => {
    const all = databasesOf(company())
    const { lines: _, ...others } = noRows
    all.set('erp', { ...all.get('erp')!, rows: others })
    expect((await check({ databases: all })).said).toEqual({ formula: 'not_run: "Orders" cannot be asked together with others yet: it is not asked in SQL.' })
  })
  test('a source that it is only split by does not have to be there', async () => {
    const made = known('497.87')
    const all = databasesOf(made)
    all.delete('crm')
    const { said, memories } = await check({ made, databases: all })
    expect(said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': 'passed' })
    expect(memories[0]!.asked.at(-1)!.keys[0]!.field.object).toBe('buyer')
    // named, and away when it is asked
    expect((await check({ made, databases: databasesOf(made, { away: ['crm'] }) })).said).toMatchObject({ formula: 'passed', 'known answer': 'passed' })
  })
  test('a source that stops in the middle is named, without what its database said', async () => {
    const { said } = await check({ made: known('497.87'), ask: () => ({ part: async () => { throw new NotHeard('erp', 'too_slow') } }) })
    expect(said).toEqual({ formula: expect.stringMatching(/^not_run: "erp" did not answer\. ./), 'known answer': NOT })
    const later = await check({ made: known('497.87'), ask: (memory) => ({ part: async (question) => { if (isSplit(question)) throw new NotHeard('erp', 'too_slow'); return memory.part(question) } }) })
    expect(later.said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': expect.stringMatching(/^not_run: "erp" did not answer\. ./) })
  })
  // the sources hear the signal and say so at once, often before the clock of the check itself
  const waits = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  const slowFor = (slow: string, until: { stop?: AbortController } = {}): AskSeveral => (one) => {
    const memory = new Memory(one.map, fewRows(), one.today)
    const wait = () => { setTimeout(() => until.stop?.abort(new DOMException('Stopped by a person', 'AbortError')), 5); return waits(one.signal) }
    return { today: one.today, part: (question) => (question.object === slow || slow === '' ? wait() : memory.part(question)), rates: (question) => memory.rates(question), firstDay: (field) => memory.firstDay(field) }
  }
  test('a number that takes longer than its time says so, and the others are looked at all the same', async () => {
    const { looks } = await check({ timeoutMs: 400, only: ({ kind }) => kind === 'number', several: slowFor('order') })
    const said = [...looks].map(([key, { results }]) => [key, results[0]!.outcome, results[0]!.note ?? ''])
    const slow = said.filter(([, outcome, note]) => outcome === 'not_run' && note!.includes('took too long'))
    expect(slow.map(([key]) => key)).toContain('number/turnover')
    expect(said.filter(([, outcome]) => outcome === 'passed').length).toBeGreaterThan(0)
  })
  test('a number whose groups take too long keeps what is known of it', async () => {
    const { said, numbers } = await check({ made: known('497.87'), timeoutMs: 400, several: (one) => {
      const memory = new Memory(one.map, fewRows(), one.today)
      return { today: one.today, part: (question) => (isSplit(question) ? waits(one.signal) : memory.part(question)), rates: (question) => memory.rates(question), firstDay: (field) => memory.firstDay(field) }
    } })
    expect(said).toEqual({ formula: 'passed', 'known answer': 'passed', 'second way': 'not_run: The time was over before its groups were added up.' })
    expect(numbers).toEqual({ value: '497.87' })
  })
  test('a check that somebody stops ends quietly, and says nothing about the number it was at', async () => {
    const stop = new AbortController()
    const looks = await checkMap({ map: mapOf(company()), databases: databasesOf(company()), today: '2027-01-02', only: ({ kind, content }) => kind === 'number' && content.id === 'turnover', several: slowFor('', { stop }), signal: stop.signal })
    expect(looks.size).toBe(0)
  })
  test('a currency without a rate is named only where values of rows may be', async () => {
    const rows = fewRows()
    rows.rate = rows.rate!.filter(({ currency }) => currency !== 'USD')
    const { said } = await check({ rows })
    expect(said.formula).toMatch(/^failed: .*USD/)
    const quiet = await check({ rows, examples: false })
    expect(quiet.said).toEqual({ formula: 'failed: With the rows that are there now it cannot be worked out. Why, this check says only where it may name values of a row.' })
  })
  test('a program that asks one source at a time says which command asks all of them', async () => {
    const { said } = await check({ made: known('497.87'), several: undefined })
    expect(said).toEqual({ formula: 'not_run: It is counted over several sources, and this program asks only one at a time. The command "check-map" of the Runtime asks all of them.' })
  })
  test('an entry that the format does not know', async () => {
    const made = known('497.87')
    const map = mapOf(made)
    const entry = map.entries.find(({ content }) => content.id === 'turnover')!
    entry.content = { ...entry.content, formula: 7 } as unknown as EntryContent
    expect((await check({ made, map })).said.formula).toStartWith('failed: ')
  })
})

describe('what nobody may read in a note', () => {
  test('a number over a personal field says no value, also when it is wrong', async () => {
    const made = withNumbers({ 'credit-of-buyers': { title: 'Credit', thing: 'customer', formula: 'sum(buyer.credit)', unit: 'EUR' } })
    made.objects.buyer!.fields.credit = { ...(made.objects.buyer!.fields.credit as object), personal: true } as never
    const rows = fewRows()
    rows.buyer = rows.buyer!.map((buyer) => ({ ...buyer, credit: '1234.50' }))
    const { said, numbers } = await check({ made, rows, of: 'credit-of-buyers' })
    expect([said.formula, numbers!.value]).toEqual([expect.stringMatching(/^passed/), '4938'])
    expect(JSON.stringify(said)).not.toMatch(/4938|4,938/)
  })
  test('the file of results has no number in it', async () => {
    const { looks } = await check({ made: known('500.00'), ask: twice, examples: false })
    expect(JSON.stringify(resultsFile(looks, 'test', AT))).not.toMatch(/497|828/)
  })
})
