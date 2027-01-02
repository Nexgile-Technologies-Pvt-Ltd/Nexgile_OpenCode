/**
 * Searching an organisation's audit log (PLT-10 step 8): the filters of `audit.list` and `audit.export`, the
 * list query, and the one a monitoring system follows the log with. Every query here runs inside `withOrg`, so row-level security limits it to the organisation of the
 * path, and names `org_id` as well (the indexes start with it). Platform rows (null `org_id`) are never visible.
 *
 * - The range: `from` inclusive, `to` exclusive, at most `AUDIT_MAX_RANGE_DAYS` long. Without `to` the list has no
 *   upper bound (so an event the database stamped a moment ahead of this server's clock is not missed) and the range
 *   is measured to now; without `from` it starts `AUDIT_DEFAULT_RANGE_DAYS` before `to` (or now). A bad range is 400
 *   `validation_failed` naming the field.
 * - `action`: exact names match with `=`, prefixes (`member.*`) with `starts_with(action, 'member.')`. One exact name
 *   is sent as a single value so the planner walks audit_events_org_action_idx in order (migration 0008).
 * - `kind` is a word for many actions (kinds.ts): it goes to the database as the names of them.
 * - Each optional filter is written `(${value} is null or column = ${value})`, and the transaction plans with the
 *   actual values (`plan_cache_mode = force_custom_plan`), so a missing filter costs nothing and the right index is
 *   used whichever filters are set (a generic plan of a prepared statement could not choose it).
 * - A target is looked up in audit_events_one_target_idx (migration 0849), which has those of at most 200 characters, as the filter takes them.
 * - Display names are read at answer time from `users`, which row-level security shows only for current members of
 *   the organisation: anyone else (a person who left, a deleted account) is `displayName: null`; the row keeps the id.
 *   They are read with one `id = any(…)` query per page, not a subquery per row: under row-level security PostgreSQL
 *   cannot use the primary key for a per-row expression that is not leakproof (a cast), and scanned `users` once per
 *   row. What an entry is about is named in the same way (named.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { AUDIT_DEFAULT_RANGE_DAYS, AUDIT_MAX_RANGE_DAYS, type AuditEventSummary, type AuditKind } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { encodeCursor, type Cursor } from '../modules/orgs/store.ts'
import { actionsOfKind } from './kinds.ts'
import { meaningOf, namesIn } from './named.ts'
import type { OfAToken } from './named-in-specs.ts'

const DAY_MS = 86_400_000

/** The filters of one search or export, checked and normalised (times as ISO 8601 UTC with milliseconds). */
export interface AuditFilters {
  from: string
  /** Null: no upper bound (a list call without `to`; an export always has one). */
  to: string | null
  actorType: string | null
  actorId: string | null
  targetType: string | null
  targetId: string | null
  outcome: string | null
  /** The `action` values as given (exact names and `prefix.*`), without repeats. */
  actions: string[]
  /** What kind of thing the action is (kinds.ts). */
  kind: AuditKind | null
}

export interface AuditFilterInput {
  from?: string | undefined
  to?: string | undefined
  action?: string | readonly string[] | undefined
  actorType?: string | undefined
  actorId?: string | undefined
  targetType?: string | undefined
  targetId?: string | undefined
  outcome?: string | undefined
  kind?: AuditKind | undefined
}

function invalid(path: string, message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path, message }] })
}

/**
 * Check and normalise filters. `where` names the input part in errors (`query` for the list, `body` for an export,
 * whose filters sit under `body.filters`). See the file comment for the defaults.
 */
export function auditFilters(input: AuditFilterInput, now: Date, where: 'query' | 'body'): AuditFilters {
  const at = (field: 'from' | 'to') => (where === 'query' ? `query.${field}` : `body.${field}`)
  const filterPath = (field: string) => (where === 'query' ? `query.${field}` : `body.filters.${field}`)
  const parse = (field: 'from' | 'to', value: string | undefined): number | null => {
    if (value === undefined) return null
    const ms = Date.parse(value)
    if (!Number.isFinite(ms)) throw invalid(at(field), 'is not a date and time')
    return ms
  }
  const givenTo = parse('to', input.to)
  const toMs = givenTo ?? now.getTime()
  const fromMs = parse('from', input.from) ?? toMs - AUDIT_DEFAULT_RANGE_DAYS * DAY_MS
  if (fromMs > toMs) throw invalid(at('from'), 'must not be after to')
  if (toMs - fromMs > AUDIT_MAX_RANGE_DAYS * DAY_MS) throw invalid(at('to'), `the range is longer than ${AUDIT_MAX_RANGE_DAYS} days`)
  if (fromMs < Date.UTC(1970, 0, 1) || toMs > Date.UTC(9999, 0, 1)) throw invalid(at('from'), 'is out of range')
  const given = input.action === undefined ? [] : typeof input.action === 'string' ? [input.action] : [...input.action]
  const actions = [...new Set(given)]
  for (const a of actions) if (!ACTION_FILTER.test(a)) throw invalid(filterPath('action'), 'is not an action name or a prefix ending in .*')
  return {
    from: new Date(fromMs).toISOString(),
    to: givenTo === null ? null : new Date(givenTo).toISOString(),
    actorType: input.actorType ?? null,
    actorId: input.actorId ?? null,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    outcome: input.outcome ?? null,
    actions,
    kind: input.kind ?? null,
  }
}

