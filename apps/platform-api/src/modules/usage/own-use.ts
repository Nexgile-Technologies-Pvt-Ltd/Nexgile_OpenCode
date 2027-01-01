/**
 * What a person used by day, model, workspace, chat and thread, in money and in time (CTL-12, docs/cloud/budgets.md). The rows are those that the budgets
 * count (`spend_entries`), with what workspaces say was used by work that goes on (`spend_purses`), so every sum here is that of the budgets.
 *
 * A person reads what they used and nobody else does: whoever sees the use of the organisation reads the sum of each person (`useOfEach`), never the names
 * of their chats or how long they worked.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { OWN_USE_LIMITS, type BudgetPeriod, type OwnUse, type OwnUseOfChat, type OwnUsePlace, type SpendWork, type UseOfEach } from '@nexgile/platform-client'
import { titleForReader } from '../../cowork/shares/store.ts'
import { ApiError } from '../../http/errors.ts'
import { showsPeople } from '../../studio/builders/store.ts'
import { placeFor } from '../runners/access.ts'
import { toUsd } from './budget-rules.ts'
import { payerIn, spendTimeZone, workIn } from './budgets.ts'
import { dayText, localDayOf, parseDay, spanOf, startOfDay, type Span } from './local-days.ts'
import { ENTRY_DAYS, recordTurn, UNREPORTED } from './spend.ts'

const DAY_MS = 86_400_000

/** One turn that ended in a chat, as its workspace says it. */
export interface TurnOver {
  /** `runner-event:<id>`: the same turn reported twice counts once. */
  key: string
  at: Date
  /** Who started it; null: a schedule, an automation, a coordinator. */
  userId: string | null
  workspaceId: string
  sessionId: string
  threadId: string | null
  runnerProjectId: string | null
  title: string | null
  model: string | null
  /** Left out: this says only what the chat is called. */
  ms: number | null
}

/** Whose turn it was: of whoever pays for this chat, as its last use says it (an automation runs as somebody), else of who started it. */
async function personOf(tx: OrgTx, turn: TurnOver): Promise<{ userId: string | null; work: SpendWork }> {
  const [last] = await tx.named('spend.last_of_chat')<{ userId: string | null; work: SpendWork }>`
    select user_id::text as "userId", work from spend_entries
    where org_id = ${tx.orgId} and workspace_id = ${turn.workspaceId} and session_id = ${turn.sessionId} and work_ms = 0 order by at desc limit 1`
  const work = last?.work ?? (await workIn(tx, turn.workspaceId, turn.threadId ? 'thread' : 'chat'))
  return { userId: turn.userId === null && last ? last.userId : await payerIn(tx, turn.workspaceId, turn.userId, turn.at), work }
}

/**
 * Somebody asked for it who has no place in the workspace: in a chat that is shared with them alone (SHW-4). They see nothing else of the workspace, and the
 * chat may be called something else there, so nothing is written down of it. That there is no row says later that its name was never theirs to know.
 */
async function isOutsider(tx: OrgTx, turn: TurnOver, userId: string, work: SpendWork): Promise<boolean> {
  if (work !== 'chat' && work !== 'thread') return false
  const rows = await tx.named('own_use.outsider')`
    select 1 from workspaces w join workspaces home on home.org_id = w.org_id and home.id = case when w.thread_of is null then w.id else w.thread_of end
    where w.org_id = ${tx.orgId} and w.id = ${turn.workspaceId} and home.kind = 'interactive' and not exists (${accessOf(tx, userId, tx.fragment`home.id`)})`
  return rows.length > 0
}

const accessOf = (tx: OrgTx, userId: string, workspaceId: SqlFragment) => tx.fragment`select 1 from workspace_access a where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId} and a.user_id = ${userId}`
/** The name of the workspace `w`, for whoever has a place in it or had one when something of theirs was written down. */
const nameFor = (tx: OrgTx, userId: string) => tx.fragment`case when exists (${accessOf(tx, userId, tx.fragment`w.id`)})
  or exists (select 1 from spend_places k join workspaces m on m.org_id = k.org_id and m.id = k.workspace_id where k.org_id = ${tx.orgId} and k.user_id = ${userId} and coalesce(m.thread_of, m.id) = w.id) then left(w.name, 200) end`

