/**
 * PRV-2 (#2477): the product with Lumina Lamps in it, for a measurement: platform-api in this process on a database of its own, the five systems of the made-up company as five connections,
 * and its three people. Questions go to the route that everybody uses (`POST …/company-map/ask`), so what is measured is what a person gets.
 *
 * Everything lies in the PostgreSQL of `TEST_DATABASE_URL`, and is gone afterwards. Only made-up data ever goes to a model from here.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_NOTE_LIMITS, type DataTableEntry, MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { parse } from 'yaml'
import { dataWorld, HERE } from '../../apps/platform-api/src/data-connections/__tests__/data-world.ts'
import type { CameOut } from '../../apps/platform-api/src/company-map/quality/judge.ts'
import { ScriptedChat } from '../../apps/platform-api/test/helpers/scripted-chat.ts'
import { addMember, type Person, type WorldApp } from '../../apps/platform-api/test/helpers/two-orgs.ts'
import { CRM_BY_REGION, PEOPLE } from '../../infra/dev/company/crm.ts'
import { ERP_BY_REGION } from '../../infra/dev/company/erp.ts'
import { installInPostgres, LOGINS, removeFromPostgres, SCHEMAS, SYSTEMS, type SystemName } from '../../infra/dev/company/install.ts'
import { ASKERS } from '../../infra/dev/company/questions.ts'
import { entriesOf } from '../../infra/dev/company/right-map.ts'
import { makeCompany, type Company } from '../../infra/dev/company/truth.ts'

/** With nothing but tables, and with notes at the tables and words, as people write them today. What the map adds comes with the questions over several sources (ACR-3, #2458). */
export const WAYS = ['tables', 'notes'] as const
export type Way = (typeof WAYS)[number]
/** The names that the connections have, as people call these systems. */
export const NAMES: Readonly<Record<SystemName, string>> = { crm: 'CRM', erp: 'ERP', support: 'Support', warehouse: 'Warehouse', salesforce: 'Salesforce' }
const ABOUT: Readonly<Record<SystemName, string>> = {
  crm: 'Customers, contacts, contracts and calls.', erp: 'Orders, invoices, products and stock.', support: 'Clients and their claims.', warehouse: 'Parcels, returns and targets.', salesforce: 'Opportunities of the sellers.',
}
/** The systems that give each person the customers of their regions: the tables of which that holds, and those that say who sees what and are for nobody who asks. */
const BY_REGION: Partial<Record<SystemName, { own: readonly string[]; closed: readonly string[] }>> = { crm: { own: CRM_BY_REGION, closed: ['user_regions'] }, erp: { own: ERP_BY_REGION, closed: ['ZREGION'] } }
export const isAsker = (mail: string): mail is (typeof ASKERS)[number] => (ASKERS as readonly string[]).includes(mail)

export interface Came {
  out: CameOut
  answer: MapAnswer | null
  /** What it looked at on the way, in order. */
  steps: string[]
  ms: number
  usd: number | null
}
export interface RealModel {
  /** As the provider calls it. */
  id: string
  preset: string
  apiKey: string
}
export interface MeasuredWorld {
  company: Company
  scripted: ScriptedChat | null
  ask(mail: (typeof ASKERS)[number], question: string): Promise<Came>
  /** Forgets what was asked, so that the next one is asked as if it were new. */
  forget(): Promise<void>
  spent(): Promise<{ usd: number; calls: number; tokens: string }>
  /** The database that holds the truth and all systems, for whoever wants to know what went wrong. */
  truthUrl: string
  /** Each system with an account that only reads. */
  readerUrls: Readonly<Record<SystemName, string>>
  close(): Promise<void>
}

