/** The service with a shop that can be asked and a company map, and somebody who brings in a model as the page does: the files are read here, and the routes do the rest (DRF-4). */
import { expect } from 'bun:test'
import { draftFromModel, knownTable, readModel, type FromModel, type KnownTable, type ModelDrafts, type ModelFile } from '@nexgile/agent-ontology/from-models'
import { CompanyMapDecided, CompanyMapEntry, CompanyMapList, CompanyModelCompared, CompanyModelTables, CompanyModelTaken, CompanyModelTried, type CompanyModel, type CompanyModelTake, type DataConnectionPatch } from '@nexgile/platform-client'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { dataWorld, HERE, openShop } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { keyOf } from '../../__tests__/company-world.ts'

/** dbt's own words for two tables of the shop. Each test changes what it is about. The last number stays out: where somebody lives says something about a person. */
export const DBT = `
semantic_models:
  - name: orders
    description: Every order of the shop.
    model: ref('orders')
    defaults: { agg_time_dimension: paid_at }
    entities:
      - { name: order, type: primary, expr: id }
      - { name: customer, type: foreign, expr: customer_id }
    dimensions:
      - { name: paid_at, type: time, type_params: { time_granularity: day } }
    measures:
      - { name: turnover_sum, agg: sum, expr: total }
      - { name: order_count, agg: count, expr: id }
  - name: customers
    model: ref('customers')
    entities:
      - { name: customer, type: primary, expr: id }
    dimensions:
      - { name: city, type: categorical }
    measures:
      - { name: customer_count, agg: count, expr: id }
metrics:
  - { name: turnover, label: Turnover, description: All orders., type: simple, type_params: { measure: turnover_sum } }
  - { name: orders, label: Number of orders, type: simple, type_params: { measure: order_count } }
  - { name: average, label: Average order, type: ratio, type_params: { numerator: turnover_sum, denominator: order_count } }
  - { name: customers, label: Customers, type: simple, type_params: { measure: customer_count } }
  - { name: berlin, label: Customers in Berlin, type: simple, type_params: { measure: customer_count }, filter: "{{ Dimension('customer__city') }} = 'Berlin'" }
`
export const files = (text: string): ModelFile[] => [{ path: 'models/shop.yml', text }]

export interface Brought {
  drafts: ModelDrafts
  tables: CompanyModelTables
  compared: CompanyModelCompared
}
type Choices = Record<string, 'ours' | 'theirs' | 'both'>

