/** ONE-3 (#2443): a list is read in portions, and what is new in it is found, in every kind of database that a chat can ask: the made-up warehouses here, a real SQL Server in sqlserver.container.ts. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { RowsForMatch } from '@nexgile/data-across/match'
import type { DataConnection, DataSystem } from '@nexgile/platform-client'
import { type DataWorld, dataWorld } from '../../../data-connections/__tests__/data-world.ts'
import { type AnyShop, bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { countChanged, type ListOf, openList, type Reader, readList, stateOf } from '../lists.ts'

const never = new AbortController().signal
/** Names that SQL knows itself, with a space, in capitals, and a text that holds SQL. */
const PEOPLE = ["O'Brien & Söhne", "'; DROP TABLE clients; --", 'Ελένη /* x */', '', null, 'a\\b', '"quoted"', '顧客'] as const

export function listTests(title: DataSystem, times: Record<string, string>, open: () => Promise<{ shop: AnyShop; close(): Promise<void> }>): void {
  describe(`lists of ${title}`, () => {
    const up = (name: string) => (title === 'snowflake' ? name.toUpperCase() : name)
    let x: DataWorld
    let shop: AnyShop
    let sales: DataConnection
    let end: () => Promise<void>
    const table = (at: number) => up(`sales.list_${at}`)
    const add = (at: number, no: number, name: string | null, changed: string) =>
      shop.run(`insert into ${shop.t(table(at))} (${['Order', 'no', 'name', 'changed'].map((one) => shop.q(up(one))).join(', ')}) values (${no % 2}, ${no}, ${name === null ? 'null' : textOf(name)}, ${changed === '' ? 'null' : `cast('${changed}' as ${Object.values(times)[at]})`})`)
    const textOf = (value: string) => (title === 'sqlserver' ? `N'${value.replaceAll("'", "''")}'` : title === 'redshift' || title === 'snowflake' ? `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'` : `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`)

    beforeAll(async () => {
      const [world, { shop: opened, close }] = await Promise.all([dataWorld(), open()])
      ;[x, shop] = [world, opened]
      end = async () => { await x.close(); await shop.close(); await close() }
      await shop.makeSchema(up('sales'))
      for (const [at, type] of Object.values(times).entries()) {
        await shop.run(`create table ${shop.t(table(at))} (${shop.q(up('Order'))} ${shop.types.int}, ${shop.q(up('no'))} ${shop.types.int}, ${shop.q(up('name'))} ${shop.types.text}, ${shop.q(up('changed'))} ${type})`)
        for (const [no, name] of PEOPLE.entries()) await add(at, no, name, no === 3 ? '' : `2026-12-0${1 + (no % 7)}`)
        await shop.grant(table(at))
      }
      const body = bodyOf(shop.connections.warehouse!, `${title} lists`)
      const made = await x.connected(body, { seen: { schemas: [up('sales')], tables: [] } })
      sales = await x.change(made.id, { limits: { ...made.limits, rows: 3 } })
    }, 120_000)
    afterAll(() => end?.(), 60_000)

    for (const [at, [name, type]] of Object.entries(times).entries()) {
      test(`in portions of three, and what is new by a column of the type ${name}`, async () => {
        const reader: Reader = { orgId: x.A, userId: x.P.editor.userId, manages: false }
        // the map can have the names in small letters, as people write them
        const list: ListOf = { connectionId: sales.id, title: 'A list', table: table(at), key: ['no', 'order'], fields: [{ as: 'name', columns: ['name'] }], changed: 'changed' }
        const opened = await openList(x.env, reader, list)
        const read = async (since?: string) => {
          const into = new RowsForMatch()
          const keys: string[] = []
          await readList(x.env, reader, opened, into, { most: 100, onKey: (key) => keys.push(key), ...(since !== undefined && { since }) }, never)
          const rows = into.pieces.flatMap((piece) => new TextDecoder().decode(piece).trim().split('\n')).map((line) => (JSON.parse(line) as Array<string | null>).slice(0, 2))
          into.forget()
          expect(rows.map(([key]) => key as string)).toEqual(keys)
          return rows
        }
        const rows = await read()
        expect(rows).toEqual(PEOPLE.map((one, no) => [JSON.stringify([`${no}`, `${no % 2}`]), one === '' ? null : one]))

        // the last time is that of record 6, and record 7 has the one of record 0
        const before = await stateOf(x.env, reader, opened, never)
        expect(before, type).toEqual({ rows: 8, newest: { at: expect.stringContaining('2026-12-07') as unknown as string, rows: 1 } })
        const { at: then } = (before as { newest: { at: string } }).newest
        expect(await countChanged(x.env, reader, opened, then, 'later', never)).toBe(0)
        await add(at, 8, 'New one', /^(?:small)?date$|smalldatetime/i.test(type) ? '2026-12-08' : '2026-12-07 23:59:58')
        expect(await countChanged(x.env, reader, opened, then, 'later', never)).toBe(1)
        expect((await read(then)).map(([, name]) => name)).toEqual([PEOPLE[6], 'New one'])
        expect(await stateOf(x.env, reader, opened, never)).toMatchObject({ rows: 9, newest: { rows: 1 } })
      }, 60_000)
    }
  })
}