/** Keeps how long the turn took, and what its chat is called now. */
export async function noteTurn(tx: OrgTx, turn: TurnOver): Promise<void> {
  const { userId, work } = await personOf(tx, turn)
  // a message that a rule refused never reached a model: no agent worked for it, and a line of a model without a name would say so
  if (turn.ms && (turn.model || turn.ms >= 1_000)) await recordTurn(tx, { ...turn, userId, work, ms: turn.ms })
  const title = turn.title?.trim().slice(0, 200) || null
  if (!userId || (!title && !turn.threadId && !turn.runnerProjectId) || (await isOutsider(tx, turn, userId, work))) return
  await tx.named('spend.place')`
    insert into spend_places (org_id, user_id, workspace_id, session_id, thread_id, runner_project_id, title, at)
    values (${tx.orgId}, ${userId}, ${turn.workspaceId}, ${turn.sessionId}, ${turn.threadId}, ${turn.runnerProjectId}, ${title}, ${turn.at})
    on conflict (org_id, user_id, workspace_id, session_id) do update set thread_id = coalesce(excluded.thread_id, spend_places.thread_id),
      runner_project_id = coalesce(excluded.runner_project_id, spend_places.runner_project_id),
      -- what a workspace sends late does not bring an old name back
      title = case when excluded.at >= spend_places.at then coalesce(excluded.title, spend_places.title) else coalesce(spend_places.title, excluded.title) end,
      at = greatest(spend_places.at, excluded.at)`
}

interface Asked {
  timeZone: string
  period: BudgetPeriod
  span: Span
  /** Whether it goes on now: what workspaces are using counts in it. */
  isNow: boolean
}

/** The period that a request names. */
export async function askedSpan(tx: OrgTx, query: { period: BudgetPeriod; at?: string | undefined }, now: Date): Promise<Asked> {
  const timeZone = await spendTimeZone(tx)
  // Noon is in the day itself, wherever the clocks change
  const at = query.at === undefined ? now : new Date(startOfDay(parseDay(query.at), timeZone).getTime() + DAY_MS / 2)
  const span = spanOf(query.period, at, timeZone)
  const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'query.at', message }] })
  if (span.start > now) throw refuse('is not here yet')
  if (span.end.getTime() < now.getTime() - ENTRY_DAYS * DAY_MS) throw refuse(`is longer ago than ${ENTRY_DAYS} days, and what was used is not kept longer`)
  return { timeZone, period: query.period, span, isNow: span.end > now }
}

interface Way {
  workspaceId: string | null
  work: SpendWork
  microusd: number
}

/** What workspaces say the person used and did not report yet. */
async function waysOf(tx: OrgTx, userId: string): Promise<Way[]> {
  return tx.named('own_use.on_the_way')<Way>`
    select coalesce(w.thread_of, p.workspace_id)::text as "workspaceId", p.work, sum(greatest(0, p.told_microusd + p.measured_microusd - p.recorded_microusd - p.gap_microusd))::float8 as microusd
    from spend_purses p left join workspaces w on w.org_id = p.org_id and w.id = p.workspace_id
    where p.org_id = ${tx.orgId} and p.user_id = ${userId} and p.settled_at is null group by 1, 2`
}

/** The person's rows of a span; the machine of a thread (MCH-1) belongs to the workspace of its thread. */
const mine = (tx: OrgTx, userId: string, span: Span) => tx.fragment`
  select e.at, e.work, e.model, e.microusd, e.work_ms, e.priced, e.session_id, e.thread_id as said_thread, e.workspace_id as machine_id, coalesce(w.thread_of, e.workspace_id) as workspace_id, w.kind
  from spend_entries e left join workspaces w on w.org_id = e.org_id and w.id = e.workspace_id
  where e.org_id = ${tx.orgId} and e.user_id = ${userId} and e.at >= ${span.start} and e.at < ${span.end}`

const seconds = (ms: number): number => Math.round(ms / 1000)
const sum = (rows: readonly { microusd: number }[]): number => rows.reduce((n, r) => n + r.microusd, 0)

