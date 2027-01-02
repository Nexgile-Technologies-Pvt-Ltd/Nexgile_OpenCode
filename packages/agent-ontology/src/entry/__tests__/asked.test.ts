import { describe, expect, test } from 'bun:test'
import { ObjectSchema } from '@nexgile/agent-spec/schema'
import { changeContent, EMPTY_MAP, lacksClock, mergeDrafts, takeProposal, withKnown, type BusinessMap, type EntryContent, type Find, type MapEntry, type OpenPoint } from '../index.ts'
import { compareDrafts } from '../merge.ts'
import { approved, AT, done, FINDER, LATER, table, TOM } from './helpers.ts'

type Fields = Record<string, Record<string, unknown>>
const FIELDS: Fields = {
  id: { type: 'integer', agents_may: ['show', 'join'] },
  ordered_at: { type: 'string', format: 'date-time', agents_may: ['show', 'group'] },
  region: { type: 'string', agents_may: ['show', 'group'], examples: ['north', 'south'] },
  note: { type: 'string' },
}
const LATE = { type: 'boolean', agents_may: ['show', 'group'] }
const OPEN: OpenPoint[] = [
  { kind: 'question', code: 'agents_may', field: 'fields', risk: 'middle', text: 'What may agents do with "note"?' },
  { kind: 'question', code: 'time_zone', field: 'questions.time_zone', risk: 'middle', text: 'By which clock?' },
  { kind: 'question', code: 'rows_of_roles', field: 'questions', risk: 'high', text: 'Which rows?' },
]
/** What a program says about the orders each time it reads the database. */
const orders = (fields: Fields = FIELDS, questions: Record<string, unknown> | null = {}): Find => ({
  kind: 'object', open: OPEN,
  content: { id: 'order', title: 'Orders', table: 'sales.orders', key: ['id'], fields, ...(questions && { questions: { connection: 'warehouse', rows: [], ...questions } }), source: table('sales.orders') },
})
const merge = async (map: BusinessMap, find: Find, standing = {}) => (await mergeDrafts(map, [find], FINDER, LATER, standing)).map
const only = (map: BusinessMap): MapEntry => map.entries[0]!
const asked = (content: EntryContent) => content.questions as Record<string, unknown>
const fieldsOf = (content: EntryContent) => content.fields as Fields

const ROWS = [{ who: 'role:finance-lead', all: true }, { who: 'role:sales-north', where: 'region == "north"' }]
/** A person has looked at the draft: who sees which rows, by which clock, and what may be done with two columns. */
async function decided(change: (fields: Fields) => Fields = (fields) => ({ ...fields, note: { ...fields.note, agents_may: 'never' }, region: { type: 'string', agents_may: 'never' } })): Promise<BusinessMap> {
  const map = await merge(EMPTY_MAP, orders())
  const { content } = only(map)
  const next = done(changeContent(only(map), { ...content, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null }, fields: change(fieldsOf(content)), questions: { ...asked(content), rows: ROWS, time_zone: 'Europe/Berlin', also: ['sales'] } }, TOM, LATER))
  return { entries: [next], removed: [] }
}
const taken = (map: BusinessMap): MapEntry => takeProposal(only(map), only(map).proposals![0]!.digest, TOM, LATER)!

