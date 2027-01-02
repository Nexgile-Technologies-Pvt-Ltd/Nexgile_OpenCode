/**
 * PRV-2 (#2477): the product with Lumina Lamps in it, for a measurement: platform-api in this process on a database of its own, the five systems of the made-up company as five connections,
 * and its three people. Questions go to the route that everybody uses (`POST …/company-map/ask`), so what is measured is what a person gets.
 *
 * Everything lies in the PostgreSQL of `TEST_DATABASE_URL`, and is gone afterwards. Only made-up data ever goes to a model from here.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CompanyMapDraftRun, type CompanyMapDraftRuns, DATA_NOTE_LIMITS, type DataTableEntry, MAP_DRAFT_UNKNOWN, MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { parse } from 'yaml'
import { dataWorld, type DataWorld, HERE } from '../../apps/platform-api/src/data-connections/__tests__/data-world.ts'
import { acrossRunnerHandlers } from '../../apps/platform-api/src/company-map/across/runner-routes.ts'
import { addPaper } from '../../apps/platform-api/src/company-map/drafting/__tests__/papers-world.ts'
import { askAcross } from '../../apps/platform-api/src/company-map/across/ask.ts'
import { viewerNow } from '../../apps/platform-api/src/company-map/across/propose.ts'
import { draftEnv } from '../../apps/platform-api/src/company-map/drafting/env.ts'
import { draftedMap } from '../../apps/platform-api/src/company-map/drafting/numbers/map.ts'
import { workOnDraft } from '../../apps/platform-api/src/company-map/drafting/work.ts'
import { matchEnv } from '../../apps/platform-api/src/company-map/matches/env.ts'
import { pairsFor, readerNow } from '../../apps/platform-api/src/company-map/matches/work.ts'
import { offersOf, questionFor } from '../../apps/platform-api/src/company-map/numbers/offers.ts'
import { sourcesEnv } from '../../apps/platform-api/src/company-map/sources/env.ts'
import { takeInWhatIsNew } from '../../apps/platform-api/src/company-map/sources/jobs.ts'
import type { CameOut } from '../../apps/platform-api/src/company-map/quality/judge.ts'
import { ScriptedChat } from '../../apps/platform-api/test/helpers/scripted-chat.ts'
import { issueTestGrant } from '../../apps/platform-api/test/helpers/oauth.ts'
import { addMember, BASE, type Person, type WorldApp } from '../../apps/platform-api/test/helpers/two-orgs.ts'
import { messagesIn } from '../../apps/platform-api/src/mcp/company-map/__tests__/map-world.ts'
import type { Found } from '../../infra/dev/company/answers.ts'
import { CRM_BY_REGION, PEOPLE } from '../../infra/dev/company/crm.ts'
import { ERP_BY_REGION } from '../../infra/dev/company/erp.ts'
import { ask as askSource, installInPostgres, LOGINS, removeFromPostgres, SCHEMAS, SYSTEMS, type SystemName } from '../../infra/dev/company/install.ts'
import { ASKERS } from '../../infra/dev/company/questions.ts'
import { approvedOf, entriesOf, readMatches } from '../../infra/dev/company/right-map.ts'
import { accountId } from '../../infra/dev/company/salesforce.ts'
import { makeCompany, type Company } from '../../infra/dev/company/truth.ts'

/** With nothing but tables, with notes at the tables and words, as people write them today, and with the right map, over which one question goes to several sources (ACR-3, #2458). */
export const WAYS = ['tables', 'notes', 'map'] as const
/** `draft`: the agent drafts the map first, and somebody approves all of it as it is, without reading it. So it is the least that a map of the agent is worth. */
export type Way = (typeof WAYS)[number] | 'draft'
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
  /** Each system as whoever looks after it. */
  ownerUrls: Readonly<Record<SystemName, string>>
  /** Lets the agent draft the map, as the first of its people, and answers what it asks (DRF-1, #2446). The map has to be empty for a fair count. */
  draft(order: DraftOrder): Promise<DraftCame>
  /** What it is made of, for the other places in which the same people ask (`places.ts`), and for the walk in which all of them ask at once (PRV-4, #2479). */
  inside: Inside
  /** Another AI tool that one of its people connected at `/mcp`, with what it may ask for of the company map (USE-8, #2472). It sends a message of the protocol and hears the answer. */
  otherTool(mail: (typeof ASKERS)[number]): Promise<(method: string, params?: object) => Promise<Record<string, any>>>
  /** Somebody writes this into a system: a row, a comment. */
  inSource(system: SystemName, statement: string, values?: unknown[]): Promise<unknown>
  /** What the matches of the map find out for this person, as the company itself counts its customers. */
  found(mail: string): Promise<Found>
  /** One more entry of the map, written by one person and approved by another. */
  addEntry(kind: string, content: object): Promise<void>
  /** Somebody approves every draft of the map as it is. `left`: what the map did not take, and why. */
  approveDrafts(): Promise<{ approved: number; left: string[] }>
  /** What a number of the map gives now, also one that is only a draft. Null for the days: for all there are. Null: it gives nothing for them. */
  valueOf(number: string, days: { from: string; to: string } | null): Promise<string | null>
  /** The numbers that are in the map now. */
  numbers(): Promise<string[]>
  /** Somebody does something in the company map, and `app.call` sends it: who asks the questions, who looks after the map, and who approves. */
  inMap<T>(who: 'asker' | 'keeper' | 'approver', method: string, path: string, body?: unknown): Promise<T>
  close(): Promise<void>
}
export interface Inside {
  x: DataWorld
  app: WorldApp
  people: ReadonlyMap<string, Person>
  /** The id of the connection to each system. */
  connections: Readonly<Record<SystemName, string>>
}
export interface WorldOptions {
  way: Way
  model: RealModel | null
  seed?: number
  size?: 'small' | 'full'
  say?: (line: string) => void
  /** Where the systems lie when that is not the PostgreSQL of the platform, as its administrator. */
  sourcesUrl?: string
  /** Something stands before the systems: the address of it. */
  before?: (places: Readonly<Record<SystemName, { host: string; port: number }>>) => Promise<Readonly<Record<SystemName, { host: string; port: number }>>>
  /** What the clock says. Usually it is the evening on which the data of Lumina Lamps ends, for whoever asks what is open "at the moment". */
  at?: number
  /** Each system gives everybody who may ask it all of its rows. Only then a program with a token gets a number: it is no person, so it has no rows of its own. */
  everyRow?: boolean
  /** Another map than the right one. */
  entries?: ReturnType<typeof mapEntries>
}
export interface DraftOrder {
  /** Without it the programs draft alone. */
  withModel: boolean
  mostUsd: number
  language?: string
  /** Files of Knowledge that it reads, with the day on which each was changed last (DRF-3, #2448). */
  papers?: ReadonlyArray<{ name: string; text: string; changedAt: string }>
  /** What stands in the map before it begins. Nothing, when nobody says it. */
  before?: ReadonlyArray<{ kind: string; content: object }>
  /** Without the databases it reads the papers alone. */
  databases?: boolean
  /** One of the answers of the question, or null: “I do not know”. */
  answer(question: CompanyMapDraftRun['questions'][number], run: CompanyMapDraftRun): string | null
}
export interface DraftCame {
  run: CompanyMapDraftRun
  entries: Array<{ kind: string; id: string; state?: string; content: Record<string, any> }>
  seconds: number
  /** What the sources were asked, by what became of it: `ok`, or why it was refused. */
  asked: Record<string, number>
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

/** The entries of the right map as somebody writes them into the product, in an order in which each one names only what is there. All systems lie in one PostgreSQL here, each in its schema. */
export function mapEntries(): Array<{ kind: string; content: Record<string, unknown> }> {
  const numbers = [...approvedOf('numbers')]
  /** A number that is made of others comes after them. */
  const isMade = ({ formula }: Record<string, any>): boolean => numbers.some(([id]) => ((String(formula).match(/[a-z0-9_]+/g) ?? []) as string[]).includes(id.replaceAll('-', '_')))
  const all = { objects: [...entriesOf('objects')], things: [...entriesOf('things')], links: [...entriesOf('links')], numbers: numbers.toSorted(([, a], [, b]) => Number(isMade(a)) - Number(isMade(b))), words: [...approvedOf('words')], matches: readMatches().map((match): [string, Record<string, any>] => [match.id, match]) }
  return Object.entries(all).flatMap(([folder, entries]) => entries.map(([id, { state: _state, ...entry }]) => ({
    kind: folder === 'matches' ? 'match' : folder.slice(0, -1),
    content: {
      id, ...entry, ...(folder === 'objects' && { table: `${SCHEMAS[entry.questions.connection as SystemName]}.${String(entry.table).split('.').at(-1)}` }),
      // the data ends on the last evening of 2026, and somebody who asks on that evening has the map already
      valid: { from: '2024-01-01', until: null },
    },
  })))
}

/** In Berlin it is one minute before midnight, the evening on which the data of Lumina Lamps ends. The last parcels have left, and "this month" ends now. */
const LAST_MINUTE = Date.parse('2026-12-31T22:59:00Z')
export async function openMeasuredWorld({ way, model, seed, size = 'small', everyRow = false, entries = mapEntries(), at = LAST_MINUTE, say = () => undefined, sourcesUrl, before = async (places) => places }: WorldOptions): Promise<MeasuredWorld> {
  const adminUrl = sourcesUrl ?? process.env.TEST_DATABASE_URL
  if (!adminUrl || !process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL of this machine whose login may make databases, such as postgres://postgres@127.0.0.1:5433/postgres (docs/cloud/database.md)')
  const company = makeCompany({ size, ...(seed !== undefined && { seed }) })
  const end = `${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`
  const databases = Object.fromEntries(SYSTEMS.map((system) => [system, `lumina_${system}_${end}`])) as Record<SystemName, string>
  const truth = `lumina_truth_${end}`
  const closing: Array<() => Promise<unknown> | unknown> = []
  const close = async () => { for (const one of closing.reverse()) await Promise.resolve().then(one).catch((error: unknown) => say(`Not everything was taken away: ${String(error).slice(0, 200)}`)) }
  try {
    closing.push(async () => { for (const database of [truth, ...Object.values(databases)]) await removeFromPostgres(adminUrl, database) })
    const [readerUrls, ownerUrls] = [{}, {}] as [Record<SystemName, string>, Record<SystemName, string>]
    for (const system of SYSTEMS) { const made = await installInPostgres({ adminUrl, database: databases[system], company, systems: [system] }); readerUrls[system] = made.readerUrl; ownerUrls[system] = made.url }
    const whole = await installInPostgres({ adminUrl, database: truth, company, withTruth: true })
    const scripted = model ? null : new ScriptedChat()
    if (scripted) closing.push(() => scripted.close())
    const x = await dataWorld({}, acrossRunnerHandlers)
    closing.push(() => x.close())
    x.w.clock.now = at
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
    const places = await before(Object.fromEntries(SYSTEMS.map((system) => [system, { host: url.hostname, port: Number(url.port || 5432) }])) as Record<SystemName, { host: string; port: number }>)
    const connections = {} as Record<SystemName, string>
    for (const system of SYSTEMS) {
      const closed = PEOPLE.filter(({ mail, mayNotAsk }) => isAsker(mail) && mayNotAsk.includes(system)).map(({ mail }) => mail)
      const open = [...people].filter(([mail]) => !closed.includes(mail as never)).map(([, { userId }]) => userId)
      const byRegion = everyRow ? undefined : BY_REGION[system]
      const login = byRegion ? LOGINS.person : LOGINS.reader
      const { id } = await x.connected({
        name: NAMES[system], about: ABOUT[system], system: 'postgresql', way: 'password', settings: { ...places[system], database: databases[system], user: login.name, tls: 'off' }, secret: { password: login.password },
      } as never, { seen: { schemas: [SCHEMAS[system]], tables: [] }, audience: closed.length === 0 ? { of: 'everyone', people: [] } : { of: 'people', people: open } })
      connections[system] = id
      if (byRegion) {
        // a view reads with the rights of whoever made it, so nobody can say of its rows whose they are: it stays closed (docs/cloud/data-rows.md)
        const seen = (await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=100`, undefined, 200)).items as DataTableEntry[]
        const tables = seen.filter(({ name, kind }) => kind === 'table' && !byRegion.closed.includes(name)).map(({ schema, name }) => ({ schema, name, sees: byRegion.own.includes(name) ? ('own' as const) : ('all' as const), column: null, is: null, field: null }))
        await x.change(id, { rows: { by: 'database', tables } })
      }
      if (way === 'notes') for (const { about, note } of notesOf(system)) await x.call(x.P.admin, 'POST', `${x.at(id)}/notes`, { about, note }, 201)
    }
    const does = async (who: Person, method: string, rest: string, body?: unknown) => {
      const answer = await app.call(who, method, `/api/v1/orgs/${x.A}/company-map/entries${rest}`, body)
      if (answer.status >= 300) throw new Error(`The map did not take ${rest || JSON.stringify(body).slice(0, 200)}: ${answer.status} ${answer.text.slice(0, 600)}`)
      return answer.body as { digest: string; revision: number }
    }
    // nobody approves what they wrote themselves
    const addEntry = async (kind: string, content: object): Promise<void> => {
      await does(x.P.admin, 'POST', '', { kind, content })
      const key = `/${kind}/${(content as { id: string }).id}`
      const { digest: seen, revision } = await does(x.P.owner, 'GET', key)
      await does(x.P.owner, 'POST', key, { decision: 'approve', seen, revision })
    }
    if (way === 'map') {
      await takeInWhatIsNew(sourcesEnv(app.deps))
      for (const { kind, content } of entries) await addEntry(kind, content)
    }
    const name = model?.id ?? 'deepseek-flash'
    const made = await app.call(x.P.admin, 'POST', `/api/v1/orgs/${x.A}/ai-connections`, {
      slug: 'quick', name: 'Quick', providerType: 'pi', presetId: model?.preset ?? 'deepseek', models: [name], defaultModel: name, workspaceScope: 'all', apiKey: model?.apiKey ?? 'scripted-and-never-sent',
    })
    if (made.status !== 201) throw new Error(`The connection to the model was not made: ${made.status}`)
    return {
      company, scripted, readerUrls, ownerUrls, close, truthUrl: whole.url, addEntry, inside: { x, app, people, connections },
      async inMap(who, method, path, body) {
        const answer = await app.call({ asker: people.get(ASKERS[0])!, keeper: x.P.admin, approver: x.P.owner }[who], method, `/api/v1/orgs/${x.A}/company-map${path}`, body)
        if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text.slice(0, 600)}`)
        return answer.body as never
      },
      inSource: (system, statement, values) => askSource(ownerUrls[system], statement, values),
      async found(mail) {
        const env = matchEnv(app.deps)
        const none = new AbortController().signal
        const { userId } = people.get(mail)!
        const pairs = async (id: string): Promise<Array<{ from: string; to: string }>> => {
          const asked = await x.w.t.db.withOrg(x.A, async (tx) => { const reader = await readerNow(tx, userId); const entry = reader && await env.entries.find(tx, reader, id, 'counts'); return entry ? { reader: reader!, match: entry.match } : null }, { name: 'test' })
          const made = asked && await pairsFor(env, asked.reader, id, asked.match, none)
          return (made?.pairs ?? []).filter(({ result }) => result === 'same').map(({ left, right }) => ({ from: left, to: right }))
        }
        // who was typed in twice has two accounts, and one of them counts
        const counts = await askSource(ownerUrls.crm, 'select account_no as no, coalesce(merged_into, account_no) as counts from crm.accounts', []) as Array<{ no: string; counts: string }>
        const byNo = new Map(company.customers.map(({ no }, at) => [no, at]))
        const customer = new Map(counts.map(({ no, counts: one }) => [no, byNo.get(Number(one.replace(/\D/g, '')))!]))
        const sellers = new Map(company.salesforce.map(({ customer: whose }, at) => [accountId(at), whose]))
        return {
          clients: new Map((await pairs('client-account')).map(({ from, to }) => [Number(from), customer.get(to)!])),
          sellers: new Map((await pairs('sellers-account-account')).map(({ from, to }) => [sellers.get(from)!, customer.get(to)!])),
        }
      },
      async otherTool(mail) {
        const registered = await app.fetch(`${BASE}/api/v1/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'A coding agent', redirect_uris: ['http://localhost:7777/callback'], token_endpoint_auth_method: 'none' }) })
        const { client_id: clientId } = (await registered.json()) as { client_id: string }
        const { accessToken } = await issueTestGrant({ db: x.w.t.db, userId: people.get(mail)!.userId, clientId, scopes: ['company_map:read', 'company_map:write', 'data:read'], resources: ['/mcp'], now: new Date(x.w.clock.now) })
        let id = 0
        return async (method, params = {}) => {
          const res = await app.fetch(`${BASE}/mcp`, {
            method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${accessToken}` },
          })
          const answer = messagesIn(await res.text(), res.headers.get('content-type')).find((message) => 'result' in message || 'error' in message)
          if (!answer) throw new Error(`/mcp answered ${res.status} without an answer`)
          return answer.result ?? { isError: true, content: [{ type: 'text', text: String(answer.error.message) }] }
        }
      },
      async ask(mail, question) {
        const from = performance.now()
        const res = await app.call(people.get(mail)!, 'POST', `/api/v1/orgs/${x.A}/company-map/ask`, { question, id: Bun.randomUUIDv7(), timeZone: 'Europe/Berlin' })
        if (res.status !== 200) throw new Error(`Ask answered ${res.status} ${res.text.slice(0, 300)}`)
        const lines = res.text.split('\n').filter(Boolean).map((line) => MapAskLine.parse(JSON.parse(line)))
        const answer = lines.flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0] ?? null
        const error = lines.flatMap((line) => ('error' in line ? [line.error] : []))[0] ?? 'nothing'
        return { out: answer ?? { error }, answer, steps: lines.flatMap((line) => ('step' in line ? [line.step.do] : [])), ms: Math.round(performance.now() - from), usd: answer?.usd ?? null }
      },
      async approveDrafts() {
        let approved = 0
        let left: string[] = []
        // a number waits for its thing, and a link for both of its ends, so what was refused is tried again after the others
        for (let round = 0; round < 6; round += 1) {
          const open = (await x.w.t.admin`select kind, entry_id as id from company_map_entries where org_id = ${x.A} and state = 'draft' order by array_position(array['object', 'thing', 'link', 'number', 'word'], kind::text), entry_id`) as unknown as Array<{ kind: string; id: string }>
          const before = approved
          left = []
          for (const { kind, id } of open) {
            const key = `/${kind}/${id}`
            try {
              const { digest: seen, revision } = await does(x.P.owner, 'GET', key)
              await does(x.P.owner, 'POST', key, { decision: 'approve', seen, revision })
              approved += 1
            } catch (error) { left.push(`${kind} ${id}: ${(error as Error).message.slice(0, 300)}`) }
          }
          if (left.length === 0 || approved === before) break
        }
        return { approved, left }
      },
      async draft({ withModel, mostUsd, language = 'en', papers = [], before: there = [], databases: withDatabases = true, answer }) {
        const began = performance.now()
        const [me, map] = [people.get(ASKERS[0])!, `/api/v1/orgs/${x.A}/company-map`]
        const at = `${map}/draft-runs`
        const call = async <T>(method: string, rest: string, body?: unknown): Promise<T> => {
          const res = await app.call(me, method, `${at}${rest}`, body)
          if (res.status !== 200) throw new Error(`${method} draft-runs${rest} answered ${res.status} ${res.text.slice(0, 300)}`)
          return res.body as T
        }
        await takeInWhatIsNew(sourcesEnv(x.w.deps))
        await x.w.t.admin`delete from company_map_entries where org_id = ${x.A}`
        await x.w.t.admin`delete from company_draft_runs where org_id = ${x.A}`
        for (let from = 0; from < there.length; from += 50) {
          const res = await app.call(me, 'POST', `${map}/drafts`, { from: 'right-map', entries: there.slice(from, from + 50) })
          if (res.status !== 200) throw new Error(`The entries before the draft were not put there: ${res.status} ${res.text.slice(0, 300)}`)
        }
        await x.w.t.admin`delete from knowledge_files where org_id = ${x.A}`
        const files: string[] = []
        for (const paper of papers) files.push(await addPaper({ x, P: x.P }, { ...paper, by: me }))
        const before = await x.w.t.admin`select count(*)::int as n from data_questions`
        const env = draftEnv(app.deps)
        const { now } = x.w.clock
        try {
          const { start } = await call<CompanyMapDraftRuns>('GET', '')
          const id = Bun.randomUUIDv7()
          await call('POST', '', { id, sources: withDatabases ? start!.sources.map(({ key }) => key) : [], papers: files.map((file) => ({ kind: 'file', id: file })), areas: [], model: withModel ? start!.models[0]!.id : null, mostUsd, language, timeZone: 'Europe/Berlin' })
          // as the jobs do it: until it waits for somebody, and again after the answer. What is away gets some tries
          for (let round = 0; round < 40; round += 1) {
            await workOnDraft(env, x.A, id, AbortSignal.timeout(900_000))
            const run = await call<CompanyMapDraftRun>('GET', `/${id}`)
            if (run.state !== 'waiting' && run.state !== 'asking') break
            for (const question of run.questions.filter((one) => one.answer === null)) await call('POST', `/${id}/answers`, { question: question.id, answer: answer(question, run) ?? MAP_DRAFT_UNKNOWN })
            // what broke is tried again after minutes, and then it is "nothing" until they are over
            if (run.state === 'waiting') { await Bun.sleep(500); x.w.clock.now += 60_000 }
          }
          for (const line of [...x.w.logs(), ...app.logs()].filter((one) => JSON.stringify(one).includes('A draft of the company map failed')).slice(-3)) say(JSON.stringify(line).slice(0, 2_000))
          const run = CompanyMapDraftRun.parse(await call('GET', `/${id}`))
          const entries = (await x.w.t.admin`select kind, entry_id as id, state, content from company_map_entries where org_id = ${x.A} and state <> 'removed' order by kind, entry_id`) as unknown as DraftCame['entries']
          const asked = (await x.w.t.admin`select coalesce(reason, state) as what, count(*)::int as n from (select * from data_questions order by asked_at, id offset ${before[0]!.n as number}) later group by 1 order by 1`) as unknown as Array<{ what: string; n: number }>
          return { run, entries, seconds: Math.round((performance.now() - began) / 100) / 10, asked: Object.fromEntries(asked.map(({ what, n }) => [what, n])) }
          // a minute of waiting can end the day, and then other invoices are overdue than those that the right map was asked about
        } finally { env.sessions.close(); x.w.clock.now = now }
      },
      async valueOf(number, days) {
        const env = draftEnv(app.deps)
        const [orgId, { userId }] = [x.A, people.get(ASKERS[0])!]
        const change = { objects: new Map(), numbers: [], standing: { owner: 'role:sales-head', valid: { from: '2026-01-01', until: null } } }
        try {
          const question = await env.db.withOrg(orgId, async (tx) => {
            const offer = offersOf(await draftedMap(tx, await viewerNow(env, tx, { orgId, userId }), change)).get(number)
            return offer && (days === null || offer.noDays === null) ? questionFor({ ...offer, splits: [] }, { from: days?.from ?? null, to: days?.to ?? null, by: [] }) : null
          }, { name: 'measure.value' })
          if (question === null) return null
          const { answer, question: asked } = await askAcross(env, { orgId, id: Bun.randomUUIDv7(), userId, workspaceId: null, sessionId: null, title: 'The measurement', question, lines: 1, map: (tx, viewer) => draftedMap(tx, viewer, change) }, AbortSignal.timeout(60_000))
          // an answer that only this computer was too slow for would be counted as a wrong number
          if (answer === null && asked.reason !== 'not_possible') say(`no value of ${number}: ${asked.reason}, ${asked.message}`)
          return answer?.rows[0]?.[0] ?? null
        } finally { env.sessions.close() }
      },
      numbers: async () => ((await x.w.t.admin`select entry_id as id from company_map_entries where org_id = ${x.A} and kind = 'number' and state <> 'removed' order by 1`) as unknown as Array<{ id: string }>).map(({ id }) => id),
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
export interface OverTheMap { id: string; query: string; row?: 'how_many'; label?: string; value?: string }
export const readOverTheMap = (): OverTheMap[] => parse(readFileSync(join(import.meta.dir, 'over-the-map.yaml'), 'utf8')) as OverTheMap[]