/** The first lines by themselves, and all others together in one after them. */
function withRest<T extends { microusd: number; ms: number }, R>(rows: readonly T[], line: (row: T) => R, rest: (sums: { microusd: number; ms: number }) => R): R[] {
  const { named } = OWN_USE_LIMITS
  const others = rows.slice(named)
  return [...rows.slice(0, named).map(line), ...(others.length > 0 ? [rest({ microusd: sum(others), ms: others.reduce((n, r) => n + r.ms, 0) })] : [])]
}

interface SumRow {
  by: 'day' | 'model' | 'work' | 'workspace'
  day: number | null
  model: string | null
  work: SpendWork | null
  workspaceId: string | null
  microusd: number
  ms: number
  priced: boolean
}

type Sums = { microusd: number; ms: number }
const more = <K>(sums: Map<K, Sums>, key: K, microusd: number): unknown => sums.set(key, { ms: sums.get(key)?.ms ?? 0, microusd: (sums.get(key)?.microusd ?? 0) + microusd })
const dearestFirst = <K>(sums: Map<K, Sums>): Array<[K, Sums]> => [...sums].sort(([, a], [, b]) => b.microusd - a.microusd || b.ms - a.ms)

export async function ownUse(tx: OrgTx, userId: string, asked: Asked, now: Date): Promise<OwnUse> {
  const { span, timeZone, period } = asked
  const starts = daysIn(span, timeZone)
  const rows = await tx.named('own_use.sums')<SumRow>`
    with used as (${mine(tx, userId, span)}),
      -- the thresholds are the first moments of the days, in order
      with_day as (select u.*, width_bucket(u.at, ${`{${starts.map((d) => d.toISOString()).join(',')}}`}::timestamptz[]) as day from used u)
    select day, model, workspace_id::text as "workspaceId", work,
      case when grouping(day) = 0 then 'day' when grouping(model) = 0 then 'model' when grouping(work) = 0 then 'work' else 'workspace' end as by,
      sum(microusd)::float8 as microusd, sum(work_ms)::float8 as ms, bool_and(priced) as priced
    from with_day group by grouping sets ((day), (model), (work), (workspace_id))
    having sum(microusd) > 0 or sum(work_ms) > 0 or not bool_and(priced)
    order by microusd desc, ms desc, model, workspace_id`
  const ways = asked.isNow ? await waysOf(tx, userId) : []
  const way = sum(ways)
  const by = (what: SumRow['by']) => rows.filter((r) => r.by === what)
  const days = by('day').map((r) => ({ day: r.day!, microusd: r.microusd, ms: r.ms })).sort((a, b) => a.day - b.day)
  const today = starts.findLastIndex((start) => start <= now) + 1
  if (way > 0 && !days.some((d) => d.day === today)) days.push({ day: today, microusd: 0, ms: 0 })
  const places = new Map(by('workspace').map((r) => [r.workspaceId, { microusd: r.microusd, ms: r.ms }]))
  const works = new Map(by('work').map((r) => [r.work!, { microusd: r.microusd, ms: r.ms }]))
  for (const { workspaceId, work, microusd } of ways) {
    if (microusd <= 0) continue
    more(places, workspaceId, microusd)
    more(works, work, microusd)
  }
  const names = await workspacesNamed(tx, userId, [...places.keys()])
  const byModel = by('model')
  return {
    period,
    from: dayText(localDayOf(span.start, timeZone)),
    to: dayText(localDayOf(new Date(span.end.getTime() - 1), timeZone)),
    startedAt: span.start.toISOString(),
    endsAt: span.end.toISOString(),
    timeZone,
    asOf: now.toISOString(),
    usedUsd: toUsd(sum(byModel) + way),
    seconds: seconds(byModel.reduce((n, r) => n + r.ms, 0)),
    onTheWayUsd: toUsd(way),
    days: days.map((d) => ({ day: dayText(localDayOf(starts[d.day - 1]!, timeZone)), usedUsd: toUsd(d.microusd + (d.day === today ? way : 0)), seconds: seconds(d.ms) })),
    works: dearestFirst(works).map(([work, r]) => ({ work, usedUsd: toUsd(r.microusd), seconds: seconds(r.ms) })),
    models: withRest<SumRow, OwnUse['models'][number]>(
      byModel,
      (r) => ({ model: r.model === UNREPORTED ? null : r.model, isRest: false, hasPrice: r.priced, usedUsd: toUsd(r.microusd), seconds: seconds(r.ms) }),
      (r) => ({ model: null, isRest: true, hasPrice: true, usedUsd: toUsd(r.microusd), seconds: seconds(r.ms) }),
    ),
    workspaces: withRest<Sums & { id: string | null }, OwnUse['workspaces'][number]>(
      dearestFirst(places).map(([id, r]) => ({ id, ...r })),
      ({ id, ...r }) => ({ id, name: names.get(id)?.name ?? null, isGone: id !== null && (names.get(id)?.isGone ?? true), isRest: false, usedUsd: toUsd(r.microusd), seconds: seconds(r.ms) }),
      (r) => ({ id: null, name: null, isGone: false, isRest: true, usedUsd: toUsd(r.microusd), seconds: seconds(r.ms) }),
    ),
  }
}