describe('a table is read again, after people have said what agents may see of it', () => {
  test('and has a new column: whoever takes it gets the column, and everything that people have said stays', async () => {
    const before = await decided()
    const next = await merge(before, orders({ ...FIELDS, late: LATE }))
    // the approved or changed entry itself is as it was
    expect(only(next).content).toEqual(only(before).content)
    const entry = taken(next)
    expect(asked(entry.content)).toEqual({ connection: 'warehouse', rows: ROWS, time_zone: 'Europe/Berlin', also: ['sales'] })
    expect(fieldsOf(entry.content)).toEqual({ ...fieldsOf(only(before).content), late: LATE })
    // nothing that they have answered is asked again
    expect([entry.open, only(next).proposals![0]!.open]).toEqual([undefined, undefined])
    expect(ObjectSchema.safeParse({ ...entry.content, state: 'draft' }).error?.issues ?? []).toEqual([])
  })

  test('the page says before what would change, and that is the new column alone', async () => {
    const [one] = await compareDrafts(await decided(), [orders({ ...FIELDS, late: LATE })], FINDER, LATER)
    expect(one).toMatchObject({ becomes: 'proposed' })
    expect(one!.content).toEqual({ ...only(await decided()).content, fields: { ...fieldsOf(only(await decided()).content), late: LATE } })
  })

  test('and is as it was: nothing waits, also when the program words its draft in another way that people have answered', async () => {
    const before = await decided()
    for (const find of [orders(), orders({ ...FIELDS, region: { ...FIELDS.region, examples: ['north', 'south', 'west'] } }), orders(FIELDS, null)]) {
      const next = await merge(before, find)
      expect([only(next).content, only(next).proposals]).toEqual([only(before).content, undefined])
    }
  })

  test('a column that holds something else now: what was allowed is asked anew, and what was closed stays closed', async () => {
    const before = await decided((fields) => ({ ...fields, id: { ...fields.id, agents_may: ['show'] }, note: { ...fields.note, agents_may: 'never' } }))
    const { content } = taken(await merge(before, orders({ ...FIELDS, id: { type: 'string', agents_may: ['show', 'join'] }, note: { type: 'integer', agents_may: ['show', 'add_up'], examples: [1, 2] } })))
    expect([fieldsOf(content).id, fieldsOf(content).note]).toEqual([{ type: 'string', agents_may: ['show', 'join'] }, { type: 'integer', agents_may: 'never' }])
  })

  test('digits that people have called days stay days, when the program found too few to see it', async () => {
    const day = { type: 'string', format: 'date', nullable: true, written: 'yyyymmdd', agents_may: ['show', 'group'] }
    const before = await decided((fields) => ({ ...fields, note: { ...day, also: ['billed on'] } }))
    for (const found of [{ type: 'integer', agents_may: ['show'], examples: [20261104] }, { type: 'string', enum: ['20261104'], agents_may: ['show', 'group'] }, { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] }]) {
      expect(fieldsOf(taken(await merge(before, orders({ ...FIELDS, note: { title: 'Note', ...found }, late: LATE }))).content).note).toEqual({ title: 'Note', ...day, also: ['billed on'] })
    }
    // a column that the database keeps as something else now holds something else
    for (const type of ['boolean', 'number']) expect(fieldsOf(taken(await merge(before, orders({ ...FIELDS, note: { type } }))).content).note).toEqual({ type })
    // and a real day is one
    expect(fieldsOf(taken(await merge(before, orders({ ...FIELDS, note: { type: 'string', format: 'date' } }))).content).note).toEqual({ type: 'string', format: 'date', agents_may: ['show', 'group'], also: ['billed on'] })
  })

  test('which way round an exchange rate is stays as a person has said it, whatever the rows look like now', async () => {
    const rate = { type: 'string', format: 'decimal', rate: { from: 'EUR', to: 'region' }, agents_may: ['show'] }
    const before = await decided((fields) => ({ ...fields, region: { ...fields.region, agents_may: ['show', 'group'] }, note: { ...rate, also: ['fx'] } }))
    for (const found of [{ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], currency: 'EUR' }, { type: 'string', format: 'decimal', rate: { from: 'region', to: 'EUR' }, agents_may: ['show'] }]) {
      expect(fieldsOf(taken(await merge(before, orders({ ...FIELDS, note: { title: 'Note', ...found }, late: LATE }))).content).note).toEqual({ title: 'Note', ...rate, also: ['fx'] })
    }
    // a column of texts is none
    expect(fieldsOf(taken(await merge(before, orders({ ...FIELDS, note: { type: 'string' }, late: LATE }))).content).note).toEqual({ type: 'string' })
    // and the field with the currency has another name now
    const other = taken(await merge(before, orders({ id: FIELDS.id!, ordered_at: FIELDS.ordered_at!, note: { type: 'string', format: 'decimal', agents_may: ['show'] }, coin: { ...FIELDS.region, column: 'region' } })))
    expect(fieldsOf(other.content).note).toMatchObject({ rate: { from: 'EUR', to: 'coin' } })
  })

  test('and a rate that the map has without that word stays as it is until a person says it, and the question stays with it', async () => {
    const plain = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] }
    const before = await decided((fields) => ({ ...fields, region: { ...fields.region, agents_may: ['show', 'group'] }, note: plain }))
    const asks: OpenPoint[] = [{ kind: 'guess', code: 'rate', field: 'fields', risk: 'middle', text: 'Are 1,000 USD worth 860 EUR?' }, { kind: 'question', code: 'rate', field: 'fields', risk: 'middle', text: 'Which way round?' }]
    const point = async (note: Record<string, unknown>) => {
      const found = orders({ ...FIELDS, note, late: LATE })
      const next = await merge(before, { ...found, open: [...OPEN, ...asks] })
      return { note: fieldsOf(taken(next).content).note, kinds: (only(next).proposals![0]!.open ?? []).filter(({ code }) => code === 'rate').map(({ kind }) => kind) }
    }
    expect(await point({ type: 'string', format: 'decimal', rate: { from: 'region', to: 'EUR' }, agents_may: ['show'] })).toEqual({ note: plain, kinds: ['question'] })
  })

  test('a column that somebody has marked as about a person stays so, without its values', async () => {
    const before = await decided((fields) => ({ ...fields, region: { type: 'string', personal: true, agents_may: ['show'] } }))
    const { content } = taken(await merge(before, orders({ ...FIELDS, region: { ...FIELDS.region!, value_words: [{ word: 'up', values: ['north'] }] }, late: LATE })))
    expect(fieldsOf(content).region).toEqual({ type: 'string', personal: true, agents_may: ['show'] })
  })

  test('a column is found by its name in the database, whatever people call it', async () => {
    const before = await decided(({ note, ...fields }) => ({ ...fields, remark: { ...note, column: 'note', agents_may: 'never', also: ['comment'] } }))
    const { content } = taken(await merge(before, orders({ ...FIELDS, late: LATE })))
    expect(fieldsOf(content).note).toEqual({ type: 'string', agents_may: 'never', also: ['comment'] })
  })

  test('what only the program has said about words and values is replaced, and where it says nothing now, the words of people stay', async () => {
    const words = [{ word: 'up', values: ['north'] }]
    const before = await decided((fields) => ({ ...fields, region: { ...fields.region, also: ['area'], value_words: words } }))
    const silent = taken(await merge(before, orders({ ...FIELDS, late: LATE })))
    expect(fieldsOf(silent.content).region).toEqual({ ...FIELDS.region, also: ['area'], value_words: words })
    const other = taken(await merge(before, orders({ ...FIELDS, region: { ...FIELDS.region, also: ['part'] } }, { also: ['orders placed'] })))
    expect([fieldsOf(other.content).region!.also, asked(other.content).also]).toEqual([['part'], ['orders placed']])
  })

  test('an approved table stays approved and in use, and the proposal keeps the same', async () => {
    const mine = await approved(only(await decided()))
    const next = await merge({ entries: [mine], removed: [] }, orders({ ...FIELDS, late: LATE }))
    expect(only(next)).toMatchObject({ state: 'approved', content: mine.content })
    expect(asked(taken(next).content).rows).toEqual(ROWS)
    expect(taken(next).inUse?.content).toEqual(mine.content)
  })

  test('an entry that nobody asks is left as the program found it', () => {
    const { content } = orders(FIELDS, null) as { content: EntryContent }
    const known = { id: 'order', title: 'Orders', fields: { id: { type: 'integer', agents_may: 'never' } } }
    expect(withKnown(content, known)).toBe(content)
    // and nothing breaks on a file in which somebody typed something else
    for (const odd of [{ fields: 5 }, { questions: 'yes' }, { fields: { id: 'integer' }, questions: { rows: 'all' } }]) expect(() => withKnown({ ...content, ...odd }, { ...known, questions: {}, ...odd })).not.toThrow()
  })
})

