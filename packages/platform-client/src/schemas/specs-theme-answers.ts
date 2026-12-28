/**
 * What should happen with a feedback theme (FDB-2): one of four answers, given by a person, and what is behind the theme.
 *
 * POST /api/v1/orgs/:orgId/themes/:themeId/answers   specs.themeAnswers.give    feedback.triage (201; Idempotency-Key)
 * GET  /api/v1/orgs/:orgId/themes/:themeId/answers   specs.themeAnswers.list    feedback.read   (every answer so far)
 * GET  /api/v1/orgs/:orgId/themes/:themeId/reports   specs.themeAnswers.reports feedback.read   (what people said, with where it came from)
 *
 * A theme's own answer has the one that counts and what may be answered (`ThemeDetail.next`), its lists the word
 * (`Theme.answered`).
 *
 * - `raise`: the open work item that covers it becomes urgent, and the person who has it is told why (a comment, and a
 *   notification). Needs `specs.workItem.write` too.
 * - `fix`: the open work item that covers it, or a new one, is to be built now. Starting Cowork is a step of its own that
 *   shows what it costs (`specs.cloudRuns.create`); a person who may not start it asks somebody who may (`asked`).
 * - `write`: a spec is made from the theme. Needs `specs.spec.create` too.
 * - `not_now`: with a reason, and a day on which the question is open again (a month from now when none is said).
 *
 * An answer is one record: who, when and why. The next one ends it, and so does the day of a `not_now`. `seen` is the
 * answer the page showed when the person decided: when somebody decided meanwhile the request is refused (409
 * `version_conflict`), so nobody undoes a decision they did not see.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { THEME_VERDICT_ANSWERS } from './specs-theme-verdicts.ts'

export const THEME_ANSWER_LIMITS = {
  reasonChars: 1000,
  /** `not_now` at most this many days ahead: a year. */
  lookAgainDays: 366,
  /** How many weeks a theme's bars show, the running one included. */
  weeks: 8,
  /** Answers a theme's history lists, and how many a theme may have (422 `limit_reached`, `answers_per_theme`). */
  history: 200,
  /** Reports of one page, and the characters of one that nobody quoted (then `cut`). */
  reports: 50,
  reportsDefault: 20,
  reportChars: 400,
  /** Quotes of one report. */
  quotesPerReport: 10,
} as const

const L = THEME_ANSWER_LIMITS

const Day = z.iso.date()
const Count = z.number().int().min(0)
/** An empty text, and one of characters that nobody sees, is no reason. */
const Reason = z
  .string()
  .trim()
  .max(L.reasonChars)
  .regex(/^(?:[^\p{Cc}]|[\t\n\r])*$/u, { message: 'must not contain control characters other than line breaks and tabs' })
  .transform((s) => (/[^\p{Z}\p{C}\u115f\u1160\u2800\u3164\uffa0]/u.test(s) ? s : ''))

/** A person of the organisation by name (null: they have none). */
export const ThemeAnswerPerson = z.strictObject({ userId: Id, name: z.string().max(200).nullable() })
export type ThemeAnswerPerson = z.infer<typeof ThemeAnswerPerson>

export const ThemeAnswerWorkItem = z.strictObject({ id: Id, key: z.string().max(24), title: z.string().max(2000), status: z.string().max(40), priority: z.string().max(20) })
export type ThemeAnswerWorkItem = z.infer<typeof ThemeAnswerWorkItem>

/** A decision about a theme. */
export const ThemeAnswerGiven = z.strictObject({
  id: Id,
  answer: z.enum(THEME_VERDICT_ANSWERS),
  reason: z.string().max(L.reasonChars * 4).nullable(),
  /** `not_now` only: the UTC day on which the question is open again. */
  lookAgainOn: Day.nullable(),
  /** `raise` and `fix`: the work item, as it is now (null once it was deleted). */
  workItem: ThemeAnswerWorkItem.nullable(),
  /** `write`: the spec made from the theme (null once it was deleted). */
  spec: z.strictObject({ id: Id, slug: z.string().max(64), title: z.string().max(1000) }).nullable(),
  /** `fix` only: the person may not start Cowork, and somebody who may was asked. */
  asked: z.boolean(),
  /** What the agent would have done then; null when it had said nothing. */
  suggested: z.enum(THEME_VERDICT_ANSWERS).nullable(),
  /** Null once the person's account was deleted. */
  decidedBy: ThemeAnswerPerson.nullable(),
  decidedAt: Timestamp,
  /** When another answer took its place, or its day came (`returned`); null for the one that counts. */
  endedAt: Timestamp.nullable(),
  returned: z.boolean(),
})
export type ThemeAnswerGiven = z.infer<typeof ThemeAnswerGiven>

/** The answer that counts, in a list. */
export const ThemeAnswered = z.strictObject({ answer: z.enum(THEME_VERDICT_ANSWERS), lookAgainOn: Day.nullable(), decidedAt: Timestamp })
export type ThemeAnswered = z.infer<typeof ThemeAnswered>

/**
 * What asks for the theme already: the open work item that covers it, else the last one that was finished, else a
 * requirement (`null`: nothing does). Linked to the theme or one of its reports, or named by what the agent said.
 */
export const ThemeCover = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('work_item'), key: z.string().max(24), status: z.string().max(40) }),
  z.strictObject({ kind: z.literal('requirement') }),
])
export type ThemeCover = z.infer<typeof ThemeCover>