/** The first moment of each day of a span. */
function daysIn(span: Span, timeZone: string): Date[] {
  const starts: Date[] = []
  for (let at = span.start; at < span.end; at = spanOf('day', at, timeZone).end) starts.push(at)
  return starts
}

async function workspacesNamed(tx: OrgTx, userId: string, ids: ReadonlyArray<string | null>): Promise<Map<string | null, { name: string | null; isGone: boolean }>> {
  const wanted = ids.filter((id) => id !== null)
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('own_use.workspaces')<{ id: string; name: string | null; isGone: boolean }>`
    select w.id::text as id, ${nameFor(tx, userId)} as name, (w.deleted_at is not null or w.state in ('deleting', 'deleted')) as "isGone" from workspaces w where w.org_id = ${tx.orgId} and w.id = any(${`{${wanted.join(',')}}`}::uuid[])`
  return new Map(rows.map(({ id, ...w }) => [id, w]))
}

/** Work of these kinds has a chat that its person can open; everything else is one line for each kind of work. */
const HAS_CHAT: readonly SpendWork[] = ['chat', 'thread', 'automation', 'cloud_run', 'review']

interface PlaceRow {
  key: string
  work: SpendWork
  title: string | null
  workspaceId: string | null
  workspaceName: string | null
  isGone: boolean
  sessionId: string | null
  threadId: string | null
  runnerProjectId: string | null
  mayOpen: boolean
  lastAt: Date
  microusd: number
  ms: number
  priced: boolean
}

