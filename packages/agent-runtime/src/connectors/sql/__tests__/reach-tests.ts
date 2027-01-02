/**
 * Up to when a table goes, through the connector as the gateway asks it: a table that a job fills at night and that was not filled for two nights, one that is up to date, one with days for which somebody plans, and one that
 * nobody has used for over a year. What is missing and how it is said is tested in `questions/__tests__/reach.test.ts` of agent-ontology.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { columnIn } from '../../../testing/figures.ts'
import { MIA, type AskedShop } from './asked-read-tests.ts'
import { callOf } from './world.ts'

const HOUR = 3_600_000
const TABLES = ['nightly', 'fresh', 'planned', 'ended'] as const
const COLUMNS = ['id', 'branch', 'made_at', 'made_on'] as const
const TIME: Partial<Record<SqlEngine, string>> = { mysql: 'datetime', mariadb: 'datetime', sqlserver: 'datetime2', snowflake: 'timestamp_ntz' }
/** Japan has no summer time, and its day begins at 15:00 of UTC. */
const ZONE = 'Asia/Tokyo'
const inZone = (at: number): string => new Date(at + 9 * HOUR).toISOString().slice(0, 16).replace('T', ' ')

const field = (more: Record<string, unknown>) => ({ agents_may: ['show', 'group'], ...more })
const FIELDS: Record<(typeof COLUMNS)[number], Record<string, unknown>> = { id: field({ type: 'integer' }), branch: field({ type: 'string' }), made_at: field({ type: 'string', format: 'date-time' }), made_on: field({ type: 'string', format: 'date' }) }

type Table = (typeof TABLES)[number]
interface Row { id: number; branch: string; made_at: Date; made_on: string }
export interface ReachShop extends Pick<AskedShop, 'connector' | 'connections' | 'close'> {
  /** Makes the table, and lets the account of the connection read it. */
  fill(table: Table, rows: Row[]): Promise<void>
}

export function reachTests(system: SqlEngine, openShop: () => Promise<AskedShop>): void {
  const nameOf = (name: string): string => columnIn(system, name)
  reachTestsOn(system, { placeOf: (table) => `shop.${nameOf(table)}`, nameOf }, async () => {
    const shop = await openShop()
    const isTyped = system === 'oracle' || system === 'bigquery'
    const typed = (type: string, text: string): string => (isTyped ? `${type} '${text}'` : `'${text}'`)
    const types = { id: 'int', branch: system === 'bigquery' ? 'string' : 'varchar(10)', made_at: TIME[system] ?? 'timestamp', made_on: 'date' }
    return { ...shop, close: () => shop.close(), fill: async (table, rows) => {
      const place = shop.t(`shop.${nameOf(table)}`)
      await shop.run(`create table ${place} (${COLUMNS.map((name) => `${shop.q(nameOf(name))} ${types[name]}`).join(', ')})`)
      const lines = rows.map(({ id, branch, made_at: at, made_on: on }) => `(${id}, '${branch}', ${typed('timestamp', at.toISOString().slice(0, 19).replace('T', ' '))}, ${typed('date', on)})`)
      for (const some of system === 'oracle' ? lines : [lines.join(', ')]) await shop.run(`insert into ${place} values ${some}`)
      await shop.grant(`shop.${nameOf(table)}`)
    } }
  })
}

