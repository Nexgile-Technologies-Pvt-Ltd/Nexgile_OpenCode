/**
 * The plugins of an organisation in the database (CTL-14; migration org_plugins, docs/cloud/plugin-rules.md). What may be done with them is in service.ts. Every
 * function runs in the organisation's transaction, except `claimDue`.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import {
  type LibraryScanReport, ORG_PLUGIN_LIMITS as L, type OrgPlugin, type OrgPluginDetail, type OrgPluginFrom, type OrgPluginMarketplace, type OrgPluginProblem, type OrgPluginQuery, type OrgPluginRules, type OrgPluginStanding,
  type OrgPluginVersion, PluginBrings, type PluginTrouble, type PluginsAllowed, type PluginRulesToHold,
} from '@nexgile/platform-client'
import type { RunnerPluginTroubles as Troubles } from '@nexgile/platform-client/internal'
import { changesBetween } from '@nexgile/shared/plugins/changes'
import type { z } from 'zod'
import { isOpenOrg } from '../../authz/halted.ts'
import { ranSince } from '../rule-sets/older.ts'
import type { CheckedPlugin } from './check.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

const PERSON = (tx: OrgTx, u: SqlFragment) => tx.fragment`coalesce(nullif(trim(${u}.display_name), ''), ${u}.primary_email::text, '')`
const person = (id: string | null, name: string | null): { id: string; name: string } | null => (id ? { id, name: (name ?? '').slice(0, 200) } : null)
const iso = (at: Date | null): string | null => at?.toISOString() ?? null
/** What holds: of a marketplace that is forbidden nothing may be used, whatever somebody said about one of its plugins. */
const HOLDS = (tx: OrgTx) => tx.fragment`case when m.standing = 'forbidden' then 'forbidden' else p.standing end`

/** One change of this list after the other, so that no two people write over each other, and nothing waits for the other in a circle. */
export const holdList = async (tx: OrgTx): Promise<void> => {
  await tx.named('org_plugins.lock')`select pg_advisory_xact_lock(hashtextextended(${`org-plugins:${tx.orgId}`}, 0))`
}

// ── which plugins may be used at all ─────────────────────────────────────────

export interface RulesRow {
  allowed: PluginsAllowed
  revision: number
  stamp: number
  changedBy: string | null
  changedByName: string | null
  changedAt: Date | null
}
const NOTHING_SAID: RulesRow = { allowed: 'all', revision: 1, stamp: 0, changedBy: null, changedByName: null, changedAt: null }

export async function readRules(tx: OrgTx): Promise<RulesRow> {
  const [row] = await tx.named('org_plugins.rules')<RulesRow>`
    select r.allowed, r.revision, r.stamp::float8 as stamp, r.changed_by::text as "changedBy", ${PERSON(tx, tx.fragment`u`)} as "changedByName", r.changed_at as "changedAt"
    from org_plugin_rules r left join users u on u.id = r.changed_by where r.org_id = ${tx.orgId}`
  return row ?? NOTHING_SAID
}

