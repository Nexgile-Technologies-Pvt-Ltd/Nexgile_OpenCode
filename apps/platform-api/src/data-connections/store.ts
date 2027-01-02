/**
 * WIS-4 (#2366): the connections of an organisation to its databases, what is in them, and the record of the questions, in the database of the platform
 * (migration 0674_data_connections.sql says what the rows mean). A connection is locked before its tables, and a question is written alone.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { DATA_CALLS_DEFAULTS, isDataApp } from '@nexgile/platform-client'
import type { CompanySourceReference, DataBudget, DataCalls, DataHidden, DataLimits, DataPrice, DataProof, DataQuestionState, DataReason, DataRowRules, DataSettings, DataShown, DataSystem, DataTableName, DataWay, RelaySystemKind } from '@nexgile/platform-client'
import { isOpenOrg } from '../authz/halted.ts'
import { isActiveRow, memberMay } from '../authz/own-roles.ts'
import { textArray } from '../modules/directory/store.ts'
import type { HiddenThere } from './hides.ts'
import type { KnownTable, TableState } from './seen.ts'
import { withoutLists } from './statement/lists.ts'
import type { Uses } from './statement/uses.ts'
import { holdsWords } from '../text-search/looked-for.ts'

export interface CataloguePlace {
  /** What stands before the schema in the whole name of a table. */
  database: string | null
  schema: string | null
  schemas: string[]
}
export interface ConnectionRow {
  id: string
  name: string
  about: string
  system: DataSystem
  way: DataWay
  settings: DataSettings
  account: string | null
  secretSetAt: Date | null
  relaySystemId: string | null
  relayDigest: string | null
  placeVersion: number
  seen: { schemas: string[]; tables: DataTableName[] }
  hidden: DataHidden[]
  trustedViews: Array<DataTableName & { mark: string }>
  limits: DataLimits
  /** ACR-8: of a system that is no database, how often it is called for a question and in a day, and how often it was on `on` (UTC). Null for a database. */
  calls: (DataCalls & { on: string | null; used: number }) | null
  /** ACR-9: what it takes from everybody together, while the company map is on. */
  budget: DataBudget
  /** ACR-8: somebody has looked that the account can only read, where the system does not tell it. Gone with another place or account. */
  confirmed: { by: { id: string | null; name: string | null }; at: string } | null
  price: DataPrice
  audience: 'everyone' | 'people'
  rowRules: DataRowRules
  isPaused: boolean
  proof: DataProof | null
  provenAt: Date | null
  checkId: string | null
  checkUntil: Date | null
  nextCheckAt: Date | null
  catalogueAt: Date | null
  catalogueIsCut: boolean
  cataloguePlace: CataloguePlace | null
  version: number
  createdBy: { id: string; name: string | null } | null
  createdAt: Date
  updatedAt: Date
  tables: number
  toLookAt: number
  rowsNotSet: number
  /** Those that may be asked. */
  tablesSeen: number
}
/** Who asks. Null: a program of the organisation, for whom only what is open for everybody is there. */
export interface Asker {
  userId: string | null
  /** They look after the connections, so they see all. */
  manages: boolean
  /** USE-4: everybody who will read what comes out, this person too. Then only what each of them may ask is there, and `manages` counts for nobody but each of them alone. */
  readers?: readonly string[]
}

export const json = (value: unknown): string => JSON.stringify(value)
/** A bigint comes as a text. */
const limitsColumn = (tx: OrgTx, c: SqlFragment): SqlFragment =>
  tx.fragment`jsonb_build_object('seconds', ${c}.max_seconds, 'rows', ${c}.max_rows, 'bytes', ${c}.max_bytes, 'personDayBytes', ${c}.person_day_bytes, 'asksWithoutEstimate', ${c}.asks_without_estimate)`

/** The same for each of these people. That they may ask at all, and that they are still there, belongs to it: nobody has looked at that for the others before. */
const isOpenForAll = (tx: OrgTx, people: readonly string[]): SqlFragment => {
  const ids = [...new Set(people)]
  const all = tx.fragment`${textArray(ids)}::uuid[]`
  return tx.fragment`(${ids.length > 0} and ${ids.length} = (select count(*) from memberships m where m.org_id = ${tx.orgId} and m.user_id = any(${all}) and ${isActiveRow(tx)} and ${memberMay(tx, 'data.ask')})
    and (c.audience = 'everyone' or not exists (
      select 1 from unnest(${all}) r(id) where not exists (select 1 from data_connection_people p where p.org_id = c.org_id and p.connection_id = c.id and p.user_id = r.id)
        and not exists (select 1 from memberships m where m.org_id = c.org_id and m.user_id = r.id and ${memberMay(tx, 'data.manage')}))))`
}
/** The condition that a connection is open for somebody. That they may ask at all is asked before (`data.ask`). */
export const isOpenFor = (tx: OrgTx, { userId, manages, readers }: Asker): SqlFragment =>
  readers ? isOpenForAll(tx, readers) : manages ? tx.fragment`true` : userId === null ? tx.fragment`c.audience = 'everyone'`
    : tx.fragment`(c.audience = 'everyone' or exists (select 1 from data_connection_people p where p.org_id = c.org_id and p.connection_id = c.id and p.user_id = ${userId}::uuid))`

