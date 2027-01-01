/**
 * The service with the sources of the company map: the databases of Cowork of `data-world.ts`, and Runtimes that tell of theirs. A database with a made-up address is never
 * called: `connected` says of it what a check would have found.
 */
import { isOnlyHere, marksOf, type SqlSettings } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { ApiTokenScope, CompanySource, CompanySourceFound, CompanySourceSide, CompanySourceWay, DataConnectionBody } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { dataWorld } from '../../../data-connections/__tests__/data-world.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { COMPANY_MAP_FLAG, type SourcesEnv, sourcesEnv } from '../env.ts'
import { sourceHandlers } from '../handlers.ts'
import { takeInWhatIsNew } from '../jobs.ts'
import { secretFor } from '../marks.ts'
import type { ToldRow } from '../told.ts'

export interface ToldTable {
  name: string
  schema?: string
  kind?: 'table' | 'view'
  about?: string
  rows?: number
  columns?: Array<{ name: string; type: string; about: string | null }>
  primaryKey?: string[]
  references?: Array<{ columns: string[]; to: { schema: string; name: string }; toColumns: string[] }>
}
/** Where a made-up database is. Every one is in this network, and its user is a word of its own, so that a test can look for both in all that came out. */
export const NETWORK = 'hidden-network.acme.test'
export const USER = 'hidden_reader'
export const place = (host: string, database: string, system: 'postgresql' | 'sqlserver' | 'mysql' = 'postgresql', port?: number) => ({ system, settings: { host, database, user: USER, ...(port ? { port } : {}) } })
export type Place = ReturnType<typeof place>