describe('by which clock a day begins', () => {
  const clock = (map: BusinessMap) => asked(only(map).content).time_zone
  test('is said once for all tables that hold a time, and the draft asks nobody again', async () => {
    const said = only(await merge(EMPTY_MAP, orders(), { time_zone: 'Europe/Berlin' }))
    expect([asked(said.content), said.open!.map(({ code }) => code)]).toEqual([{ connection: 'warehouse', rows: [], time_zone: 'Europe/Berlin' }, ['agents_may', 'rows_of_roles']])
    const { ordered_at: _, ...days } = FIELDS
    const without = only(await merge(EMPTY_MAP, orders({ ...days, day: { type: 'string', format: 'date' } }), { time_zone: 'Europe/Berlin' }))
    expect(asked(without.content)).toEqual({ connection: 'warehouse', rows: [] })
    expect(only(await merge(EMPTY_MAP, orders(FIELDS, null), { time_zone: 'Europe/Berlin' })).content.questions).toBeUndefined()
  })

  test('reaches a draft that nobody has touched the second time too, and a table that has a clock keeps it', async () => {
    const map = await merge(EMPTY_MAP, orders())
    expect([lacksClock(only(map).content), clock(map)]).toEqual([true, undefined])
    const berlin = await merge(map, orders(), { time_zone: 'Europe/Berlin' })
    expect([lacksClock(only(berlin).content), clock(berlin)]).toEqual([false, 'Europe/Berlin'])
    // a colleague in another town takes over the next table, and this one is among the drafts
    expect(await merge(berlin, orders(), { time_zone: 'America/New_York' })).toEqual(berlin)
    expect(clock(await merge(berlin, orders({ ...FIELDS, late: LATE }), { time_zone: 'America/New_York' }))).toBe('Europe/Berlin')
    expect(clock(await merge(berlin, orders({ ...FIELDS, late: LATE })))).toBe('Europe/Berlin')
  })

  test('is nothing that a program changes in an entry of a person', async () => {
    const map = await merge(EMPTY_MAP, orders())
    const mine = { entries: [done(changeContent(only(map), { ...only(map).content, title: 'Sales orders' }, TOM, AT))], removed: [] }
    expect(await merge(mine, orders(), { time_zone: 'Europe/Berlin' })).toEqual(mine)
  })
})
