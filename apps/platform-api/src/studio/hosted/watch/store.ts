/** What is measured of the hosted Runtimes, in the database (RDY-8; migration 0597_studio_hosted_watch.sql says what each column is). Whoever changes something of one holds its row of `studio_hosted_watch` first. */
import type { OrgTx, Tx } from '@nexgile/db'
import type { StudioHostedProblem, StudioHostedState } from '@nexgile/platform-client'
import { type Break, type Counted, floor, HOUR, type LooksOfHour, MINUTE, monthAfter, monthOf, NOTHING, type Span, startOfMonth, type WindowKind } from './rule.ts'

/** Full months that stay, and the one of now. */
export const KEPT_MONTHS = 13
export const keptFrom = (now: number): number => startOfMonth(monthAfter(monthOf(now), -KEPT_MONTHS))

export interface Watched {
  id: string
  label: string
  region: string
  state: StudioHostedState
  problem: StudioHostedProblem | null
  orderedBy: string | null
  readyAt: Date | null
  endedAt: Date | null
  decidedUntil: Date | null
  tellEmail: string | null
  tellUrl: string | null
}

/** Null: there is none with this id here. */
export async function holdWatched(tx: OrgTx, hostedId: string): Promise<Watched | null> {
  // held by a statement of its own: whoever waited here for a person who has just stopped it sees that it is stopped
  const held = await tx.named('studio.hosted.hold_watched')`select 1 from studio_hosted_watch where org_id = ${tx.orgId} and hosted_id = ${hostedId} for no key update`
  if (held.length === 0) await tx.named('studio.hosted.make_watched')`insert into studio_hosted_watch (org_id, hosted_id) select org_id, id from studio_hosted where org_id = ${tx.orgId} and id = ${hostedId} on conflict do nothing`
  const [row] = await tx.named('studio.hosted.watched')<Watched>`
    select h.id, h.label, h.region, h.state, h.problem, h.ordered_by as "orderedBy", h.ready_at as "readyAt", h.ended_at as "endedAt", w.decided_until as "decidedUntil", w.tell_email as "tellEmail", w.tell_url as "tellUrl"
    from studio_hosted_watch w join studio_hosted h on h.org_id = w.org_id and h.id = w.hosted_id where w.org_id = ${tx.orgId} and w.hosted_id = ${hostedId} for no key update of w`
  return row ?? null
}

export const setDecided = (tx: OrgTx, hostedId: string, until: number) =>
  tx.named('studio.hosted.set_decided')`update studio_hosted_watch set decided_until = ${new Date(until)} where org_id = ${tx.orgId} and hosted_id = ${hostedId}`

// ── what the places said ─────────────────────────────────────────────────────

export interface Look {
  at: number
  look: string
  ms: number
}

/** Writes down what is new. A letter that stands there stays, so the same report twice changes nothing. The first minute that was new, or null. */
export async function writeLooks(tx: OrgTx, hostedId: string, place: string, looks: readonly Look[]): Promise<{ written: number; first: number | null }> {
  const hours = Map.groupBy(looks, ({ at }) => floor(at, HOUR))
  let [written, first] = [0, null as number | null]
  const known = await tx.named('studio.hosted.looks_of_place')<{ hour: Date; results: string; ms: number[] }>`
    select hour, results, to_jsonb(ms) as ms from studio_hosted_looks where org_id = ${tx.orgId} and hosted_id = ${hostedId} and place = ${place}
      and hour = any(array(select jsonb_array_elements_text(${JSON.stringify([...hours.keys()].map((hour) => new Date(hour).toISOString()))}::text::jsonb)::timestamptz))`
  const before = new Map(known.map((row) => [row.hour.getTime(), row]))
  const rows: Array<{ hour: string; results: string; ms: number[] }> = []
  for (const [hour, all] of hours) {
    const results = [...(before.get(hour)?.results ?? NOTHING)]
    const ms = [...(before.get(hour)?.ms ?? Array<number>(60).fill(0))]
    let isNew = false
    for (const { at, look, ms: took } of all) {
      const m = (at - hour) / MINUTE
      if (results[m] !== '.') continue
      results[m] = look
      ms[m] = took
      written++
      isNew = true
      if (first === null || at < first) first = at
    }
    if (isNew) rows.push({ hour: new Date(hour).toISOString(), results: results.join(''), ms })
  }
  if (rows.length > 0) {
    await tx.named('studio.hosted.write_looks')`
      insert into studio_hosted_looks (org_id, hosted_id, hour, place, results, ms)
      select ${tx.orgId}, ${hostedId}, r.hour, ${place}, r.results, r.ms from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(hour timestamptz, results text, ms integer[])
      on conflict (org_id, hosted_id, hour, place) do update set results = excluded.results, ms = excluded.ms`
  }
  return { written, first }
}

