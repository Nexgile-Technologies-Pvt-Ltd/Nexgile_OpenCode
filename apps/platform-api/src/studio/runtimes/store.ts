/**
 * The connected Runtimes in the database (STU-12; migration 0359_studio_runtimes.sql says what each column is). Rules are in
 * link-service.ts and service.ts. Every function runs in the caller's organisation transaction.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_LINK_LIMITS, type StudioLinkAsk, type StudioLinkDay, takesOrder, writingModels } from '@nexgile/agent-spec/studio-link'
import { STUDIO_RUNTIME_LIMITS as L, type StudioKeptBack, type StudioTestRuntime, type StudioRuntime, type StudioRuntimeNumbers, type StudioRuntimeState } from '@nexgile/platform-client'
import { textList } from '../lists.ts'
import { unitColumns, unitJoin, unitOfThing, type InUnit, type UnitId } from '../units/store.ts'
import { alone } from './agents.ts'

/** A clock that is wrong by less than this is not worth a word: nothing of ours needs it. */
const CLOCK_SHOWN_MS = 60_000
/** The number of the messages from which on a try takes pinned answers. */
export const LINK_OF_PINS = 5
/** From here on a Runtime looks at a text that somebody tries with the content rules (SAF-2), when it has said with which key. */
export const LINK_OF_TEXTS = 6
/** The number from which on somebody can talk with an agent in a try. */
export const LINK_OF_CHAT = 7
/** From this number on, a judge gets what it sees of the work beside an answer. */
export const LINK_OF_SEEN = 12
/** From this number on, a Runtime reads how bad a finding is in the file of a judge. One of before refuses the whole package for a field that it does not know. */
export const LINK_OF_SEVERITY = 13

/** What a Runtime said of itself, as it stands in `said`. */
export type Said = Pick<StudioLinkAsk, 'takes' | 'health' | 'areas' | 'releases' | 'contentRules' | 'textKey'> & {
  /** It goes by its share of a limit of a unit (units/limits.ts). */
  dividesLimits?: true
}

export interface RuntimeRow extends InUnit {
  id: string
  name: string
  createdAt: Date
  createdBy: string | null
  createdByName: string | null
  codeExpiresAt: Date | null
  publicKey: string | null
  pairedAt: Date | null
  takenBackAt: Date | null
  version: string | null
  link: number | null
  lastSeenAt: Date | null
  said: Said | Record<string, never>
  clockBehindMs: number
  clockWrongAt: Date | null
  /** The test Runtime of ours, which every organisation may use (ours.ts). It is no row of this organisation. */
  isLent: boolean
  /** The one of the organisation's trial (HST-1), which begins and ends with it. */
  isTrial: boolean
  /** One for real work that Nexgile runs (RDY-6). */
  isHosted: boolean
}

export function stateOf(r: Pick<RuntimeRow, 'publicKey' | 'takenBackAt' | 'lastSeenAt' | 'pairedAt'>, now: number): StudioRuntimeState {
  if (!r.publicKey) return r.takenBackAt ? 'taken_back' : 'waiting'
  return now - (r.lastSeenAt ?? r.pairedAt!).getTime() > L.silentMinutes * 60_000 ? 'silent' : 'connected'
}

/** What stays hidden from the person who asks of what a Runtime says: packages of projects that are shut to them (ORG-1, `shutReleases`). */
export interface Hidden {
  digests: ReadonlySet<string>
  packages: ReadonlySet<string>
}
export const NOTHING_HIDDEN: Hidden = { digests: new Set(), packages: new Set() }

const looksAtTexts = ({ link, said }: RuntimeRow): boolean => (link ?? 0) >= LINK_OF_TEXTS && 'areas' in said && said.textKey !== undefined && takesOrder(said.takes, 'text')

