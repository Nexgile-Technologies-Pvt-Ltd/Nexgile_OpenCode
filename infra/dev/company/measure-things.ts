/**
 * How well the things in several systems are found (ONE-1, #2441): looks at the five systems of Lumina Lamps as a program does that has never seen them, and holds the proposals against the
 * right map, which a person wrote by hand before.
 *
 *   bun run company:dev                                  the systems have to run
 *   bun infra/dev/company/measure-things.ts              programs alone
 *   bun infra/dev/company/measure-things.ts --model=<name> --service=<address of the service> --key=<name of the variable with its key>
 *   … --systems=crm,erp                                  only these · --show says each proposal as a person reads it
 *
 * It only reads, with the account `lumina_reader`. Of a row nothing is written down: what comes out are names, counts and shares.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { draftsAcross, keyQuestions, proposeThings, sayLink, sayNot, sayNotLooked, sayRun, sayThing, withModel, type DraftedSource, type Proposals, type Source } from '../../../packages/agent-ontology/src/across/index.ts'
import { EMPTY_MAP } from '../../../packages/agent-ontology/src/entry/index.ts'
import type { ColumnKind, DatabaseReader, SqlConnection, SqlEngine, TableDescription } from '../../../packages/agent-ontology/src/from-sql/index.ts'
import { memorySource, type Row } from '../../../packages/agent-ontology/src/across/__tests__/worlds.ts'
import { askOver } from '../../../packages/agent-runtime/src/connectors/sql/asking.ts'
import { openDatabase, secretOf, SessionPool, SqlSettingsSchema, systemOf } from '../../../packages/agent-runtime/src/connectors/sql/index.ts'
import { openModel } from '../../../packages/adk/src/cli/model.ts'
import { LOGINS } from './install.ts'
import { entriesOf, readLeftOut } from './right-map.ts'
import { salesforceTables } from './salesforce.ts'
import { makeCompany, type Size } from './truth.ts'

const DATA = join(import.meta.dir, '..', '..', '.data')
const TITLES: Readonly<Record<string, string>> = { crm: 'CRM', erp: 'ERP', support: 'Support', warehouse: 'Warehouse', salesforce: 'Salesforce' }
const PORTS = { crm: Number(process.env.NEXGILE_DEV_COMPANY_PG_PORT ?? 5446), erp: Number(process.env.NEXGILE_DEV_COMPANY_ERP_PORT ?? 5447), support: Number(process.env.NEXGILE_DEV_COMPANY_SUPPORT_PORT ?? 5448) }
const SCHEMAS: Readonly<Record<string, string>> = { crm: 'crm', erp: 'dbo', warehouse: 'LOGISTICS' }

interface Opened { connection: string; source: Source; close(): Promise<void> }
async function opened(connection: string, { reader, connection: to, close }: { reader: DatabaseReader; connection: SqlConnection; close(): Promise<void> }): Promise<Opened> {
  const list = (await reader.list()).filter(({ schema }) => SCHEMAS[connection] === undefined || schema === SCHEMAS[connection])
  const { tables } = await reader.describe(list)
  return { connection, source: { name: TITLES[connection]!, tables, ask: keyQuestions(to, reader.engine as SqlEngine) }, close }
}
const login = `${LOGINS.reader.name}:${LOGINS.reader.password}@127.0.0.1`
const ADDRESSES: Readonly<Record<string, string>> = {
  crm: `postgres://${login}:${PORTS.crm}/lumina_crm`, erp: `sqlserver://${login}:${PORTS.erp}/lumina_erp?encrypt=false`, support: `mysql://${login}:${PORTS.support}/lumina_support?encrypt=false`,
}

async function openSystem(connection: string): Promise<Opened> {
  if (connection === 'salesforce') return fromSalesforce()
  if (connection !== 'warehouse') return await opened(connection, openDatabase({ url: ADDRESSES[connection]!, name: connection, timeoutMs: 60_000, connections: 4 })!)
  const { settings: given, keyFile } = JSON.parse(readFileSync(join(DATA, 'company-warehouse.json'), 'utf8')) as { settings: Record<string, unknown>; keyFile: string }
  const settings = SqlSettingsSchema.parse(given)
  const { open, reader, title } = systemOf(settings)
  const pool = new SessionPool(4, async (signal) => await open(settings, secretOf(settings, readFileSync(keyFile, 'utf8')), signal, { fetch: globalThis.fetch, now: () => new Date(), kept: new Map(), area: 'none' }))
  const to = askOver(pool, { connections: 4, timeoutMs: 60_000, waitMs: 60_000, title })
  return await opened(connection, { reader: reader(to, connection), connection: to, close: async () => pool.close() })
}

/** Salesforce has no SQL, and nobody asks it for its keys yet (ACR-8, #2463). So its records are looked at in the memory, as they were written into it. */
async function fromSalesforce(): Promise<Opened> {
  const { size, seed } = JSON.parse(readFileSync(join(DATA, 'company.json'), 'utf8')) as { size: Size; seed: number }
  const kinds: Readonly<Record<string, ColumnKind>> = { int: 'integer', money: 'decimal', date: 'date', utc: 'moment', flag: 'boolean' }
  const tables = salesforceTables(makeCompany({ size, seed })).map(({ name, key, columns, links = [], note, rows: write }) => {
    const rows: Row[] = []
    write((...values) => void rows.push(Object.fromEntries(columns.map((column, at) => [column.name, values[at] === null || values[at] === undefined ? null : String(values[at])]))), 0, 1)
    const table: TableDescription = {
      schema: 'salesforce', name, kind: 'table', readable: true, rows: { count: rows.length, how: 'counted' }, primaryKey: [...key], uniqueKeys: [], ...(note ? { comment: note } : {}),
      columns: columns.map((column) => ({ name: column.name, kind: kinds[column.kind.split(':')[0]!] ?? 'text', type: column.kind, nullable: !column.isNeeded, ...(column.note ? { comment: column.note } : {}) })),
      foreignKeys: links.map(({ columns: own, to, toColumns }) => ({ name: `${name}_${to}`, columns: [...own], to: { schema: 'salesforce', name: to }, toColumns: [...toColumns] })),
    }
    return { table, rows }
  })
  return { connection: 'salesforce', source: memorySource(TITLES.salesforce!, tables), close: async () => {} }
}

