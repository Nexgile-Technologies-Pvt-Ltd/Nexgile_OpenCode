/**
 * The business case of a feedback theme (SCP-8): why it is worth its money, and the decision about it.
 *
 * PUT    /api/v1/orgs/:orgId/themes/:themeId/case             specs.themeCases.save      feedback.triage
 * DELETE /api/v1/orgs/:orgId/themes/:themeId/case             specs.themeCases.remove    feedback.triage (one without a decision; 204)
 * POST   /api/v1/orgs/:orgId/themes/:themeId/case/decisions   specs.themeCases.decide    feedback.triage (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/themes/:themeId/case/result      specs.themeCases.result    feedback.triage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/theme-cases   specs.themeCases.list      feedback.read
 *
 * A theme's own answer has its case (`ThemeDetail.case`) and its lists the state (`Theme.caseState`).
 *
 * A case is written while it is open (`idea`, `working`, `to_decide`). A decision (`yes`, `no`, `later` with a date)
 * keeps who took it, when and why, and closes the case: only a further decision with a reason of its own changes it, and
 * every decision stays in the history. `later` comes back to `to_decide` on its date by itself.
 *
 * Every number says whether it is given, with where it comes from, or a guess.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const THEME_CASE_OPEN_STATES = ['idea', 'working', 'to_decide'] as const
export type ThemeCaseOpenState = (typeof THEME_CASE_OPEN_STATES)[number]
export const THEME_CASE_OUTCOMES = ['yes', 'no', 'later'] as const
export type ThemeCaseOutcome = (typeof THEME_CASE_OUTCOMES)[number]
export const THEME_CASE_STATES = [...THEME_CASE_OPEN_STATES, ...THEME_CASE_OUTCOMES] as const
export type ThemeCaseState = (typeof THEME_CASE_STATES)[number]
/** A line of the history: a decision; `reopened` by a person, with a reason; `returned` by itself, on the date of `later`. */
export const THEME_CASE_DECISIONS = [...THEME_CASE_OUTCOMES, 'reopened', 'returned'] as const
export type ThemeCaseDecisionKind = (typeof THEME_CASE_DECISIONS)[number]
export const THEME_CASE_COST_SIZES = ['S', 'M', 'L'] as const
export type ThemeCaseCostSize = (typeof THEME_CASE_COST_SIZES)[number]
export const THEME_CASE_RESULTS = ['yes', 'partly', 'no'] as const
export type ThemeCaseResultKind = (typeof THEME_CASE_RESULTS)[number]
export const THEME_CASE_SORTS = ['value', 'cost', 'number'] as const
export type ThemeCaseSort = (typeof THEME_CASE_SORTS)[number]

export const THEME_CASE_LIMITS = {
  /** Problem, value, risks and "if we do nothing", in characters. */
  textChars: 4000,
  /** Who has the problem, and how the value is measured. */
  shortTextChars: 1000,
  reasonChars: 2000,
  unitChars: 40,
  fromChars: 120,
  amount: 1_000_000_000_000,
  /** Decisions of one theme (422 `limit_reached`, `decisions_per_theme_case`), and those its answer lists. */
  decisions: 200,
  /** `later` at most this many days ahead: five years. */
  laterDays: 1830,
  /** Cases of one page of the project's list. */
  list: 1000,
  /** Cases side by side on the Compare page. */
  compare: 6,
  /** Days after the theme shipped until the people are asked, once, whether the promised value came true. */
  resultAfterDays: 30,
} as const

const L = THEME_CASE_LIMITS

const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const text = (max: number) => z.string().trim().max(max).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })
/** An empty text is no text. */
const textOrNull = (max: number) =>
  text(max)
    .nullable()
    .transform((s) => (s ? s : null))

/** `given`: `from` says by whom or where, when known (an item's key, a report); `guess`: nobody has checked it. */
export const THEME_CASE_BASES = ['given', 'guess'] as const
export type ThemeCaseBasis = (typeof THEME_CASE_BASES)[number]

const Amount = z
  .number()
  .min(0)
  .max(L.amount)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4 * Math.max(1, Math.abs(n)), { message: 'must have at most two decimals' })
const basis = { basis: z.enum(THEME_CASE_BASES), from: line(L.fromChars).nullable() } as const