/** Where the person used something, the most expensive first. A row for what goes on now has no costs yet and is left out: `ownUse` says it. */
export async function ownPlaces(tx: OrgTx, userId: string, { span }: Asked, page: { q?: string | undefined; cursor?: string | undefined }, now: Date): Promise<{ items: OwnUsePlace[]; nextCursor: string | null }> {
  const after = readCursor(page.cursor)
  const like = likeOf(page.q)
  const rows = await tx.named('own_use.places')<PlaceRow>`
    with used as (${mine(tx, userId, span)}),
      placed as (
        select u.*, p.title, p.at as named_at, p.runner_project_id, coalesce(u.said_thread, p.thread_id) as thread_id,
          case when u.session_id is not null and u.kind in ('interactive', 'thread') and u.work = any(${`{${HAS_CHAT.join(',')}}`}::text[]) then u.workspace_id || ':' || coalesce(u.said_thread, p.thread_id, u.session_id) else 'work:' || u.work end as key
        from used u left join spend_places p on p.org_id = ${tx.orgId} and p.user_id = ${userId} and p.workspace_id = u.machine_id and p.session_id = u.session_id
      ),
      sums as (
        select key, (array_agg(work order by microusd desc, at desc))[1] as work, (array_agg(title order by named_at desc) filter (where title is not null))[1] as title,
          case when key like 'work:%' then null else (array_agg(workspace_id))[1] end as workspace_id,
          case when key like 'work:%' then null else (array_agg(session_id order by at desc))[1] end as session_id,
          case when key like 'work:%' then null else max(thread_id) end as thread_id, max(runner_project_id) as runner_project_id,
          max(at) as last_at, sum(microusd)::bigint as microusd, sum(work_ms)::bigint as ms, bool_and(priced) as priced
        from placed group by key having sum(microusd) > 0 or sum(work_ms) > 0 or not bool_and(priced)
      ),
      named as (
        select u.key, u.work, u.workspace_id, u.session_id, u.thread_id, u.runner_project_id, u.last_at, u.microusd, u.ms, u.priced,
          coalesce(u.title, ${titleForReader(tx, userId, now, { workspaceId: tx.fragment`u.workspace_id`, chatId: tx.fragment`u.session_id` })}) as title
        from sums u
      )
    select s.key, s.work, s.title, s.workspace_id::text as "workspaceId", w.name as "workspaceName", (w.id is null or w.is_gone) as "isGone",
      s.session_id as "sessionId", s.thread_id as "threadId", s.runner_project_id as "runnerProjectId",
      exists (${accessOf(tx, userId, tx.fragment`s.workspace_id`)}) as "mayOpen",
      s.last_at as "lastAt", s.microusd::float8 as microusd, s.ms::float8 as ms, s.priced
    from named s left join lateral (select w.id, ${nameFor(tx, userId)} as name, (w.deleted_at is not null or w.state in ('deleting', 'deleted')) as is_gone from workspaces w where w.org_id = ${tx.orgId} and w.id = s.workspace_id) w on true
    where (${like}::text is null or lower(concat_ws(chr(10), s.title, w.name, case when s.work = 'thread' and s.thread_id is null and s.title is null then s.runner_project_id end)) like ${like})
      and (${after?.n ?? null}::bigint is null or s.microusd < ${after?.n ?? null}::bigint or (s.microusd = ${after?.n ?? null}::bigint and s.key > ${after?.key ?? null}::text))
    order by s.microusd desc, s.key limit ${OWN_USE_LIMITS.page + 1}`
  const items = rows.slice(0, OWN_USE_LIMITS.page)
  const last = items.at(-1)
  return {
    items: items.map((r) => ({
      key: r.key,
      kind: r.workspaceId === null ? 'work' : r.threadId || r.work === 'thread' ? 'thread' : 'chat',
      work: r.work,
      title: r.workspaceId === null ? null : r.title,
      coordinatorOf: r.workspaceId !== null && r.work === 'thread' && !r.threadId && r.title === null ? r.runnerProjectId : null,
      workspace: r.workspaceId === null ? null : { id: r.workspaceId, name: r.workspaceName, isGone: r.isGone },
      opens: r.workspaceId === null || r.isGone || !r.mayOpen ? null : { sessionId: r.sessionId, threadId: r.threadId, runnerProjectId: r.runnerProjectId },
      lastAt: r.lastAt.toISOString(),
      hasPrice: r.priced,
      usedUsd: toUsd(r.microusd),
      seconds: seconds(r.ms),
    })),
    nextCursor: rows.length > OWN_USE_LIMITS.page && last ? writeCursor(last.microusd, last.key) : null,
  }
}