export function runtimeJson(r: RuntimeRow, now: number, hidden: Hidden = NOTHING_HIDDEN): StudioRuntime {
  const said = 'areas' in r.said ? r.said : null
  return {
    id: r.id,
    name: r.name,
    state: stateOf(r, now),
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy ? { id: r.createdBy, name: r.createdByName?.slice(0, 200) ?? null } : null,
    codeExpiresAt: r.codeExpiresAt && r.codeExpiresAt.getTime() > now ? r.codeExpiresAt.toISOString() : null,
    pairedAt: r.pairedAt?.toISOString() ?? null,
    takenBackAt: r.takenBackAt?.toISOString() ?? null,
    lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
    version: r.version,
    clockBehindMs: Math.abs(r.clockBehindMs) > CLOCK_SHOWN_MS ? r.clockBehindMs : null,
    takes: said?.takes ?? [],
    health: said?.health ?? null,
    // One by one: what else a Runtime says of an area is not for everybody (its databases, tables/places.ts), and a new field of the message would break the page
    areas: said?.areas.map((area) => ({
      id: area.id, isTest: area.isTest, open: area.open, active: area.active.filter(({ digest }) => !hidden.digests.has(digest)),
      models: writingModels(area.models ?? []), files: area.files ?? false, chat: area.chat ?? false, code: area.code ?? 'not_here',
      pins: area.isTest && (r.link ?? 0) >= LINK_OF_PINS, texts: area.isTest && looksAtTexts(r),
    })) ?? [],
    ...(r.isTrial && { isTrial: true as const }),
    ...(r.isHosted && { isHosted: true as const }),
    ...unitOfThing(r),
  }
}

/** Ours, as other organisations see it. */
export function testRuntimeJson(r: RuntimeRow, now: number): StudioTestRuntime {
  const { id, name, state, takes, areas } = runtimeJson(r, now)
  return { id, name, state, takes, areas: areas.map(({ id: area, isTest, models, files, chat, code, pins }) => ({ id: area, isTest, models, files, chat, code, pins })) }
}

const runtimesWith = (tx: OrgTx) => tx.fragment`
  r.id, r.name, r.created_at as "createdAt", r.created_by as "createdBy", u.display_name as "createdByName", r.code_expires_at as "codeExpiresAt", r.public_key as "publicKey",
  r.paired_at as "pairedAt", r.taken_back_at as "takenBackAt", r.version, r.link, r.last_seen_at as "lastSeenAt", r.said, r.clock_behind_ms::float8 as "clockBehindMs", r.clock_wrong_at as "clockWrongAt", false as "isLent",
  exists (select 1 from studio_trials t where t.org_id = r.org_id and t.runtime_id = r.id) as "isTrial",
  exists (select 1 from studio_hosted h where h.org_id = r.org_id and h.runtime_id = r.id) as "isHosted", ${unitColumns(tx)}
  from studio_runtimes r left join users u on u.id = r.created_by ${unitJoin(tx, tx.fragment`r.unit_id`)}`

export function listRuntimes(tx: OrgTx): Promise<RuntimeRow[]> {
  return tx.named('studio.runtimes.list')<RuntimeRow>`select ${runtimesWith(tx)} where r.org_id = ${tx.orgId} and r.stands_for is null order by lower(r.name), r.id limit ${L.runtimes}`
}

/** One of the organisation. */
export async function findRuntime(tx: OrgTx, id: string): Promise<RuntimeRow | null> {
  const [row] = await tx.named('studio.runtimes.get')<RuntimeRow>`select ${runtimesWith(tx)} where r.org_id = ${tx.orgId} and r.id = ${id} and r.stands_for is null`
  return row ?? null
}

/** The test Runtime of ours. Null: there is none now. */
export async function testRuntime(tx: OrgTx): Promise<RuntimeRow | null> {
  const [row] = await tx.named('studio.runtimes.ours')<RuntimeRow>`
    select id, name, created_at as "createdAt", null as "createdBy", null as "createdByName", null as "codeExpiresAt", public_key as "publicKey", paired_at as "pairedAt", taken_back_at as "takenBackAt",
      version, link, last_seen_at as "lastSeenAt", said, clock_behind_ms::float8 as "clockBehindMs", clock_wrong_at as "clockWrongAt", true as "isLent", false as "isTrial", false as "isHosted", null as "unitId", null as "unitName", null as "unitMay" from public.studio_test_runtime()`
  return row ?? null
}

/** One in which the organisation can order something: its own, or ours. */
export async function usableRuntime(tx: OrgTx, id: string): Promise<RuntimeRow | null> {
  const own = await findRuntime(tx, id)
  if (own) return own
  const ours = await testRuntime(tx)
  return ours?.id === id ? ours : null
}