// the right map: `erp KNA1` is an object, and things and links are pairs of them
const nameIn = (table: string): string => table.split('.').at(-1)!.toLowerCase()
function rightAnswers(systems: readonly string[]) {
  const objects = new Map([...entriesOf('objects')].map(([id, { source, table, fields }]) => [id, { place: `${source.ref} ${nameIn(table)}`, columns: new Map(Object.entries(fields as Record<string, { column?: string }>).map(([name, { column }]) => [name, column ?? name])) }]))
  const isLooked = (place: string) => systems.includes(place.split(' ')[0]!)
  const things = [...entriesOf('things')].map(([id, { in: parts }]) => ({ id, places: Object.values(parts as Record<string, { object: string }>).map(({ object }) => objects.get(object)!.place).filter(isLooked) }))
  const links = [...entriesOf('links')].flatMap(([id, { from, to }]) => {
    if (!to.thing) return []
    const { place, columns } = objects.get(from.object)!
    const goals = things.find((thing) => thing.id === to.thing)!.places
    return isLooked(place) && goals.length > 0 ? [{ id, from: `${place}.${(from.fields as string[]).map((name) => columns.get(name)!).join()}`.toLowerCase(), goals }] : []
  })
  const leftOut = new Set(readLeftOut().map(({ table }) => nameIn(table)))
  return { things, links, leftOut }
}

const percent = (part: number, all: number): string => (all === 0 ? 'none' : `${part} of ${all} (${((100 * part) / all).toFixed(1)} %)`)

