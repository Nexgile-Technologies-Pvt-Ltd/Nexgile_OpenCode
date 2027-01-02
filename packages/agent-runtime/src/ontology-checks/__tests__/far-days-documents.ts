/** The questions of `far-days-tests.ts`, put to a real MongoDB: a day stands there as a text in one document and as a time in the next, and a time can lie after the year 9999. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ColumnDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import type { Document, MongoClient } from 'mongodb'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { FIGURES_TODAY } from '../../testing/figures.ts'
import { askableFar, askedOf, COLUMNS, type FarColumn, KEPT, shownIn, wrongAmong, type Zones } from './far-days-tests.ts'

const [FIRST, LAST] = ['0001-01-01', '9999-12-31']
const BEYOND: Readonly<Record<number, { kept: string; counts: string }>> = { 13: { kept: '+012000-06-01T10:00:00Z', counts: `${LAST} 23:59` }, 14: { kept: '-000043-03-15T10:00:00Z', counts: `${FIRST} 00:00` } }
const ZONES: readonly Zones[] = [{ from: 'UTC', to: 'UTC' }, { from: 'UTC', to: 'Europe/Berlin' }, { from: 'UTC', to: 'America/New_York' }, { from: 'Europe/Berlin', to: 'Europe/Berlin' }]
const NUMBERS = [...Object.keys(KEPT), ...Object.keys(BEYOND)].map(Number)

/** A time that this clock shows, as a moment. */
const momentOf = (kept: string, zone: string): Date => new Date(Date.parse(`${kept.replace(' ', 'T')}Z`) - (zone === 'UTC' ? 0 : kept.startsWith('2026-07') ? 120 : 60) * 60_000)

/** What stands in a document. `day`: as a text in every second one, and else as the midnight of the database. */
function keptIn(no: number, column: FarColumn, { from }: Zones): unknown {
  if (BEYOND[no]) return new Date(BEYOND[no].kept)
  const kept = KEPT[no] ?? null
  if (kept === null) return null
  if (column === 'exact') return momentOf(kept, 'UTC')
  if (column === 'at') return kept.replace(' ', 'T')
  return no % 2 === 0 || no === 7 ? kept.slice(0, 10) : momentOf(`${kept.slice(0, 10)} 00:00:00`, from)
}
/** What somebody reads there. A time on the last day is shown by the clock of UTC, which is the one that the database has for every time. */
function readIn(no: number, column: FarColumn, zones: Zones): string | null {
  if (BEYOND[no]) return column === 'day' ? BEYOND[no].counts.slice(0, 10) : BEYOND[no].counts
  const kept = KEPT[no] ?? null
  if (column !== 'at' || kept === null || !(kept.startsWith(LAST) || kept.startsWith(FIRST))) return shownIn(kept, column, zones)
  const inUtc = momentOf(kept, zones.from).toISOString().slice(0, 16).replace('T', ' ')
  return inUtc.startsWith(LAST) ? inUtc : kept.slice(0, 16)
}

export function farDaysOfDocumentsTests(server: string, start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const { askable, check } = askableFar('far_days', (field) => (field === 'row_no' ? '_id' : field))
  const columns = ['_id', ...COLUMNS].map((name): ColumnDescription => ({ name, kind: 'text', type: 'string', nullable: true }))
  const table = { schema: 'asked', name: 'far_days', kind: 'table' as const, columns, primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: NUMBERS.length, isExact: true }, indexes: [['_id'], ...COLUMNS.map((name) => [name])] }

  describe(`days that are none in documents of ${server}`, () => {
    let running: Awaited<ReturnType<typeof start>>
    const far = () => running.client.db('asked').collection<Document>('far_days')
    beforeAll(async () => { running = await start() }, 120_000)
    afterAll(() => running?.stop())

    const ask = async (query: string, clocks: Zones): Promise<string[]> => {
      const question = check(query)
      const written = writePipeline(question, new Map(question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table: table as never, clocks, seen: null }])), { today: FIGURES_TODAY })
      const found = await far().aggregate(pipelineFrom(written.stages), { ...AS_KEPT, collation: { locale: 'simple' } }).toArray()
      return found.flatMap((line) => { const cells = docFrom(line), read = written.read(written.names.map((name) => cellOf(cells.get(name)).text)); return read ? [read.map((value) => value ?? '').join('|')] : [] })
    }
    for (const zones of ZONES) {
      test(`each question gives what somebody counts by hand, with the clock of ${zones.from} in the database and that of ${zones.to} in the company`, async () => {
        await far().drop().catch(() => false)
        await far().insertMany(NUMBERS.map((no) => ({ _id: no, ...Object.fromEntries(COLUMNS.map((column) => [column, keptIn(no, column, zones)])) }) as unknown as Document))
        for (const column of COLUMNS) await far().createIndex({ [column]: 1 })
        for (const column of COLUMNS) {
          const rows = new Map(NUMBERS.map((no) => [no, readIn(no, column, zones)]))
          expect({ column, wrong: await wrongAmong(askedOf(column, rows), (query) => ask(query, zones)) }).toEqual({ column, wrong: [] })
        }
      }, 120_000)
    }
  })
}
