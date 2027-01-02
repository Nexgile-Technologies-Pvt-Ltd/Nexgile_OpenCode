/**
 * What the programs find in one source (DRF-1): which tables they look at, which they leave out and why, two tables that hold the same things, and what of it is written as drafts when the map
 * has some of it already.
 */
import { describe, expect, test } from 'bun:test'
import { memoryDatabase, type MadeTable, table } from '../../from-sql/__tests__/memory-database.ts'
import { all, inErp, table as rowsOf } from '../../across/__tests__/tables.ts'
import { memorySource, type Row } from '../../across/__tests__/worlds.ts'
import { type BusinessMap, EMPTY_MAP, originOf } from '../../entry/index.ts'
import type { DraftProgress } from '../../from-sql/draft.ts'
import { doublesIn, type DraftSource, findsInside, type InsideOptions, lookInside, without } from '../index.ts'

const TODAY = '2026-12-15'
const AT = '2026-12-15T09:00:00.000Z'

/** The ERP of a lamp maker: customers of today and a list that somebody made once, orders, and what belongs in no map. */
const customers = inErp(all.slice(0, 400)).map((row, at): Row => ({ ...row, LAST_CHANGED: `2026-12-${String(1 + (at % 14)).padStart(2, '0')}` }))
const list = inErp(all.slice(0, 260), 'CUST_NO').map((row): Row => ({ ...row, LAST_CHANGED: '2023-03-31' }))
const orders = Array.from({ length: 900 }, (_, at): Row => ({ VBELN: String(at + 1).padStart(10, '0'), KUNNR: customers[(at * 7) % 400]!.KUNNR!, NETWR: `${(at % 50) + 1}.50`, ERDAT: '2026-11-03' }))
const TYPES: Record<string, Record<string, string>> = {
  KNA1: { KUNNR: 'text(10)', NAME1: 'text(80)', ORT01: 'text(40)', ERDAT: 'date?', LAST_CHANGED: 'date?' },
  CUST_ALL: { CUST_NO: 'text(10)', NAME1: 'text(80)', ORT01: 'text(40)', ERDAT: 'date?', LAST_CHANGED: 'date?' },
  VBAK: { VBELN: 'text(10)', KUNNR: 'text(10)', NETWR: 'decimal', ERDAT: 'date' },
  UMSATZ_MONAT: { MONAT: 'text(6)', VKORG: 'text(4)', UMSATZ: 'decimal' },
  ZVKORG_BERECHTIGUNG: { BNAME: 'text(12)', VKORG: 'text(4)' },
  ETL_RUNS: { RUN_ID: 'integer', NOTE: 'text(80)' },
}
const made = (name: string, data: Row[], more: Partial<MadeTable> = {}): MadeTable => table(`dbo.${name}`, TYPES[name]!, { data, primaryKey: [Object.keys(TYPES[name]!)[0]!], ...more })
const erp = (but: Partial<Record<string, Partial<MadeTable>>> = {}): MadeTable[] => [
  made('KNA1', customers), made('CUST_ALL', list), made('VBAK', orders), made('UMSATZ_MONAT', [{ MONAT: '202611', VKORG: '1000', UMSATZ: '10' }]),
  made('ZVKORG_BERECHTIGUNG', [{ BNAME: 'MEIER', VKORG: '1000' }]), made('ETL_RUNS', [{ RUN_ID: '1', NOTE: 'ok' }]),
].map((one) => ({ ...one, ...but[one.name] }))

/** The same rows for the questions of ONE-1 and for those of a draft. */
function sourceOf(tables: MadeTable[], name = 'ERP'): DraftSource & { asked: { method: string; about: string }[] } {
  const reader = memoryDatabase(tables)
  const described = tables.map(({ data, ...one }) => ({ table: one, rows: data as Row[] }))
  return { ...memorySource(name, described), connection: name.toLowerCase(), reader, asked: reader.asked }
}
const look = (source: DraftSource, options: Partial<InsideOptions> = {}) => lookInside(source, { today: TODAY, ...options })
const mapOf = (finds: ReturnType<typeof findsInside>): BusinessMap => ({
  ...EMPTY_MAP, entries: [...finds.objects, ...finds.links].map(({ find }) => ({ kind: find.kind, state: 'draft', content: find.content, writtenBy: { kind: 'program' } })) as unknown as BusinessMap['entries'],
})

