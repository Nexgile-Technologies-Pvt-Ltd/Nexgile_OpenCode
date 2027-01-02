/** What people see of how often their hosted Runtime was there, and whom they let hear of a break (RDY-8; `studio-hosted-watch.ts` of packages/platform-client). The numbers come from `settle.ts`, the doors from `help.ts`. */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { OrgTx, Tx } from '@nexgile/db'
import {
  type AppLanguageCode, STUDIO_HOSTED_CAUSES, STUDIO_HOSTED_MOST, STUDIO_HOSTED_SIZES, STUDIO_HOSTED_WATCH as W, type StudioHostedBreak, type StudioHostedBreaks, type StudioHostedNow, type StudioHostedSetTold, type StudioHostedState,
  type StudioHostedUsed, type StudioHostedWatch,
} from '@nexgile/platform-client'
import { wasLastTellingNew } from '../../../audit/recorded.ts'
import type { AuditSink } from '../../../audit/sink.ts'
import { ApiError } from '../../../http/errors.ts'
import { isMoment } from '../../../http/moments.ts'
import { slugForFile } from '../../../modules/orgs/file-name.ts'
import type { StudioActor } from '../../projects/service.ts'
import type { KeyEnv } from '../keys.ts'
import type { HostedConfig } from '../real/settings.ts'
import { doorsNow } from './help.ts'
import { monthFile } from './month.ts'
import { ceil, type Counted, DAY, dayOf, floor, HOUR, isBad, isGood, kindAt, type LooksOfHour, MINUTE, minutesIn, monthAfter, monthOf, NOTHING, type Span, startOfMonth, uptimeOf, type WindowKind } from './rule.ts'
import { type DayRow, holdWatched, keptFrom, readDays, readLooks, readWindows, spanOf, type WindowRow } from './store.ts'
import { newTellSecret, openTellSecret, putMessage, runtimeOf, sealTellSecret, type TellEnv } from './tell.ts'
import type { HostedUsed } from './used.ts'
import { causesWith } from './words.ts'

export interface WatchServiceEnv extends TellEnv, KeyEnv {
  config: HostedConfig
  audit: AuditSink
}

export interface WatchedRow {
  id: string
  orgId: string
  label: string
  region: string
  state: StudioHostedState
  readyAt: Date | null
  endedAt: Date | null
  runtimeId: string | null
  decidedUntil: Date | null
  used: HostedUsed | null
  usedAt: Date | null
  tellEmail: string | null
  tellUrl: string | null
  tellAt: Date | null
}
const none = () => new ApiError('not_found', 'There is no Runtime that Nexgile runs for this organisation.')
const iso = (at: Date | null): string | null => at?.toISOString() ?? null

/** The one of now, else the last one that ended, as the page of the Runtime shows it. */
export async function findWatched(tx: OrgTx): Promise<WatchedRow> {
  const [row] = await tx.named('studio.hosted.watched')<WatchedRow>`
    select h.id, h.org_id as "orgId", h.label, h.region, h.state, h.ready_at as "readyAt", h.ended_at as "endedAt", h.runtime_id as "runtimeId", w.decided_until as "decidedUntil", w.used, w.used_at as "usedAt",
      w.tell_email as "tellEmail", w.tell_url as "tellUrl", w.tell_at as "tellAt"
    from studio_hosted h left join studio_hosted_watch w on w.org_id = h.org_id and w.hosted_id = h.id where h.org_id = ${tx.orgId} order by h.state = 'ended', h.created_at desc, h.id desc limit 1`
  if (!row) throw none()
  return row
}

// ── breaks ───────────────────────────────────────────────────────────────────

interface FullBreak {
  id: string
  began: Date
  ended: Date | null
  minutes: number
  what: 'p' | 'h' | 'c'
  places: string[]
  cause: string | null
  why: string | null
  done: string | null
  writtenAt: Date | null
}
const WHAT = { p: 'page', h: 'health', c: 'check' } as const
const breakWith = (tx: Tx) => tx.fragment`id, began_at as began, ended_at as ended, minutes, what, places, cause, cause_text as why, done_text as done, written_at as "writtenAt"`
function breakJson({ watch }: Pick<HostedConfig, 'watch'>, { id, began, ended, minutes, what, places, cause, why, done, writtenAt }: FullBreak): StudioHostedBreak {
  return {
    id, from: began.toISOString(), until: iso(ended), minutes, what: WHAT[what], places: places.map((code) => watch.places.find((one) => one.code === code)?.name ?? code),
    cause: STUDIO_HOSTED_CAUSES.find((one) => one === cause) ?? null, why, done, writtenAt: iso(writtenAt),
  }
}

