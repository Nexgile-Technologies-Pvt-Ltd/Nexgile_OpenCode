/**
 * An area whose map rests on a real PostgreSQL (`erp`), on a service that describes itself (`ledgerly`) and on a folder of documents, with
 * the real connectors, a clock that the test moves, and a mailbox.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { connected } from '../../connectors/http/__tests__/world.ts'
import { openShop, type Shop } from '../../connectors/sql/__tests__/world.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import type { Mail, Mailer } from '../../people/index.ts'
import { sendNext } from '../../people/mail/outbox.ts'
import { type EntryStateRow, type FindingFilter, type FindingRow, listAreaEvents, listEntryStates, listFindings, listSourceLooks, listTroubles, type SourceLookRow, type TroubleRow } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { SourceWatch, type MapWatchSettings, type SourceWatchDeps } from '../index.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

const HEAD = { title: 'An entry', state: 'approved', owner: 'role:finance-head', valid: { from: '2026-01-01', until: null }, source: { kind: 'person', ref: 'Mia' } }
/** Another sum for each content, as an approval writes it. */
const approved = (what: string) => ({ by: 'person:cora', at: '2026-01-01T00:00:00Z', digest: `sha256:${new Bun.CryptoHasher('sha256').update(what).digest('hex')}` })

type Part = 'objects' | 'links' | 'numbers' | 'rules' | 'reads' | 'actions'
/** Puts entries into a package, or takes them out with null. */
export function withEntries(pkg: AgentPackage, parts: Partial<Record<Part, Record<string, object | null>>>): AgentPackage {
  const next = { ...pkg }
  for (const [part, entries] of Object.entries(parts) as [Part, Record<string, object | null>][]) {
    const all: Record<string, unknown> = { ...next[part] }
    for (const [id, entry] of Object.entries(entries)) {
      if (entry === null) delete all[id]
      else all[id] = { ...HEAD, id, ...(all[id] as object | undefined), ...entry, approved: approved(JSON.stringify(entry)) }
    }
    Object.assign(next, { [part]: all })
  }
  return next
}

/** Invoices in the database, refunds in the service, and a limit in a document. Three workflows and an agent rest on the invoice. */
export function financePackage(): AgentPackage {
  const pkg = refundsPackage()
  const refund = pkg.workflows.refund!
  for (const [id, title] of [['refund', 'Refund a customer'], ['monthly', 'Close a month'], ['letters', 'Answer letters']] as const) pkg.workflows[id] = { ...structuredClone(refund), id, title }
  delete pkg.actions['personal-refund']
  pkg.agents['refund-agent']!.tools = pkg.agents['refund-agent']!.tools.filter((tool) => tool !== 'action:personal-refund')
  pkg.connections!.connections.erp = { ...pkg.connections!.connections.ledgerly!, kind: 'sql' }
  return withEntries(pkg, {
    objects: { invoice: { title: 'Invoice', table: 'finance.invoices', source: { kind: 'database', ref: 'erp' }, key: ['invoiceId'], fields: { invoiceId: { type: 'string', column: 'id' }, total: { type: 'string', format: 'decimal' } } } },
    rules: { 'refund-allowed': { title: 'Refund limit', source: { kind: 'document', ref: 'refund-policy.pdf', quote: 'Refunds above 500 EUR need the head of finance.' } } },
  })
}

export const POLICY = '# Refunds\n\nA refund is paid within 14 days.\n\nRefunds above 500 EUR need the head of finance. Nobody approves an own refund.\n'

const field = (type: string, more: object = {}) => ({ type, ...more })
export const openapiOf = (change: (file: { paths: Record<string, Record<string, unknown>>; refund: { properties: Record<string, object>; required: string[] }; answer: { properties: Record<string, object> } }) => void = () => {}): string => {
  const refund = { type: 'object', properties: { invoiceId: field('string'), amount: field('string', { format: 'decimal' }), note: field('string') } as Record<string, object>, required: ['invoiceId', 'amount'] }
  const answer = { type: 'object', properties: { refundId: field('string'), status: field('string', { enum: ['none', 'booked', 'canceled'] }), howOften: field('integer'), note: field('string') } as Record<string, object> }
  const invoice = { type: 'object', properties: { invoiceId: field('string'), amount: field('string', { format: 'decimal' }), iban: field('string'), words: field('string') } }
  const gives = (schema: object) => ({ responses: { 200: { description: 'Done', content: { 'application/json': { schema } } } } })
  const inPath = (name: string) => ({ parameters: [{ name, in: 'path', required: true, schema: field('string') }] })
  const paths = {
    '/refunds': { get: { parameters: [{ name: 'invoiceId', in: 'query', schema: field('string') }], ...gives(answer) }, post: { requestBody: { required: true, content: { 'application/json': { schema: refund } } }, ...gives(answer) } },
    '/refunds/{refundId}/cancel': { post: { ...inPath('refundId'), requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { invoiceId: field('string') } } } } }, ...gives(answer) } },
    '/invoices/{invoiceId}': { get: { ...inPath('invoiceId'), ...gives(invoice) } },
  } as Record<string, Record<string, unknown>>
  change({ paths, refund, answer })
  return JSON.stringify({ openapi: '3.1.0', info: { title: 'Ledgerly', version: '1' }, paths })
}

/** With its dates as texts: `toMatchObject` takes any two dates for the same. */
export type Dated<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] }
const dated = <T>(rows: T[]): Array<Dated<T>> => JSON.parse(JSON.stringify(rows)) as Array<Dated<T>>