describe('what the programs find in one source', () => {
  test('its tables with a link that holds, what belongs in no map with the reason, and two tables of customers', async () => {
    const source = sourceOf(erp())
    const inside = await look(source)
    expect(inside.leftOut).toEqual([{ table: 'dbo.ETL_RUNS', why: 'by_itself' }, { table: 'dbo.UMSATZ_MONAT', why: 'ready_made' }, { table: 'dbo.ZVKORG_BERECHTIGUNG', why: 'rights' }])
    expect(inside.drafts.tables.map(({ name }) => name).sort()).toEqual(['CUST_ALL', 'KNA1', 'VBAK'])
    expect(inside.drafts.links.map(({ from, to }) => `${from.name}.${from.columns} → ${to.name}.${to.columns}`)).toEqual(['VBAK.KUNNR → KNA1.KUNNR'])
    expect(inside.doubles.map(({ first, other }) => [first.name, other.name])).toEqual([['KNA1', 'CUST_ALL']])
    expect(inside.doubles[0]!.leads).not.toEqual([])
    // nobody asked about the values of a table that was left out
    for (const { about, method } of source.asked) if (method !== 'list' && method !== 'find') expect(about).not.toMatch(/UMSATZ_MONAT|BERECHTIGUNG|ETL_RUNS/)
  })
  test('the repairs of a workshop are called "jobs", and so is the queue of its program: the first ones come in with their links, and the second one stays out', async () => {
    const machines = Array.from({ length: 60 }, (_, at): Row => ({ machine_no: `M-${1000 + at}`, model: `Lift ${at % 7}` }))
    const source = sourceOf([
      table('service.machines', { machine_no: 'text(10)', model: 'text(40)' }, { data: machines, primaryKey: ['machine_no'] }),
      table('service.jobs', { job_no: 'integer', machine_no: 'text(10)', done_on: 'date', cost: 'decimal' }, { data: Array.from({ length: 300 }, (_, at): Row => ({ job_no: String(at + 1), machine_no: machines[(at * 7) % 60]!.machine_no!, done_on: '2026-11-03', cost: `${at}.50` })), primaryKey: ['job_no'] }),
      table('app.jobs', { id: 'integer', queue: 'text(40)', payload: 'text', attempts: 'integer' }, { data: Array.from({ length: 300 }, (_, at): Row => ({ id: String(at + 1), queue: 'mail', payload: '{}', attempts: '0' })), primaryKey: ['id'] }),
    ], 'WORKSHOP')
    const inside = await look(source)
    expect(inside.leftOut).toEqual([{ table: 'app.jobs', why: 'by_itself' }])
    expect(inside.drafts.links.map(({ from, to }) => `${from.schema}.${from.name}.${from.columns} → ${to.name}.${to.columns}`)).toEqual(['service.jobs.machine_no → machines.machine_no'])
    const { objects } = findsInside(inside.drafts, { connection: 'workshop', map: EMPTY_MAP, at: AT })
    expect(objects.map(({ find }) => (find.content as { table?: string }).table).sort()).toEqual(['service.jobs', 'service.machines'])
  })
  test('"our five largest customers": a text that agents may show gives a line for each value too, an amount and what is closed do not', async () => {
    const source = sourceOf([...erp(), table('dbo.PLANTS', { PLANT: 'text(10)', TITLE: 'text(80)', EMAIL: 'text(120)', REMARKS: 'text(900)', AREA: 'decimal' }, { data: [], primaryKey: ['PLANT'] })])
    const { drafts } = await look(source, { also: new Set(['dbo.PLANTS']) })
    const finds = findsInside(drafts, { connection: 'erp', map: EMPTY_MAP, at: AT })
    const may = (place: string) => Object.fromEntries(Object.entries(finds.objects.find(({ table: one }) => one === place)!.find.content.fields as Record<string, { column?: string; agents_may?: unknown }>).map(([name, field]) => [field.column ?? name, field.agents_may]))
    expect(may('dbo.KNA1')).toMatchObject({ KUNNR: ['show', 'group', 'join'], NAME1: 'never' })
    expect(may('dbo.VBAK')).toMatchObject({ NETWR: ['show', 'add_up'], ERDAT: ['show', 'group'] })
    const { REMARKS, ...plants } = may('dbo.PLANTS')
    expect(REMARKS).toBeUndefined()
    expect(plants).toEqual({ PLANT: ['show', 'group', 'join'], TITLE: ['show', 'group'], EMAIL: 'never', AREA: ['show', 'add_up'] })
  })
  test('more tables than it may look at: those to which others lead first, and the rest is said', async () => {
    const source = sourceOf(erp({ VBAK: { foreignKeys: [{ name: 'fk', columns: ['KUNNR'], to: { schema: 'dbo', name: 'KNA1' }, toColumns: ['KUNNR'] }] } }))
    const inside = await look(source, { most: 1 })
    expect(inside.drafts.tables.map(({ name }) => name)).toEqual(['KNA1'])
    expect(inside.later.sort()).toEqual(['dbo.CUST_ALL', 'dbo.VBAK'])
    // what the map has already does not count, and is there as the other end of a link
    const next = await look(source, { most: 1, known: new Set(['dbo.KNA1']) })
    expect(next.drafts.tables.map(({ name }) => name).sort()).toEqual(['KNA1', 'VBAK'])
    expect(next.drafts.links).toHaveLength(1)
  })
  test('it goes on where it broke off, and asks nothing twice', async () => {
    const kept: string[] = []
    const first = sourceOf(erp())
    const whole = await look(first, { save: (progress) => { kept.push(JSON.stringify(progress)) } })
    expect(kept.length).toBeGreaterThan(1)
    for (const at of [0, kept.length - 1]) {
      const again = sourceOf(erp())
      const inside = await look(again, { progress: JSON.parse(kept[at]!) as DraftProgress })
      expect(inside).toEqual(whole)
      expect(again.asked.length).toBeLessThan(first.asked.length)
    }
    // what is kept holds no row of the source
    for (const name of [customers[0]!.NAME1!, customers[5]!.NAME1!, customers[3]!.KUNNR!]) expect(kept.join()).not.toContain(name)
  })
  test('two tables that the map has both are no question any more', async () => {
    const inside = await look(sourceOf(erp()), { known: new Set(['dbo.KNA1', 'dbo.CUST_ALL']) })
    expect(inside.doubles).toEqual([])
  })
  test('a stop ends it before the next question', async () => {
    const stop = new AbortController()
    const source = sourceOf(erp())
    const work = look(source, { signal: stop.signal, save: () => stop.abort() })
    await expect(work).rejects.toThrow()
    const asked = source.asked.length
    await Bun.sleep(5)
    expect(source.asked.length).toBe(asked)
  })
  test('without a table that does not count nothing leads from it, and a column that led to it is known to lead somewhere', async () => {
    const source = sourceOf(erp())
    const inside = await look(source)
    const rest = without(source, inside, new Set(['dbo.KNA1']))
    expect(rest.tables.map(({ name }) => name).sort()).toEqual(['CUST_ALL', 'VBAK'])
    expect(rest.links!.map(({ from, to }) => [from.name, to.name])).toEqual([['VBAK', 'KNA1']])
    expect(without(source, inside, new Set(['dbo.VBAK'])).links).toEqual([])
  })
})