/** The row that stands for our Runtime in this organisation, made with the first order. It is held until the end of the transaction. */
export async function standIn(tx: OrgTx, { id, name }: Pick<RuntimeRow, 'id' | 'name'>, at: Date): Promise<string> {
  const [row] = await tx.named('studio.runtimes.stand_in')<{ id: string }>`
    insert into studio_runtimes (id, org_id, name, created_at, stands_for) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${name}, ${at}, ${id})
    on conflict (org_id, stands_for) where stands_for is not null do update set name = excluded.name returning id`
  return row!.id
}

/** Holds the row until the end of the transaction, then reads it. */
export async function lockRuntime(tx: OrgTx, id: string): Promise<RuntimeRow | null> {
  const [held] = await tx.named('studio.runtimes.lock')`select 1 from studio_runtimes where org_id = ${tx.orgId} and id = ${id} and stands_for is null for no key update`
  return held ? findRuntime(tx, id) : null
}

/**
 * Whoever deletes a Runtime holds first what goes with it and what others hold before they name the Runtime, in their order: the looks that begin by themselves, its orders, what was found there,
 * and its agents. Otherwise each could wait for the other: an answer of the Runtime, a look or a person, and the one who deletes it.
 */
export async function holdWorkOf(tx: OrgTx, id: string): Promise<void> {
  // also what is shut to the person: it goes all the same
  await forNobody(tx, async () => {
    await tx.named('studio.runtimes.hold_watches')`select from studio_agent_watches where org_id = ${tx.orgId} and runtime_id = ${id} order by id for update`
    await tx.named('studio.runtimes.hold_orders')`select from studio_runtime_orders where org_id = ${tx.orgId} and runtime_id = ${id} order by id for update`
    await tx.named('studio.runtimes.hold_findings')`select from studio_findings where org_id = ${tx.orgId} and runtime_id = ${id} order by id for update`
  })
  await alone(tx, id)
}