export async function readLooks(tx: Tx, orgId: string, hostedId: string, from: number, until: number): Promise<Array<LooksOfHour & { ms: number[] }>> {
  const rows = await tx.named('studio.hosted.looks')<{ hour: Date; place: string; results: string; ms: number[] }>`
    select hour, place, results, to_jsonb(ms) as ms from studio_hosted_looks where org_id = ${orgId} and hosted_id = ${hostedId} and hour >= ${new Date(floor(from, HOUR))} and hour < ${new Date(until)} order by hour, place`
  return rows.map((row) => ({ ...row, hour: row.hour.getTime() }))
}

// ── days ─────────────────────────────────────────────────────────────────────

export interface DayRow extends Counted {
  day: string
}
export async function setDays(tx: OrgTx, hostedId: string, days: readonly DayRow[]): Promise<void> {
  if (days.length === 0) return
  await tx.named('studio.hosted.set_days')`
    insert into studio_hosted_days (org_id, hosted_id, day, up, down, partly)
    select ${tx.orgId}, ${hostedId}, d.day, d.up, d.down, d.partly from jsonb_to_recordset(${JSON.stringify(days)}::text::jsonb) as d(day date, up integer, down integer, partly integer)
    on conflict (org_id, hosted_id, day) do update set up = excluded.up, down = excluded.down, partly = excluded.partly`
}
export async function readDays(tx: Tx, orgId: string, hostedId: string, from: string): Promise<DayRow[]> {
  return [...(await tx.named('studio.hosted.days')<DayRow>`select to_char(day, 'YYYY-MM-DD') as day, up, down, partly from studio_hosted_days where org_id = ${orgId} and hosted_id = ${hostedId} and day >= ${from}::date order by day`)]
}

// ── windows ──────────────────────────────────────────────────────────────────

export interface WindowRow {
  id: string
  kind: WindowKind
  from: Date
  until: Date | null
  note: string
}
export const spanOf = ({ kind, from, until }: Pick<WindowRow, 'kind' | 'from' | 'until'>): Span => ({ kind, from: from.getTime(), until: until?.getTime() ?? null })

/** All that touch the time from then on, those of the future too. */
export async function readWindows(tx: Tx, orgId: string, hostedId: string, from: number): Promise<WindowRow[]> {
  return [...(await tx.named('studio.hosted.windows')<WindowRow>`
    select id, kind, from_at as "from", until_at as until, note from studio_hosted_windows where org_id = ${orgId} and hosted_id = ${hostedId} and (until_at is null or until_at > ${new Date(from)}) order by from_at, id`)]
}

// ── breaks ───────────────────────────────────────────────────────────────────

export interface BreakRow {
  id: string
  began: Date
  ended: Date | null
  minutes: number
  what: Break['what']
  places: string[]
  cause: string | null
  told: 'began' | 'ended' | null
}
/** Those that are under way at this moment or began after it, or ended so shortly before that a late report could still belong to them. */
export async function breaksFrom(tx: OrgTx, hostedId: string, at: number): Promise<BreakRow[]> {
  return [...(await tx.named('studio.hosted.breaks_from')<BreakRow>`
    select id, began_at as began, ended_at as ended, minutes, what, places, cause, told from studio_hosted_breaks
    where org_id = ${tx.orgId} and hosted_id = ${hostedId} and (ended_at is null or ended_at > ${new Date(at - 3 * MINUTE)}) order by began_at`)]
}
export async function putBreak(tx: OrgTx, hostedId: string, { id, began, ended, minutes, what, places, cause, told }: BreakRow): Promise<void> {
  await tx.named('studio.hosted.put_break')`
    insert into studio_hosted_breaks (org_id, id, hosted_id, began_at, ended_at, minutes, what, places, cause, told)
    values (${tx.orgId}, ${id}, ${hostedId}, ${began}, ${ended}, ${minutes}, ${what}, ${JSON.stringify(places)}::text::jsonb, ${cause}, ${told})
    on conflict (org_id, id) do update set began_at = excluded.began_at, ended_at = excluded.ended_at, minutes = excluded.minutes, what = excluded.what, places = excluded.places, cause = excluded.cause, told = excluded.told`
}
export const dropBreak = (tx: OrgTx, id: string) => tx.named('studio.hosted.drop_break')`delete from studio_hosted_breaks where org_id = ${tx.orgId} and id = ${id}`

/** What is older than thirteen full months goes. How many rows. */
export async function dropOld(tx: Tx, now: number): Promise<number> {
  const from = new Date(keptFrom(now))
  const looks = await tx.named('studio.hosted.drop_looks')`delete from studio_hosted_looks where hour < ${from}`
  await tx.named('studio.hosted.drop_days')`delete from studio_hosted_days where day < ${from}::timestamptz::date`
  await tx.named('studio.hosted.drop_breaks')`delete from studio_hosted_breaks where ended_at < ${from}`
  await tx.named('studio.hosted.drop_windows')`delete from studio_hosted_windows where until_at < ${from}`
  await tx.named('studio.hosted.drop_messages')`delete from studio_hosted_messages where next_at is null and made_at < ${new Date(now - 30 * 24 * HOUR)}`
  return looks.count ?? 0
}