export async function saveAllowed(tx: OrgTx, allowed: PluginsAllowed, by: string | null, at: Date): Promise<void> {
  await tx.named('org_plugins.allow')`
    insert into org_plugin_rules (org_id, allowed, revision, stamped_at, changed_by, changed_at) values (${tx.orgId}, ${allowed}, 2, ${at}, ${by}::uuid, ${at})
    on conflict (org_id) do update set allowed = excluded.allowed, revision = org_plugin_rules.revision + 1, stamp = org_plugin_rules.stamp + 1, stamped_at = excluded.stamped_at, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

/** Something changed that a workspace has to hold: each one hears of it with its next heartbeat. */
export async function newStamp(tx: OrgTx, at: Date): Promise<void> {
  await tx.named('org_plugins.stamp')`insert into org_plugin_rules (org_id, stamped_at) values (${tx.orgId}, ${at}) on conflict (org_id) do update set stamp = org_plugin_rules.stamp + 1, stamped_at = excluded.stamped_at`
}

/** Null: the organisation has never said anything about plugins. */
export async function stampOf(tx: OrgTx): Promise<number | null> {
  const [row] = await tx.named('org_plugins.stamp_now')<{ stamp: number }>`select stamp::float8 as stamp from org_plugin_rules where org_id = ${tx.orgId}`
  return row?.stamp ?? null
}

export async function countsOf(tx: OrgTx): Promise<OrgPluginRules['counts']> {
  const [row] = await tx.named('org_plugins.counts')<OrgPluginRules['counts']>`
    select count(*) filter (where holds = 'everybody')::int as everybody, count(*) filter (where holds = 'recommended')::int as recommended, count(*) filter (where holds = 'allowed')::int as allowed,
      count(*) filter (where holds = 'forbidden')::int as forbidden, count(*) filter (where holds is null)::int as waiting, count(*) filter (where holds <> 'forbidden' and newest > used)::int as news
    from (select ${HOLDS(tx)} as holds, p.newest, p.used from org_plugins p left join org_plugin_marketplaces m on m.org_id = p.org_id and m.id = p.marketplace_id where p.org_id = ${tx.orgId}) x`
  return row!
}

/** Workspaces that run, and those that do not hold what is said here: their machine is too old for it (`too_old`), or has not heard of the last change yet. */
export async function heldWhere(tx: OrgTx, at: Date): Promise<OrgPluginRules['workspaces']> {
  const rows = await tx.named('org_plugins.held')<{ id: string | null; name: string | null; isOld: boolean | null; running: number }>`
    with running as (
      select w.id, w.name, h.plugins_stamp >= r.stamp as holds, h.plugins_stamp is null and r.stamped_at < ${ranSince(at)} and w.state_changed_at < ${ranSince(at)} as is_old
      from workspaces w join org_plugin_rules r on r.org_id = w.org_id left join workspace_rules_held h on h.org_id = w.org_id and h.workspace_id = w.id
      where w.org_id = ${tx.orgId} and w.state = 'running' and w.kind not in ('environment_build', 'code_index'))
    select b.id::text as id, b.name, b.is_old as "isOld", n.n as running
    from (select count(*)::int as n from running) n left join (select id, name, is_old from running where holds is not true order by lower(name), id limit 20) b on true`
  return { running: rows[0]?.running ?? 0, behind: rows.flatMap(({ id, name, isOld }) => (id ? [{ id, name: (name ?? '').slice(0, 200), why: isOld ? ('too_old' as const) : ('not_yet' as const) }] : [])) }
}

// ── marketplaces ─────────────────────────────────────────────────────────────

export interface MarketRow {
  id: string
  address: string
  ref: string | null
  path: string
  place: string
  name: string
  standing: 'allowed' | 'forbidden' | null
  leftOut: Array<{ name: string; words: string }>
  problem: OrgPluginProblem | null
  tries: number
  readAt: Date | null
  askedAt: Date | null
  revision: number
}
const MARKET = (tx: OrgTx) => tx.fragment`
  m.id::text as id, m.address, m.ref, m.path, m.place, m.name, m.standing, m.left_out as "leftOut", m.problem, m.tries, m.read_at as "readAt", m.asked_at as "askedAt", m.revision`

export async function listMarkets(tx: OrgTx, id: string | null = null): Promise<OrgPluginMarketplace[]> {
  const rows = await tx.named('org_plugins.markets')<MarketRow & { plugins: number; news: number }>`
    select ${MARKET(tx)}, coalesce(c.plugins, 0)::int as plugins, coalesce(c.news, 0)::int as news
    from org_plugin_marketplaces m
      left join (select marketplace_id, count(*) as plugins, count(*) filter (where standing is distinct from 'forbidden' and newest > coalesce(used, 0)) as news from org_plugins
        where org_id = ${tx.orgId} and marketplace_id is not null group by marketplace_id) c on c.marketplace_id = m.id
    where m.org_id = ${tx.orgId} and (${id}::uuid is null or m.id = ${id}::uuid) order by lower(m.name), m.id`
  return rows.map(({ id: own, name, address, standing, readAt, askedAt, plugins, news, leftOut, problem, revision }) => ({
    id: own, name, address, standing, state: standing !== 'forbidden' && (askedAt || (!readAt && !problem)) ? 'reading' : 'read', plugins, news: standing === 'forbidden' ? 0 : news, leftOut, problem, readAt: iso(readAt), revision,
  }))
}

export async function findMarket(tx: OrgTx, id: string, hold = false): Promise<MarketRow | null> {
  const [row] = await tx.named('org_plugins.market')<MarketRow>`select ${MARKET(tx)} from org_plugin_marketplaces m where m.org_id = ${tx.orgId} and m.id = ${id} ${hold ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}
export async function marketAt(tx: OrgTx, place: string): Promise<string | null> {
  const [row] = await tx.named('org_plugins.market_at')<{ id: string }>`select id::text as id from org_plugin_marketplaces where org_id = ${tx.orgId} and place = ${place}`
  return row?.id ?? null
}
export async function countMarkets(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('org_plugins.market_count')<{ n: number }>`select count(*)::int as n from org_plugin_marketplaces where org_id = ${tx.orgId}`
  return row!.n
}
export async function insertMarket(tx: OrgTx, m: Pick<MarketRow, 'id' | 'address' | 'ref' | 'path' | 'place' | 'name' | 'standing'>, next: Date | null, by: string | null, at: Date): Promise<void> {
  await tx.named('org_plugins.market_insert')`
    insert into org_plugin_marketplaces (org_id, id, address, ref, path, place, name, standing, next_at, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${m.id}, ${m.address}, ${m.ref}, ${m.path}, ${m.place}, ${m.name}, ${m.standing}, ${next}, ${by}::uuid, ${at}, ${by}::uuid, ${at})`
}
export async function saveMarketStanding(tx: OrgTx, id: string, standing: 'allowed' | 'forbidden' | null, by: string | null, at: Date): Promise<void> {
  await tx.named('org_plugins.market_standing')`
    update org_plugin_marketplaces set standing = ${standing}::text, next_at = case when ${standing}::text = 'forbidden' then null else coalesce(next_at, ${at}) end, revision = revision + 1, updated_by = ${by}::uuid, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}
/** What a look found. `name` null: it could not be read, and stays as it was. */
export async function saveMarketLook(tx: OrgTx, id: string, to: { name: string | null; leftOut: MarketRow['leftOut'] | null; problem: OrgPluginProblem | null; tries: number; readAt: Date | null; next: Date | null }): Promise<void> {
  await tx.named('org_plugins.market_look')`
    update org_plugin_marketplaces set name = coalesce(${to.name}, name), left_out = coalesce((${to.leftOut && { list: to.leftOut }}::jsonb)->'list', left_out), problem = ${to.problem}::jsonb, tries = ${to.tries}, asked_at = null, read_at = coalesce(${to.readAt}::timestamptz, read_at),
      next_at = case when standing = 'forbidden' then null else ${to.next}::timestamptz end
    where org_id = ${tx.orgId} and id = ${id}`
}
/** Somebody asked for a look: until it is over the page says that it is being read. */
export async function readAgain(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('org_plugins.market_again')`update org_plugin_marketplaces set asked_at = ${at}, next_at = least(next_at, ${new Date(at.getTime() + 3_600_000)}::timestamptz) where org_id = ${tx.orgId} and id = ${id}`
}
export async function deleteMarket(tx: OrgTx, id: string): Promise<void> {
  await tx.named('org_plugins.market_delete')`delete from org_plugin_marketplaces where org_id = ${tx.orgId} and id = ${id}`
}

// ── plugins ──────────────────────────────────────────────────────────────────

export interface PluginRow {
  id: string
  name: string
  description: string
  standing: OrgPluginStanding | null
  ownStanding: boolean
  came: 'file' | 'repository' | 'marketplace' | 'nowhere'
  fileName: string | null
  address: string | null
  ref: string | null
  path: string
  marketplaceId: string | null
  used: number | null
  newest: number
  seen: string | null
  problem: OrgPluginProblem | null
  tries: number
  revision: number
}
const PLUGIN = (tx: OrgTx) => tx.fragment`
  p.id::text as id, p.name, p.description, p.standing, p.own_standing as "ownStanding", p.came, p.file_name as "fileName", p.address, p.ref, p.path, p.marketplace_id::text as "marketplaceId", p.used, p.newest, p.seen, p.problem, p.tries, p.revision`

interface ListRow extends PluginRow {
  holds: OrgPluginStanding | null
  marketName: string | null
  marketAddress: string | null
  updatedAt: Date
  updatedBy: string | null
  updatedByName: string | null
  troubles: number
  usedVersion: string | null
  usedBrings: unknown
  usedFiles: Record<string, string> | null
  newestVersion: string | null
  newestBrings: unknown
  newestFiles: Record<string, string> | null
  newestHigh: number | null
  total: number
}

const NO_BRINGS: PluginBrings = { hooks: [], commands: [], agents: [], skills: [], sources: [], addresses: [], programs: [], scripts: [], binaries: [], instructs: false, more: 0 }
/** What was kept, as this version of the program knows it. */
const bringsOf = (stored: unknown): PluginBrings => PluginBrings.safeParse(stored).data ?? { ...NO_BRINGS, more: 1 }

const fromOf = (r: ListRow): OrgPluginFrom => {
  if (r.came === 'file') return { kind: 'file', name: r.fileName ?? '' }
  if (r.came === 'nowhere') return { kind: 'nowhere', address: r.address }
  if (r.came === 'marketplace' && r.marketplaceId) return { kind: 'marketplace', id: r.marketplaceId, name: r.marketName ?? '', address: r.marketAddress ?? '' }
  return { kind: 'repository', address: r.address ?? '', ref: r.ref, path: r.path }
}

function pluginJson(r: ListRow): OrgPlugin {
  const isNews = r.newest > (r.used ?? 0) && r.holds !== 'forbidden'
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    standing: r.holds,
    from: fromOf(r),
    used: r.used === null ? null : { number: r.used, version: r.usedVersion },
    news: !isNews || !r.newestFiles ? null : {
      number: r.newest,
      version: r.newestVersion,
      changes: changesBetween(r.used === null ? null : { brings: bringsOf(r.usedBrings), files: r.usedFiles ?? {} }, { brings: bringsOf(r.newestBrings), files: r.newestFiles }),
      risky: r.newestHigh ?? 0,
    },
    problem: r.problem,
    troubles: r.troubles,
    revision: r.revision,
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: person(r.updatedBy, r.updatedByName),
  }
}

const select = (tx: OrgTx, where: SqlFragment, rest: SqlFragment) => tx.named('org_plugins.list')<ListRow>`
  with found as (
    select ${PLUGIN(tx)}, ${HOLDS(tx)} as holds, m.name as "marketName", m.address as "marketAddress", p.updated_at as "updatedAt", p.updated_by as updater, count(*) over ()::int as total
    from org_plugins p left join org_plugin_marketplaces m on m.org_id = p.org_id and m.id = p.marketplace_id
    where p.org_id = ${tx.orgId} and ${where} order by p.name ${rest}
  )
  select f.*, f.updater::text as "updatedBy", ${PERSON(tx, tx.fragment`e`)} as "updatedByName",
    (select count(distinct t.workspace_id)::int from org_plugin_troubles t where t.org_id = ${tx.orgId} and t.plugin_id = f.id::uuid and t.number = f.used) as troubles,
    u.version as "usedVersion", case when f.newest > u.number then u.brings end as "usedBrings", case when f.newest > u.number then u.files end as "usedFiles",
    n.version as "newestVersion", n.brings as "newestBrings", n.files as "newestFiles", (n.scan->'counts'->>'high')::int as "newestHigh"
  from found f
    left join users e on e.id = f.updater
    left join org_plugin_versions u on u.org_id = ${tx.orgId} and u.plugin_id = f.id::uuid and u.number = f.used
    left join org_plugin_versions n on n.org_id = ${tx.orgId} and n.plugin_id = f.id::uuid and n.number = f.newest and f.newest > coalesce(f.used, 0)
  order by f.name`

export async function listPlugins(tx: OrgTx, { q, show, marketplaceId, offset }: z.output<typeof OrgPluginQuery>): Promise<{ plugins: OrgPlugin[]; total: number }> {
  const where = tx.fragment`${holdsWords(tx, tx.fragment`concat_ws(' ', p.name, p.description)`, q)} and (${marketplaceId ?? null}::uuid is null or p.marketplace_id = ${marketplaceId ?? null}::uuid)
    and (${show ?? null}::text is null or case ${show ?? null}::text when 'waiting' then ${HOLDS(tx)} is null when 'news' then ${HOLDS(tx)} <> 'forbidden' and p.newest > p.used else ${HOLDS(tx)} = ${show ?? null}::text end)`
  const rows = await select(tx, where, tx.fragment`limit ${L.page} offset ${offset}`)
  return { plugins: rows.map(pluginJson), total: rows[0]?.total ?? (offset === 0 ? 0 : (await select(tx, where, tx.fragment`limit 1`))[0]?.total ?? 0) }
}

export async function getPlugin(tx: OrgTx, id: string): Promise<OrgPlugin | null> {
  const [row] = await select(tx, tx.fragment`p.id = ${id}`, tx.fragment``)
  return row ? pluginJson(row) : null
}

/** The row, with what holds for it, held until the change is through. */
export async function findPlugin(tx: OrgTx, by: { id: string } | { name: string }, hold = false): Promise<(PluginRow & { isMarketForbidden: boolean }) | null> {
  const [row] = await tx.named('org_plugins.find')<PluginRow & { isMarketForbidden: boolean }>`
    select ${PLUGIN(tx)}, coalesce((select m.standing = 'forbidden' from org_plugin_marketplaces m where m.org_id = p.org_id and m.id = p.marketplace_id), false) as "isMarketForbidden"
    from org_plugins p where p.org_id = ${tx.orgId} and ${'id' in by ? tx.fragment`p.id = ${by.id}` : tx.fragment`p.name = ${by.name}`} ${hold ? tx.fragment`for update of p` : tx.fragment``}`
  return row ?? null
}
export async function pluginsOfMarket(tx: OrgTx, marketplaceId: string): Promise<PluginRow[]> {
  return tx.named('org_plugins.of_market')<PluginRow>`select ${PLUGIN(tx)} from org_plugins p where p.org_id = ${tx.orgId} and p.marketplace_id = ${marketplaceId} order by p.name`
}
export async function countPlugins(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('org_plugins.count')<{ n: number }>`select count(*)::int as n from org_plugins where org_id = ${tx.orgId}`
  return row!.n
}

export type NewPlugin = Pick<PluginRow, 'id' | 'name' | 'description' | 'standing' | 'came' | 'fileName' | 'address' | 'ref' | 'path' | 'marketplaceId'> & { next: Date | null }
export async function insertPlugin(tx: OrgTx, p: NewPlugin, by: string | null, at: Date): Promise<void> {
  await tx.named('org_plugins.insert')`
    insert into org_plugins (org_id, id, name, description, standing, own_standing, came, file_name, address, ref, path, marketplace_id, next_at, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${p.id}, ${p.name}, ${p.description}, ${p.standing}, ${p.standing !== null}, ${p.came}, ${p.fileName}, ${p.address}, ${p.ref}, ${p.path}, ${p.marketplaceId}::uuid, ${p.next}, ${by}::uuid, ${at}, ${by}::uuid, ${at})`
}
/** Where it comes from now, when that is another place. */
export async function savePlace(tx: OrgTx, id: string, p: Pick<PluginRow, 'came' | 'fileName' | 'address' | 'ref' | 'path' | 'marketplaceId'> & { next: Date | null }): Promise<void> {
  await tx.named('org_plugins.place')`
    update org_plugins set came = ${p.came}, file_name = ${p.fileName}, address = ${p.address}, ref = ${p.ref}, path = ${p.path}, marketplace_id = ${p.marketplaceId}::uuid, next_at = ${p.next}, seen = null, problem = null, tries = 0
    where org_id = ${tx.orgId} and id = ${id}`
}
export async function saveLook(tx: OrgTx, id: string, to: { seen?: string | null; problem: OrgPluginProblem | null; tries: number; next: Date | null }): Promise<void> {
  await tx.named('org_plugins.look')`
    update org_plugins set seen = ${to.seen === undefined ? tx.fragment`seen` : tx.fragment`${to.seen}`}, problem = ${to.problem}::jsonb, tries = ${to.tries}, next_at = ${to.next}::timestamptz where org_id = ${tx.orgId} and id = ${id}`
}
export async function saveStanding(tx: OrgTx, id: string, to: { standing: OrgPluginStanding | null; used: number | null; isOwn: boolean }, by: string | null, at: Date): Promise<void> {
  await tx.named('org_plugins.save')`
    update org_plugins set standing = ${to.standing}, own_standing = ${to.isOwn}, used = ${to.used}, revision = revision + 1, updated_by = ${by}::uuid, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}
/** Somebody allowed a marketplace: what nobody has said anything about is allowed in the version that was read. */
export async function allowRest(tx: OrgTx, marketplaceId: string, by: string | null, at: Date): Promise<Array<{ id: string; name: string; used: number }>> {
  const rows = await tx.named('org_plugins.allow_rest')<{ id: string; name: string; used: number }>`
    update org_plugins set standing = 'allowed', used = newest, revision = revision + 1, updated_by = ${by}::uuid, updated_at = ${at}
    where org_id = ${tx.orgId} and marketplace_id = ${marketplaceId} and standing is null and newest >= 1 returning id::text as id, name, used`
  await tx.named('org_plugins.took_rest')`
    update org_plugin_versions v set taken_by = ${by}::uuid, taken_at = ${at} from org_plugins p
    where v.org_id = ${tx.orgId} and p.org_id = v.org_id and p.id = v.plugin_id and p.id = any(${`{${rows.map(({ id }) => id).join(',')}}`}::uuid[]) and v.number = p.used`
  return rows
}
/** What was said about a marketplace is taken back: what nobody has said anything about on its own waits again. */
export async function waitRest(tx: OrgTx, marketplaceId: string, by: string | null, at: Date): Promise<void> {
  await tx.named('org_plugins.wait_rest')`
    update org_plugins set standing = null, used = null, revision = revision + 1, updated_by = ${by}::uuid, updated_at = ${at}
    where org_id = ${tx.orgId} and marketplace_id = ${marketplaceId} and standing is not null and not own_standing`
}

// ── versions ─────────────────────────────────────────────────────────────────

export interface NewVersion {
  pluginId: string
  number: number
  commit: string | null
  objectId: string
  plugin: CheckedPlugin
}
export async function insertVersion(tx: OrgTx, v: NewVersion, by: string | null, at: Date): Promise<void> {
  const { plugin } = v
  await tx.named('org_plugins.version_insert')`
    insert into org_plugin_versions (org_id, plugin_id, number, version, commit_id, object_id, sha256, content_hash, tar_bytes, bytes, files, marks, brings, scan, found_by, found_at)
    values (${tx.orgId}, ${v.pluginId}, ${v.number}, ${plugin.version}, ${v.commit}, ${v.objectId}, ${plugin.sha256}, ${plugin.contentHash}, ${plugin.tar.byteLength}, ${plugin.bytes}, ${plugin.files}::jsonb, (${{ list: plugin.marks }}::jsonb)->'list',
      ${plugin.brings}::jsonb, ${plugin.scan}::jsonb, ${by}::uuid, ${at})`
  await tx.named('org_plugins.newest')`update org_plugins set newest = ${v.number}, description = ${plugin.description}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${v.pluginId}`
}
/** The versions of a marketplace of which nobody has heard yet, and of each only the newest one. From now on somebody has. */
export async function newlyTold(tx: OrgTx, marketplaceId: string): Promise<Array<{ id: string; name: string; number: number; version: string | null; waits: boolean }>> {
  return tx.named('org_plugins.newly_told')`
    with told as (update org_plugins p set told = newest where p.org_id = ${tx.orgId} and p.marketplace_id = ${marketplaceId} and p.newest > p.told
      returning p.id, p.name, p.newest, p.newest > coalesce(p.used, 0) and p.standing is distinct from 'forbidden' as waits)
    select t.id::text as id, t.name, t.newest as number, v.version, t.waits from told t join org_plugin_versions v on v.org_id = ${tx.orgId} and v.plugin_id = t.id and v.number = t.newest order by t.name`
}
export async function takeVersion(tx: OrgTx, pluginId: string, number: number, by: string | null, at: Date): Promise<boolean> {
  const rows = await tx.named('org_plugins.take')`update org_plugin_versions set taken_by = ${by}::uuid, taken_at = ${at} where org_id = ${tx.orgId} and plugin_id = ${pluginId} and number = ${number} returning 1`
  return rows.length > 0
}
export async function contentOf(tx: OrgTx, pluginId: string, number: number): Promise<string | null> {
  const [row] = await tx.named('org_plugins.content')<{ hash: string }>`select content_hash as hash from org_plugin_versions where org_id = ${tx.orgId} and plugin_id = ${pluginId} and number = ${number}`
  return row?.hash ?? null
}
/** Versions that nobody needs any more: all but the newest ten and the one that is used. */
export async function dropOldVersions(tx: OrgTx, pluginId: string): Promise<string[]> {
  const rows = await tx.named('org_plugins.old_versions')<{ objectId: string }>`
    delete from org_plugin_versions v using org_plugins p where v.org_id = ${tx.orgId} and v.plugin_id = ${pluginId} and p.org_id = v.org_id and p.id = v.plugin_id and v.number is distinct from p.used
      and v.number not in (select number from org_plugin_versions where org_id = ${tx.orgId} and plugin_id = ${pluginId} order by number desc limit ${L.versions}) returning v.object_id::text as "objectId"`
  return rows.map(({ objectId }) => objectId)
}
/** The plugins go, and each version with them. Answers the objects that nobody needs any more. */
export async function deletePlugins(tx: OrgTx, ids: readonly string[]): Promise<string[]> {
  const all = `{${ids.join(',')}}`
  const rows = await tx.named('org_plugins.objects')<{ objectId: string }>`select object_id::text as "objectId" from org_plugin_versions where org_id = ${tx.orgId} and plugin_id = any(${all}::uuid[])`
  await tx.named('org_plugins.delete')`delete from org_plugins where org_id = ${tx.orgId} and id = any(${all}::uuid[])`
  return rows.map(({ objectId }) => objectId)
}

export async function versionsOf(tx: OrgTx, pluginId: string): Promise<OrgPluginVersion[]> {
  const rows = await tx.named('org_plugins.versions')<{
    number: number; version: string | null; sha256: string; bytes: number; files: number; brings: unknown; scan: LibraryScanReport; commit: string | null; foundAt: Date; foundBy: string | null; foundByName: string | null; takenAt: Date | null; takenBy: string | null; takenByName: string | null
  }>`
    select v.number, v.version, v.sha256, v.bytes::float8 as bytes, (select count(*)::int from jsonb_object_keys(v.files)) as files, v.brings, v.scan, v.commit_id as commit, v.found_at as "foundAt", v.found_by::text as "foundBy",
      ${PERSON(tx, tx.fragment`f`)} as "foundByName", v.taken_at as "takenAt", v.taken_by::text as "takenBy", ${PERSON(tx, tx.fragment`t`)} as "takenByName"
    from org_plugin_versions v left join users f on f.id = v.found_by left join users t on t.id = v.taken_by where v.org_id = ${tx.orgId} and v.plugin_id = ${pluginId} order by v.number desc`
  return rows.map(({ foundBy, foundByName, takenBy, takenByName, foundAt, takenAt, brings, ...rest }) => ({
    ...rest, brings: bringsOf(brings), foundAt: foundAt.toISOString(), foundBy: person(foundBy, foundByName), takenAt: iso(takenAt), takenBy: person(takenBy, takenByName),
  }))
}

// ── what workspaces say ──────────────────────────────────────────────────────

export async function troublesOf(tx: OrgTx, pluginId: string): Promise<OrgPluginDetail['troubles']> {
  const rows = await tx.named('org_plugins.troubles')<{ id: string; name: string; what: PluginTrouble; words: string; at: Date }>`
    select w.id::text as id, w.name, t.what, t.words, t.at from org_plugin_troubles t join org_plugins p on p.org_id = t.org_id and p.id = t.plugin_id and p.used = t.number join workspaces w on w.org_id = t.org_id and w.id = t.workspace_id
    where t.org_id = ${tx.orgId} and t.plugin_id = ${pluginId} order by t.at desc, w.id limit 100`
  return rows.map(({ id, name, what, words, at }) => ({ workspace: { id, name: name.slice(0, 200) }, what, words, at: at.toISOString() }))
}

/** All that is wrong in a workspace now. Answers what was not wrong before: somebody hears of that. */
export async function saveTroubles(tx: OrgTx, workspaceId: string, troubles: Troubles['troubles'], at: Date): Promise<Array<{ pluginId: string; name: string; what: PluginTrouble; words: string }>> {
  const all = { list: troubles }
  await tx.named('org_plugins.troubles_over')`
    delete from org_plugin_troubles t where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId}
      and not exists (select 1 from jsonb_array_elements((${all}::jsonb)->'list') e where (e->>'id')::uuid = t.plugin_id and e->>'what' = t.what and (e->>'number')::int = t.number)`
  return tx.named('org_plugins.troubles_new')<{ pluginId: string; name: string; what: PluginTrouble; words: string }>`
    with said as (select distinct on (p.id, e->>'what') p.id, p.name, e->>'what' as what, (e->>'number')::int as number, left(coalesce(e->>'words', ''), 300) as words
      from jsonb_array_elements((${all}::jsonb)->'list') e join org_plugins p on p.org_id = ${tx.orgId} and p.id = (e->>'id')::uuid and p.used = (e->>'number')::int order by p.id, e->>'what'),
    kept as (insert into org_plugin_troubles (org_id, plugin_id, workspace_id, what, number, words, at) select ${tx.orgId}, id, ${workspaceId}, what, number, words, ${at} from said on conflict do nothing returning plugin_id, what)
    select s.id::text as "pluginId", s.name, s.what, s.words from said s join kept k on k.plugin_id = s.id and k.what = s.what order by s.name`
}

// ── what a workspace gets ────────────────────────────────────────────────────

export async function rulesToHold(tx: OrgTx): Promise<PluginRulesToHold> {
  const [about] = await tx.named('org_plugins.organization')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  const { allowed, stamp } = await readRules(tx)
  const plugins = await tx.named('org_plugins.to_hold')<PluginRulesToHold['plugins'][number]>`
    select p.id::text as id, p.name, p.standing, p.description, v.version, v.number, v.sha256, v.content_hash as "contentHash", v.tar_bytes::float8 as bytes, v.brings->'programs' as programs
    from org_plugins p join org_plugin_versions v on v.org_id = p.org_id and v.plugin_id = p.id and v.number = p.used left join org_plugin_marketplaces m on m.org_id = p.org_id and m.id = p.marketplace_id
    where p.org_id = ${tx.orgId} and p.standing <> 'forbidden' and m.standing is distinct from 'forbidden' order by p.name limit ${L.plugins}`
  const forbidden = await tx.named('org_plugins.forbidden')<PluginRulesToHold['forbidden'][number]>`
    select p.name, case when p.came in ('repository', 'nowhere') and p.path = '' then p.address end as address, coalesce(v.marks, '[]'::jsonb) as files
    from org_plugins p left join org_plugin_marketplaces m on m.org_id = p.org_id and m.id = p.marketplace_id left join org_plugin_versions v on v.org_id = p.org_id and v.plugin_id = p.id and v.number = p.newest
    where p.org_id = ${tx.orgId} and (p.standing = 'forbidden' or m.standing = 'forbidden') order by p.name limit ${L.plugins}`
  const places = await tx.named('org_plugins.forbidden_markets')<{ address: string }>`select address from org_plugin_marketplaces where org_id = ${tx.orgId} and standing = 'forbidden' order by place`
  return { stamp, allowed, organization: (about?.name ?? '').slice(0, 200), plugins, forbidden, forbiddenMarketplaces: places.map(({ address }) => address) }
}

/** The object of a version that somebody may read now: the one that is used. */
export async function usedBundle(tx: OrgTx, pluginId: string, number: number): Promise<{ objectId: string; sha256: string; bytes: number } | null> {
  const [row] = await tx.named('org_plugins.bundle')<{ objectId: string; sha256: string; bytes: number }>`
    select v.object_id::text as "objectId", v.sha256, v.tar_bytes::float8 as bytes from org_plugins p join org_plugin_versions v on v.org_id = p.org_id and v.plugin_id = p.id and v.number = p.used
      left join org_plugin_marketplaces m on m.org_id = p.org_id and m.id = p.marketplace_id
    where p.org_id = ${tx.orgId} and p.id = ${pluginId} and p.used = ${number} and p.standing <> 'forbidden' and m.standing is distinct from 'forbidden'`
  return row ?? null
}

/** The sets of rules that name a plugin (CTL-6). */
export async function setsWith(tx: OrgTx, name: string): Promise<OrgPluginDetail['sets']> {
  return tx.named('org_plugins.sets')<OrgPluginDetail['sets'][number]>`
    select id::text as id, name::text as name, coalesce(rules->'givenPlugins' ? ${name}, false) as gives from org_rule_sets
    where org_id = ${tx.orgId} and (rules->'givenPlugins' ? ${name} or rules->'plugins' ? ${name}) order by lower(name::text), id limit 200`
}

// ── the daily look ───────────────────────────────────────────────────────────

export interface Due {
  orgId: string
  kind: 'marketplace' | 'plugin'
  id: string
}
/** What is due for a look, across organisations (`org_plugins.due`, SYSTEM_DB_USES.md). Whoever takes one has it until `until`. */
export async function claimDue(tx: Tx, isOn: (orgId: string) => boolean, now: Date, until: Date, most: number): Promise<Due[]> {
  const organizations = await tx.named('org_plugins.due_organizations')<{ id: string }>`
    select distinct org_id::text as id from (select org_id from org_plugin_marketplaces where next_at <= ${now} union all select org_id from org_plugins where next_at <= ${now}) d where ${isOpenOrg(tx, tx.fragment`d.org_id`)}`
  const on = `{${organizations.map(({ id }) => id).filter(isOn).join(',')}}`
  if (on === '{}') return []
  const markets = await tx.named('org_plugins.due_markets')<Due>`
    with due as materialized (
      select org_id, id from org_plugin_marketplaces where org_id = any(${on}::uuid[]) and next_at <= ${now} order by next_at, id limit ${most} for no key update skip locked)
    update org_plugin_marketplaces m set next_at = ${until} from due where m.org_id = due.org_id and m.id = due.id
    returning m.org_id::text as "orgId", 'marketplace' as kind, m.id::text as id`
  const plugins = await tx.named('org_plugins.due_plugins')<Due>`
    with due as materialized (
      select org_id, id from org_plugins where org_id = any(${on}::uuid[]) and next_at <= ${now} order by next_at, id limit ${most} for no key update skip locked)
    update org_plugins p set next_at = ${until} from due where p.org_id = due.org_id and p.id = due.id
    returning p.org_id::text as "orgId", 'plugin' as kind, p.id::text as id`
  return [...markets, ...plugins]
}