/** How many count for the limit. One new Runtime at a time in an organisation, so that two of them cannot both be the last. */
export async function countRuntimes(tx: OrgTx): Promise<number> {
  await tx.named('studio.runtimes.count_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-runtimes:${tx.orgId}`}, 0))`
  const [row] = await forNobody(tx, () => tx.named('studio.runtimes.count')<{ n: number }>`select count(*)::int as n from studio_runtimes where org_id = ${tx.orgId} and stands_for is null`)
  return row!.n
}

/** What the Runtime says of itself, at the moment it was heard. */
export async function storeSaid(tx: OrgTx, id: string, ask: StudioLinkAsk, at: Date): Promise<void> {
  const said: Said = { takes: ask.takes, health: ask.health, areas: ask.areas, releases: ask.releases, ...(ask.contentRules && { contentRules: ask.contentRules }), ...(ask.textKey && { textKey: ask.textKey }), ...(ask.limits && { dividesLimits: true as const }) }
  await tx.named('studio.runtimes.said')`
    update studio_runtimes set last_seen_at = ${at}, version = ${ask.version}, link = ${ask.link}, said = ${JSON.stringify(said)}::text::jsonb, clock_behind_ms = ${ask.clockBehindMs}, clock_wrong_at = null
    where org_id = ${tx.orgId} and id = ${id}`
}

// ── numbers ──────────────────────────────────────────────────────────────────

/**
 * The lines take the place of those that were told before for the same day, area and package. A day has room for so many of them: whoever may
 * connect a Runtime could fill the database else. A line that is there is always written again; of the new ones, the first have the room.
 * The answer is how many had none.
 */
export async function storeNumbers(tx: OrgTx, runtimeId: string, days: readonly StudioLinkDay[], at: Date): Promise<number> {
  // one statement cannot write a line twice: the last one that was sent holds
  const lines = [...new Map(days.map((line) => [`${line.day} ${line.area} ${line.package}`, line])).values()]
  if (lines.length === 0) return 0
  // two requests at once would both find room
  await tx.named('studio.runtimes.numbers_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-numbers:${runtimeId}`}, 0))`
  const written = await tx.named('studio.runtimes.numbers')`
    with told as (
      select * from jsonb_to_recordset(${JSON.stringify(lines.map(({ quality, keptBack = [], ...line }, nth) => ({ ...line, nth, keptBack, judged: quality?.judged ?? null, scoreSum: quality?.sum ?? null })))}::text::jsonb)
        as n(nth int, day date, area text, package text, started int, done int, failed int, canceled int, overdue int, "costUsd" numeric, judged int, "scoreSum" numeric, "keptBack" jsonb)
    ), had as (
      select day, area, package from studio_runtime_numbers where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and day in (select day from told)
    ), full_by as (
      select day, count(*) as lines from had group by day
    ), placed as (
      select t.*, h.day is not null as again, coalesce(f.lines, 0) + row_number() over (partition by t.day, h.day is not null order by t.nth) as place
      from told t left join had h using (day, area, package) left join full_by f on f.day = t.day
    )
    insert into studio_runtime_numbers (org_id, runtime_id, day, area, package, started, done, failed, canceled, overdue, cost_usd, judged, score_sum, kept_back, told_at)
    select ${tx.orgId}, ${runtimeId}, n.day, n.area, n.package, n.started, n.done, n.failed, n.canceled, n.overdue, n."costUsd", n.judged, n."scoreSum", array(select jsonb_array_elements_text(n."keptBack") order by 1), ${at}
    from placed n where n.again or n.place <= ${STUDIO_LINK_LIMITS.linesOfDay}
    on conflict (org_id, runtime_id, day, area, package) do update set
      started = excluded.started, done = excluded.done, failed = excluded.failed, canceled = excluded.canceled, overdue = excluded.overdue, cost_usd = excluded.cost_usd,
      judged = excluded.judged, score_sum = excluded.score_sum, kept_back = excluded.kept_back, told_at = excluded.told_at
    returning 1`
  return lines.length - written.length
}

interface Counts {
  started: number
  done: number
  failed: number
  canceled: number
  overdue: number
  costUsd: string
}
interface CountRow extends Counts {
  noRuns: boolean
  noFailed: boolean
  noCost: boolean
}

const sums = (tx: OrgTx) => tx.fragment`
  sum(started)::float8 as started, sum(done)::float8 as done, sum(failed)::float8 as failed, sum(canceled)::float8 as canceled, sum(overdue)::float8 as overdue, trim_scale(coalesce(sum(cost_usd) filter (where not ('cost' = any(kept_back))), 0))::text as "costUsd",
  bool_or('runs' = any(kept_back)) as "noRuns", bool_or('failed' = any(kept_back)) as "noFailed", bool_or('cost' = any(kept_back)) as "noCost"`
/** What the Runtime keeps back (OBS-5) is named, so that nobody reads a 0 there. */
function countsJson<T extends CountRow>({ noRuns, noFailed, noCost, ...counts }: T): Omit<T, 'noRuns' | 'noFailed' | 'noCost'> & { keptBack?: StudioKeptBack[] } {
  const keptBack: StudioKeptBack[] = [...(noRuns ? ['runs' as const] : []), ...(noFailed ? ['failed' as const] : []), ...(noCost ? ['cost' as const] : [])]
  return { ...counts, ...(keptBack.length > 0 && { keptBack }) }
}

export async function readNumbers(tx: OrgTx, runtimeId: string, from: string, to: string, hidden: Hidden): Promise<StudioRuntimeNumbers> {
  const within = tx.fragment`from studio_runtime_numbers where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and day between ${from}::date and ${to}::date and package <> all(${textList(tx, [...hidden.packages])})`
  const days = await tx.named('studio.runtimes.numbers_days')<CountRow & { day: string }>`select to_char(day, 'YYYY-MM-DD') as day, ${sums(tx)} ${within} group by day order by day desc`
  const packages = await tx.named('studio.runtimes.numbers_packages')<CountRow & { area: string; package: string }>`
    select area, package, ${sums(tx)} ${within} group by area, package order by sum(started) desc, area, package limit ${L.packages + 1}`
  return { from, to, days: days.map(countsJson), packages: packages.slice(0, L.packages).map(countsJson), more: packages.length > L.packages }
}
