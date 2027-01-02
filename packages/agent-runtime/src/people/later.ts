/**
 * A yes that says when it goes out (APP-2). Until then the approval stays open, so nothing that asks for it gets it before. The people who may decide
 * can take it back until that moment, and whoever has said yes can name another time.
 *
 * It counts for its time and not for some time after it: when nothing ran for an hour, or whoever said yes may not decide any more, somebody is asked anew.
 */
import type { ApprovalRequest, ShownBefore } from '../contracts/index.ts'
import { isUndoKey } from '../contracts/index.ts'
import type { ApprovalRow, DecisionRow } from '../store/index.ts'
import type { PeopleDeps } from './deps.ts'
import { refused, type Refused } from './refusals.ts'
import { TESTER_ROLE } from './testers.ts'

const DAY = 24 * 3_600_000
/** Nobody knows for longer what will be right to say. */
export const LONGEST_AHEAD_MS = 90 * DAY
/** So long after its time a yes still holds: a program was started again, or the system takes no more calls for some minutes. */
export const STILL_IN_TIME_MS = 3_600_000

/** Why such a yes was not used. Both are written into the row, and whoever asks for the same after that asks people once more. */
export const MISSED = 'It could not go out at its time, so somebody is asked again.'
export const NOT_THEIRS_NOW = 'Whoever said yes may not decide this any more, so somebody else is asked.'

/** Whoever gave it has taken it back before anything was done with it. */
export const TAKEN_BACK = 'Whoever said yes took it back before anything happened, so somebody is asked again.'

/** And this one for a yes of now too: the first of two, whose second one nobody has said. */
export const SAID_BEFORE_NEWS = 'Something else came for this case after the yes, so somebody is asked again.'

export const isInTime = (goesAt: Date, now: Date): boolean => now.getTime() - goesAt.getTime() <= STILL_IN_TIME_MS

/** The yes was put off and is worth nothing now, or it was taken back: the same request may ask again. */
export const asksAgain = ({ state, goesAt, endedReason }: Pick<ApprovalRow, 'state' | 'goesAt' | 'endedReason'>, now: Date): boolean =>
  state === 'withdrawn' ? endedReason !== null && WORTH_NOTHING.has(endedReason) : state === 'given' && goesAt !== null && !isInTime(goesAt, now)
const WORTH_NOTHING: ReadonlySet<string> = new Set([MISSED, NOT_THEIRS_NOW, SAID_BEFORE_NEWS, TAKEN_BACK])

/** Until when whoever is asked can put it off. Null: they say yes for now, or no. */
export function latestOf(request: Pick<ApprovalRequest, 'requestKey' | 'shows' | 'waitsUntil' | 'computer' | 'workbench'>, row: Pick<ApprovalRow, 'role'>, now: Date): Date | null {
  // only where the system shows what goes out: it is compared once more at that time. And only for a run that waits so long
  if (!request.shows || request.waitsUntil === undefined || request.computer || request.workbench || isUndoKey(request.requestKey) || row.role === TESTER_ROLE) return null
  const ends = [now.getTime() + LONGEST_AHEAD_MS, ...(request.waitsUntil === null ? [] : [Date.parse(request.waitsUntil)]), ...endsShown(request.shows)]
  return new Date(Math.min(...ends))
}

/** The system itself says until when it takes this, such as an answer to a message for a day. */
const endsShown = (shows: ShownBefore): number[] => (shows.facts ?? []).flatMap(({ kind, value }) => (kind === 'until' && !Number.isNaN(Date.parse(value)) ? [Date.parse(value)] : []))

/** What is wrong with the time that somebody has named, or null. */
export function timeProblem(goesAt: Date, latest: Date | null, now: Date): Refused | null {
  if (Number.isNaN(goesAt.getTime())) return refused('time_wrong', 'This is no time.')
  if (latest === null) return refused('no_later', 'This cannot be put off. Say yes now, or no.')
  if (goesAt <= now) return refused('time_over', 'This time is over. Name a later one, or say yes for now.')
  if (goesAt >= latest) return refused('time_too_late', `Nobody waits so long for it. The last time is before ${latest.toISOString()}.`)
  return null
}

/** Where several have said yes, it goes out when the last of their times has come. Null: at once. */
export function goesAtOf(votes: ReadonlyArray<{ goesAt: Date | null }>, now: Date): Date | null {
  const last = Math.max(...votes.map(({ goesAt }) => goesAt?.getTime() ?? 0))
  return last > now.getTime() ? new Date(last) : null
}

/**
 * Until when whoever decides now can take it back (docs/agents/approvals.md#i-have-pressed-the-wrong-one). Null: it counts at once, because the area wants it so, because somebody
 * only tries a draft, or because nobody waits for it so long.
 */
export function countsAtOf({ takeBackMs }: Pick<PeopleDeps, 'takeBackMs'>, areaId: string, request: Pick<ApprovalRequest, 'shows' | 'waitsUntil'>, row: Pick<ApprovalRow, 'role'>, now: Date, isOnCard = false): Date | null {
  const wanted = row.role === TESTER_ROLE ? 0 : (takeBackMs?.(areaId) ?? 0)
  if (wanted <= 0) return null
  const ms = isOnCard ? Math.max(wanted, ON_CARD_MS) : wanted
  const ends = [...(request.waitsUntil == null ? [] : [Date.parse(request.waitsUntil)]), ...(request.shows ? endsShown(request.shows) : [])]
  const at = Math.min(now.getTime() + ms, ...ends.map((end) => end - LEFT_TO_ACT_MS))
  return at > now.getTime() ? new Date(at) : null
}
/** In a chat program it takes some seconds until the card has the button for it. */
export const ON_CARD_MS = 15_000
/** A yes of the last moment counts so long before the end, and not with it. */
const LEFT_TO_ACT_MS = 5_000

/** The approval as it is by now, for whoever reads it before the clockwork has been there. */
export function asPutOff(row: ApprovalRow, now: Date, votes: ReadonlyArray<Pick<DecisionRow, 'answer' | 'reason'>>): ApprovalRow {
  if (row.state === 'open' && row.countsAt !== null && now >= row.countsAt) {
    const no = votes.find(({ answer }) => answer === 'no')
    return { ...row, state: no ? 'refused' : 'given', endedAt: row.countsAt, endedReason: no?.reason ?? null }
  }
  if (row.state !== 'open' || row.goesAt === null || now < row.goesAt) return row
  return isInTime(row.goesAt, now) ? { ...row, state: 'given', endedAt: row.goesAt } : { ...row, state: 'withdrawn', endedAt: now, endedReason: MISSED }
}