const CURSOR = /^(\S{20,30}) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
export const cursorOf = (at: Date, id: string): string => Buffer.from(`${at.toISOString()} ${id}`).toString('base64url')
export function readCursor(after: string | undefined): { at: string | null; id: string | null } {
  if (!after) return { at: null, id: null }
  const [, at, id] = CURSOR.exec(Buffer.from(after, 'base64url').toString()) ?? []
  if (!isMoment(at) || !id) throw new ApiError('validation_failed', undefined, { details: [{ path: 'after', message: 'is not from this list' }] })
  return { at, id }
}

/** The newest first. */
export async function listBreaks(tx: Tx, config: Pick<HostedConfig, 'watch'>, orgId: string, hostedId: string, { find, language = 'en', timeZone = 'UTC', after }: { find?: string; language?: AppLanguageCode; timeZone?: string; after?: string | undefined }): Promise<StudioHostedBreaks> {
  const { at, id } = readCursor(after)
  const isAll = !find
  const looked = lookedForIn(find ?? '')
  const found = tx.fragment`org_id = ${orgId} and hosted_id = ${hostedId} and (${isAll} or cause_text ~ ${looked} or done_text ~ ${looked} or to_char(began_at at time zone ${timeZone}, 'YYYY-MM-DD') ~ ${looked}
    or (cause_text is null and cause = any(array(select jsonb_array_elements_text(${JSON.stringify(isAll ? [] : causesWith(find, language))}::text::jsonb)))))`
  const rows = await tx.named('studio.hosted.breaks')<FullBreak>`
    select ${breakWith(tx)} from studio_hosted_breaks where ${found} and (${id}::uuid is null or (began_at, id) < (${at}::timestamptz, ${id}::uuid)) order by began_at desc, id desc limit ${W.list + 1}`
  const [all] = await tx.named('studio.hosted.breaks_count')<{ n: number }>`select count(*)::int as n from studio_hosted_breaks where ${found}`
  const page = rows.slice(0, W.list)
  return { breaks: page.map((row) => breakJson(config, row)), next: rows.length > W.list ? cursorOf(page.at(-1)!.began, page.at(-1)!.id) : null, total: all!.n }
}

// ── now, the days and the months ─────────────────────────────────────────────

/** The last minute of which a place in order said something. */
async function lastLook(tx: Tx, orgId: string, hostedId: string, now: number): Promise<LastLook | null> {
  return lastOf(await readLooks(tx, orgId, hostedId, now - 2 * HOUR, now + MINUTE))
}
/** `isGood`: one of the places got everything. */
export interface LastLook {
  at: number
  isGood: boolean
}
export function lastOf(rows: ReadonlyArray<Pick<LooksOfHour, 'hour' | 'results'>>): LastLook | null {
  const said = rows.flatMap(({ hour, results }) => {
    const m = [...results].findLastIndex((one) => isGood(one) || isBad(one))
    return m < 0 ? [] : [{ at: hour + m * MINUTE, isGood: isGood(results[m]!) }]
  })
  const at = Math.max(...said.map((one) => one.at))
  return said.length === 0 ? null : { at, isGood: said.some((one) => one.at === at && one.isGood) }
}

const SILENT_MS = 5 * MINUTE
/** `kind`: of the window in which this minute is. */
export function nowOf({ watch }: Pick<HostedConfig, 'watch'>, row: Pick<WatchedRow, 'readyAt' | 'state'>, kind: WindowKind | null, isBroken: boolean, last: LastLook | null, now: number): StudioHostedNow {
  if (!row.readyAt || watch.places.length === 0) return 'off'
  if (['stopped', 'leaving', 'ending', 'ended'].includes(row.state)) return 'stopped'
  if (kind === 'planned' || kind === 'asked') return kind
  if (last === null || now - last.at > SILENT_MS) return 'unknown'
  // it did not answer in a minute that counts neither way
  return isBroken ? 'down' : last.isGood ? 'up' : 'unknown'
}