export async function sourcesWorld() {
  const envs: SourcesEnv[] = []
  const x = await dataWorld({}, (deps) => {
    const env = sourcesEnv(deps)
    envs.push(env)
    return sourceHandlers(deps, env) as never
  })
  const env = envs[0]!
  const { A, P } = x
  /** Every answer of a route of the sources. */
  const answers: string[] = []
  const api: typeof x.api = { ...x.api, call: async (who, method, path, body, headers) => { const res = await x.api.call(who, method, path, body, headers); if (path.includes('/company-map/')) answers.push(res.text); return res } }
  const call = async (who: Person, method: string, path: string, body?: unknown, status?: number) => {
    const res = await api.call(who, method, path, body)
    if (status !== undefined && res.status !== status) throw new Error(`${method} ${path} answered ${res.status} ${res.text.slice(0, 1_000)}`)
    return res.body
  }
  const { admin } = x.w.t
  const mapFlag = async (isOn: boolean, rule: object = {}) => {
    await admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${COMPANY_MAP_FLAG}, ${{ enabled: isOn, percent: 100, ...rule }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
  }
  await mapFlag(true)

  const now = () => new Date(x.w.clock.now)
  const at = (path = '', orgId = A) => `/api/v1/orgs/${orgId}/company-map/sources${path && `/${path}`}`
  const list = async (who: Person = P.admin, query = ''): Promise<{ items: CompanySource[]; total: number; waiting: number | null; nextCursor: string | null; may: { manage: boolean } }> => call(who, 'GET', `${at()}${query && `?${query}`}`, undefined, 200) as never
  const source = async (key: string, who: Person = P.admin): Promise<CompanySource> => (await call(who, 'GET', at(key), undefined, 200) as { source: CompanySource }).source
  const found = async (): Promise<CompanySourceFound[]> => (await call(P.admin, 'GET', at('found'), undefined, 200) as { items: CompanySourceFound[] }).items
  const join = async (key: string, side: CompanySourceSide, who: Person = P.admin): Promise<CompanySource> => (await call(who, 'POST', at(`${key}/join`), { expectedVersion: (await source(key)).version!, with: side }, 200) as { source: CompanySource }).source
  const separate = async (key: string, way: (one: CompanySourceWay) => boolean): Promise<{ source: CompanySource; back: CompanySource | null }> => {
    const before = await source(key)
    return call(P.admin, 'POST', at(`${key}/separate`), { expectedVersion: before.version, wayId: before.ways.find(way)!.id }, 200) as never
  }

  /** A database of Cowork with a made-up address, as if its check had shown that it can only read. */
  async function connect(name: string, { system, settings }: Place, { who = P.admin, people, more = {} }: { who?: Person; people?: Person[]; more?: Partial<DataConnectionBody> } = {}): Promise<string> {
    const { connection } = await call(who, 'POST', x.at(), { name, system, way: 'password', settings, secret: { password: 'made-up' }, ...more }, 201) as { connection: { id: string } }
    const proof = { at: now().toISOString(), onlyReads: true, steps: [], version: null, warnings: [] }
    await admin`
      update data_connections set check_id = null, check_until = null, next_check_at = ${new Date(now().getTime() + 86_400_000)}, proof = ${JSON.stringify(proof)}::text::jsonb, proven_at = ${now()}, catalogue_at = ${now()},
        catalogue_place = ${'{"database": null, "schema": "public", "schemas": ["public"]}'}::text::jsonb, seen = ${'{"schemas": ["public"], "tables": []}'}::text::jsonb, audience = ${people ? 'people' : 'everyone'} where id = ${connection.id}`
    for (const { userId } of people ?? []) await admin`insert into data_connection_people (org_id, connection_id, user_id) values (${A}, ${connection.id}, ${userId})`
    await admin`insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, state) values (${A}, ${connection.id}, 'public', 'orders', 'table', ${'[{"name": "id", "type": "integer", "about": null, "madeOf": null}]'}::text::jsonb, 'seen')`
    return connection.id
  }

  async function runtime(name: string, areas: readonly string[] = ['finance'], orgId = A): Promise<string> {
    const id = Bun.randomUUIDv7()
    await admin`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${id}, ${orgId}, ${name}, ${'A'.repeat(43)}, ${now()}, '1.0.0', ${now()})`
    for (const area of areas) await admin`insert into studio_runtime_source_areas (org_id, runtime_id, area, told_at) values (${orgId}, ${id}, ${area}, ${now()})`
    return id
  }
  /** What a Runtime tells of a connection of an area. */
  async function tells(runtimeId: string, connection: string, { system, settings }: Place, { area = 'finance', state = 'ready', tables = [], orgId = A }: { area?: string; state?: ToldRow['state']; tables?: ToldTable[]; orgId?: string } = {}) {
    const secret = await x.w.t.db.withOrg(orgId, (tx) => secretFor(env, tx))
    const marks = marksOf({ system, ...settings } as unknown as SqlSettings, secret)
    await admin`
      insert into studio_runtime_sources (org_id, runtime_id, area, name, system, state, marks_exact, marks_short, is_only_here, state_at, contents_at, contents_digest)
      values (${orgId}, ${runtimeId}, ${area}, ${connection}, ${system}, ${state}, ${`{${marks.exact.join()}}`}::text[], ${`{${marks.short.join()}}`}::text[], ${isOnlyHere([settings.host])}, ${now()}, ${now()}, 'first')
      on conflict (org_id, runtime_id, area, name) do update set state = excluded.state`
    const rows = tables.map((table) => ({ schema: 'dbo', kind: 'table', about: null, rows: null, columns: [], primaryKey: null, references: null, ...table }))
    await admin`
      insert into studio_runtime_source_tables (org_id, runtime_id, area, connection, contents, schema_name, name, kind, about, row_count, columns, primary_key, refs)
      select ${orgId}, ${runtimeId}, ${area}, ${connection}, 'first', x.schema, x.name, x.kind, x.about, x.rows, x.columns, case when jsonb_typeof(x."primaryKey") = 'array' then x."primaryKey" end, case when jsonb_typeof(x."references") = 'array' then x."references" end
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(schema text, name text, kind text, about text, rows double precision, columns jsonb, "primaryKey" jsonb, "references" jsonb)`
    return { kind: 'runtime', runtimeId, area, connection } as const
  }
  const token = async (scopes: readonly ApiTokenScope[], who: Person | 'viewer' | 'editor' | 'admin' = P.admin): Promise<string> => {
    const isService = typeof who === 'string'
    return (await x.w.t.db.withOrg(A, (tx) => insertToken(tx, {
      kind: isService ? 'service' : 'personal', userId: isService ? null : who.userId, name: `sources ${Bun.randomUUIDv7()}`, scopes, serviceRole: isService ? who : null, createdBy: isService ? P.owner.userId : who.userId, createdAt: now(), expiresAt: new Date(now().getTime() + 86_400_000),
    }))).token
  }
  const as = (bearer: string, method: string, path: string, body?: unknown) => api.call(null, method, path, body, { authorization: `Bearer ${bearer}` })
  const audits = async () => ((await admin`select action, actor_type as actor, actor_id as who, target_type as target, target_id as id, details from audit_events where org_id = ${A} and action like 'company_source.%' order by occurred_at, id`) as Array<{ action: string; actor: string; who: string | null; target: string; id: string; details: Record<string, unknown> }>).map((row) => ({ ...row }))
  /** As an empty organisation: nothing of a test before is left. */
  const clear = async () => {
    for (const table of ['company_sources_apart', 'company_source_ways', 'company_source_keys', 'company_sources', 'studio_runtime_sources', 'studio_runtimes', 'data_connections']) await admin`delete from ${admin(table)} where org_id = ${A}`
  }
  return { ...x, x, api, call, answers, env, mapFlag, now, sourcesAt: at, list, source, found, join, separate, connect, runtime, tells, token, as, audits, clear, lookWhatIsNew: () => takeInWhatIsNew(env) }
}
export type SourcesWorld = Awaited<ReturnType<typeof sourcesWorld>>