/** What a chat, a thread or a project used of the budget of whoever asks. Of a workspace that they do not have there is nothing to say, as of one that is not there. */
export async function ownUseOfChat(tx: OrgTx, userId: string, which: { workspaceId: string; sessionId?: string | undefined; threadId?: string | undefined; runnerProjectId?: string | undefined }, now: Date): Promise<OwnUseOfChat> {
  if (!(await placeFor(tx, which.workspaceId, userId))) throw new ApiError('not_found')
  const timeZone = await spendTimeZone(tx)
  const [row] = await tx.named('own_use.chat')<{ microusd: number; ms: number; today: number; month: number; works: SpendWork[]; isKnown: boolean }>`
    with chats as (
      select workspace_id, session_id from spend_places
      where org_id = ${tx.orgId} and workspace_id in (select id from workspaces where org_id = ${tx.orgId} and (id = ${which.workspaceId} or thread_of = ${which.workspaceId}))
        and (thread_id = ${which.threadId ?? null} or runner_project_id = ${which.runnerProjectId ?? null})
    ), of_it as (
      select e.user_id, e.at, e.microusd, e.work_ms, e.work from spend_entries e
      where e.org_id = ${tx.orgId} and e.workspace_id in (select id from workspaces where org_id = ${tx.orgId} and (id = ${which.workspaceId} or thread_of = ${which.workspaceId}))
        and (e.session_id = ${which.sessionId ?? null} or e.thread_id = ${which.threadId ?? null} or (e.workspace_id, e.session_id) in (select workspace_id, session_id from chats))
    )
    select coalesce(sum(e.microusd), 0)::float8 as microusd, coalesce(sum(e.work_ms), 0)::float8 as ms,
      coalesce(sum(e.microusd) filter (where e.at >= ${spanOf('day', now, timeZone).start}), 0)::float8 as today,
      coalesce(sum(e.microusd) filter (where e.at >= ${spanOf('month', now, timeZone).start}), 0)::float8 as month,
      coalesce(array_agg(distinct e.work) filter (where e.microusd > 0), '{}') as works,
      exists (select 1 from of_it) as "isKnown"
    from of_it e where e.user_id = ${userId}`
  return { usedUsd: toUsd(row!.microusd), seconds: seconds(row!.ms), todayUsd: toUsd(row!.today), monthUsd: toUsd(row!.month), works: row!.works, isKnown: row!.isKnown }
}

/** The sum of each person who used something, the largest first; nobody while the organisation shows nobody what single people do. */
export async function useOfEach(tx: OrgTx, { span, isNow }: Asked, page: { q?: string | undefined; cursor?: string | undefined }): Promise<UseOfEach> {
  const after = readCursor(page.cursor)
  if (!(await showsPeople(tx))) return { items: [], nextCursor: null, shown: false }
  const like = likeOf(page.q)
  const rows = await tx.named('own_use.each')<{ id: string; name: string; microusd: number }>`
    with used as (
      select substr(b.subject, 6)::uuid as user_id, sum(b.microusd) as microusd from spend_buckets b
      where b.org_id = ${tx.orgId} and b.subject like 'user:%' and b.at >= ${span.start} and b.at < ${span.end} group by 1
      union all
      select p.user_id, sum(greatest(0, p.told_microusd + p.measured_microusd - p.recorded_microusd - p.gap_microusd)) from spend_purses p
      where ${isNow} and p.org_id = ${tx.orgId} and p.user_id is not null and p.settled_at is null group by 1
    ), each as (select user_id, sum(microusd)::bigint as microusd from used group by 1 having sum(microusd) > 0)
    select u.id::text as id, left(coalesce(nullif(u.display_name, ''), u.primary_email, ''), 200) as name, e.microusd::float8 as microusd
    from each e join users u on u.id = e.user_id
    where (exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = u.id) or exists (select 1 from org_guests g where g.org_id = ${tx.orgId} and g.user_id = u.id and g.ended_at is null))
      and (${like}::text is null or lower(concat_ws(chr(10), u.display_name, u.primary_email)) like ${like})
      and (${after?.n ?? null}::bigint is null or e.microusd < ${after?.n ?? null}::bigint or (e.microusd = ${after?.n ?? null}::bigint and u.id::text > ${after?.key ?? null}::text))
    order by e.microusd desc, u.id::text limit ${OWN_USE_LIMITS.page + 1}`
  const items = rows.slice(0, OWN_USE_LIMITS.page)
  const last = items.at(-1)
  return { items: items.map((r) => ({ user: { id: r.id, name: r.name }, usedUsd: toUsd(r.microusd) })), nextCursor: rows.length > OWN_USE_LIMITS.page && last ? writeCursor(last.microusd, last.id) : null, shown: true }
}

const likeOf = (q: string | undefined): string | null => (q?.trim() ? `%${q.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null)

const writeCursor = (n: number, key: string): string => Buffer.from(`${n}.${key}`, 'utf8').toString('base64url')
function readCursor(cursor: string | undefined): { n: string; key: string } | null {
  if (cursor === undefined) return null
  const m = /^(\d{1,18})\.([^\0]{1,450})$/.exec(/^[A-Za-z0-9_-]+$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : '')
  if (!m) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return { n: m[1]!, key: m[2]! }
}
