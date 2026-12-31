/**
 * From what the places say to what people see (RDY-8): the days, the breaks, and who is told. All of it is worked out from the raw measurements and the windows, by the rule of `rule.ts`, in the transaction in which
 * something new comes in. So the same report twice, a program that is killed in the middle and a report that comes days later all lead to the same rows.
 */
import type { OrgTx } from '@nexgile/db'
import type { HostedConfig } from '../real/settings.ts'
import { type Break, breaksOf, ceil, count, DAY, dayOf, floor, knownUntil, MINUTE, startOfDay } from './rule.ts'
import { type BreakRow, breaksFrom, dropBreak, holdWatched, keptFrom, type Look, putBreak, readLooks, readWindows, setDays, setDecided, spanOf, type Watched, writeLooks } from './store.ts'
import { tellBreak, type TellEnv } from './tell.ts'

export interface WatchEnv extends TellEnv {
  config: Pick<HostedConfig, 'regions' | 'watch'>
}

/** What the service itself knows of why. `platform`: the address of the Runtime was away, because the platform was. */
const OWN_CAUSES: readonly string[] = ['no_room', 'away', 'broken', 'slow', 'bucket']

export interface Report {
  place: string
  looks: readonly Look[]
}

/** How many measurements were new. Null: this Runtime is not measured (any more). */
export async function settle(tx: OrgTx, env: WatchEnv, hostedId: string, report?: Report): Promise<number | null> {
  const one = await holdWatched(tx, hostedId)
  if (!one?.readyAt) return null
  const now = env.now()
  const start = Math.max(ceil(one.readyAt.getTime()), keptFrom(now))
  const end = one.endedAt ? floor(one.endedAt.getTime()) : Number.POSITIVE_INFINITY
  const settled = Math.max(start, one.decidedUntil?.getTime() ?? start)
  let [written, from] = [0, settled]
  if (report) {
    const looks = report.looks.filter(({ at }) => at >= start && at < end && at <= now + MINUTE)
    const said = looks.length > 0 ? await writeLooks(tx, hostedId, report.place, looks) : { written: 0, first: null }
    written = said.written
    if (said.first !== null && said.first < settled) from = said.first
  }
  const isLate = from < settled
  const before = await breaksFrom(tx, hostedId, from)
  const begin = Math.min(from, ...before.map(({ began }) => began.getTime()))
  // the whole day is counted anew, with everything that touches it
  const all = Math.min(startOfDay(dayOf(from)), begin)
  const rows = await readLooks(tx, tx.orgId, hostedId, all, now + MINUTE)
  const until = Math.min(end, Math.max(settled, knownUntil(rows, env.config.watch.places.map(({ code }) => code), settled, start, now)))
  if (until <= from) return written
  const spans = (await readWindows(tx, tx.orgId, hostedId, all)).map(spanOf)
  await writeBreaks(tx, env, one, before, breaksOf(rows, spans, begin, until), isLate)
  const days = []
  for (let at = startOfDay(dayOf(from)); at < until; at += DAY) days.push({ day: dayOf(at), ...count(rows, spans, Math.max(at, start), Math.min(at + DAY, until)) })
  await setDays(tx, hostedId, days)
  await setDecided(tx, hostedId, until)
  return written
}

/** The rows of before become what is known now, and people hear of what is new, once. */
async function writeBreaks(tx: OrgTx, env: WatchEnv, one: Watched, before: readonly BreakRow[], found: readonly Break[], isLate: boolean): Promise<void> {
  const left = [...before]
  const own = one.problem && OWN_CAUSES.includes(one.problem) ? one.problem : null
  for (const { isStopped, began, ended, minutes, what, places } of found) {
    const i = left.findIndex((row) => row.began.getTime() < (ended ?? Number.POSITIVE_INFINITY) && (row.ended?.getTime() ?? Number.POSITIVE_INFINITY) > began)
    const was = i < 0 ? null : left.splice(i, 1)[0]!
    const told = ended === null ? 'began' : 'ended'
    const row: BreakRow = {
      id: was?.id ?? Bun.randomUUIDv7(), began: new Date(began), ended: ended === null ? null : new Date(ended), minutes, what, places, told,
      cause: was?.cause ?? own ?? (isLate && !was ? 'platform' : null),
    }
    if (was && was.told === told && was.minutes === minutes && was.began.getTime() === began && was.ended?.getTime() === row.ended?.getTime() && was.cause === row.cause && was.places.length === places.length) continue
    await putBreak(tx, one.id, row)
    if (was?.told !== told && !isStopped) await tellBreak(tx, env, one, row)
  }
  for (const row of left) {
    // a report that came late says that it was there: what people have heard of stays, and counts for nothing
    if (row.told === null) await dropBreak(tx, row.id)
    else if (row.minutes > 0 || row.ended === null) {
      const next: BreakRow = { ...row, minutes: 0, ended: row.ended ?? new Date(row.began.getTime() + MINUTE), told: 'ended' }
      await putBreak(tx, one.id, next)
      if (row.told === 'began') await tellBreak(tx, env, one, next)
    }
  }
}