/** How many have the problem. */
export const ThemeCasePeople = z.strictObject({ amount: z.number().int().min(0).max(L.amount), ...basis })
export type ThemeCasePeople = z.infer<typeof ThemeCasePeople>
/** An amount with what it counts (`hours a month`, `EUR a year`). */
export const ThemeCaseAmount = z.strictObject({ amount: Amount, unit: line(L.unitChars), ...basis })
export type ThemeCaseAmount = z.infer<typeof ThemeCaseAmount>
/** The rough cost: a size, or an amount with a unit. */
export const ThemeCaseCost = z.union([z.strictObject({ size: z.enum(THEME_CASE_COST_SIZES) }), ThemeCaseAmount])
export type ThemeCaseCost = z.infer<typeof ThemeCaseCost>

const CASE_TEXTS = {
  problem: textOrNull(L.textChars),
  /** Who has the problem, in words. */
  audience: textOrNull(L.shortTextChars),
  /** What gets better. */
  value: textOrNull(L.textChars),
  /** How that is measured. */
  measure: textOrNull(L.shortTextChars),
  risks: textOrNull(L.textChars),
  /** What happens if we do nothing. */
  doNothing: textOrNull(L.textChars),
} as const
const CASE_NUMBERS = { people: ThemeCasePeople.nullable(), valueAmount: ThemeCaseAmount.nullable(), cost: ThemeCaseCost.nullable() } as const

/** What a case says: every field null in one that was only started. */
export const ThemeCaseFields = z.strictObject({ ...CASE_TEXTS, ...CASE_NUMBERS })
export type ThemeCaseFields = z.infer<typeof ThemeCaseFields>
export const THEME_CASE_TEXT_FIELDS = ['problem', 'audience', 'value', 'measure', 'risks', 'doNothing'] as const satisfies readonly (keyof ThemeCaseFields)[]
export type ThemeCaseTextField = (typeof THEME_CASE_TEXT_FIELDS)[number]
export const EMPTY_THEME_CASE: ThemeCaseFields = Object.freeze({ problem: null, audience: null, value: null, measure: null, risks: null, doNothing: null, people: null, valueAmount: null, cost: null })

/**
 * What an agent drafts (`update_feedback_theme` with `case`, and the proposal in a chat): the fields it gives, the others
 * stay. The tool refuses a number that is neither in the source it names nor marked as a guess
 * (`@nexgile/spec-model/theme-case`). It has no state and no decision: a person decides.
 */
export const ThemeCaseDraft = z
  .strictObject({
    problem: text(L.textChars).min(1),
    audience: text(L.shortTextChars).min(1),
    value: text(L.textChars).min(1),
    measure: text(L.shortTextChars).min(1),
    risks: text(L.textChars).min(1),
    doNothing: text(L.textChars).min(1),
    people: ThemeCasePeople,
    valueAmount: ThemeCaseAmount,
    cost: ThemeCaseCost,
  })
  .partial()
export type ThemeCaseDraft = z.infer<typeof ThemeCaseDraft>

/** A case's value is measurable once it has an amount and says how that is measured; before, it is "not measurable yet". */
export const isValueMeasurable = (c: Pick<ThemeCaseFields, 'valueAmount' | 'measure'>): boolean => c.valueAmount !== null && Boolean(c.measure?.trim())

const Day = z.iso.date()
const PersonName = z.string().max(200).nullable()

export const ThemeCaseDecision = z.strictObject({
  id: Id,
  decision: z.enum(THEME_CASE_DECISIONS),
  /** The date of `later`. */
  laterOn: Day.nullable(),
  /** Null for `returned` only. */
  reason: z.string().max(L.reasonChars * 4).nullable(),
  /** Null for `returned`, and once their account is gone. */
  decidedBy: Id.nullable(),
  decidedByName: PersonName,
  decidedAt: Timestamp,
})
export type ThemeCaseDecision = z.infer<typeof ThemeCaseDecision>

/** What came of a yes, asked once after the theme shipped. */
export const ThemeCaseResult = z.strictObject({ result: z.enum(THEME_CASE_RESULTS), note: z.string().max(L.reasonChars * 4).nullable(), by: Id.nullable(), byName: PersonName, at: Timestamp })
export type ThemeCaseResult = z.infer<typeof ThemeCaseResult>

export const ThemeCase = z.strictObject({
  state: z.enum(THEME_CASE_STATES),
  /** The date of a case in `later`. */
  laterOn: Day.nullable(),
  ...ThemeCaseFields.shape,
  /** `isValueMeasurable`. */
  valueMeasurable: z.boolean(),
  /** The newest decision that counts now (`yes`, `no`, `later`); null while the case is open. */
  decision: ThemeCaseDecision.nullable(),
  /** The theme shipped and nobody said yet whether the value came true (a case with `yes`). */
  resultDue: z.boolean(),
  result: ThemeCaseResult.nullable(),
  updatedAt: Timestamp,
})
export type ThemeCase = z.infer<typeof ThemeCase>