const columns = (tx: OrgTx): SqlFragment => tx.fragment`
  c.id, c.name, c.about, c.system, c.way, c.settings, c.account, c.secret_set_at as "secretSetAt", c.relay_system_id as "relaySystemId", c.relay_digest as "relayDigest", c.place_version as "placeVersion", c.seen, c.hidden,
  c.trusted_views as "trustedViews", ${limitsColumn(tx, tx.fragment`c`)} as limits,
  case when c.max_calls is null then null else jsonb_build_object('question', c.max_calls, 'day', c.day_calls, 'on', c.calls_on, 'used', c.calls_used) end as calls,
  jsonb_build_object('atOnce', c.at_once, 'hourMinutes', c.hour_minutes, 'peopleOnly', c.people_only) as budget,
  case when c.reading_confirmed_at is null then null else jsonb_build_object('at', c.reading_confirmed_at, 'by', jsonb_build_object('id', c.reading_confirmed_by, 'name', (select u.display_name from users u where u.id = c.reading_confirmed_by))) end as confirmed, jsonb_build_object('perTerabyte', c.usd_per_terabyte, 'perHour', c.usd_per_hour) as price, c.audience, c.row_rules as "rowRules", c.is_paused as "isPaused", c.proof,
  c.proven_at as "provenAt", c.check_id as "checkId", c.check_until as "checkUntil", c.next_check_at as "nextCheckAt", c.catalogue_at as "catalogueAt", c.catalogue_is_cut as "catalogueIsCut", c.catalogue_place as "cataloguePlace", c.version,
  case when c.created_by is null then null else jsonb_build_object('id', c.created_by, 'name', (select u.display_name from users u where u.id = c.created_by)) end as "createdBy", c.created_at as "createdAt", c.updated_at as "updatedAt"`

const counts = (tx: OrgTx): SqlFragment => tx.fragment`
  (select count(*)::int from data_tables t where t.org_id = c.org_id and t.connection_id = c.id) as tables,
  (select count(*)::int from data_tables t where t.org_id = c.org_id and t.connection_id = c.id and t.state in ('look_at_view', 'lost_rule')) as "toLookAt",
  (select count(*)::int from data_tables t where t.org_id = c.org_id and t.connection_id = c.id and t.state = 'rows_not_set') as "rowsNotSet",
  (select count(*)::int from data_tables t where t.org_id = c.org_id and t.connection_id = c.id and t.state in ('seen', 'own_rows')) as "tablesSeen"`

export async function connectionsFor(tx: OrgTx, asker: Asker): Promise<ConnectionRow[]> {
  const rows = await tx.named('data.list')<ConnectionRow>`select ${columns(tx)}, ${counts(tx)} from data_connections c where c.org_id = ${tx.orgId} and ${isOpenFor(tx, asker)} order by lower(c.name), c.id limit 200`
  return rows.map((row) => ({ ...row }))
}

/** Null: there is none, or it is not open for them, which is the same for them. */
export async function connectionFor(tx: OrgTx, id: string, asker: Asker): Promise<ConnectionRow | null> {
  const [row] = await tx.named('data.get')<ConnectionRow>`select ${columns(tx)}, ${counts(tx)} from data_connections c where c.org_id = ${tx.orgId} and c.id = ${id} and ${isOpenFor(tx, asker)}`
  return row ? { ...row } : null
}
export interface RelayOf {
  name: string
  digest: string
  isGone: boolean
  kind: RelaySystemKind
  signsIn: boolean
}
/** What the relays say now of the systems that databases are behind. One that is not in it, no relay knows any more. */
export async function relaysOf(tx: OrgTx, systemIds: readonly string[]): Promise<Map<string, RelayOf>> {
  if (systemIds.length === 0) return new Map()
  const rows = await tx.named('data.relays')<RelayOf & { id: string }>`
    select id, name, digest, gone_at is not null as "isGone", kind, signs_in as "signsIn" from relay_systems where org_id = ${tx.orgId} and id = any(${textArray(systemIds)}::uuid[])`
  return new Map(rows.map(({ id, ...of }) => [id, of]))
}
const LOOKED_AFTER: Asker = { userId: null, manages: true }
export const connectionById = (tx: OrgTx, id: string): Promise<ConnectionRow | null> => connectionFor(tx, id, LOOKED_AFTER)
export const lockConnection = (tx: OrgTx, id: string) => tx.named('data.lock')`select 1 from data_connections where org_id = ${tx.orgId} and id = ${id} for update`

/** The same without the row: asked again and again while a question runs. */
export async function isOpenNow(tx: OrgTx, id: string, asker: Asker): Promise<boolean> {
  const rows = await tx.named('data.open_now')<{ ok: boolean }>`select true as ok from data_connections c where c.org_id = ${tx.orgId} and c.id = ${id} and ${isOpenFor(tx, asker)}`
  return rows.length > 0
}

export const namesOf = async (tx: OrgTx, ids: readonly string[]): Promise<Array<{ id: string; name: string }>> =>
  [...(await tx.named('data.names')<{ id: string; name: string }>`select id, name from data_connections where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) order by lower(name), id`)].map((row) => ({ ...row }))

/** By its name, for a chat. */
export async function connectionNamed(tx: OrgTx, name: string, asker: Asker): Promise<ConnectionRow | null> {
  const [row] = await tx.named('data.by_name')<ConnectionRow>`select ${columns(tx)}, ${counts(tx)} from data_connections c where c.org_id = ${tx.orgId} and lower(c.name) = lower(${name}) and ${isOpenFor(tx, asker)}`
  return row ? { ...row } : null
}

/** Whether somebody may still ask one, at this moment: they are here, may ask, it is open for them, and it is the one that they asked. */
export async function mayStillAsk(tx: OrgTx, { id, placeVersion, seen, hidden, trustedViews, rowRules }: Pick<ConnectionRow, 'id' | 'placeVersion' | 'seen' | 'hidden' | 'trustedViews' | 'rowRules'>, userId: string): Promise<boolean> {
  const [row] = await tx.named('data.may_still')<{ ok: boolean }>`
    select true as ok from memberships m join data_connections c on c.org_id = m.org_id and c.id = ${id} where m.org_id = ${tx.orgId} and m.user_id = ${userId}::uuid and ${memberMay(tx, 'data.ask')}
      and c.place_version = ${placeVersion} and c.seen = ${json(seen)}::text::jsonb and c.hidden = ${json(hidden)}::text::jsonb and c.trusted_views = ${json(trustedViews)}::text::jsonb and c.row_rules = ${json(rowRules)}::text::jsonb
      and not c.is_paused and c.proven_at is not null
      and (c.audience = 'everyone' or ${memberMay(tx, 'data.manage')} or exists (select 1 from data_connection_people p where p.org_id = c.org_id and p.connection_id = c.id and p.user_id = m.user_id))`
  return row !== undefined
}