/** A note is one line, and no longer than this. */
const shorter = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, DATA_NOTE_LIMITS.noteChars)
/** What people would write down today: at each table what it is, and to each word and number of the company what it means. The sentences are those of the right map. */
export function notesOf(system: SystemName): Array<{ about: { term: string } | { schema: string; table: string }; note: string }> {
  const objects = [...entriesOf('objects').values()].filter(({ questions }) => questions.connection === system)
  const ids = new Set(objects.map(({ id }) => id as string))
  const things = [...entriesOf('things').values()].filter((thing) => Object.values(thing.in as Record<string, { object: string }>).some(({ object }) => ids.has(object)))
  const told = new Set(things.map(({ id }) => id as string))
  const tables = objects.map(({ table, title, description, fields }) => {
    const [schema, name] = table.includes('.') ? table.split('.') : [SCHEMAS[system], table]
    const said = Object.entries(fields as Record<string, { description?: string; column?: string }>).flatMap(([field, { description: text, column }]) => (text ? [`${column ?? field}: ${text}`] : []))
    return { about: { schema, table: name }, note: shorter([`${title}. ${description ?? ''}`, ...said].join(' ')) }
  })
  const words = [...entriesOf('numbers').values()].filter(({ object, thing }) => ids.has(object) || told.has(thing)).map(({ title, description }) => ({ about: { term: title as string }, note: shorter(description) }))
  const people = [...entriesOf('words').values(), ...things].filter(({ description }) => description).map(({ title, description }) => ({ about: { term: title as string }, note: shorter(description) }))
  const seen = new Set<string>()
  return [...tables, ...[...words, ...people].filter(({ about }) => !seen.has(about.term.toLowerCase()) && seen.add(about.term.toLowerCase()))]
}