/**
 * How many people are behind a theme, and since when. A report is an item of the theme, or one quoted in it, that was not
 * declined. A person is a member, whoever the customer's application says it is, an email address or a name; a report that
 * says nothing of the kind, and one of a program, counts for itself. A week is seven days: the last one ends now.
 */
export const ThemeWeek = z.strictObject({ from: Timestamp, to: Timestamp, people: Count, reports: Count })
export type ThemeWeek = z.infer<typeof ThemeWeek>
export const ThemeOften = z.strictObject({ people: Count, reports: Count, weeks: z.array(ThemeWeek).length(L.weeks) })
export type ThemeOften = z.infer<typeof ThemeOften>

/** `may`: the person starts Cowork themselves; `ask`: they may not, and somebody who may is asked; `off`: nobody can, and only the work item is made. */
export const THEME_FIX_WAYS = ['may', 'ask', 'off'] as const
export type ThemeFixWay = (typeof THEME_FIX_WAYS)[number]

export const ThemeNext = z.strictObject({
  /** The answer that counts; null while the question is open. */
  current: ThemeAnswerGiven.nullable(),
  /** The open work item that covers the theme, with who has it: what `raise` and `fix` are about. */
  workItem: ThemeAnswerWorkItem.extend({ assignee: ThemeAnswerPerson.nullable() }).nullable(),
  fix: z.enum(THEME_FIX_WAYS),
  often: ThemeOften,
})
export type ThemeNext = z.infer<typeof ThemeNext>

const seen = { seen: Id.nullable() } as const
const optionalReason = { reason: Reason.nullish().transform((s) => s || null) } as const
export const GiveThemeAnswerBody = z.discriminatedUnion('answer', [
  z.strictObject({ answer: z.literal('raise'), workItemId: Id, ...optionalReason, ...seen }),
  z.strictObject({ answer: z.literal('fix'), ...optionalReason, ...seen }),
  z.strictObject({ answer: z.literal('write'), ...optionalReason, ...seen }),
  /** `lookAgainOn`: after today, at most a year ahead; a month from now without one. */
  z.strictObject({ answer: z.literal('not_now'), reason: Reason.refine((s) => s !== '', { message: 'is needed for not_now' }), lookAgainOn: Day.optional(), ...seen }),
])
export type GiveThemeAnswerBody = z.infer<typeof GiveThemeAnswerBody>
export type GiveThemeAnswerInput = z.input<typeof GiveThemeAnswerBody>

/** `made`: `fix` made a new work item (false: there was one). */
export const GivenThemeAnswer = z.strictObject({ given: ThemeAnswerGiven, made: z.boolean() })
export type GivenThemeAnswer = z.infer<typeof GivenThemeAnswer>
export const ThemeAnswerHistory = z.strictObject({ items: z.array(ThemeAnswerGiven).max(L.history) })
export type ThemeAnswerHistory = z.infer<typeof ThemeAnswerHistory>

/**
 * What somebody said: the words quoted in the theme, or how their message begins. Who they are is never in it: a page that
 * may show that reads the item. `sender` is the place it was sent from (BTN-1), the rest what the application said of it.
 */
export const ThemeReport = z.strictObject({
  id: Id,
  key: z.string().max(24),
  title: z.string().max(1000),
  source: z.string().max(40),
  kind: z.string().max(40).nullable(),
  status: z.string().max(40),
  /** The quotes, in the order they stand in the message; else its first words. */
  words: z.array(z.string().max(8000)).max(L.quotesPerReport),
  /** The quotes that `words` are, in the same order; empty when nobody quoted it. */
  quoteIds: z.array(Id).max(L.quotesPerReport),
  quoted: z.boolean(),
  /** The message says more than `words`. */
  cut: z.boolean(),
  from: z.strictObject({ sender: z.string().max(400).nullable(), page: z.string().max(4096).nullable(), device: z.string().max(4096).nullable(), version: z.string().max(400).nullable() }),
  times: z.number().int().min(1),
  /** The last time it came; the first one when it came once. */
  lastAt: Timestamp,
  /** False: it stands in another theme, or in none, and is quoted in this one. */
  inTheme: z.boolean(),
  /** FDB-3: the version that has what this theme is about, when the sender's is an older one: an update solves it. */
  fixedIn: z.string().max(400).nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type ThemeReport = z.infer<typeof ThemeReport>
/** Those with quotes first, then the newest first. */
export const ThemeReports = z.strictObject({ items: z.array(ThemeReport).max(L.reports), total: Count, nextCursor: z.string().max(200).nullable() })
export type ThemeReports = z.infer<typeof ThemeReports>
export const ThemeReportsQuery = z.strictObject({ limit: z.coerce.number().int().min(1).max(L.reports).default(L.reportsDefault), cursor: z.string().max(200).optional() })
export type ThemeReportsQuery = z.infer<typeof ThemeReportsQuery>

const ThemeParams = z.strictObject({ orgId: Id, themeId: Id })

export const SPECS_THEME_ANSWER_ROUTES = {
  'specs.themeAnswers.give': defineRoute({
    id: 'specs.themeAnswers.give',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/answers',
    params: ThemeParams,
    body: GiveThemeAnswerBody,
    response: GivenThemeAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themeAnswers.list': defineRoute({
    id: 'specs.themeAnswers.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/themes/:themeId/answers',
    params: ThemeParams,
    response: ThemeAnswerHistory,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeAnswers.reports': defineRoute({
    id: 'specs.themeAnswers.reports',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/themes/:themeId/reports',
    params: ThemeParams,
    query: ThemeReportsQuery,
    response: ThemeReports,
    auth: 'session',
    scope: 'org',
  }),
} as const