function measured({ things, links }: Pick<Proposals, 'things' | 'links'>, connections: ReadonlyMap<string, string>, systems: readonly string[]) {
  const right = rightAnswers(systems)
  const placeOf = ({ source, table }: { source: string; table: TableDescription }) => `${connections.get(source)} ${nameIn(table.name)}`
  const proposed = things.map(({ parts }) => parts.map(placeOf))
  const together = (left: string, other: string) => right.things.some(({ places }) => places.includes(left) && places.includes(other))
  const wanted = right.things.filter(({ places }) => places.length > 1).flatMap(({ id, places: [lead, ...others] }) => others.map((other) => ({ id, lead: lead!, other })))
  const found = wanted.filter(({ lead, other }) => proposed.some((places) => places.includes(lead) && places.includes(other)))
  const all = [
    ...things.flatMap(({ parts }) => parts.slice(1).map((part) => ({ what: `${placeOf(part)} = ${placeOf(parts[0]!)}`, sure: part.judged!.sure, isRight: together(placeOf(part), placeOf(parts[0]!)), against: part.judged!.against.length, tables: [part, parts[0]!].map(placeOf) }))),
    ...links.map((link) => {
      const [from, to] = [`${placeOf(link.from)}.${link.from.columns.join()}`.toLowerCase(), placeOf(link.to)]
      return { what: `${from} → ${to}`, sure: link.sure, isRight: right.links.some((one) => one.from === from && one.goals.includes(to)), against: link.against.length, tables: [placeOf(link.from), to] }
    }),
  ]
  const linksFound = right.links.filter((one) => links.some((link) => `${placeOf(link.from)}.${link.from.columns.join()}`.toLowerCase() === one.from && one.goals.includes(placeOf(link.to))))
  const sure = all.filter((one) => one.sure >= 0.9)
  const trap = all.filter(({ tables }) => tables.some((place) => right.leftOut.has(place.split(' ')[1]!)))
  return { wanted, found, all, sure, trap, links: right.links, linksFound }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { systems: { type: 'string', default: Object.keys(TITLES).join() }, model: { type: 'string' }, service: { type: 'string' }, key: { type: 'string' }, show: { type: 'boolean', default: false } } })
  const systems = values.systems.split(',')
  const began = performance.now()
  const open = await Promise.all(systems.map(openSystem))
  try {
    const described = performance.now()
    let proposals = await proposeThings(open.map(({ source }) => source), { today: new Date().toISOString().slice(0, 10) })
    const proposed = performance.now()
    if (values.model) proposals = await withModel(proposals, openModel({ options: { model: values.model, 'model-service': values.service, 'model-key': values.key } } as never, { env: process.env } as never).model!)
    const ended = performance.now()
    const connections = new Map(open.map(({ source, connection }) => [source.name, connection]))
    const result = measured(proposals, connections, systems)
    const drafts = draftsAcross(proposals, { sources: open.map(({ source, connection }): DraftedSource => ({ name: source.name, connection, tables: source.tables, asks: true })), map: EMPTY_MAP, at: new Date().toISOString() })
    if (values.show) {
      for (const thing of proposals.things) console.log(JSON.stringify(sayThing(thing), null, 2))
      for (const link of proposals.links) console.log(`- ${sayLink(link)}${link.said?.why ? ` ${link.said.why}` : ''}`)
      for (const one of proposals.not) console.log(`- ${sayNot(one)}`)
      for (const line of sayNotLooked(proposals.notLooked)) console.log(line)
    }
    for (const { what, sure, isRight, against } of result.all.toSorted((a, b) => b.sure - a.sure)) console.log(`${isRight ? 'right' : 'WRONG'} ${sure.toFixed(2)} ${what}${against > 0 ? ` (${against} against it)` : ''}`)
    for (const { id, lead, other } of result.wanted.filter((one) => !result.found.includes(one))) console.log(`not found: ${id}: ${other} = ${lead}`)
    for (const { id, from } of result.links.filter((one) => !result.linksFound.includes(one))) console.log(`not found: link ${id} from ${from}`)
    console.log(sayRun(proposals))
    console.log(`Things in several systems that are found: ${percent(result.found.length, result.wanted.length)}; links to them: ${percent(result.linksFound.length, result.links.length)}`)
    console.log(`Proposals that are right: ${percent(result.all.filter(({ isRight }) => isRight).length, result.all.length)}; with 0.9 and more: ${percent(result.sure.filter(({ isRight }) => isRight).length, result.sure.length)}`)
    console.log(`Proposals with a table that belongs in no map: ${result.trap.length}, without a warning: ${result.trap.filter(({ against }) => against === 0).length}`)
    console.log(`Drafts: ${drafts.finds.filter(({ kind }) => kind === 'object').length} objects, ${drafts.finds.filter(({ kind }) => kind === 'thing').length} things, ${drafts.finds.filter(({ kind }) => kind === 'link').length} links; not drafted: ${drafts.not.length}`)
    console.log(`Time: ${Math.round(described - began)} ms to read the catalogues, ${Math.round(proposed - described)} ms to compare, ${Math.round(ended - proposed)} ms for the model; ${JSON.stringify(proposals.tried)}${proposals.model ? ` ${JSON.stringify(proposals.model)}` : ''}`)
  } finally {
    await Promise.all(open.map(({ close }) => close()))
  }
}