export async function peopleOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Array<{ id: string; name: string | null }>>> {
  const rows = await tx.named('data.people')<{ connection: string; id: string; name: string | null }>`
    select p.connection_id as connection, p.user_id as id, u.display_name as name from data_connection_people p join users u on u.id = p.user_id
    where p.org_id = ${tx.orgId} and p.connection_id = any(${textArray(ids)}::uuid[]) order by lower(u.display_name), p.user_id`
  const all = new Map<string, Array<{ id: string; name: string | null }>>()
  for (const { connection, id, name } of rows) all.set(connection, [...(all.get(connection) ?? []), { id, name }])
  return all
}

export const countConnections = async (tx: OrgTx): Promise<number> => (await tx.named('data.count')<{ n: number }>`select count(*)::int as n from data_connections where org_id = ${tx.orgId}`)[0]!.n

export async function nameIsTaken(tx: OrgTx, name: string, but: string | null): Promise<boolean> {
  const [row] = await tx.named('data.name_taken')<{ id: string }>`select id from data_connections where org_id = ${tx.orgId} and lower(name) = lower(${name}) and id is distinct from ${but}::uuid`
  return row !== undefined
}

export interface NewConnection {
  id: string
  name: string
  about: string
  system: DataSystem
  way: DataWay
  settings: DataSettings
  account: string | null
  secret: Uint8Array | null
  relay: { systemId: string; digest: string } | null
  limits: DataLimits
  createdBy: string
  at: Date
}
export async function insertConnection(tx: OrgTx, row: NewConnection): Promise<void> {
  await tx.named('data.insert')`
    insert into data_connections (org_id, id, name, about, system, way, settings, account, secret_encrypted, secret_set_at, relay_system_id, relay_digest, max_seconds, max_rows, max_bytes, person_day_bytes, asks_without_estimate, max_calls, day_calls, created_by, created_at, updated_at)
    values (${tx.orgId}, ${row.id}, ${row.name}, ${row.about}, ${row.system}, ${row.way}, ${json(row.settings)}::text::jsonb, ${row.account}, ${row.secret}, ${row.secret ? row.at : null}, ${row.relay?.systemId ?? null}, ${row.relay?.digest ?? null},
      ${row.limits.seconds}, ${row.limits.rows}, ${row.limits.bytes}, ${row.limits.personDayBytes}, ${row.limits.asksWithoutEstimate}, ${isDataApp(row.system) ? DATA_CALLS_DEFAULTS.question : null},
      ${isDataApp(row.system) ? DATA_CALLS_DEFAULTS.day : null}, ${row.createdBy}, ${row.at}, ${row.at})`
}

export interface ChangedConnection extends Pick<ConnectionRow, 'name' | 'about' | 'seen' | 'hidden' | 'trustedViews' | 'limits' | 'budget' | 'price' | 'audience' | 'rowRules' | 'isPaused'> {
  calls: DataCalls | null
  /** Who has just said that the account can only read. */
  confirmedBy: string | null
  /** Another place or another secret: what was found out about the one before is gone. */
  place: { way: DataWay; settings: DataSettings; account: string | null; relay: { systemId: string; digest: string } | null; secret: Uint8Array | null | undefined; isMoved: boolean } | null
  /** The settings with another time zone for times that are kept without one. It is the same database with the same account, so everything that is known of it stays. */
  clock: DataSettings | null
  at: Date
}
/** The caller has locked the row and compared its version. */
export async function updateConnection(tx: OrgTx, id: string, row: ChangedConnection): Promise<void> {
  await tx.named('data.update')`
    update data_connections set name = ${row.name}, about = ${row.about}, seen = ${json(row.seen)}::text::jsonb, hidden = ${json(row.hidden)}::text::jsonb, trusted_views = ${json(row.trustedViews)}::text::jsonb,
      max_seconds = ${row.limits.seconds}, max_rows = ${row.limits.rows}, max_bytes = ${row.limits.bytes}, person_day_bytes = ${row.limits.personDayBytes}, asks_without_estimate = ${row.limits.asksWithoutEstimate},
      usd_per_terabyte = ${row.price.perTerabyte}, usd_per_hour = ${row.price.perHour}, audience = ${row.audience}, row_rules = ${json(row.rowRules)}::text::jsonb, is_paused = ${row.isPaused}, version = version + 1, updated_at = ${row.at},
      at_once = ${row.budget.atOnce}, hour_minutes = ${row.budget.hourMinutes}, people_only = ${row.budget.peopleOnly === null ? null : json(row.budget.peopleOnly)}::text::jsonb,
      max_calls = ${row.calls?.question ?? null}, day_calls = ${row.calls?.day ?? null}${row.confirmedBy === null ? tx.fragment`` : tx.fragment`, reading_confirmed_by = ${row.confirmedBy}, reading_confirmed_at = ${row.at}`}
    where org_id = ${tx.orgId} and id = ${id}`
  const { place, clock } = row
  if (!place && clock) await tx.named('data.update_clock')`update data_connections set settings = ${json(clock)}::text::jsonb, place_version = place_version + 1 where org_id = ${tx.orgId} and id = ${id}`
  if (!place) return
  await tx.named('data.update_place')`
    update data_connections set way = ${place.way}, settings = ${json(place.settings)}::text::jsonb, account = ${place.account}, relay_system_id = ${place.relay?.systemId ?? null}, relay_digest = ${place.relay?.digest ?? null},
      place_version = place_version + 1, proof = null, proven_at = null, check_id = null, check_until = null, reading_confirmed_by = null, reading_confirmed_at = null
      ${place.secret === undefined ? tx.fragment`` : tx.fragment`, secret_encrypted = ${place.secret}, secret_set_at = ${place.secret ? row.at : null}`}
    where org_id = ${tx.orgId} and id = ${id}`
  // nobody has tried it with this address and this password yet (ACR-9)
  await tx.named('data.load_anew')`update data_source_load set away_since = null, tried_at = null, slow_since = null, slow_times = null where org_id = ${tx.orgId} and connection_id = ${id}`
  if (!place.isMoved) return
  // what was in the database of before says nothing about this one
  await tx.named('data.forget_tables')`delete from data_tables where org_id = ${tx.orgId} and connection_id = ${id}`
  await tx.named('data.forget_catalogue')`update data_connections set catalogue_at = null, catalogue_is_cut = false, catalogue_place = null where org_id = ${tx.orgId} and id = ${id}`
}

