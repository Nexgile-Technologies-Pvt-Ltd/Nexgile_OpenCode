/** ACR-3 (#2458): the questions of one part: for how many keys at once, in which portions, how many of them, and what is said when a source has no answer. The source is a made-up one. */
import { describe, expect, test } from 'bun:test'
import { checkQuestion } from '@nexgile/agent-spec/asked'
import { askableOf } from '@nexgile/agent-spec/asked'
import { LinkSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import { planQuestion, type PlanPart } from '@nexgile/data-across/plan'
import { DATA_ACROSS_LIMITS, DATA_LIMITS, type DataRows } from '@nexgile/platform-client'
import type { Asked } from '../../../data-connections/ask.ts'
import type { ConnectionRow, QuestionRow } from '../../../data-connections/store.ts'
import { ENTRIES } from './across-world.ts'
import { type AskOfPart, linesAtOnce, NoPart, partsSource, type Place, recordOf } from '../parts.ts'
import { describeTable } from '../source.ts'

const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, state: 'approved', owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
const entry = (key: string) => ({ id: key.split('/')[1], ...HEAD, ...ENTRIES[key] })
const objects = Object.fromEntries(['account', 'complaint', 'invoice', 'debtor'].map((id) => [id, ObjectSchema.parse(entry(`object/${id}`))]))
const links = { direct: LinkSchema.parse({ ...entry('link/invoice-debtor'), id: 'direct', from: { object: 'invoice', fields: ['customer_no'] }, to: { object: 'account', fields: ['account_no'] } }) }
const askable = askableOf({ objects, links, numbers: {}, examples: {}, things: {} } as never, Object.keys(objects), () => true, undefined, { things: [], connections: ['crm', 'erp'] })
const tables = askable.tables.map((table) => ({ ...table, seen: { where: null } }))

const COLUMNS: Record<string, Array<[string, string]>> = { accounts: [['account_no', 'text'], ['name', 'text'], ['region', 'text'], ['email', 'text']], invoices: [['no', 'int'], ['customer_no', 'text'], ['amount', 'numeric(20,2)'], ['sent_on', 'date']] }
const describe_ = (name: string) => describeTable({ schema: 'sales', name, kind: 'table', columns: COLUMNS[name]!.map(([column, type]) => ({ name: column, type, about: null, isNullable: true })), hidden: {}, primaryKey: null, references: [], isPartOf: '', about: null, rows: null } as never, 'postgresql')!
const connection = (name: string, rows: number): ConnectionRow => ({ id: name, name: name.toUpperCase(), system: 'postgresql', settings: {}, limits: { rows } }) as unknown as ConnectionRow

const AT = new Date('2026-12-31T08:12:00Z')

interface Answers { rows?: number; no?: Partial<QuestionRow>; isCut?: boolean; notes?: string[] }
/** The part of the invoices, whose keys come from the accounts, and a source that answers as `says` tells. */
function world(question: string, { rows = 1_000, atOnce = rows, says }: { rows?: number; atOnce?: number | null; says: (asks: AskOfPart, count: number) => Answers }) {
  const checked = checkQuestion(question, { ...askable, tables }, { today: () => '2026-12-31', limit: 1_000 })
  if (!checked.ok) throw new Error(checked.problems.map(({ message }) => message).join(' '))
  const planned = planQuestion({ question: checked.question, tables, rowsOf: (object) => (object === 'invoice' ? 1_000_000 : 400) })
  if (!planned.ok) throw new Error(planned.message)
  const places = new Map<string, Place>([['crm', { row: connection('crm', rows), tables: new Map([['account', describe_('accounts')]]) }], ['erp', { row: connection('erp', rows), tables: new Map([['invoice', describe_('invoices')]]) }]])
  const part = planned.plan.parts.find((one) => one.connection === 'erp')!
  const records = new Map(planned.plan.parts.map((one) => [one.id, recordOf(one, places, planned.plan.parts)]))
  const sent: AskOfPart[] = []
  let changes = 0
  const source = partsSource({
    env: atOnce === null ? {} : { linesAtOnce: atOnce }, places, records, person: { id: 'p', email: null }, onChange: () => { changes++ },
    ask: async (asks) => {
      sent.push(asks)
      const { rows: count = 0, no, isCut = false, notes = [] } = says(asks, sent.length)
      const row = { state: 'ok', reason: null, message: null, rows: count, statedBytes: 10, readBytes: 7, usd: null, calls: null, ms: 3, ownRows: false, at: AT, ...no } as unknown as QuestionRow
      const width = Math.max(1, asks.statement.split('\nfrom (')[0]!.split(' as "').length - 1)
      return { question: row, answer: no ? null : { columns: [], rows: Array.from({ length: count }, (_, at) => Array.from({ length: width }, () => String(at).padStart(10, '0'))), isCut, notes, tables: [], hidden: [] } as unknown as DataRows } satisfies Asked
    },
  })
  const all = async (part_: PlanPart, keys: string[] | null) => {
    const pair = part_.keys?.pairs[0]
    const got = []
    for await (const piece of source.ask(part_, keys && { columns: pair!.columns, rule: pair!.rule, keys }, new AbortController().signal)) got.push(...piece)
    return got
  }
  return { part, parts: planned.plan.parts, places, source, sent, record: records.get(part.id)!, all, changes: () => changes }
}
const BY_NAME = 'select a.name, sum(i.amount) as total from invoice i join account a on a.account_no = i.customer_no group by a.name'
/** Only what belongs to some of the accounts. */
const NARROW = BY_NAME.replace(' group by', " where a.region = 'North' group by")
const keys = (count: number, long = 6): string[] => Array.from({ length: count }, (_, at) => String(at).padStart(long, '0'))

describe('the keys of a part', () => {
  test('are called what people call the fields that they come from, and never what a column is called', () => {
    const { part, parts, places, record } = world(NARROW, { says: () => ({}) })
    const first = parts.find(({ keys: waits }) => waits === null)!
    expect([record.waitsFor, record.by]).toEqual([first.id, 'account_no'])
    const named = parts.map((one) => (one.id === record.waitsFor ? { ...one, fields: { ...one.fields, account_no: { ...one.fields.account_no!, title: 'Number of the customer' } } } : one))
    expect(recordOf(part, places, named).by).toBe('Number of the customer')
    expect(recordOf(first, places, parts).by).toBeNull()
  })
  test('go into one question as long as it is not too long, and into more of them when it is, each key once', async () => {
    const few = world(NARROW, { says: () => ({ rows: 1 }) })
    await few.all(few.part, keys(1_500))
    expect([few.sent.length, few.record.questions, few.record.keys, few.record.state]).toEqual([1, 1, 1_500, 'ok'])
    const many = world(NARROW, { says: () => ({ rows: 1 }) })
    await many.all(many.part, keys(1_500, 200))
    expect(many.sent.length).toBeGreaterThan(5)
    for (const { statement } of many.sent) expect(statement.length).toBeLessThanOrEqual(DATA_LIMITS.statementChars)
    const asked = many.sent.flatMap(({ statement }) => statement.match(/\d{200}/g) ?? [])
    expect(asked.toSorted()).toEqual(keys(1_500, 200))
    expect(many.record).toMatchObject({ at: AT.toISOString(), keys: 1_500, questions: many.sent.length, rows: many.sent.length, statedBytes: 10 * many.sent.length, readBytes: 7 * many.sent.length, ms: 3 * many.sent.length, usd: null })
  })
  test('are in what goes to the source and not in what is written down', async () => {
    const one = world(NARROW, { says: () => ({ rows: 1 }) })
    await one.all(one.part, ["O'Hara", '000017'])
    // a text with a sign of its own goes as its bytes, so that no database reads it in another way
    expect(one.sent[0]!.statement).toContain(Buffer.from("O'Hara").toString('hex'))
    expect(one.sent[0]!.recorded).not.toMatch(/Hara|000017|4f2748/)
    expect(one.sent[0]!.recorded).toEndWith('-- It was asked for 2 keys of another source. They are values of its rows, so they are not written down.')
    await one.all(one.part, ['000017'])
    expect(one.sent[1]!.recorded).toContain('-- It was asked for 1 key of another source.')
  })
})

describe('a source', () => {
  test('whose rows are too many for one answer is asked for fewer of them, and says so when the last way is used up', async () => {
    // more than 250 rows are too large for it
    const portionOf = (statement: string) => Number(/limit (\d+)\s*$/.exec(statement)![1]) - 1
    const one = world(BY_NAME, { says: ({ statement }, count) => (portionOf(statement) > 250 ? { no: { state: 'over_limit', reason: 'too_large', message: 'Too large.' } as never } : { rows: count > 4 ? 10 : portionOf(statement) + 1, isCut: false }) })
    const got = await one.all(one.part, null)
    expect(one.sent.map(({ statement }) => portionOf(statement))).toEqual([1_000, 500, 250, 250, 250])
    expect(got.length).toBe(510)
    const never = world(BY_NAME, { says: () => ({ no: { state: 'over_limit', reason: 'too_large', message: 'Too large.' } as never }) })
    expect(await never.all(never.part, null).catch((error: unknown) => error)).toMatchObject({ reason: 'too_large', message: 'Too large.' })
    expect(never.record).toMatchObject({ state: 'over_limit', reason: 'too_large' })
  })
  test('is asked 60 times for a part and not once more', async () => {
    const one = world(BY_NAME, { rows: 1_000, atOnce: 2, says: () => ({ rows: 3 }) })
    const no = await one.all(one.part, null).catch((error: unknown) => error)
    expect(no).toBeInstanceOf(NoPart)
    expect(no).toMatchObject({ state: 'over_limit', reason: null, message: expect.stringContaining(`needs more than ${DATA_ACROSS_LIMITS.questionsOfPart} questions. Ask for a shorter time`) })
    expect(one.sent.length).toBe(DATA_ACROSS_LIMITS.questionsOfPart)
    expect(one.source.why()).toBe(no as NoPart)
  })
  // ACR (#2504): a source that adds up reads its whole table for each portion
  test('gives 10,000 lines at once, however few rows an answer may have, and is told so', async () => {
    const portionOf = (statement: string) => Number(/limit (\d+)\s*$/.exec(statement)![1]) - 1
    const one = world(BY_NAME, { atOnce: null, says: ({ statement }, count) => ({ rows: count < 3 ? portionOf(statement) : 400, isCut: count < 3 }) })
    expect((await one.all(one.part, null)).length).toBe(20_400)
    expect(one.sent.map(({ statement, lines }) => [portionOf(statement), lines])).toEqual([[10_000, 10_000], [10_000, 10_000], [10_000, 10_000]])
    expect([linesAtOnce({ limits: { rows: 1_000 } } as never, {}), linesAtOnce({ limits: { rows: 10_000 } } as never, {}), linesAtOnce({ limits: { rows: 5 } } as never, {})]).toEqual([10_000, 10_000, 300])
  })
  test('gives all portions of a part together as many lines as 60 answers and not one more', async () => {
    const portionOf = (statement: string) => Number(/limit (\d+)\s*$/.exec(statement)![1]) - 1
    const all = (lines: number) => world(BY_NAME, { rows: 5, atOnce: 200, says: ({ statement, lines: most }, count) => { const left = lines - (count - 1) * 200; return { rows: Math.min(left, most!), isCut: left > portionOf(statement) } } })
    const fits = all(300)
    expect((await fits.all(fits.part, null)).length).toBe(300)
    expect(fits.sent.map(({ lines }) => lines)).toEqual([200, 100])
    const no = all(301)
    expect(await no.all(no.part, null).catch((error: unknown) => error)).toMatchObject({ state: 'over_limit', reason: null, message: expect.stringContaining('has more than 300 lines for this question, which is 60 times the rows that this connection gives in one answer') })
    expect(no.sent.length).toBe(2)
  })
  test('that answers alone gives the rows of an answer and no more', async () => {
    const one = world(BY_NAME, { atOnce: 10_000, says: () => ({ rows: 1 }) })
    await one.source.alone(one.part, new AbortController().signal)
    expect(one.sent[0]!.lines).toBeUndefined()
  })
  test('that has no answer gives its own word, and one that was lost without a word says that', async () => {
    const one = world(BY_NAME, { says: () => ({ no: { state: 'refused', reason: 'hidden_column', message: 'The column "email" is hidden.' } as never }) })
    expect(await one.all(one.part, null).catch((error: unknown) => error)).toMatchObject({ state: 'refused', reason: 'hidden_column', message: 'The column "email" is hidden.' })
    const lost = world(BY_NAME, { says: () => ({ no: { state: 'ok' } as never }) })
    expect(await lost.all(lost.part, null).catch((error: unknown) => error)).toMatchObject({ state: 'failed', reason: 'connection_lost', message: expect.stringContaining('lost on the way') })
  })
  test('says what it has to say once, whatever the number of its questions', async () => {
    const one = world(BY_NAME, { rows: 2, says: (_, count) => ({ rows: count < 4 ? 3 : 1, notes: ['It is a copy.'] }) })
    await one.all(one.part, null)
    expect(one.sent.length).toBe(4)
    expect(one.source.notes()).toEqual(['ERP: It is a copy.'])
  })
})
