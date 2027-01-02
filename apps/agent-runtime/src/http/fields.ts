/** Fields that several routes have. */
import { BUDGET_FOR_ALL, BUDGET_PER } from '@nexgile/agent-runtime/budgets'
import { startOf } from '@nexgile/agent-spec/cut'
import { isSeenLine } from '@nexgile/agent-spec/signs'
import { z } from 'zod'
import { ROLE } from '../settings.ts'

/** Without half of a character too: PostgreSQL takes no such text, and none with the sign 0. */
const NO_CONTROL_SIGNS = /^[^\p{Cc}\p{Cs}]*$/u
/** An id that this program made, or one of a package. */
export const Id = z.string().min(1).max(200).regex(NO_CONTROL_SIGNS, 'has signs in it that nobody can see')
/** What a person looks for. */
export const Search = z.string().trim().min(1).max(500).regex(NO_CONTROL_SIGNS, 'has signs in it that nobody can see')
/** What a person or an agent asks: longer than what somebody looks for in a list, and it can have several lines. */
export const Question = z.string().trim().min(1).max(4000).transform((text) => text.replace(/[\p{Cc}\p{Cs}]+/gu, ' ').trim()).refine((text) => text !== '', 'has no sign in it that somebody can see')
/** JavaScript has days that PostgreSQL does not have, and writes those after the year 9999 in another way. */
const hasPlainYear = (at: Date): boolean => at.getUTCFullYear() >= 1 && at.getUTCFullYear() <= 9999
/** A day of the calendar, `2027-12-31`. */
export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'is not a day such as 2027-12-31', abort: true }).refine((text) => hasPlainYear(new Date(text)) && new Date(text).toISOString().startsWith(text), 'is no day of the calendar')
/** A time in UTC, `2026-12-25T08:00:00.000Z`. */
export const Time = z.date().transform((at) => at.toISOString()).pipe(z.iso.datetime())
/** One that a request brings. */
export const GivenTime = z.iso.datetime({ offset: true, error: 'is not a time such as 2027-01-31T08:00:00Z' }).transform((text) => new Date(text))
/** `2026-12-25T08:00:00.000Z~<id>`: the last entry of a page, from which the next one goes on. It says nothing that the page does not. */
export const Cursor = z.string().max(300).transform((text, ctx) => {
  const [time = '', id = ''] = text.split('~')
  const at = new Date(time)
  if (!Id.safeParse(id).success || !hasPlainYear(at)) {
    ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
    return z.NEVER
  }
  return { at, id }
})
/** Of a list whose entries have a UUID in the database, which says no to every other text. */
export const UuidCursor = Cursor.refine(({ id }) => z.uuid().safeParse(id).success, 'is not one that a list has given')
export const cursorOf = (at: Date, id: string): string => `${at.toISOString()}~${id}`

type Named = { id: string }
/** `<id>~<name>`: the last one of a page of a list that stands in the order of its names. The name is in it, so its place is still there when it is gone, or is called something else. */
export const NamePlace = z.string().max(1_000).transform((text, ctx): { id: string; name: string | null } => {
  const [id = '', ...name] = text.split('~')
  if (Id.safeParse(id).success) return { id, name: text.includes('~') ? name.join('~') : null }
  ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
  return z.NEVER
})
/** So much of a name decides about its place. */
const ORDERED_BY = 500
export const placeOfName = ({ id }: Named, name: string): string => `${id}~${startOf(name, ORDERED_BY)}`
/** A list in the order of its names, or what stands in it behind the place where somebody has stopped reading. */
export function byName<T extends Named>(rows: readonly T[], nameOf: (row: T) => string, after?: z.output<typeof NamePlace>): T[] {
  const all = rows.map((row) => ({ row, id: row.id, name: startOf(nameOf(row), ORDERED_BY) }))
  const inOrder = (a: { id: string; name: string }, b: { id: string; name: string }): number => a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  // an id alone is of a page that was opened before the names stood in it
  const name = after && (after.name ?? all.find(({ id }) => id === after.id)?.name)
  const from = after && name !== undefined ? { id: after.id, name } : null
  return all.filter((one) => from === null || inOrder(one, from) > 0).toSorted(inOrder).map(({ row }) => row)
}
/** What a run is called in lists. */
export const RunNames = {
  /** The key of the case, such as the number of an invoice. `deleted …` once the personal data of the case is deleted. */
  caseKey: z.string(),
  /**
   * Of a run that another one has started, and which stands in the case of that one: the key that its own workflow gives a case, such as the
   * number of one invoice of many. A list calls the run by it. Null: it says nothing more than `caseKey`.
   */
  subject: z.string().nullable(),
}
export const runNames = (run: { caseKey: string; subject: string | null } | undefined) => ({ caseKey: run?.caseKey ?? '', subject: run?.subject ?? null })
/** A text of one line that a person gives something as its name. */
export const Name = z.string().trim().min(1).max(200).refine(isSeenLine, 'has signs in it that nobody can see')
/**
 * The budget of the area that holds a run back (docs/agents/budgets.md). Whoever starts a run or writes in a chat gets it, so it says no
 * amount: how large a budget is and what is left of it is for those who look after the area. Only of their own one, in tokens or runs, people and programs read it (`own`).
 */
export const BudgetStop = z.object({
  /** Whose budget it is. `other_packages`: the one that all packages without a budget of their own share. `unit`: it comes from Studio. */
  for: z.enum(BUDGET_FOR_ALL),
  package: z.string().optional(),
  agent: z.string().optional(),
  /** Of a unit of the organisation in Studio: its name. Null: the organisation itself. */
  unit: z.string().nullable().optional(),
  per: z.enum(BUDGET_PER),
  /** Then there is room again: the next hour, day, week or month begins, or enough has left a window that rolls. */
  until: z.iso.datetime(),
  /** What is left is set aside for runs at work, so there may be something free long before `until`. */
  isHeld: z.boolean(),
  /** It is a budget of zero: nothing begins before somebody changes it, whatever `until` says. */
  isClosed: z.literal(true).optional(),
  /** The run has begun, and waits before its next question to a model. */
  isCall: z.literal(true).optional(),
  /** At its end one goes at a time: whoever waits comes when it is their turn. */
  isSlow: z.literal(true).optional(),
  /** Of a limit of a unit that Studio divides between several Runtimes: only the share of this one is used up. `grows`: others need less, so this one gets more in a moment, long before `until`. */
  share: z.enum(['full', 'grows']).optional(),
  /** What whoever made the budget wants people to read. */
  says: z.string().optional(),
  /** Of the own budget of whoever asks, the person or the access key, in tokens or runs: how large it is, and what is left. */
  own: z.object({ what: z.enum(['tokens', 'runs']), limit: z.int(), left: z.int() }).optional(),
  /** After so many seconds there is room again, also for a program with a wrong clock. Of the own budget, of an hour and of a window that rolls. */
  seconds: z.int().optional(),
  /** One sentence for the person. */
  message: z.string(),
})
/** One of the five roles of the Runtime, or one that packages name, such as finance-lead. */
export const RoleName = z.string().regex(ROLE, 'is not a role: small letters, digits and "-", at most 64')
/** Why a person does something, for the record. It may have several lines. */
export const reason = (missing: string) => z.string().trim().min(1, missing).max(2000)
/** A right at a business system: its name there, and what it is called for people. */
export const Right = z.object({ right: z.string(), title: z.object({ en: z.string(), de: z.string() }) })