export async function putPeople(tx: OrgTx, id: string, people: readonly string[]): Promise<void> {
  await tx.named('data.people_out')`delete from data_connection_people where org_id = ${tx.orgId} and connection_id = ${id} and not (user_id = any(${textArray(people)}::uuid[]))`
  await tx.named('data.people_in')`
    insert into data_connection_people (org_id, connection_id, user_id) select m.org_id, ${id}, m.user_id from memberships m where m.org_id = ${tx.orgId} and m.user_id = any(${textArray(people)}::uuid[]) on conflict do nothing`
}

export const secretOfConnection = async (tx: OrgTx, id: string, placeVersion: number): Promise<Uint8Array | null> => {
  const [row] = await tx.named('data.secret')<{ value: Uint8Array | null }>`select secret_encrypted as value from data_connections where org_id = ${tx.orgId} and id = ${id} and place_version = ${placeVersion}`
  return row?.value ? new Uint8Array(row.value) : null
}

/** Some database of the organisation gives each person only their own rows. */
export async function hasRowRules(tx: OrgTx): Promise<boolean> {
  return (await tx.named('data.has_row_rules')`select 1 from data_connections where org_id = ${tx.orgId} and row_rules ->> 'by' <> 'everyone' limit 1`).length > 0
}

export async function deleteConnection(tx: OrgTx, id: string): Promise<boolean> {
  if ((await tx.named('data.delete')`delete from data_connections where org_id = ${tx.orgId} and id = ${id} returning id`).length === 0) return false
  // its own pages go with it. Of one over the company map (USE-3) the question stays as long as another source of it is there, without the numbers that came out of this one too
  await tx.named('data.delete_pages_of_map')`
    delete from data_pages p where p.org_id = ${tx.orgId} and p.connection_id is null and ${id}::uuid = any(p.source_ids) and not exists (select 1 from data_connections c where c.org_id = p.org_id and c.id = any(p.source_ids))`
  await tx.named('data.delete_numbers')`
    update data_pages set kept = jsonb_set((kept || '{"kind": "nothing", "value": null, "change": null, "points": null}') - array['from', 'missing', 'notCounted', 'differs', 'older'], '{check,value}', 'null', false), kept_rules = repeat('0', 64), kept_asked = '{}'
    where org_id = ${tx.orgId} and connection_id is null and ${id}::uuid = any(source_ids)`
  return true
}

// ── the check ────────────────────────────────────────────────────────────────

/** A check that is ordered takes the place of the one before, whose end is not written any more. */
export async function orderCheck(tx: OrgTx, id: string, checkId: string, until: Date): Promise<void> {
  await tx.named('data.check_ordered')`update data_connections set check_id = ${checkId}, check_until = ${until} where org_id = ${tx.orgId} and id = ${id}`
}

/** Null: another one was ordered since, or the connection is gone. */
export async function checkGoesOn(tx: OrgTx, id: string, checkId: string, until: Date): Promise<ConnectionRow | null> {
  const rows = await tx.named('data.check_on')`update data_connections set check_until = ${until} where org_id = ${tx.orgId} and id = ${id} and check_id = ${checkId} returning 1`
  return rows.length === 0 ? null : connectionById(tx, id)
}

/** `isProven`: null when nobody could say it, because the database did not answer. What was known before stays then. */
export async function checkEnds(tx: OrgTx, id: string, checkId: string, to: { proof: DataProof; isProven: boolean | null; next: Date; at: Date }): Promise<boolean> {
  const rows = await tx.named('data.check_ends')`
    update data_connections set proof = ${json(to.proof)}::text::jsonb, proven_at = ${to.isProven === null ? tx.fragment`proven_at` : to.isProven ? tx.fragment`coalesce(proven_at, ${to.at})` : tx.fragment`null`}, check_id = null, check_until = null, next_check_at = ${to.next}
    where org_id = ${tx.orgId} and id = ${id} and check_id = ${checkId} returning 1`
  return rows.length > 0
}

/** The account can change something, as a question has just found out. */
export const provenNoMore = (tx: OrgTx, id: string, placeVersion: number) => tx.named('data.not_proven')`update data_connections set proven_at = null where org_id = ${tx.orgId} and id = ${id} and place_version = ${placeVersion}`