export async function modelsWorld() {
  const [x, shop] = await Promise.all([dataWorld(), openShop()])
  const envs: DataEnv[] = []
  const makeApp = (over: Partial<DataEnv> = {}): WorldApp => {
    const app = x.w.app({ deps: { flags: x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
    envs.push(Object.assign(dataEnv(app.deps), over))
    return app
  }
  const flag = async (key: string, on: boolean) => {
    await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
  }
  await flag('cloud.company_map', true)
  const app = makeApp()
  /** A connection to the shop's database that the map has as a source. */
  const connect = async (name: string, patch: Omit<DataConnectionPatch, 'expectedVersion'> = { seen: { schemas: ['sales'], tables: [] } }) => {
    const connection = await x.connected(shop.body({ name }), patch)
    await takeInWhatIsNew(sourcesEnv(x.w.deps))
    return connection
  }

  const at = (rest = '', orgId = x.A) => `/api/v1/orgs/${orgId}/company-map${rest}`
  const ok = async (call: ReturnType<WorldApp['call']>, status = 200): Promise<unknown> => {
    const answer = await call
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const post = (rest: string, body: unknown, who: Person = x.P.editor, orgId = x.A, by = app) => by.call(who, 'POST', at(`/models${rest}`, orgId), body)
  const tablesFor = async (tables: unknown, who?: Person) => CompanyModelTables.parse(await ok(post('/tables', { tables }, who)))

  /** What the page does before its second step: reads the files, asks where their tables are, and what the map has already. */
  async function look(given: readonly ModelFile[], { name = 'Shop model', who = x.P.editor, which }: { name?: string; who?: Person; which?: FromModel['which'] } = {}): Promise<Brought> {
    const read = readModel(given)
    if (!read.ok) throw new Error(read.message)
    const lies = read.model.tables.flatMap(({ lies }) => lies ?? [])
    const tables = lies.length === 0 ? { found: [], isCut: false, sources: 0 } : await tablesFor(lies, who)
    const drafts = draftFromModel({
      model: read.model, ref: name, readAt: '2027-01-04T10:00:00Z', ...(which && { which }),
      tables: tables.found.map(({ source, table, object }) => ({ ...knownTable({ source: source.key, system: source.system, table, ...(object && { object: object.content }) }), ...(object?.isUntouched && { isUntouched: true }), ...(object?.found && { found: object.found as NonNullable<KnownTable['found']> }) })),
    })
    return { drafts, tables, compared: CompanyModelCompared.parse(await ok(post('/compare', { name, format: read.model.format, entries: drafts.finds }, who))) }
  }
  /** What "Take in" sends. `choices`: by the name of a number, as the model calls it. */
  const sent = ({ drafts, compared }: Brought, { name = 'Shop model', choices = {}, ...more }: { name?: string; choices?: Choices } & Partial<Omit<CompanyModelTake, 'name' | 'choices'>> = {}): CompanyModelTake => ({
    name, format: 'dbt', from: { kind: 'files' }, left: drafts.counts.numbers.left, owner: `person:${x.P.editor.userId}`, valid: { from: '2027-01-01', until: null }, entries: drafts.finds as CompanyModelTake['entries'],
    choices: Object.entries(choices).map(([title, choice]) => { const one = compared.entries.find(({ at: place }) => drafts.finds[place]!.kind === 'number' && drafts.finds[place]!.content.title === title)!; return { at: one.at, choice, seen: one.ours!.digest } }),
    ...more,
  })
  const take = async (brought: Brought, more?: Parameters<typeof sent>[1], who?: Person) => CompanyModelTaken.parse(await ok(post('/take', sent(brought, more), who)))
  const bring = async (text: string, options: Parameters<typeof look>[1] & { choices?: Choices } = {}) => { const brought = await look(files(text), options); return { ...brought, taken: await take(brought, { ...(options.name && { name: options.name }), ...(options.choices && { choices: options.choices }) }, options.who) } }

  return {
    ...x, x, shop, app, makeApp, flag, connect, at: at as (rest?: string, orgId?: string) => string, ok, post, tablesFor, look, sent, take, bring,
    models: async (who: Person = x.P.editor) => ((await ok(app.call(who, 'GET', at('/models')))) as { models: CompanyModel[] }).models,
    tryThem: async (numbers: string[], who?: Person, by?: WorldApp) => CompanyModelTried.parse(await ok(post('/try', { numbers }, who, x.A, by))).numbers,
    entry: async (key: string, who: Person = x.P.admin) => CompanyMapEntry.parse(await ok(app.call(who, 'GET', at(`/entries/${key}`)))),
    /** The keys of the entries that somebody sees, in the order of the alphabet. */
    keys: async (query = '', who: Person = x.P.admin) => CompanyMapList.parse(await ok(app.call(who, 'GET', at(`?limit=100${query}`)))).entries.map(({ kind, id }) => `${kind}/${id}`).sort(),
    async write(key: string, content: Record<string, unknown>, who: Person = x.P.editor) {
      const { kind, id } = keyOf(key)
      return CompanyMapDecided.parse(await ok(app.call(who, 'POST', at('/entries'), { kind, content: { id, ...content } }), 201)).entry
    },
    async approve(key: string) {
      const one = CompanyMapEntry.parse(await ok(app.call(x.P.admin, 'GET', at(`/entries/${key}`))))
      const now = one.content.owner ? one : CompanyMapDecided.parse(await ok(app.call(x.P.admin, 'POST', at(`/entries/${key}`), { decision: 'give', revision: one.revision, owner: `person:${x.P.editor.userId}` }))).entry
      return CompanyMapDecided.parse(await ok(app.call(x.P.admin, 'POST', at(`/entries/${key}`), { decision: 'approve', seen: now.digest, revision: now.revision })))
    },
    /** As if nothing had come in. */
    async empty() {
      for (const table of ['company_map_models', 'company_map_decisions', 'company_map_versions', 'company_map_texts', 'company_map_entries', 'company_maps', 'data_questions']) await x.w.t.admin.unsafe(`delete from ${table} where org_id = '${x.A}'`)
    },
    close: async () => {
      for (const { sessions } of envs) sessions.close()
      await x.close()
      await shop.close()
    },
  }
}
export type ModelsWorld = Awaited<ReturnType<typeof modelsWorld>>