/** The same check as the route schema (`AuditActionFilter`), repeated because the values become an array literal. */
const ACTION_FILTER = /^[a-z_]+(?:\.[a-z_]+)*(?:\.[a-z_]+|\.\*)$/

/** How the action filter reaches SQL: one exact name, or exact names and prefixes as text array literals. */
export interface ActionMatch {
  /** The only filter value, when it is one exact name (an ordered index walk). */
  one: string | null
  /** True when `exact` and `prefixes` apply. */
  set: boolean
  /** `{a.b,c.d}`: exact names. */
  exact: string
  /** `{member.,auth.sign_in.}`: prefixes, each ending in its dot. */
  prefixes: string
}

function textArray(values: readonly string[]): string {
  for (const v of values) if (!/^[a-z_.]+$/.test(v)) throw new TypeError(`audit: not an action filter: ${JSON.stringify(v)}`)
  return `{${values.join(',')}}`
}

export function actionMatch(actions: readonly string[]): ActionMatch {
  for (const a of actions) if (!ACTION_FILTER.test(a)) throw new TypeError(`audit: not an action filter: ${JSON.stringify(a)}`)
  const exact = actions.filter((a) => !a.endsWith('.*'))
  const prefixes = actions.filter((a) => a.endsWith('.*')).map((a) => a.slice(0, -1))
  if (exact.length === 1 && prefixes.length === 0) return { one: exact[0] as string, set: false, exact: '{}', prefixes: '{}' }
  return { one: null, set: actions.length > 0, exact: textArray(exact), prefixes: textArray(prefixes) }
}

/** The filters as `audit.exported` and the export header record them (only what was set). */
export function filtersRecord(f: AuditFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (f.actorType !== null) out.actorType = f.actorType
  if (f.actorId !== null) out.actorId = f.actorId
  if (f.actions.length > 0) out.action = [...f.actions]
  if (f.targetType !== null) out.targetType = f.targetType
  if (f.targetId !== null) out.targetId = f.targetId
  if (f.outcome !== null) out.outcome = f.outcome
  if (f.kind !== null) out.kind = f.kind
  return out
}

/**
 * The filters as conditions on the columns of an event `e`: the same words in the list, the export and the overview, so that a number above the list is the number
 * of its rows. Not the time, which each of them has its own way for.
 */
export function matching(tx: OrgTx, f: AuditFilters) {
  const m = actionMatch(f.actions)
  const kind = f.kind === null ? null : actionsOfKind(f.kind)
  const ofKind = textArray(kind?.actions ?? [])
  // what somebody did or was refused in a workspace is written by its runner in their name (`isPerson`): it is theirs here too
  const ofOne = f.actorId !== null && (f.actorType === 'user' || f.actorType === 'runner')
  return tx.fragment`(${m.one}::text is null or e.action = ${m.one}::text)
        and (not ${m.set}::boolean or e.action = any(${m.exact}::text[])
             or exists (select 1 from unnest(${m.prefixes}::text[]) as pre(p) where starts_with(e.action, pre.p)))
        and (${f.actorType}::text is null or e.actor_type = ${f.actorType}::text or ${ofOne}::boolean and e.actor_type in ('user', 'runner'))
        and (${f.actorId}::text is null or e.actor_id = ${f.actorId}::text)
        and (${f.targetType}::text is null or e.target_type = ${f.targetType}::text)
        and (${f.targetId}::text is null or length(e.target_id) <= 200 and e.target_id = ${f.targetId}::text)
        and (${f.outcome}::text is null or e.outcome = ${f.outcome}::text)
        and (not ${kind !== null && !kind.isNone}::boolean or e.action = any(${ofKind}::text[]))
        and (not ${kind?.isNone === true}::boolean or e.action <> all(${ofKind}::text[]))`
}