/** Connections whose check is due, or whose check nobody works on any more; in the organisations that have the switch on. `apps`: those in which a system that is no database is there too. */
export async function dueConnections(tx: Tx, orgIds: { all: readonly string[]; apps: readonly string[] }, at: Date, limit: number): Promise<Array<{ orgId: string; id: string }>> {
  const rows = await tx.named('data.due')<{ orgId: string; id: string }>`
    select org_id as "orgId", id from data_connections where org_id = any(${textArray(orgIds.all)}::uuid[]) and (max_calls is null or org_id = any(${textArray(orgIds.apps)}::uuid[])) and not is_paused and (check_until < ${at} or (check_id is null and next_check_at <= ${at})) order by coalesce(check_until, next_check_at), id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export const organisationsWithConnections = async (tx: Tx): Promise<string[]> => (await tx.named('data.orgs')<{ id: string }>`select id from (select distinct org_id as id from data_connections) o where ${isOpenOrg(tx, tx.fragment`o.id`)}`).map(({ id }) => id)

// ── what is in it ────────────────────────────────────────────────────────────

export interface TableRow extends KnownTable {
  about: string | null
  rows: number | null
  /** `named`: how the company calls a type of its own. */
  columns: Array<{ name: string; type: string; named?: string; about: string | null; madeOf: string | null }>
  /** CMP-3: null where nobody has read the keys yet, or where the database does not say them. */
  primaryKey: string[] | null
  references: CompanySourceReference[] | null
  state: TableState
  hidden: Record<string, DataShown>
  lost: string[]
  /** What the database itself hides from the account of the connection, as the last check found it. Null: nothing, or nobody could say it. */
  hides?: HiddenThere | null
}
const tableColumns = (tx: OrgTx): SqlFragment => tx.fragment`t.schema_name as schema, t.name, t.kind, t.about, t.row_count as rows, t.columns, t.others, t.definition, t.uses, t.is_part_of as "isPartOf", t.primary_key as "primaryKey", t.refs as "references", t.state, t.hidden, t.lost, t.hides`

export async function allTables(tx: OrgTx, connectionId: string): Promise<TableRow[]> {
  const rows = await tx.named('data.tables_all')<TableRow>`select ${tableColumns(tx)} from data_tables t where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} order by t.schema_name, t.name`
  return rows.map((row) => ({ ...row }))
}

export async function tableByName(tx: OrgTx, connectionId: string, { schema, name }: DataTableName): Promise<TableRow | null> {
  const [row] = await tx.named('data.table')<TableRow>`select ${tableColumns(tx)} from data_tables t where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and t.schema_name = ${schema} and t.name = ${name}`
  return row ? { ...row } : null
}

/** The tables whose name stands in a statement: all that it can be about, and a few more. Its long lists are values, and the keys of a source have nothing to do here. */
export async function tablesIn(tx: OrgTx, connectionId: string, statement: string): Promise<TableRow[]> {
  const { text } = withoutLists(statement, { isWide: true })
  const rows = await tx.named('data.tables_of')<TableRow>`
    select ${tableColumns(tx)} from data_tables t, (select ${text}::text as said, lower(${text}::text) as low) s
    where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and t.state <> 'not_chosen' and (strpos(s.said, t.name) > 0 or strpos(s.low, lower(t.name)) > 0 or t.name ~ '["\`\\]\\\\]')
    order by t.schema_name, t.name limit 2000`
  return rows.map((row) => ({ ...row }))
}

/**
 * For a chat, which names a table as `schema.name` or by its name alone: what may be asked, as it was written, or else whatever the case of its letters. `orNotSet`: also one of which nobody has
 * said who sees which rows, which is open for whoever looks after the connection alone.
 */
export async function tablesCalled(tx: OrgTx, connectionId: string, said: string, limit: number, { orNotSet = false } = {}): Promise<TableRow[]> {
  const rows = await tx.named('data.tables_called')<TableRow & { isExact: boolean }>`
    select ${tableColumns(tx)}, (t.name = ${said} or t.schema_name || '.' || t.name = ${said}) as "isExact" from data_tables t
    where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and (t.state in ('seen', 'own_rows') or (${orNotSet} and t.state = 'rows_not_set')) and lower(${said}::text) in (lower(t.name), lower(t.schema_name || '.' || t.name))
    order by t.schema_name, t.name limit 50`
  const exact = rows.filter(({ isExact }) => isExact)
  return (exact.length > 0 ? exact : [...rows]).slice(0, limit).map(({ isExact: _, ...row }) => row)
}

/**
 * What may be asked in these databases under one of these names, in small letters, whatever their case is there, also where each person gets only their own rows. A reference stays only when its other end
 * may be asked too. At most `limit`, those of one database together.
 */
export async function tablesWithNames(tx: OrgTx, connectionIds: readonly string[], names: readonly string[], limit: number): Promise<Array<TableRow & { connectionId: string }>> {
  if (connectionIds.length === 0 || names.length === 0) return []
  const rows = await tx.named('data.tables_with_names')<TableRow & { connectionId: string }>`
    select t.connection_id as "connectionId", ${tableColumns(tx)} from data_tables t
    where t.org_id = ${tx.orgId} and t.connection_id = any(${textArray(connectionIds)}::uuid[]) and t.state in ('seen', 'own_rows') and lower(t.name) = any(${textArray(names)}::text[])
    order by t.connection_id, t.schema_name, t.name limit ${limit}`
  const ends = [...new Map(rows.flatMap(({ connectionId, references }) => (references ?? []).map(({ to }) => [`${connectionId}\n${to.schema}\n${to.name}`, { connection: connectionId, schema: to.schema, name: to.name }] as const))).entries()]
  const seen = new Set((ends.length === 0 ? [] : await tx.named('data.ends_seen')<{ connection: string; schema: string; name: string }>`
    select t.connection_id as connection, t.schema_name as schema, t.name from jsonb_to_recordset(${JSON.stringify(ends.map(([, end]) => end))}::text::jsonb) as x(connection uuid, schema text, name text)
      join data_tables t on t.org_id = ${tx.orgId} and t.connection_id = x.connection and t.schema_name = x.schema and t.name = x.name and t.state in ('seen', 'own_rows')`).map(({ connection, schema, name }) => `${connection}\n${schema}\n${name}`))
  return rows.map((row) => ({ ...row, references: row.references && row.references.filter(({ to }) => seen.has(`${row.connectionId}\n${to.schema}\n${to.name}`)) }))
}

/** Those whose names stand in the record of a question. */
export async function tablesNamed(tx: OrgTx, connectionId: string, names: readonly string[]): Promise<DataTableName[]> {
  if (names.length === 0) return []
  const rows = await tx.named('data.tables_named')<DataTableName>`
    select t.schema_name as schema, t.name from data_tables t where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and t.schema_name || '.' || t.name = any(${textArray(names)}::text[])`
  return rows.map((row) => ({ ...row }))
}

export interface TablePage {
  query?: string
  schema?: string
  /** `chosen`: all that somebody chose, whatever holds it back. */
  state?: 'seen' | 'to_look_at' | 'rows_not_set' | 'chosen'
  /** Only what a chat can ask. */
  isAsked: boolean
  after?: DataTableName
  limit: number
}
export interface TableEntryRow extends DataTableName {
  kind: 'table' | 'view'
  about: string | null
  rows: number | null
  columns: number
  hidden: number
  state: TableState
}
export async function pageOfTables(tx: OrgTx, connectionId: string, { query, schema, state, isAsked, after, limit }: TablePage): Promise<TableEntryRow[]> {
  const rows = await tx.named('data.tables_page')<TableEntryRow>`
    select t.schema_name as schema, t.name, t.kind, t.about, case when ${isAsked} and t.state <> 'seen' then null else t.row_count end as rows, jsonb_array_length(t.columns) as columns, (select count(*)::int from jsonb_object_keys(t.hidden)) as hidden, t.state from data_tables t
    where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and (${!isAsked && state !== 'seen'} or t.state in ('seen', 'own_rows')) and (${state !== 'to_look_at'} or t.state in ('look_at_view', 'lost_rule'))
      and (${state !== 'rows_not_set'} or t.state = 'rows_not_set') and (${state !== 'chosen'} or t.state <> 'not_chosen')
      and (${schema ?? null}::text is null or t.schema_name = ${schema ?? null}::text) and ${holdsWords(tx, tx.fragment`concat_ws(' ', t.schema_name || '.' || t.name, t.about)`, query)}
      and (${after?.schema ?? null}::text is null or (t.schema_name, t.name) > (${after?.schema ?? null}::text, ${after?.name ?? null}::text))
    order by t.schema_name, t.name limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export async function schemasOf(tx: OrgTx, connectionId: string, isAsked: boolean): Promise<Array<{ name: string; tables: number }>> {
  const rows = await tx.named('data.schemas')<{ name: string; tables: number }>`
    select t.schema_name as name, count(*)::int as tables from data_tables t where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and (${!isAsked} or t.state in ('seen', 'own_rows')) group by 1 order by 1 limit 500`
  return rows.map((row) => ({ ...row }))
}

