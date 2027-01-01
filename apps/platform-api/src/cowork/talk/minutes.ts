/**
 * How long people talk (EVR-4): the minutes of a day are counted here and not on the page, which says every few seconds that the talk goes on. Whatever it asks
 * for counts as that too. The time between two calls is counted, a minute of it at most, so a page that is gone costs nothing more.
 *
 * A person has one talk at a time: the one that begins takes the place of the other, whose next call hears it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { TalkCall } from '@nexgile/platform-client'

const LONGEST_GAP_S = 60
const DAY_MS = 86_400_000
export const TALK_DAYS_KEPT = 40

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)

interface Row {
  day: string
  seconds: number
  callId: string | null
  seenAt: Date
}

/** Yesterday's and today's, the newest first, held until the transaction ends. */
async function rowsNow(tx: OrgTx, userId: string, now: number): Promise<Row[]> {
  // the first call of a day finds no row that it could hold
  await tx.named('talk.lock')`select pg_advisory_xact_lock(hashtextextended(${`talk:${tx.orgId}:${userId}`}, 0))`
  return tx.named('talk.days')<Row>`
    select to_char(day, 'YYYY-MM-DD') as day, seconds, call_id as "callId", seen_at as "seenAt" from talk_days
    where org_id = ${tx.orgId} and user_id = ${userId} and day >= ${dayOf(now - DAY_MS)}::date order by day desc`
}

const save = (tx: OrgTx, userId: string, now: number, seconds: number, callId: string | null) => tx.named('talk.day_save')`
  insert into talk_days (org_id, user_id, day, seconds, call_id, seen_at) values (${tx.orgId}, ${userId}, ${dayOf(now)}::date, ${seconds}, ${callId}, ${new Date(now)})
  on conflict (org_id, user_id, day) do update set seconds = excluded.seconds, call_id = excluded.call_id, seen_at = excluded.seen_at`

const answer = (seconds: number, minutesPerDay: number | null): TalkCall =>
  minutesPerDay === null
    ? { state: 'on', secondsLeft: null, minutesPerDay }
    : { state: seconds >= minutesPerDay * 60 ? 'limit' : 'on', secondsLeft: Math.max(0, minutesPerDay * 60 - seconds), minutesPerDay }

const since = (row: Row, now: number): number => Math.max(0, Math.round((now - row.seenAt.getTime()) / 1000))

export async function usedToday(tx: OrgTx, userId: string, now: number): Promise<number> {
  const [row] = await tx.named('talk.used')<{ seconds: number }>`
    select seconds from talk_days where org_id = ${tx.orgId} and user_id = ${userId} and day = ${dayOf(now)}::date`
  return row?.seconds ?? 0
}

export async function beginTalk(tx: OrgTx, userId: string, callId: string, minutesPerDay: number | null, now: number): Promise<TalkCall> {
  const rows = await rowsNow(tx, userId, now)
  const today = rows.find(({ day }) => day === dayOf(now))
  const before = rows.find((row) => row.callId !== null)
  // The same call again is no new talk, and the last seconds of one that goes on elsewhere count
  const gap = before ? since(before, now) : 0
  const seconds = (today?.seconds ?? 0) + (gap <= LONGEST_GAP_S ? gap : 0)
  const said = answer(seconds, minutesPerDay)
  if (before && before.day !== dayOf(now)) await close(tx, userId, before.day)
  await save(tx, userId, now, seconds, said.state === 'on' ? callId : null)
  return said
}

const close = (tx: OrgTx, userId: string, day: string) => tx.named('talk.day_close')`
  update talk_days set call_id = null where org_id = ${tx.orgId} and user_id = ${userId} and day = ${day}::date`

/** The talk goes on, or is over. A day that begins in the middle of it has its own minutes. */
export async function goOnTalking(tx: OrgTx, userId: string, callId: string, minutesPerDay: number | null, now: number, isOver = false): Promise<TalkCall> {
  const rows = await rowsNow(tx, userId, now)
  const today = rows.find(({ day }) => day === dayOf(now))
  const row = rows.find((one) => one.callId === callId)
  if (!row) return { ...answer(today?.seconds ?? 0, minutesPerDay), state: 'elsewhere' }
  const before = today?.seconds ?? 0
  const seconds = answer(before, minutesPerDay).state === 'limit' ? before : before + Math.min(LONGEST_GAP_S, since(row, now))
  if (row.day !== dayOf(now)) await close(tx, userId, row.day)
  await save(tx, userId, now, seconds, isOver ? null : callId)
  return answer(seconds, minutesPerDay)
}

/** Runs again until a round finds less than `batchRows`. */
export async function sweepTalkDays(db: Db, now: Date, batchRows = 1_000): Promise<number> {
  const before = dayOf(now.getTime() - TALK_DAYS_KEPT * DAY_MS)
  let all = 0
  for (let gone = batchRows; gone === batchRows; all += gone) {
    gone = (await db.system('retention.sweep', (tx) => tx.named('talk.sweep')`
      delete from talk_days where (org_id, user_id, day) in (select org_id, user_id, day from talk_days where day < ${before}::date limit ${batchRows}) returning day`, { name: 'talk.sweep' })).length
  }
  return all
}
