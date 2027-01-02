/**
 * "We come tomorrow" is right on the day on which it was written (#2215, docs/agents/days-that-move.md). Here is until when such a word is right, and what
 * whoever reads it later takes it for. `movingWordsIn` of `@nexgile/agent-spec/claims` finds the words. Nothing here needs the text again, so the page
 * of whoever decides can say what the words mean on a day that they choose.
 */

export interface MovingWord {
  /** Where it stands in the input: `/text`. */
  path: string
  /** As it stands there. Null: the field itself is a day or a moment. */
  written: string | null
  /** What it names: a day that is counted, a day of the week, a week, a month, a day with its date, or a moment. */
  says: 'day' | 'weekday' | 'week' | 'month' | 'date' | 'moment'
  /** So many days, weeks or months it is from the day on which it is read: 1 for "tomorrow". Of a day of the week, -1 for "last Friday". Null: it does not move, and is over at some time. */
  shift: number | null
  /** The day on which it was written. */
  writtenOn: string
  /** The day that it meant then. Of a week its Monday, of a month its first day, and of a moment the moment. */
  meant: string
  /** The last day on which whoever reads it takes it for the same. Of a moment the moment itself. */
  rightUntil: string
}

/** When somebody reads it: the day there, and the moment. */
export interface ReadAt {
  day: string
  moment: string
}

const DAY_MS = 86_400_000
/** Who sends something at ten past midnight has written it before: for so long the day before goes on. */
const STILL_THE_DAY_MS = 3_600_000
/** A meeting that began some minutes ago is not over for whoever is on their way to it. */
const LATE_MS = 15 * 60_000

/** When somebody reads what goes out at this moment. */
export const readAt = (at: Date, timeZone: string): ReadAt => ({
  day: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at.getTime() - STILL_THE_DAY_MS), moment: at.toISOString(),
})
export const plusDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
/** From 1 for Monday on. */
export const weekdayOf = (day: string): number => ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1
export const mondayOf = (day: string): string => plusDays(day, 1 - weekdayOf(day))
export const firstOfMonth = (day: string, months = 0): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + months, 1)).toISOString().slice(0, 10)

/** Whether it says something else by then than it did when it was written. */
export const isMoved = ({ says, rightUntil }: MovingWord, at: ReadAt): boolean => (says === 'moment' ? Date.parse(at.moment) - Date.parse(rightUntil) > LATE_MS : at.day > rightUntil)

/** What whoever reads it on that day takes it for, in the form of `meant`. Null: a day that is over, or a day of the week, which can be one or the other. */
export function readsOn({ says, shift, meant, rightUntil }: MovingWord, day: string): string | null {
  if (day <= rightUntil.slice(0, 10)) return meant
  if (shift === null) return null
  return says === 'day' ? plusDays(day, shift) : says === 'week' ? plusDays(mondayOf(day), 7 * shift) : says === 'month' ? firstOfMonth(day, shift) : null
}

/** "I have looked at it yesterday": wrong too, and nobody waits at the door for it. Whoever decides reads it, and nobody is asked because of it alone. */
export const looksBack = ({ shift }: MovingWord): boolean => shift !== null && shift < 0

/** Whether all of them say the same at both times, so that whoever has read them at the first has read them as they are at the second. */
export const saySame = (words: readonly MovingWord[], first: ReadAt, second: ReadAt): boolean =>
  words.every((word) => isMoved(word, first) === isMoved(word, second) && readsOn(word, first.day) === readsOn(word, second.day))
