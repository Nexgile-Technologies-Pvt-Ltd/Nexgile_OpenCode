import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP } from '../../entry/index.ts'
import { draftFromDatabase, placeDrafts, type DraftOptions, type DraftProgress } from '../index.ts'
import { dayQuestions, isCalledLikeDay } from '../written-days.ts'
import { columns, memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'

const day = (n: number): number => 20_260_101 + Math.floor((n % 300) / 28) * 100 + (n % 28)
const text = (digits: number): string => String(digits).replace(/^(....)(..)(..)$/, '$1-$2-$3')
/** An old system: each day is a number or a text. Its calendar has one row for each day, and its runs are counted in a column that is called like a day. Half of `mixed` are days. */
const TABLES = (): MadeTable[] => [
  table('dbo.RECH', { RENR: 'integer', REDAT: 'integer', posted: 'text(10)', ABGDAT: 'integer?', ARTNR: 'integer', mixed: 'integer', batch: 'text(8)?', gross: 'decimal' }, {
    primaryKey: ['RENR'],
    data: rows(200, (n) => ({ RENR: n, REDAT: n === 7 ? 20_260_231 : day(n), posted: text(day(n)), ABGDAT: n % 3 === 0 ? 0 : day(n), ARTNR: 20_009_900 + n, mixed: n % 2 === 0 ? day(n) : 500 + n, batch: n < 9 ? String(day(n)) : null, gross: 10 + n })),
  }),
  table('dbo.KALENDER', { REDAT: 'integer', is_open: 'boolean' }, { primaryKey: ['REDAT'], data: rows(300, (n) => ({ REDAT: n === 300 ? 20_260_231 : day(n), is_open: true })) }),
  table('dbo.LAUF', { ABGDAT: 'integer', note: 'text(200)' }, { primaryKey: ['ABGDAT'], data: rows(40, (n) => ({ ABGDAT: n, note: 'x' })) }),
]
async function draft(more: Partial<DraftOptions> = {}, options: Parameters<typeof memoryDatabase>[1] = {}) {
  const tables = TABLES()
  const reader = memoryDatabase(tables, options)
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), questions: true, ...more })
  const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z', { ask: 'warehouse' })
  const object = (at: string) => map.entries.find(({ kind, content }) => kind === 'object' && content.table === at)!
  return { reader, drafts, map, object, fields: (at: string) => object(at).content.fields as Record<string, Record<string, unknown>> }
}
const byColumn = (fields: Record<string, Record<string, unknown>>, column: string) => Object.entries(fields).find(([name, field]) => (field.column ?? name) === column)![1]