describe('two tables of the same things', () => {
  const sap = (rows: Row[], name: string, key = 'KUNNR') => rowsOf(name, inErp(rows as never, key), { types: { [key]: { kind: 'text' } } })
  test('a contact that leads to its customer is no second customer, and a copy that says so itself is no question', async () => {
    const [one, other] = [sap(all.slice(0, 300) as never, 'customers'), sap(all.slice(0, 200) as never, 'clients', 'client_no')]
    const source = memorySource('CRM', [one, other])
    expect((await doublesIn(source, { today: TODAY })).map(({ first, other: second }) => [first.name, second.name])).toEqual([['customers', 'clients']])
    const linked = memorySource('CRM', [one, { ...other, table: { ...other.table, foreignKeys: [{ name: 'fk', columns: ['client_no'], to: { schema: 'public', name: 'customers' }, toColumns: ['KUNNR'] }] } }])
    expect(await doublesIn(linked, { today: TODAY })).toEqual([])
    expect(await doublesIn(memorySource('CRM', [one, { ...other, table: { ...other.table, name: 'clients_old' } }]), { today: TODAY })).toEqual([])
  })
  test('other customers with other numbers are not the same things', async () => {
    const source = memorySource('CRM', [sap(all.slice(0, 250) as never, 'customers'), sap(all.slice(300, 550).map((row) => ({ ...row, number: row.number + 50_000 })) as never, 'clients', 'client_no')])
    expect(await doublesIn(source, { today: TODAY })).toEqual([])
  })
})