export interface KeptTable extends Omit<TableRow, 'uses'> {
  uses: Uses | null
}
/** All of them anew, in the transaction of the caller, who has locked the connection. */
export async function putTables(tx: OrgTx, connectionId: string, tables: readonly KeptTable[], to: { at: Date; isCut: boolean; place: CataloguePlace }): Promise<void> {
  await tx.named('data.tables_out')`delete from data_tables where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  for (let from = 0; from < tables.length; from += 500) {
    const rows = tables.slice(from, from + 500).map((table) => ({ ...table, schema_name: table.schema, row_count: table.rows, is_part_of: table.isPartOf, primary_key: table.primaryKey, refs: table.references }))
    await tx.named('data.tables_in')`
      insert into data_tables (org_id, connection_id, schema_name, name, kind, about, row_count, columns, others, definition, uses, is_part_of, primary_key, refs, state, hidden, lost, hides)
      select ${tx.orgId}, ${connectionId}, x.schema_name, x.name, x.kind, x.about, x.row_count, x.columns, x.others, x.definition, case when jsonb_typeof(x.uses) = 'object' then x.uses end, x.is_part_of,
        case when jsonb_typeof(x.primary_key) = 'array' then x.primary_key end, case when jsonb_typeof(x.refs) = 'array' then x.refs end, x.state, x.hidden, x.lost, case when jsonb_typeof(x.hides) = 'object' then x.hides end
      from jsonb_to_recordset(${json(rows)}::text::jsonb)
        as x(schema_name text, name text, kind text, about text, row_count double precision, columns jsonb, others jsonb, definition text, uses jsonb, is_part_of jsonb, primary_key jsonb, refs jsonb, state text, hidden jsonb, lost jsonb, hides jsonb)`
  }
  await tx.named('data.catalogue')`update data_connections set catalogue_at = ${to.at}, catalogue_is_cut = ${to.isCut}, catalogue_place = ${json(to.place)}::text::jsonb where org_id = ${tx.orgId} and id = ${connectionId}`
}

/** What follows for each table after somebody chose anew. */
export async function putStandings(tx: OrgTx, connectionId: string, standings: ReadonlyArray<DataTableName & Pick<TableRow, 'state' | 'hidden' | 'lost'>>): Promise<void> {
  for (let from = 0; from < standings.length; from += 1000) {
    const rows = standings.slice(from, from + 1000)
    await tx.named('data.standings')`
      update data_tables t set state = x.state, hidden = x.hidden, lost = x.lost from jsonb_to_recordset(${json(rows)}::text::jsonb) as x(schema text, name text, state text, hidden jsonb, lost jsonb)
      where t.org_id = ${tx.orgId} and t.connection_id = ${connectionId} and t.schema_name = x.schema and t.name = x.name and (t.state, t.hidden, t.lost) is distinct from (x.state, x.hidden, x.lost)`
  }
}

export const putTrusted = (tx: OrgTx, id: string, views: ConnectionRow['trustedViews']) => tx.named('data.trusted')`update data_connections set trusted_views = ${json(views)}::text::jsonb where org_id = ${tx.orgId} and id = ${id}`

// ── the record ───────────────────────────────────────────────────────────────

export interface QuestionRow {
  id: string
  connectionId: string
  connectionName: string
  isThere: boolean
  title: string
  statement: string
  state: DataQuestionState
  reason: DataReason | null
  message: string | null
  person: { id: string | null; name: string | null }
  workspace: { id: string; name: string } | null
  sessionId: string | null
  tables: string[]
  rows: number | null
  statedBytes: number | null
  readBytes: number | null
  usd: number | null
  /** ACR-8: so many calls to a system that is no database. Null for a database. */
  calls: number | null
  ms: number | null
  /** It read a table of which each person sees only their own rows, so its numbers say nothing to others. */
  ownRows: boolean
  /** ACR-3: it was asked for a part of a question over several sources. */
  across: InAcross | null
  at: Date
}
/** A question over several sources, and the part of it. */
export interface InAcross {
  id: string
  part: string
}
export interface NewQuestion {
  id: string
  connectionId: string
  connectionName: string
  userId: string
  workspaceId: string | null
  sessionId: string | null
  /** The chat for which this session worked, when that is another one. */
  chatId: string | null
  title: string
  statement: string
  state: DataQuestionState
  reason?: DataReason
  message?: string
  tables: readonly string[]
  statedBytes: number | null
  /** Of one that runs: so many as it was said to need. */
  calls: number | null
  ownRows: boolean
  /** Nobody waited for it (ACR-9). */
  isProgram: boolean
  across: InAcross | null
  at: Date
}
/** False: there is one with this id. */
export async function insertQuestion(tx: OrgTx, row: NewQuestion): Promise<boolean> {
  const rows = await tx.named('data.question_in')`
    insert into data_questions (org_id, id, connection_id, connection_name, user_id, workspace_id, session_id, chat_id, title, statement, state, reason, message, tables, stated_bytes, calls, own_rows, is_program, across_id, part, asked_at, seen_at)
    values (${tx.orgId}, ${row.id}, ${row.connectionId}, ${row.connectionName}, ${row.userId}, ${row.workspaceId}, ${row.sessionId}, ${row.chatId}, ${row.title}, ${row.statement}, ${row.state}, ${row.reason ?? null}, ${row.message?.slice(0, 2_000) ?? null},
      ${json(row.tables)}::text::jsonb, ${row.statedBytes}, ${row.calls}, ${row.ownRows}, ${row.isProgram}, ${row.across?.id ?? null}, ${row.across?.part ?? null}, ${row.at}, ${row.at}) on conflict do nothing returning 1`
  return rows.length > 0
}

/** Only one that runs ends, and once. */
export async function endQuestion(tx: OrgTx, id: string, to: { state: DataQuestionState; reason: DataReason | null; message: string | null; rows: number | null; readBytes: number | null; usd: number | null; calls: number | null; ms: number | null }): Promise<boolean> {
  const rows = await tx.named('data.question_ends')`
    update data_questions set state = ${to.state}, reason = ${to.reason}, message = ${to.message?.slice(0, 2_000) ?? null}, row_count = ${to.rows}, read_bytes = ${to.readBytes}, usd = ${to.usd}, calls = ${to.calls}, ms = ${to.ms}
    where org_id = ${tx.orgId} and id = ${id} and state = 'running' returning 1`
  return rows.length > 0
}
/** ACR-9: what is known of one that waited for its turn. False: it does not run any more. */
export async function questionGoesOn(tx: OrgTx, id: string, to: { tables: readonly string[]; statedBytes: number | null; calls: number | null }): Promise<boolean> {
  return (await tx.named('data.question_goes_on')`
    update data_questions set tables = ${json(to.tables)}::text::jsonb, stated_bytes = ${to.statedBytes}, calls = ${to.calls} where org_id = ${tx.orgId} and id = ${id} and state = 'running' returning 1`).length > 0
}
/** False: it does not run any more, so nobody goes on with it. */
export async function questionIsWaitedFor(tx: OrgTx, id: string, at: Date): Promise<boolean> {
  return (await tx.named('data.question_seen')`update data_questions set seen_at = ${at} where org_id = ${tx.orgId} and id = ${id} and state = 'running' returning 1`).length > 0
}

/** One after the other, so that two questions at the same moment do not both fit into what is left of a day. */
export const lockDay = (tx: OrgTx, connectionId: string, userId: string) => tx.named('data.day_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-day:${connectionId}:${userId}`}, 0))`

export const dayOf = (at: Date): Date => new Date(at.toISOString().slice(0, 10))
/** A question writes every ten seconds that somebody waits for it. One that did not for so long has lost its program, and is no reason to wait with the next one. */
const WAITED_FOR_MS = 30_000
/** What somebody read there today, with what runs. */
export async function readToday(tx: OrgTx, connectionIds: readonly string[], userId: string, at: Date): Promise<Map<string, { bytes: number; running: number }>> {
  const rows = await tx.named('data.day')<{ id: string; bytes: string; running: number }>`
    select connection_id as id, coalesce(sum(coalesce(read_bytes, stated_bytes, 0)), 0)::text as bytes, count(*) filter (where state = 'running' and seen_at > ${new Date(at.getTime() - WAITED_FOR_MS)})::int as running from data_questions
    where org_id = ${tx.orgId} and connection_id = any(${textArray(connectionIds)}::uuid[]) and user_id = ${userId}::uuid and asked_at >= ${dayOf(at)} and state in ('running', 'ok', 'failed', 'stopped') group by 1`
  return new Map(rows.map(({ id, bytes, running }) => [id, { bytes: Number(bytes), running }]))
}

const dayText = (at: Date): string => at.toISOString().slice(0, 10)
/** ACR-8: so many calls the connection has made on the day of `at`. */
export const callsOn = ({ calls }: Pick<ConnectionRow, 'calls'>, at: Date): number => (calls?.on === dayText(at) ? calls.used : 0)
/** The same, as it is now. */
export async function callsToday(tx: OrgTx, id: string, at: Date): Promise<number> {
  const [row] = await tx.named('data.calls_today')<{ used: number }>`select calls_used as used from data_connections where org_id = ${tx.orgId} and id = ${id} and calls_on = ${dayText(at)}::date`
  return row?.used ?? 0
}
/** Takes so many calls out of the day of a connection, for all who ask it. False: they do not fit any more, and nothing is taken. Two at the same moment do not both get the last ones. */
export async function takeCalls(tx: OrgTx, id: string, { at, calls }: { at: Date; calls: number }): Promise<boolean> {
  const day = dayText(at)
  return (await tx.named('data.calls_take')`
    update data_connections set calls_used = (case when calls_on = ${day}::date then calls_used else 0 end) + ${calls}, calls_on = ${day}::date
    where org_id = ${tx.orgId} and id = ${id} and (calls_on is null or calls_on <= ${day}::date) and (case when calls_on = ${day}::date then calls_used else 0 end) + ${calls} <= day_calls returning 1`).length > 0
}
/** Calls that were made without being taken before, or that were taken and not made (less than 0). Of a day that is over nothing is counted any more. */
export async function countCalls(tx: OrgTx, id: string, { at, calls }: { at: Date; calls: number }): Promise<void> {
  if (calls === 0) return
  const day = dayText(at)
  await tx.named('data.calls_count')`
    update data_connections set calls_used = greatest(0, (case when calls_on = ${day}::date then calls_used else 0 end) + ${calls}), calls_on = ${day}::date
    where org_id = ${tx.orgId} and id = ${id} and max_calls is not null and (calls_on is null or calls_on <= ${day}::date)`
}

const questionColumns = (tx: OrgTx): SqlFragment => tx.fragment`
  q.id, q.connection_id as "connectionId", q.connection_name as "connectionName", exists (select 1 from data_connections c where c.org_id = q.org_id and c.id = q.connection_id) as "isThere", q.title, q.statement, q.state, q.reason, q.message,
  jsonb_build_object('id', q.user_id, 'name', (select u.display_name from users u where u.id = q.user_id)) as person,
  (select jsonb_build_object('id', w.id, 'name', w.name) from workspaces w where w.org_id = q.org_id and w.id = q.workspace_id) as workspace, q.session_id as "sessionId", q.tables, q.row_count as rows,
  q.stated_bytes::float8 as "statedBytes", q.read_bytes::float8 as "readBytes", q.usd::float8 as usd, q.calls, q.ms, q.own_rows as "ownRows",
  case when q.across_id is not null then jsonb_build_object('id', q.across_id, 'part', q.part) end as across, q.asked_at as at`

export async function questionById(tx: OrgTx, id: string): Promise<QuestionRow | null> {
  const [row] = await tx.named('data.question')<QuestionRow>`select ${questionColumns(tx)} from data_questions q where q.org_id = ${tx.orgId} and q.id = ${id}`
  return row ? { ...row } : null
}

/** What each source was asked for a question over several of them, without the keys and values that went with it, by the id of its connection. */
export async function statementsAcross(tx: OrgTx, acrossId: string): Promise<Record<string, string[]>> {
  const rows = await tx.named('data.statements_across')<{ id: string; statements: string[] }>`
    select connection_id as id, jsonb_agg(distinct statement) as statements from data_questions where org_id = ${tx.orgId} and across_id = ${acrossId} and state = 'ok' group by connection_id`
  return Object.fromEntries(rows.map(({ id, statements }) => [id, statements]))
}

export interface QuestionPage {
  connectionId?: string
  workspaceId?: string
  sessionId?: string
  /** Only what this person asked. */
  askedBy?: string
  /** Only those of this part of a question over several sources. */
  across?: InAcross
  state?: DataQuestionState
  query?: string
  after?: { at: Date; id: string }
  limit: number
  /** Only of connections that are open for them. */
  asker: Asker
}
export async function pageOfQuestions(tx: OrgTx, { connectionId, workspaceId, sessionId, askedBy, across, state, query, after, limit, asker }: QuestionPage): Promise<QuestionRow[]> {
  const rows = await tx.named('data.questions_page')<QuestionRow>`
    select ${questionColumns(tx)} from data_questions q
    where q.org_id = ${tx.orgId} and (${connectionId ?? null}::uuid is null or q.connection_id = ${connectionId ?? null}::uuid) and (${workspaceId ?? null}::uuid is null or q.workspace_id = ${workspaceId ?? null}::uuid)
      and (${sessionId ?? null}::text is null or q.session_id = ${sessionId ?? null}::text) and (${askedBy ?? null}::uuid is null or q.user_id = ${askedBy ?? null}::uuid) and (${state ?? null}::text is null or q.state = ${state ?? null}::text)
      and (${across?.id ?? null}::uuid is null or (q.across_id = ${across?.id ?? null}::uuid and q.part = ${across?.part ?? null}::text))
      and ${holdsWords(tx, tx.fragment`concat_ws(' ', q.title, q.statement)`, query)} and (${asker.manages} or exists (select 1 from data_connections c where c.org_id = q.org_id and c.id = q.connection_id and ${isOpenFor(tx, asker)}))
      and (${after?.at ?? null}::timestamptz is null or (q.asked_at, q.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by q.asked_at desc, q.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

/** Questions whose program was stopped. */
export const forgottenQuestions = (tx: Tx, before: Date, limit: number) => tx.named('data.forgotten')<{ orgId: string; id: string }>`
  select org_id as "orgId", id from data_questions where state = 'running' and seen_at < ${before} order by seen_at limit ${limit}`
/** False: somebody waits for it after all, or ended it. What it was said to read still counts for the day: nobody knows what the warehouse did. */
export async function endForgotten(tx: OrgTx, id: string, before: Date, message: string): Promise<boolean> {
  return (await tx.named('data.forgotten_ends')`
    update data_questions set state = 'stopped', reason = 'connection_lost', message = ${message} where org_id = ${tx.orgId} and id = ${id} and state = 'running' and seen_at < ${before} returning 1`).length > 0
}
export async function dropOldQuestions(tx: Tx, before: Date, limit: number): Promise<number> {
  return (await tx.named('data.old')`delete from data_questions where (org_id, id) in (select org_id, id from data_questions where asked_at < ${before} order by asked_at limit ${limit}) returning 1`).length
}