describe('days that a database keeps as digits', () => {
  test('are days in the draft, with how they are written, and a column with a few other values says so', async () => {
    const { fields, object, drafts } = await draft()
    const found = fields('dbo.RECH')
    for (const [column, written] of [['REDAT', 'yyyymmdd'], ['posted', 'yyyy-mm-dd'], ['ABGDAT', 'yyyymmdd']] as const) expect(byColumn(found, column)).toMatchObject({ type: 'string', format: 'date', written, nullable: true, agents_may: column === 'REDAT' ? ['show', 'group', 'join'] : ['show', 'group'] })
    // eight digits that no calendar knows, eight days in eight rows of a column that is not called like one, and an amount
    for (const column of ['ARTNR', 'mixed', 'batch', 'gross', 'RENR']) expect(byColumn(found, column)).not.toHaveProperty('written')
    const [point] = object('dbo.RECH').open!.filter(({ code }) => code === 'written_days')
    expect(point).toMatchObject({ kind: 'warning', field: 'fields', risk: 'low' })
    for (const word of ['REDAT', '20261104', 'posted', '2026-11-04']) expect(point!.text).toContain(word)
    // whoever reads a table needs its type
    expect(drafts.tables.find(({ name }) => name === 'RECH')!.columns.find(({ name }) => name === 'REDAT')!.kind).toBe('integer')
  })

  test('are asked for with numbers alone: no value stands in the draft, its progress or what a model reads', async () => {
    let saved = ''
    const { map } = await draft({ exampleValues: true, save: (progress) => { saved += JSON.stringify(progress) } })
    expect(JSON.stringify(map) + saved).not.toMatch(/2026(?!1104)\d{4}|2026-(?!11-04|12-25)\d\d-\d\d/)
  })

  test('lead to the table that has a row for each day, and to no number', async () => {
    const { map, reader } = await draft()
    expect(map.entries.filter(({ kind }) => kind === 'link').map(({ content }) => [content.from, content.to])).toEqual([[expect.objectContaining({ fields: ['REDAT'] }), expect.objectContaining({ object: 'kalender', fields: ['REDAT'] })]])
    expect(reader.asked.filter(({ method, about }) => method === 'matches' && /ABGDAT/.test(about))).toEqual([])
  })

  test('stay digits when the database has no answer in time, and when the reader cannot ask', async () => {
    const { fields, object } = await draft({}, { noDays: true })
    expect(byColumn(fields('dbo.RECH'), 'REDAT')).toMatchObject({ type: 'integer' })
    expect((object('dbo.RECH').open ?? []).some(({ code }) => code === 'written_days')).toBe(false)
  })

  test('are not counted again when a draft goes on', async () => {
    let saved: DraftProgress | undefined
    const first = await draft({ save: (progress) => { saved = structuredClone(progress) } })
    const second = await draft({ progress: saved! })
    expect([first, second].map(({ reader }) => reader.asked.filter(({ method }) => method === 'writtenDays').length)).toEqual([3, 0])
    expect(second.fields('dbo.RECH')).toEqual(first.fields('dbo.RECH'))
  })
})

describe('which columns are asked', () => {
  const asked = (short: Record<string, string>, engine: Parameters<typeof dayQuestions>[0] = 'postgresql', more: Partial<MadeTable> = {}) =>
    dayQuestions(engine, { ...table('a.b', {}), columns: columns(short), ...more }).map(({ column, written }) => `${column.name} ${written}`)
  test('whole numbers, short texts, and the rest only when it is called like a day', () => {
    expect(asked({ id: 'integer', amount: 'decimal', due_date: 'decimal', code: 'text(4)', kind: 'text(8)', sent: 'text(10)', note: 'text(200)', paid_on: 'text(200)', payload: 'text', valid_from: 'text', is_open: 'boolean', day: 'date' }, 'postgresql', { primaryKey: ['id'] }))
      .toEqual(['due_date yyyymmdd', 'paid_on yyyymmdd', 'paid_on yyyy-mm-dd', 'valid_from yyyymmdd', 'valid_from yyyy-mm-dd', 'kind yyyymmdd', 'sent yyyymmdd', 'sent yyyy-mm-dd'])
    expect(asked({ TAG: 'integer', open: 'boolean' }, 'sqlserver', { primaryKey: ['TAG'] })).toEqual(['TAG yyyymmdd'])
    expect(asked(Object.fromEntries(Array.from({ length: 90 }, (_, n) => [n === 89 ? 'due_on' : `n${n}`, 'integer'])))).toHaveLength(60)
    expect(asked(Object.fromEntries(Array.from({ length: 90 }, (_, n) => [n === 89 ? 'due_on' : `n${n}`, 'integer'])))[0]).toBe('due_on yyyymmdd')
  })
  test('by names as such systems write them, in several languages', () => {
    for (const name of ['REDAT', 'ABGDAT', 'BEGDA', 'ENDDA', 'valid_from', 'dueDate', 'gueltig_bis', 'fecha_factura', 'paid_on', 'Datum']) expect([name, isCalledLikeDay(name)]).toEqual([name, true])
    for (const name of ['amount', 'ARTNR', 'status', 'data', 'update_count', 'candidate_no', 'STATUS', 'monday_rate']) expect([name, isCalledLikeDay(name)]).toEqual([name, false])
  })
})