/** A theme's own case, with every decision, newest first. */
export const ThemeCaseDetail = ThemeCase.extend({ decisions: z.array(ThemeCaseDecision).max(L.decisions) })
export type ThemeCaseDetail = z.infer<typeof ThemeCaseDetail>

/** One case of the project's list: with its theme. */
export const ThemeCaseSummary = z.strictObject({
  theme: z.strictObject({ id: Id, key: z.string().max(24), number: z.number().int().min(1), title: z.string().max(4000), status: z.string().max(20), itemCount: z.number().int().min(0) }),
  case: ThemeCase,
})
export type ThemeCaseSummary = z.infer<typeof ThemeCaseSummary>

/**
 * The project's cases. `value`: the largest first; `cost`: the smallest first. Amounts are compared within one unit (the
 * unit of most cases first), sizes (S, M, L) before amounts; cases without one are last. `themes`: only these, by number.
 */
export const ThemeCasesQuery = z.strictObject({
  sort: z.enum(THEME_CASE_SORTS).default('value'),
  state: z.enum(THEME_CASE_STATES).optional(),
  themes: z
    .string()
    .max(400)
    .regex(/^\d{1,9}(,\d{1,9})*$/, { message: 'must be numbers of themes, with commas between them' })
    .optional(),
})
export type ThemeCasesQuery = z.infer<typeof ThemeCasesQuery>
export const ThemeCaseList = z.strictObject({ items: z.array(ThemeCaseSummary).max(L.list) })
export type ThemeCaseList = z.infer<typeof ThemeCaseList>

/** The version the writer saw: the case's `updatedAt`, or null when the theme had none (409 `version_conflict` otherwise). */
const Seen = z.union([Timestamp, z.null()])

/** The whole case as it should be; `state` is one of the open ones. 409 `case_decided` once a decision is taken. */
export const SaveThemeCaseBody = z.strictObject({ state: z.enum(THEME_CASE_OPEN_STATES).default('idea'), ...ThemeCaseFields.shape, updatedAt: Seen })
export type SaveThemeCaseBody = z.input<typeof SaveThemeCaseBody>

/** A decision, or `reopened`: back to `to_decide`. The reason must not be the one of the decision it changes (422 `case_reason_same`). */
export const DecideThemeCaseBody = z
  .strictObject({
    decision: z.enum([...THEME_CASE_OUTCOMES, 'reopened']),
    reason: text(L.reasonChars).min(1),
    laterOn: Day.nullable().optional(),
    updatedAt: Timestamp,
  })
  .refine((b) => (b.decision === 'later') === Boolean(b.laterOn), { message: 'is needed for later, and only for it', path: ['laterOn'] })
export type DecideThemeCaseBody = z.infer<typeof DecideThemeCaseBody>

/** Whether the promised value came true (a case with `yes` of a theme that shipped; 409 `case_not_shipped` otherwise). Said again, it takes the place of the first. */
export const ThemeCaseResultBody = z.strictObject({ result: z.enum(THEME_CASE_RESULTS), note: textOrNull(L.reasonChars).optional() })
export type ThemeCaseResultBody = z.input<typeof ThemeCaseResultBody>

export const ThemeCaseAnswer = z.strictObject({ case: ThemeCaseDetail })
export type ThemeCaseAnswer = z.infer<typeof ThemeCaseAnswer>

const ThemeParams = z.strictObject({ orgId: Id, themeId: Id })

export const SPECS_THEME_CASES_ROUTES = {
  'specs.themeCases.list': defineRoute({
    id: 'specs.themeCases.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/theme-cases',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: ThemeCasesQuery,
    response: ThemeCaseList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeCases.save': defineRoute({
    id: 'specs.themeCases.save',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/themes/:themeId/case',
    params: ThemeParams,
    body: SaveThemeCaseBody,
    response: ThemeCaseAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeCases.remove': defineRoute({
    id: 'specs.themeCases.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/themes/:themeId/case',
    params: ThemeParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeCases.decide': defineRoute({
    id: 'specs.themeCases.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/case/decisions',
    params: ThemeParams,
    body: DecideThemeCaseBody,
    response: ThemeCaseAnswer,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeCases.result': defineRoute({
    id: 'specs.themeCases.result',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/case/result',
    params: ThemeParams,
    body: ThemeCaseResultBody,
    response: ThemeCaseAnswer,
    auth: 'session',
    scope: 'org',
  }),
} as const