const sumOf = (days: readonly DayRow[]): Counted => days.reduce((sum, { up, down, partly }) => ({ up: sum.up + up, down: sum.down + down, partly: sum.partly + partly }), { up: 0, down: 0, partly: 0 })

/** The minutes of a time that lie in windows, from the beginning of the Runtime to its end or to now. */
function apart(spans: readonly Span[], row: Pick<WatchedRow, 'readyAt' | 'endedAt'>, from: number, until: number, now: number) {
  const [first, last] = [Math.max(from, ceil(row.readyAt!.getTime())), Math.min(until, row.endedAt?.getTime() ?? now)]
  return last > first ? minutesIn(spans, first, floor(last)) : { planned: 0, asked: 0, stopped: 0 }
}

export async function monthsAndDays(tx: Tx, row: WatchedRow, spans: readonly Span[], now: number): Promise<Pick<StudioHostedWatch, 'months' | 'days'>> {
  if (!row.readyAt) return { months: [], days: [] }
  const start = Math.max(row.readyAt.getTime(), keptFrom(now))
  const all = await readDays(tx, row.orgId, row.id, dayOf(start))
  const last = row.endedAt?.getTime() ?? now
  const breaks = new Map(
    (await tx.named('studio.hosted.breaks_of_months')<{ month: string; n: number }>`
      select to_char(m, 'YYYY-MM') as month, count(*)::int as n from studio_hosted_breaks b,
        generate_series(date_trunc('month', b.began_at at time zone 'UTC'), date_trunc('month', coalesce(b.ended_at - interval '1 millisecond', ${new Date(last)}) at time zone 'UTC'), interval '1 month') as m
      where b.org_id = ${row.orgId} and b.hosted_id = ${row.id} and b.minutes > 0 group by 1`).map(({ month, n }) => [month, n]),
  )
  const months: StudioHostedWatch['months'] = []
  for (let month = monthOf(last); startOfMonth(monthAfter(month)) > start && months.length < W.months; month = monthAfter(month, -1)) {
    const [from, until] = [startOfMonth(month), startOfMonth(monthAfter(month))]
    const sum = sumOf(all.filter(({ day }) => day.startsWith(month)))
    months.push({ month, uptime: uptimeOf(sum), ...sum, ...apart(spans, row, from, until, now), breaks: breaks.get(month) ?? 0, isWhole: from >= start && until <= last })
  }
  const byDay = new Map(all.map((one) => [one.day, one]))
  const days = Array.from({ length: W.days }, (_, i) => {
    const from = Date.parse(`${dayOf(last)}T00:00:00Z`) - (W.days - 1 - i) * DAY
    const { up, down, partly } = byDay.get(dayOf(from)) ?? { up: 0, down: 0, partly: 0 }
    return { day: dayOf(from), uptime: uptimeOf({ up, down }), up, down, partly, ...apart(spans, row, from, from + DAY, now) }
  })
  return { months, days }
}

function usedJson({ used, usedAt }: Pick<WatchedRow, 'used' | 'usedAt'>): StudioHostedUsed | null {
  if (!used || !usedAt) return null
  const { runs, bytes, people, calls } = used
  return {
    at: usedAt.toISOString(), runs: { now: runs.now, most: runs.limit, peak: Math.max(runs.now, runs.most), waiting: runs.waiting }, storage: { now: bytes.now, most: bytes.limit },
    people: { now: people.now, most: people.limit }, calls: { now: calls.most, most: calls.limit, refused: calls.refused },
  }
}

export const plannedOf = (windows: readonly WindowRow[], now: number): StudioHostedWatch['planned'] =>
  windows.filter(({ kind, until }) => kind === 'planned' && until!.getTime() > now).slice(0, 100).map(({ id, from, until, note }) => ({ id, from: from.toISOString(), until: until!.toISOString(), note }))

