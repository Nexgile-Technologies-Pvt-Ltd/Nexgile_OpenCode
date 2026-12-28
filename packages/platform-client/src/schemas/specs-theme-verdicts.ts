/**
 * What a feedback theme is, as the agent sees it (FDB-1): do we know this already?
 *
 * POST /api/v1/orgs/:orgId/themes/:themeId/verdict    specs.themeVerdicts.ask    feedback.triage (looks into it now)
 * GET  /api/v1/orgs/:orgId/themes/:themeId/verdicts   specs.themeVerdicts.list   feedback.read   (what it said before)
 *
 * A theme's own answer has the one that counts (`ThemeDetail.verdict`), and its lists the word (`Theme.verdict`).
 *
 * - `known_gap`: a requirement or a work item asks for it. With `against`, a requirement says the opposite: it is known,
 *   and it was decided against.
 * - `new_wish`: nothing asks for it.
 * - `bug`: a requirement says otherwise.
 * - `back_again`: it was finished and live, and is reported again. Only the server says this, from the dates of the
 *   release or the merge and of the reports: a model is never asked, and its answer never holds it.
 * - `not_clear`: with the one question that would settle it.
 *
 * A verdict is advice. It changes no requirement, no work item and no theme; people decide.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const THEME_VERDICTS = ['known_gap', 'new_wish', 'bug', 'back_again', 'not_clear'] as const
export type ThemeVerdictKind = (typeof THEME_VERDICTS)[number]
/** What the agent would do: raise the item that covers it, fix it now, write a requirement, or not now. */
export const THEME_VERDICT_ANSWERS = ['raise', 'fix', 'write', 'not_now'] as const
export type ThemeVerdictAnswerKind = (typeof THEME_VERDICT_ANSWERS)[number]
/** `rule`: seen by the server in dates and links; `agent`: the model's answer. */
export const THEME_VERDICT_SOURCES = ['agent', 'rule'] as const
/** Why there is no newer verdict: the last look ended without one. */
export const THEME_VERDICT_PROBLEMS = ['no_ai_connection', 'cost_limit', 'no_answer', 'failed'] as const
export type ThemeVerdictProblem = (typeof THEME_VERDICT_PROBLEMS)[number]

export const THEME_VERDICT_LIMITS = {
  /** One or two sentences. */
  sentenceChars: 600,
  questionChars: 300,
  versionChars: 100,
  /** Requirements, work items and releases one verdict names. */
  restsOn: 10,
  /** Feedback items the agent is given for one theme: the newest ones. */
  items: 20,
  /** Verdicts a theme's history lists. */
  history: 50,
} as const

const L = THEME_VERDICT_LIMITS

/**
 * What a verdict rests on, as the reader may see it now (something deleted since, or closed to them, is left out).
 * `label`: `Saved basket 001`, `SHOP-2` or `4.12`; `text`: the sentence of the requirement, the title of the item.
 */
export const ThemeVerdictRef = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('requirement'),
    documentId: Id,
    documentKind: z.string().max(40),
    /** The spec's slug, or null for a document of the project (then `name`). */
    specSlug: z.string().max(64).nullable(),
    name: z.string().max(100).nullable(),
    /** The ID in the document (`1.2`, `REQ-CHK-003`); null for the document as a whole. */
    anchor: z.string().max(200).nullable(),
    label: z.string().max(500),
    text: z.string().max(1200),
    approved: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('work_item'), id: Id, label: z.string().max(24), text: z.string().max(2000), status: z.string().max(40), priority: z.string().max(20), type: z.string().max(40) }),
  z.strictObject({ kind: z.literal('release'), id: Id, label: z.string().max(400), date: Timestamp }),
])
export type ThemeVerdictRef = z.infer<typeof ThemeVerdictRef>

/** What was read for it, as numbers. */
export const ThemeVerdictRead = z.strictObject({
  /** The theme's reports then, and how many of them the agent was given. */
  items: z.number().int().min(0),
  itemsGiven: z.number().int().min(0),
  requirements: z.number().int().min(0),
  workItems: z.number().int().min(0),
})
export type ThemeVerdictRead = z.infer<typeof ThemeVerdictRead>

export const ThemeVerdict = z.strictObject({
  id: Id,
  verdict: z.enum(THEME_VERDICTS),
  /** A requirement says the opposite: known, decided against. */
  against: z.boolean(),
  sentence: z.string().max(L.sentenceChars * 4),
  /** `not_clear` only: what somebody would have to say. */
  question: z.string().max(L.questionChars * 4).nullable(),
  answer: z.enum(THEME_VERDICT_ANSWERS),
  /** `back_again` only: days after it went live, and the version it came back on (null when no report says one). */
  back: z.strictObject({ days: z.number().int().min(0), version: z.string().max(L.versionChars * 4).nullable() }).nullable(),
  restsOn: z.array(ThemeVerdictRef).max(L.restsOn),
  read: ThemeVerdictRead,
  source: z.enum(THEME_VERDICT_SOURCES),
  madeAt: Timestamp,
  /** When the same answer was last found again. */
  checkedAt: Timestamp,
})
export type ThemeVerdict = z.infer<typeof ThemeVerdict>

/** The theme's newest verdict, whether the agent is looking into it now, and why its last look ended without one. */
export const ThemeVerdictState = z.strictObject({
  verdict: ThemeVerdict.nullable(),
  pending: z.boolean(),
  problem: z.enum(THEME_VERDICT_PROBLEMS).nullable(),
})
export type ThemeVerdictState = z.infer<typeof ThemeVerdictState>

export const ThemeVerdictHistory = z.strictObject({ items: z.array(ThemeVerdict).max(L.history) })
export type ThemeVerdictHistory = z.infer<typeof ThemeVerdictHistory>

const ThemeParams = z.strictObject({ orgId: Id, themeId: Id })

export const SPECS_THEME_VERDICT_ROUTES = {
  /** Looks into the theme now. While the agent does already, nothing is started twice: the answer says `pending`. */
  'specs.themeVerdicts.ask': defineRoute({
    id: 'specs.themeVerdicts.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/verdict',
    params: ThemeParams,
    response: ThemeVerdictState,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themeVerdicts.list': defineRoute({
    id: 'specs.themeVerdicts.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/themes/:themeId/verdicts',
    params: ThemeParams,
    response: ThemeVerdictHistory,
    auth: 'session',
    scope: 'org',
  }),
} as const