export interface SourcesWorld {
  t: TestStore
  shop: Shop
  sql: SQL
  deps: SourceWatchDeps
  watch: SourceWatch
  settings: MapWatchSettings
  clock: { at: number; now(): Date; forward(ms: number): void }
  /** What the area uses now, the active ones first. */
  packages: AgentPackage[]
  /** What the service says about itself, or how it fails. */
  openapi: string | { status: number }
  asked: string[]
  mails: Mail[]
  logged: Array<[string, Record<string, string | number | null>]>
  document(name: string, text: string): Promise<void>
  give(person: string, role: string): Promise<void>
  /** The moment so many milliseconds from now, as the rows have it. */
  at(ms?: number): string
  /** A round, and then every email that waits. */
  round(): ReturnType<SourceWatch['round']>
  states(): Promise<Array<Dated<EntryStateRow>>>
  findings(filter?: FindingFilter): Promise<Array<Dated<FindingRow>>>
  looks(): Promise<Array<Dated<SourceLookRow>>>
  troubles(): Promise<TroubleRow[]>
  events(): Promise<string[]>
  /** The area and the systems as they were at the start. */
  reset(): Promise<void>
  close(): Promise<void>
}

export async function sourcesWorld(): Promise<SourcesWorld> {
  const [t, shop, folder] = [await createTestStore(), await openShop(), await mkdtemp(join(tmpdir(), 'nexgile-documents-'))]
  const sql = new SQL(t.ownerUrl, { max: 2 })
  shop.connections.erp = shop.connections.warehouse!
  const start = Date.UTC(2027, 0, 4, 8)
  const clock = { at: start, now: () => new Date(clock.at), forward: (ms: number) => { clock.at += ms } }
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }): globalThis.Response => { w.asked.push(new URL(url).pathname); return new Response(typeof w.openapi === 'string' ? w.openapi : 'no', typeof w.openapi === 'string' ? {} : w.openapi) } })
  const http = connected({ url: `http://127.0.0.1:${server.port}`, openapi: '/openapi.json' }).connector
  const settings: MapWatchSettings = { documentsFolder: folder, confirmWithinDays: 14 }
  const deps: SourceWatchDeps = {
    store: t.store,
    clock,
    packagesOf: async (areaId) => (areaId === 'finance' ? w.packages : []),
    settingsOf: () => settings,
    lookAtDatabase: (_, connection, questions, signal) => { w.asked.push(connection); return shop.connector.look('sales', connection, questions, signal) },
    descriptionOf: (_, connection, signal) => http.description('finance', connection === 'ledgerly' ? 'ledger' : connection, signal),
    log: { warn: (event, details) => void w.logged.push([event, details]) },
  }
  const give = async (person: string, role: string) => {
    await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${person}, 'https://id.example.com', ${person}, ${`${person}@acme.test`}, ${person}, now(), now()) on conflict do nothing`
    await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${person}, ${role}, 'hand', 'test', now()) on conflict do nothing`
  }
  const inArea = <T>(work: Parameters<typeof t.store.inArea<T>>[1]) => t.store.inArea('finance', work)
  /** The last event before this test: a record is never emptied. */
  let told = 0
  const w: SourcesWorld = {
    t, shop, sql, deps, settings, clock, give,
    watch: new SourceWatch(deps),
    at: (ms = 0) => new Date(clock.at + ms).toISOString(),
    packages: [], openapi: '', asked: [], mails: [], logged: [],
    document: (name, text) => writeFile(join(folder, name), text),
    async round() {
      const result = await w.watch.round('finance')
      const mailer = { send: async (mail: Mail) => void w.mails.push(mail) } as unknown as Mailer
      while ((await sendNext({ store: t.store, clock, log: { warn: () => {} } } as unknown as Parameters<typeof sendNext>[0], 'finance', { mailer, address: 'https://agents.example.com' })) !== 'nothing');
      return result
    },
    states: async () => dated(await inArea((tx) => listEntryStates(tx, 'refunds'))),
    findings: async (filter) => dated(await inArea((tx) => listFindings(tx, filter))),
    looks: async () => dated(await inArea((tx) => listSourceLooks(tx))),
    troubles: () => inArea((tx) => listTroubles(tx)),
    events: async () => (await inArea((tx) => listAreaEvents(tx, { limit: 100 }))).filter(({ number }) => number > told).map(({ type, details }) => `${type} ${JSON.stringify(details)}`),
    async reset() {
      told = (await inArea((tx) => listAreaEvents(tx, { limit: 1 })))[0]?.number ?? 0
      await sql`truncate source_looks, entry_facts, entry_findings, entry_states, troubles, notices, area_roles, tool_changes, tool_changes_of_choices, tool_looks, identities cascade`
      await sql`delete from people`
      await give('cora', 'finance-head')
      await give('otto', 'operator')
      await shop.admin.query(`
        drop schema if exists finance cascade;
        create schema finance;
        create table finance.invoices (id text primary key, total numeric(12, 2) not null, status text not null, note text);
        create table finance.customers (id text primary key, name text);
        grant usage on schema finance to ${shop.reader};
        grant select on all tables in schema finance to ${shop.reader}`)
      await rm(folder, { recursive: true })
      await mkdir(folder)
      await w.document('refund-policy.pdf.md', POLICY)
      Object.assign(w, { packages: [financePackage()], openapi: openapiOf(), asked: [], mails: [], logged: [] })
      Object.assign(settings, { documentsFolder: folder, confirmWithinDays: 14 })
      clock.at = start
    },
    async close() {
      await server.stop(true)
      await sql.close()
      await shop.close()
      await t.drop()
      await rm(folder, { recursive: true, force: true })
    },
  }
  return w
}