export async function lookAtWatch({ config, now: clock }: Pick<WatchServiceEnv, 'config' | 'now'>, tx: OrgTx, mayManage: boolean): Promise<StudioHostedWatch> {
  const now = clock()
  const row = await findWatched(tx)
  const windows = await readWindows(tx, tx.orgId, row.id, keptFrom(now))
  const spans = windows.map(spanOf)
  const [lastBreak] = (await tx.named('studio.hosted.last_break')<FullBreak>`select ${breakWith(tx)} from studio_hosted_breaks where org_id = ${tx.orgId} and hosted_id = ${row.id} order by began_at desc, id desc limit 1`)
  const last = await lastLook(tx, tx.orgId, row.id, now)
  const isBroken = lastBreak !== undefined && lastBreak.ended === null
  const [message] = mayManage && row.tellUrl
    ? await tx.named('studio.hosted.last_message')<{ at: Date; problem: string | null; isWaiting: boolean }>`
        select made_at as at, problem, next_at is not null as "isWaiting" from studio_hosted_messages where org_id = ${tx.orgId} and hosted_id = ${row.id} order by made_at desc, id desc limit 1`
    : []
  const [runtime] = row.runtimeId
    ? await tx.named('studio.hosted.areas')<{ areas: Array<{ id: string; name: string }> }>`
        select coalesce((select jsonb_agg(jsonb_build_object('id', a ->> 'id', 'name', coalesce(a ->> 'name', a ->> 'id'))) from jsonb_array_elements(coalesce(said -> 'areas', '[]')) as a), '[]') as areas
        from studio_runtimes where org_id = ${tx.orgId} and id = ${row.runtimeId}`
    : []
  const { watch } = config
  return {
    hostedId: row.id, now: nowOf(config, row, kindAt(spans, floor(now)), isBroken, last, now), since: isBroken ? lastBreak.began.toISOString() : null, measuredAt: last && new Date(last.at).toISOString(),
    places: watch.places.map(({ name }) => name), promise: watch.promise, ...(await monthsAndDays(tx, row, spans, now)), lastBreak: lastBreak ? breakJson(config, lastBreak) : null, planned: plannedOf(windows, now),
    used: usedJson(row), sizes: STUDIO_HOSTED_SIZES.map((size) => ({ size, runs: STUDIO_HOSTED_MOST[size].runs, storage: STUDIO_HOSTED_MOST[size].bytes, people: STUDIO_HOSTED_MOST[size].people, calls: STUDIO_HOSTED_MOST[size].calls })),
    told: mayManage ? { email: row.tellEmail, url: row.tellUrl, changedAt: iso(row.tellAt), last: message ? { at: message.at.toISOString(), problem: message.problem?.slice(0, 200) ?? null, isWaiting: message.isWaiting } : null } : null,
    doors: await doorsNow(tx, row.id), areas: (runtime?.areas ?? []).slice(0, 200).map(({ id, name }) => ({ id: id.slice(0, 63), name: name.slice(0, 200) })), hasSupport: watch.support.length > 0,
  }
}

/** The raw measurements of a month, for the calculator. Only what is counted by now is in it, so that both have the same number. */
export async function measurementsOf({ now: clock }: Pick<WatchServiceEnv, 'now'>, tx: OrgTx, month: string): Promise<{ file: string; name: string }> {
  const now = clock()
  const row = await findWatched(tx)
  const [from, until] = [startOfMonth(month), startOfMonth(monthAfter(month))]
  if (!row.readyAt || until <= row.readyAt.getTime() || from < keptFrom(now) || from > (row.endedAt?.getTime() ?? now)) throw new ApiError('not_found', 'Nothing was measured in this month.')
  const counted = row.decidedUntil?.getTime() ?? from
  const rows = (await readLooks(tx, tx.orgId, row.id, from, until)).map((one) => {
    const known = Math.max(0, Math.min(60, (counted - one.hour) / MINUTE))
    return known === 60 ? one : { ...one, results: one.results.slice(0, known) + NOTHING.slice(known), ms: one.ms.map((ms, m) => (m < known ? ms : 0)) }
  })
  const spans = (await readWindows(tx, tx.orgId, row.id, from)).map(spanOf).filter((one) => one.from < until)
  return { file: monthFile({ from: row.readyAt.getTime(), until: row.endedAt?.getTime() ?? null, spans, rows }), name: `${await slugForFile(tx)}-measurements-${month}.csv` }
}