/**
 * Plan this transaction's queries with their actual parameter values (see the file comment), and without JIT
 * compilation, which costs more than these short indexed queries take.
 */
export async function planWithValues(tx: OrgTx): Promise<void> {
  await tx.named('audit.plan_mode')`select set_config('plan_cache_mode', 'force_custom_plan', true), set_config('jit', 'off', true)`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A person: by themselves, or whoever a workspace names for what happened in it (its agent worked for them, or they did it there). */
const isPerson = (row: { actor_type: string; actor_id: string | null }): row is { actor_type: string; actor_id: string } => (row.actor_type === 'user' || row.actor_type === 'runner') && row.actor_id !== null

/**
 * The display names of the people among `rows` (actors whose id is a UUID), keyed by id, in one query. A person
 * row-level security does not show (no longer a member) is missing from the map.
 */
export async function displayNames(tx: OrgTx, rows: ReadonlyArray<{ actor_type: string; actor_id: string | null }>): Promise<Map<string, string | null>> {
  const ids = [...new Set(rows.filter(isPerson).map((r) => r.actor_id.toLowerCase()).filter((id) => UUID.test(id)))]
  const names = new Map<string, string | null>()
  if (ids.length === 0) return names
  const found = await tx.named('audit.display_names')<{ id: string; display_name: string | null }>`
    select id::text as id, display_name from users where id = any(${`{${ids.join(',')}}`}::uuid[])`
  for (const r of found) names.set(r.id, r.display_name)
  return names
}

/** The name `displayNames` found for a row's actor (null for anyone else). */
export function nameOf(names: ReadonlyMap<string, string | null>, row: { actor_type: string; actor_id: string | null }): string | null {
  return isPerson(row) ? (names.get(row.actor_id.toLowerCase()) ?? null) : null
}

/** Whether a row's actor is a person who is a member now: `displayNames` found them, with or without a name. */
export function isMemberNow(names: ReadonlyMap<string, string | null>, row: { actor_type: string; actor_id: string | null }): boolean {
  return isPerson(row) && names.has(row.actor_id.toLowerCase())
}

export interface TokenNames {
  name: string
  ownerId: string | null
  ownerName: string | null
}

/**
 * The API tokens among the actors of `rows`, by id, in one query: what each is called and whose it is, also after it ended (OPN-1). The name of
 * somebody who is no longer a member is not shown, as in `displayNames`.
 */
export async function tokenNames(tx: OrgTx, rows: ReadonlyArray<{ actor_type: string; actor_id: string | null }>): Promise<Map<string, TokenNames>> {
  const ids = [...new Set(rows.filter((r) => r.actor_type === 'api_token' && r.actor_id !== null && UUID.test(r.actor_id)).map((r) => (r.actor_id as string).toLowerCase()))]
  if (ids.length === 0) return new Map()
  const wanted = `{${ids.join(',')}}`
  const found = await tx.named('audit.token_names')<TokenNames & { id: string }>`
    select t.id::text as id, t.name, t.user_id::text as "ownerId", u.display_name as "ownerName"
    from (
      select id, name, user_id from api_tokens where org_id = ${tx.orgId} and id = any(${wanted}::uuid[])
      union all select id, name, user_id from ended_api_tokens where org_id = ${tx.orgId} and id = any(${wanted}::uuid[])
    ) t left join users u on u.id = t.user_id`
  return new Map(found.map(({ id, ...token }) => [id, token]))
}

const tokenOf = (tokens: ReadonlyMap<string, TokenNames>, row: { actor_type: string; actor_id: string | null }): TokenNames | undefined =>
  row.actor_type === 'api_token' && row.actor_id !== null ? tokens.get(row.actor_id.toLowerCase()) : undefined

/** The name in the export's CSV: the person's, or the token's with its owner behind it. */
export function writtenName(names: ReadonlyMap<string, string | null>, tokens: ReadonlyMap<string, TokenNames>, row: { actor_type: string; actor_id: string | null }): string | null {
  const token = tokenOf(tokens, row)
  if (!token) return nameOf(names, row)
  return token.ownerName === null ? token.name : `${token.name} (${token.ownerName})`
}

interface ListRow {
  id: string
  occurred_at: Date
  us: string
  actor_type: AuditEventSummary['actor']['type']
  actor_id: string | null
  action: string
  target_type: string | null
  target_id: string | null
  outcome: AuditEventSummary['outcome']
  ip: string | null
  user_agent: string | null
  request_id: string | null
  details: Record<string, unknown> | null
  seq_text: string | null
}

const tokenJson = (token: TokenNames | undefined): Pick<AuditEventSummary['actor'], 'token'> =>
  token ? { token: { name: token.name, owner: token.ownerId === null ? null : { id: token.ownerId, displayName: token.ownerName } } } : {}

const summaryOf = (r: Omit<ListRow, 'us'>, names: ReadonlyMap<string, string | null>, tokens: ReadonlyMap<string, TokenNames>): AuditEventSummary => ({
  id: r.id,
  occurredAt: r.occurred_at.toISOString(),
  actor: { type: r.actor_type, id: r.actor_id, displayName: nameOf(names, r), isMember: isMemberNow(names, r), ...tokenJson(tokenOf(tokens, r)) },
  action: r.action,
  target: r.target_type !== null && r.target_id !== null ? { type: r.target_type, id: r.target_id } : null,
  outcome: r.outcome,
  ip: r.ip,
  userAgent: r.user_agent,
  requestId: r.request_id,
  details: r.details ?? {},
  sealed: r.seq_text !== null,
  chainSeq: r.seq_text === null ? null : Number(r.seq_text),
})

/** One page of the organisation's events matching `f`, newest first (`occurred_at desc, id desc`). */
export async function listAuditEvents(tx: OrgTx, f: AuditFilters, page: { limit: number; cursor: Cursor | null }, token: OfAToken): Promise<{ items: AuditEventSummary[]; nextCursor: string | null }> {
  await planWithValues(tx)
  const after = page.cursor
  const rows = await tx.named('audit.list')<ListRow>`
      select e.id, e.occurred_at, (extract(epoch from e.occurred_at) * 1000000)::bigint::text as us, e.actor_type, e.actor_id,
        e.action, e.target_type, e.target_id, e.outcome, host(e.ip) as ip, e.user_agent, e.request_id, e.details,
        e.seq::text as seq_text
      from audit_events e
      where e.org_id = ${tx.orgId}
        and e.occurred_at >= ${f.from}::timestamptz and (${f.to}::timestamptz is null or e.occurred_at < ${f.to}::timestamptz)
        and ${matching(tx, f)}
        and (${after?.us ?? null}::bigint is null
             or (e.occurred_at <= to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond'
                 and (e.occurred_at, e.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid)))
      order by e.occurred_at desc, e.id desc
      limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const items = rows.slice(0, page.limit)
  const last = items[items.length - 1]
  const [names, tokens, namesOf] = [await displayNames(tx, items), await tokenNames(tx, items), await namesIn(tx, items, token)]
  return {
    items: items.map((r) => {
      const means = meaningOf(r.action)
      return { ...summaryOf(r, names, tokens), ...(means === undefined ? {} : { means }), names: namesOf(r) }
    }),
    nextCursor: more && last ? encodeCursor(last.us, last.id) : null,
  }
}

/**
 * The rows of the organisation's chain after `after` (`latest`: after its last one now), in the order of the chain. The sealer
 * gives the numbers one after the other and commits them in that order (`sealer.ts`), so a reader who goes on from the last number
 * it saw never passes a row that comes later, which reading by `occurred_at` could. `retention` removes rows from the start only.
 */
export async function followAuditEvents(tx: OrgTx, page: { after: number | 'latest'; limit: number }): Promise<{ items: AuditEventSummary[]; after: number; more: boolean }> {
  await planWithValues(tx)
  if (page.after === 'latest') {
    const [head] = await tx.named('audit.follow_head')<{ seq: string | null }>`
      select max(seq)::text as seq from audit_events where chain_id = ${tx.orgId} and org_id = ${tx.orgId} and seq is not null`
    return { items: [], after: Number(head?.seq ?? 0), more: false }
  }
  const rows = await tx.named('audit.follow')<Omit<ListRow, 'us'>>`
    select e.id, e.occurred_at, e.actor_type, e.actor_id, e.action, e.target_type, e.target_id, e.outcome, host(e.ip) as ip, e.user_agent,
      e.request_id, e.details, e.seq::text as seq_text
    from audit_events e
    where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId} and e.seq is not null and e.seq > ${page.after}::bigint
    order by e.seq
    limit ${page.limit + 1}`
  const items = rows.slice(0, page.limit)
  const [names, tokens] = [await displayNames(tx, items), await tokenNames(tx, items)]
  return { items: items.map((r) => summaryOf(r, names, tokens)), after: Number(items.at(-1)?.seq_text ?? page.after), more: rows.length > page.limit }
}
