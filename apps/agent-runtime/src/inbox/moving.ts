/** What in the texts of a request is right only for some days: "We come tomorrow", read by whoever gets it two days later (docs/agents/days-that-move.md). */
import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import type { ApprovalRow } from '@nexgile/agent-runtime/store'
import { isMoved, type MovingWord, readAt, readsOn } from '@nexgile/agent-spec/moved-days'
import { z } from 'zod'

const Day = z.iso.date()

export const Moving = z.object({
  /** The day on which it goes out, if somebody says yes now. With a yes for later the day of that, and of one that is over the day on which it was decided. */
  on: Day,
  /** By whose clock that day counts. */
  timeZone: z.string(),
  words: z.array(z.object({
    /** The way to the field in `input`: `["text"]`. */
    path: z.array(z.string()),
    /** As it stands in the text: "tomorrow", "on Friday", "8 January". Null: the field itself is a day or a moment. */
    written: z.string().nullable(),
    /** What it names: a day that is counted, a day of the week, a week, a month, a day with its date, or a moment. */
    says: z.enum(['day', 'weekday', 'week', 'month', 'date', 'moment']) satisfies z.ZodType<MovingWord['says']>,
    /** So many days, weeks or months it is from the day on which it is read: `1` for "tomorrow". Of a day of the week `-1` for "last Friday". Null: it does not move, and is over at some time. */
    shift: z.int().nullable(),
    writtenOn: Day,
    /** What it meant on the day on which it was written. Of a week its Monday, of a month its first day, and of a moment the moment. */
    meant: z.string(),
    /** Until this day it means the same, or until this moment. */
    rightUntil: z.string(),
    /** On the day `on` it says something else. */
    isMoved: z.boolean(),
    /** What whoever reads it on the day `on` takes it for, in the form of `meant`. Null: a day that is over, or a day of the week, which can be one or the other. */
    reads: z.string().nullable(),
  })),
})

/** Whether somebody has to read its days before they say yes, because one of them means another one when it goes out. */
export function hasMoved({ moving }: ApprovalRequest, goesOut: Date): boolean {
  if (!moving) return false
  const at = readAt(goesOut, moving.timeZone)
  return moving.words.some((word) => isMoved(word, at))
}

/** Null: there is nothing of the kind in it. `waitsUntil`: nothing may go out before then, also after a yes of now. */
export function movingView(request: ApprovalRequest, row: Pick<ApprovalRow, 'state' | 'goesAt' | 'endedAt'>, waitsUntil: Date | null, now: Date): z.input<typeof Moving> | null {
  if (!request.moving || request.moving.words.length === 0) return null
  const { words, timeZone } = request.moving
  const at = readAt(waitsUntil ?? row.goesAt ?? (row.state === 'open' ? now : (row.endedAt ?? now)), timeZone)
  return { on: at.day, timeZone, words: words.map((word) => ({ ...word, path: word.path.split('/').slice(1), isMoved: isMoved(word, at), reads: readsOn(word, at.day) })) }
}