describe('what of it is written as drafts', () => {
  const options = { connection: 'erp', at: AT }
  test('each table with the address at which it is asked, and each link that holds', async () => {
    const inside = await look(sourceOf(erp()))
    const finds = findsInside(inside.drafts, { ...options, map: EMPTY_MAP, only: new Set(['dbo.KNA1', 'dbo.VBAK']) })
    expect(finds.objects.map(({ table: place }) => place).sort()).toEqual(['dbo.KNA1', 'dbo.VBAK'])
    for (const { find } of finds.objects) expect(find.content).toMatchObject({ source: { kind: 'database', ref: 'erp' }, questions: { connection: 'erp' } })
    // who sees which rows is said at the source, so nobody is asked for it here
    expect(finds.objects.flatMap(({ find }) => find.open ?? []).filter(({ code }) => code === 'rows_of_roles')).toEqual([])
    expect(finds.links).toHaveLength(1)
    const ids = new Map(finds.objects.map(({ table: place, find }) => [place, find.content.id]))
    expect(finds.links[0]!.find.content).toMatchObject({ from: { object: ids.get('dbo.VBAK') }, to: { object: ids.get('dbo.KNA1') } })
    expect(finds.withoutEnd).toEqual([])
    // no value of the source in any of it
    expect(JSON.stringify(finds)).not.toContain(customers[0]!.NAME1!)
  })
  test('a second look writes nothing twice: not what the map has, and not what a person took out of it', async () => {
    const inside = await look(sourceOf(erp()))
    const before = findsInside(inside.drafts, { ...options, map: EMPTY_MAP })
    const map = mapOf(before)
    expect(findsInside(inside.drafts, { ...options, map })).toMatchObject({ objects: [], links: [] })
    const taken = map.entries.filter(({ content }) => content.table === 'dbo.CUST_ALL' || (content.source as { place?: string } | undefined)?.place === 'dbo.CUST_ALL')
    expect(taken).toHaveLength(1)
    const removed = { entries: map.entries.filter((entry) => !taken.includes(entry)), removed: taken.map(({ kind, content }) => ({ kind, id: content.id, origin: originOf(kind, content) })) } as unknown as BusinessMap
    expect(findsInside(inside.drafts, { ...options, map: removed }).objects).toEqual([])
  })
  test('a link waits while the table at its other end is not in the map, and comes with it', async () => {
    const inside = await look(sourceOf(erp()))
    const first = findsInside(inside.drafts, { ...options, map: EMPTY_MAP, only: new Set(['dbo.VBAK']) })
    expect(first.links).toEqual([])
    const second = findsInside(inside.drafts, { ...options, map: mapOf(first), only: new Set(['dbo.KNA1']) })
    expect(second.links).toHaveLength(1)
  })
  test('a name that the map has for something else gets that of the source in front', async () => {
    const inside = await look(sourceOf(erp()))
    const plain = findsInside(inside.drafts, { ...options, map: EMPTY_MAP, only: new Set(['dbo.VBAK']) }).objects[0]!.find.content
    const other = { kind: 'object', state: 'draft', content: { id: plain.id, title: 'Another one', source: { kind: 'database', ref: 'crm', place: 'public.x' }, table: 'public.x', fields: {} } }
    const found = findsInside(inside.drafts, { ...options, map: { removed: [], entries: [other] } as unknown as BusinessMap, only: new Set(['dbo.VBAK']) }).objects[0]!.find.content
    expect(found.id).toStartWith('erp-')
    expect(found.id).not.toBe(plain.id)
  })
})