export function reachTestsOn(system: string, { placeOf, nameOf }: { placeOf(table: Table): string; nameOf(column: string): string }, openShop: () => Promise<ReachShop>): void {
  const now = Math.floor(Date.now() / 60_000) * 60_000
  const today = inZone(now).slice(0, 10)
  const back = (days: number): string => new Date(Date.parse(today) - days * 24 * HOUR).toISOString().slice(0, 10)
  /** Hours before now. Of `nightly`, the south has rows that the north does not know. */
  const ROWS: Record<Table, Array<{ hours: number; branch: string }>> = {
    nightly: [...Array.from({ length: 130 }, (_, at) => ({ hours: 60 + at, branch: 'north' })), { hours: 50, branch: 'south' }, { hours: 55, branch: 'south' }],
    fresh: Array.from({ length: 120 }, (_, at) => ({ hours: at / 2, branch: 'north' })),
    planned: [...Array.from({ length: 20 }, (_, at) => ({ hours: 100 + at * 24, branch: 'north' })), ...Array.from({ length: 20 }, (_, at) => ({ hours: -48 - at * 24, branch: 'north' }))],
    ended: Array.from({ length: 5 }, (_, at) => ({ hours: 24 * (400 + at), branch: 'north' })),
  }
  const objects = Object.fromEntries(TABLES.map((table) => [table, {
    id: table, title: table, key: ['id'], table: placeOf(table), fields: Object.fromEntries(COLUMNS.map((name) => [name, { ...FIELDS[name], column: nameOf(name) }])),
    questions: { connection: 'warehouse', time_zone: ZONE, rows: [{ who: 'role:all', all: true }, { who: 'role:north', where: 'branch == "north"' }] },
  }]))
  const asks = { map: { objects, links: {}, numbers: {}, examples: {} }, ids: [...TABLES], limit: 100, given: null, others: {}, entries: [] } as unknown as Asks

  describe(`up to when a table of ${system} goes`, () => {
    let shop: ReachShop
    beforeAll(async () => {
      shop = await openShop()
      // the connection of a made-up shop may have another name
      shop.connections.warehouse ??= Object.values(shop.connections)[0]!
      for (const table of TABLES) await shop.fill(table, ROWS[table].map(({ hours, branch }, at) => ({ id: at + 1, branch, made_at: new Date(now - hours * HOUR), made_on: inZone(now - hours * HOUR).slice(0, 10) })))
    }, 240_000)
    afterAll(async () => { await shop?.close() }, 60_000)

    const ask = async (query: string, role = 'all'): Promise<{ lines: unknown; notes: string[] }> => {
      const made = askedOperation(asks, askableFor(asks, new Set(), [role], today), { true: query, shown: query }, { ...MIA, roles: [role] }, () => today)
      if (!made.ok) throw new Error(made.message)
      const outcome = await shop.connector.read({ ...callOf(made.operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null }), connection: 'warehouse' })
      if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
      // no connection of these tests says by which clock its times are written. That is said too, and has a test of its own
      return { lines: (outcome.output as { rows: unknown }).rows, notes: outcome.notes.filter((note) => note.includes('"made_') && !note.startsWith('Times without a zone')) }
    }

    test('a table that was not filled for two nights says it, with the hour of its newest row by the clock of the company', async () => {
      const { lines, notes } = await ask(`select count(*) as n from nightly where made_at >= '${today}'`)
      expect(JSON.stringify(lines)).toContain('0')
      expect(notes).toEqual([expect.stringMatching(new RegExp(`^The newest "made_at" of the rows of "nightly" is ${inZone(now - 50 * HOUR)}, so there is none of ${today}, which was asked for\\. `))])
      expect((await ask(`select count(*) as n from nightly where made_on = '${today}'`)).notes).toEqual([expect.stringMatching(new RegExp(`^The newest "made_on" of the rows of "nightly" is ${inZone(now - 50 * HOUR).slice(0, 10)}, so there is none of ${today}`))])
      expect((await ask(`select count(*) as n from nightly where made_at >= '${back(8)}'`)).notes).toEqual([expect.stringContaining('so the 2 days after it are not in this answer.')])
    }, 60_000)
    test('somebody who sees some of the rows reads of those alone', async () => {
      const { notes } = await ask(`select count(*) as n from nightly where made_at >= '${today}'`, 'north')
      expect(notes).toEqual([expect.stringMatching(new RegExp(`^The newest "made_at" of the rows of "nightly" that this person may see is ${inZone(now - 60 * HOUR)}, `))])
    }, 60_000)
    test('a table that goes far enough says nothing, and neither does one with days for which somebody plans', async () => {
      for (const query of [
        `select count(*) as n from fresh where made_at >= '${back(1)}'`, `select count(*) as n from fresh where made_on >= '${back(1)}'`, `select count(*) as n from nightly where made_at < '${back(4)}' and made_at >= '${back(6)}'`, 'select count(*) as n from nightly',
        `select count(*) as n from planned where made_at >= '${back(1)}' and made_at <= '${today}'`, `select count(*) as n from planned where made_on between '${back(2)}' and '${today}'`,
      ]) expect([query, (await ask(query)).notes]).toEqual([query, []])
    }, 60_000)
    test('a table without a row in a year says that', async () => {
      expect((await ask(`select count(*) as n from ended where made_at >= '${back(30)}'`)).notes).toEqual([expect.stringMatching(new RegExp(`^No row of "ended" has a "made_at" in the last 12 months, so there is none of ${back(30)} to ${today}, which was asked for\\.`))])
    }, 60_000)
  })
}