export async function openMeasuredWorld({ way, model, seed, size = 'small', say = () => undefined }: { way: Way; model: RealModel | null; seed?: number; size?: 'small' | 'full'; say?: (line: string) => void }): Promise<MeasuredWorld> {
  const adminUrl = process.env.TEST_DATABASE_URL
  if (!adminUrl) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL of this machine whose login may make databases, such as postgres://postgres@127.0.0.1:5433/postgres (docs/cloud/database.md)')
  const company = makeCompany({ size, ...(seed !== undefined && { seed }) })
  const end = `${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`
  const databases = Object.fromEntries(SYSTEMS.map((system) => [system, `lumina_${system}_${end}`])) as Record<SystemName, string>
  const truth = `lumina_truth_${end}`
  const closing: Array<() => Promise<unknown> | unknown> = []
  const close = async () => { for (const one of closing.reverse()) await Promise.resolve().then(one).catch((error: unknown) => say(`Not everything was taken away: ${String(error).slice(0, 200)}`)) }
  try {
    closing.push(async () => { for (const database of [truth, ...Object.values(databases)]) await removeFromPostgres(adminUrl, database) })
    const readerUrls = {} as Record<SystemName, string>
    for (const system of SYSTEMS) readerUrls[system] = (await installInPostgres({ adminUrl, database: databases[system], company, systems: [system] })).readerUrl
    const whole = await installInPostgres({ adminUrl, database: truth, company, withTruth: true })
    const scripted = model ? null : new ScriptedChat()
    if (scripted) closing.push(() => scripted.close())
    const x = await dataWorld()
    closing.push(() => x.close())
    // the evening on which the data of Lumina Lamps ends, for whoever asks what is open "at the moment"
    x.w.clock.now = Date.parse('2026-12-31T19:00:00Z')
    await x.w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.company_map', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'measure')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
    const app: WorldApp = x.w.app({ deps: { flags: x.w.deps.flags }, config: { rateLimitFactor: 10_000, dataHosts: { allowPrivateAddresses: HERE } } })
    const people = new Map<string, Person>()
    for (const mail of ASKERS) {
      const person = await x.w.signIn(mail)
      await addMember(x.w, x.A, person, mail === ASKERS[0] ? 'admin' : 'editor')
      people.set(mail, person)
    }
    const url = new URL(adminUrl)
    for (const system of SYSTEMS) {
      const closed = PEOPLE.filter(({ mail, mayNotAsk }) => isAsker(mail) && mayNotAsk.includes(system)).map(({ mail }) => mail)
      const open = [...people].filter(([mail]) => !closed.includes(mail as never)).map(([, { userId }]) => userId)
      const byRegion = BY_REGION[system]
      const login = byRegion ? LOGINS.person : LOGINS.reader
      const { id } = await x.connected({
        name: NAMES[system], about: ABOUT[system], system: 'postgresql', way: 'password', settings: { host: url.hostname, port: Number(url.port || 5432), database: databases[system], user: login.name, tls: 'off' }, secret: { password: login.password },
      } as never, { seen: { schemas: [SCHEMAS[system]], tables: [] }, audience: closed.length === 0 ? { of: 'everyone', people: [] } : { of: 'people', people: open } })
      if (byRegion) {
        // a view reads with the rights of whoever made it, so nobody can say of its rows whose they are: it stays closed (docs/cloud/data-rows.md)
        const seen = (await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=100`, undefined, 200)).items as DataTableEntry[]
        const tables = seen.filter(({ name, kind }) => kind === 'table' && !byRegion.closed.includes(name)).map(({ schema, name }) => ({ schema, name, sees: byRegion.own.includes(name) ? ('own' as const) : ('all' as const), column: null, is: null, field: null }))
        await x.change(id, { rows: { by: 'database', tables } })
      }
      if (way === 'notes') for (const { about, note } of notesOf(system)) await x.call(x.P.admin, 'POST', `${x.at(id)}/notes`, { about, note }, 201)
    }
    const name = model?.id ?? 'deepseek-flash'
    const made = await app.call(x.P.admin, 'POST', `/api/v1/orgs/${x.A}/ai-connections`, {
      slug: 'quick', name: 'Quick', providerType: 'pi', presetId: model?.preset ?? 'deepseek', models: [name], defaultModel: name, workspaceScope: 'all', apiKey: model?.apiKey ?? 'scripted-and-never-sent',
    })
    if (made.status !== 201) throw new Error(`The connection to the model was not made: ${made.status}`)
    return {
      company, scripted, readerUrls, close, truthUrl: whole.url,
      async ask(mail, question) {
        const from = performance.now()
        const res = await app.call(people.get(mail)!, 'POST', `/api/v1/orgs/${x.A}/company-map/ask`, { question, id: Bun.randomUUIDv7(), timeZone: 'Europe/Berlin' })
        if (res.status !== 200) throw new Error(`Ask answered ${res.status} ${res.text.slice(0, 300)}`)
        const lines = res.text.split('\n').filter(Boolean).map((line) => MapAskLine.parse(JSON.parse(line)))
        const answer = lines.flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0] ?? null
        const error = lines.flatMap((line) => ('error' in line ? [line.error] : []))[0] ?? 'nothing'
        return { out: answer ?? { error }, answer, steps: lines.flatMap((line) => ('step' in line ? [line.step.do] : [])), ms: Math.round(performance.now() - from), usd: answer?.usd ?? null }
      },
      forget: async () => void (await x.w.t.admin`delete from company_map_asked`),
      async spent() {
        const [row] = (await x.w.t.admin`select coalesce(sum(usd), 0)::float as usd, coalesce(sum(rounds), 0)::int as calls from company_map_asked`) as unknown as Array<{ usd: number; calls: number }>
        const meters = (await x.w.t.admin`select meter, sum(quantity)::int as n from usage_events where meter like 'ai.tokens.%' group by meter order by meter`) as unknown as Array<{ meter: string; n: number }>
        return { ...row!, tokens: meters.map(({ meter, n }) => `${meter.slice('ai.tokens.'.length)} ${n}`).join(', ') }
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}

export interface OneSource { id: string; source: string; sql: string; check_sql: string; label?: string }
export const readOneSource = (): OneSource[] => parse(readFileSync(join(import.meta.dir, 'one-source.yaml'), 'utf8')) as OneSource[]