// ── the customer's own address ───────────────────────────────────────────────

const holdForPeople = async (tx: OrgTx) => {
  const { id, state } = await findWatched(tx)
  if (state === 'ending' || state === 'ended') throw new ApiError('conflict', 'It ended. Nothing about it can be changed any more.', { details: { reason: 'ended' } })
  return (await holdWatched(tx, id))!
}

/** For so long the same change again is a second press, because the answer to the first one never came. */
const SAME_PRESS_MS = 10 * MINUTE

/** The secret of a new https address, or null. */
export async function setTold(env: WatchServiceEnv, tx: OrgTx, actor: StudioActor, { was, email, url }: StudioHostedSetTold): Promise<string | null> {
  const one = await holdForPeople(tx)
  const [before] = await tx.named('studio.hosted.told_before')<{ at: Date | null; by: string | null; secret: Uint8Array | null }>`select tell_at as at, tell_by as by, tell_secret_encrypted as secret from studio_hosted_watch where org_id = ${tx.orgId} and hosted_id = ${one.id}`
  const isSeen = (before?.at?.getTime() ?? null) === (was === null ? null : Date.parse(was))
  if (!isSeen && before?.at && before.by === actor.userId && before.at.getTime() > env.now() - SAME_PRESS_MS && one.tellEmail === email && one.tellUrl === url) {
    // The secret of a new address was shown to nobody yet. One that the address had before stays what it is: shown once
    return before.secret && (await wasLastTellingNew(tx, one.id)) ? openTellSecret(env, tx, one.id, new Uint8Array(before.secret)) : null
  }
  if (!isSeen) throw new ApiError('conflict', 'Somebody else changed it meanwhile. Look at it again.', { details: { reason: 'changed' } })
  if (one.tellEmail === email && one.tellUrl === url) return null
  const isNew = url !== null && url !== one.tellUrl
  const secret = isNew ? newTellSecret() : null
  const sealed = secret && (await sealTellSecret(env, tx, one.id, secret))
  await tx.named('studio.hosted.set_told')`
    update studio_hosted_watch set tell_email = ${email}, tell_url = ${url}, tell_secret_encrypted = case when ${isNew} then ${sealed} when ${url === null} then null else tell_secret_encrypted end,
      tell_by = ${actor.userId}, tell_at = ${new Date(env.now())} where org_id = ${tx.orgId} and hosted_id = ${one.id}`
  // what still waits was meant for the address of before
  if (url !== one.tellUrl) await tx.named('studio.hosted.drop_waiting')`update studio_hosted_messages set next_at = null, problem = 'the address was changed' where org_id = ${tx.orgId} and hosted_id = ${one.id} and next_at is not null`
  await env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.hosted.told_changed', target: { type: 'studio_hosted', id: one.id }, outcome: 'success', ...actor.meta, details: { byMail: email !== null, byAddress: url !== null, signsAnew: isNew } }, tx)
  return secret
}

/** One message to the address of now, so that somebody sees whether it comes. */
export async function tryTold(env: WatchServiceEnv, tx: OrgTx): Promise<void> {
  const one = await holdForPeople(tx)
  if (!one.tellEmail && !one.tellUrl) throw new ApiError('conflict', 'There is no address yet that could hear of anything.', { details: { reason: 'no_address' } })
  const now = env.now()
  const runtime = runtimeOf(env.config, one)
  if (one.tellEmail) {
    await env.notifier.notify(tx, {
      type: 'studio.hosted.elsewhere', orgId: tx.orgId, recipients: { email: one.tellEmail }, actorId: null, dedupeKey: `studio:hosted:try:${one.id}:${floor(now)}`, payload: { runtime, what: 'test', from: new Date(now).toISOString(), until: null, minutes: 0 },
    })
  }
  await putMessage(tx, env, one, { type: 'runtime.test', data: { runtime } })
}
