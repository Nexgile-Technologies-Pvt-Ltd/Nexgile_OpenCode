/**
 * CTL-12: what a person used in money and in time, by day, model, workspace, chat and thread (docs/cloud/budgets.md), behind `cloud.person_budgets`. The numbers
 * are those that the budgets count (`budgets.mine`), so their sum is the sum of the administrator's page for that person.
 *
 * GET /api/v1/orgs/:orgId/budgets/mine/use      budgets.use     org.read     token scope usage:read
 * GET /api/v1/orgs/:orgId/budgets/mine/places   budgets.places  org.read     token scope usage:read
 * GET /api/v1/orgs/:orgId/budgets/mine/chat     budgets.chat    org.read     token scope usage:read
 * GET /api/v1/orgs/:orgId/budgets/each          budgets.each    usage.read   token scope usage:read
 *
 * The first three answer whoever asks about themself, and nobody about somebody else: there is no field for another person. A token of the organisation
 * belongs to nobody, and is refused.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BudgetPeriod, BudgetPerson, SPEND_WORKS, SpendWork } from './budgets.ts'
import { Id, NAME_CURSOR_CHARS, Page, Timestamp } from './common.ts'

export const OWN_USE_LIMITS = {
  /** Models and workspaces that an answer names; what the others used is in one line after them. */
  named: 50,
  /** Chats and threads, and people, of a page. */
  page: 50,
} as const

/** How long the platform keeps each single use. */
export const OWN_USE_DAYS_KEPT = 400

/** From here on the sign at the box where one writes is there for everybody, also for whoever wants it only near the end. */
export const USE_SIGN_LATE_PERCENT = 95

const Usd = z.number().min(0)
const Day = z.iso.date()
/** Whole seconds in which agents worked. */
const Seconds = z.number().int().min(0)
/** What the kinds of work on one line cost, and how long agents worked. */
const Sum = { usedUsd: Usd, seconds: Seconds }

/** The day, the week or the month that `at` is in (today, when left out), in the time zone of the organisation. */
const Span = { period: BudgetPeriod.default('month'), at: Day.optional() }

export const OwnUse = z.strictObject({
  period: BudgetPeriod,
  /** The first day and the last one, both included. */
  from: Day,
  to: Day,
  startedAt: Timestamp,
  endsAt: Timestamp,
  /** IANA name of the time zone in which days begin. */
  timeZone: z.string().max(100),
  /** When these numbers were true. */
  asOf: Timestamp,
  ...Sum,
  /** Part of `usedUsd`: what workspaces say was used by work that goes on, which is on no other line until its report comes. */
  onTheWayUsd: Usd,
  /** The days with use, the first one first. */
  days: z.array(z.strictObject({ day: Day, ...Sum })).max(31),
  /** The kinds of work with use, the most expensive first. */
  works: z.array(z.strictObject({ work: SpendWork, ...Sum })).max(SPEND_WORKS.length),
  /** The most expensive first. `model` null: what a workspace used and never reported; `isRest`: all that have no line of their own. */
  models: z.array(z.strictObject({ model: z.string().max(200).nullable(), isRest: z.boolean(), hasPrice: z.boolean(), ...Sum })).max(OWN_USE_LIMITS.named + 2),
  /** `id` null: what was asked without a workspace, or with `isRest` all that have no line of their own. `name` null: it is gone, and nobody knows its name any more. */
  workspaces: z.array(z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable(), isGone: z.boolean(), isRest: z.boolean(), ...Sum })).max(OWN_USE_LIMITS.named + 2),
})
export type OwnUse = z.infer<typeof OwnUse>

export const OWN_USE_PLACES = ['chat', 'thread', 'work'] as const

/** One chat, one thread, or all the work of one kind that has no chat of its own (questions without a workspace, dictation, the agents of Specs). */
export const OwnUsePlace = z.strictObject({
  key: z.string().max(500),
  kind: z.enum(OWN_USE_PLACES),
  work: SpendWork,
  /** Null: it has no name yet, or nobody knows it any more. */
  title: z.string().max(200).nullable(),
  /** The workstream whose coordinator this is; its own chat is seen by nobody and has no name. */
  coordinatorOf: z.string().max(200).nullable(),
  /** `name` is null for one that is gone for good, and for one of somebody else, where the person wrote in a chat that was shared with them. */
  workspace: z.strictObject({ id: Id, name: z.string().max(200).nullable(), isGone: z.boolean() }).nullable(),
  /** Where it opens, while the person may open its workspace. */
  opens: z.strictObject({ sessionId: z.string().max(200).nullable(), threadId: z.string().max(200).nullable(), runnerProjectId: z.string().max(200).nullable() }).nullable(),
  lastAt: Timestamp,
  /** False: a model without a known price worked here, which counts as nothing. */
  hasPrice: z.boolean(),
  ...Sum,
})
export type OwnUsePlace = z.infer<typeof OwnUsePlace>
export const OwnUsePlaces = Page(OwnUsePlace)
export type OwnUsePlaces = z.infer<typeof OwnUsePlaces>

/** What a chat, a thread or the project of a workspace used of the budget of whoever asks: all of it, or a part, where somebody else wrote in it too. */
export const OwnUseOfChat = z.strictObject({
  ...Sum,
  /** Of that, in the periods that go on now. */
  todayUsd: Usd,
  monthUsd: Usd,
  works: z.array(SpendWork).max(SPEND_WORKS.length),
  /** False: no workspace has reported anything of it, by anybody, so that nothing is known here is not that it cost nothing. */
  isKnown: z.boolean(),
})
export type OwnUseOfChat = z.infer<typeof OwnUseOfChat>

/**
 * What each person used, for whoever sees the use of the organisation: one sum, and never what they worked on or for how long. `shown: false`: the organisation
 * shows nobody what single people do (SEE-5, docs/agents/members.md), so nobody is listed.
 */
export const UseOfEach = Page(z.strictObject({ user: BudgetPerson, usedUsd: Usd })).extend({ shown: z.boolean() })
export type UseOfEach = z.infer<typeof UseOfEach>

const Org = z.strictObject({ orgId: Id })
const PlaceId = z.string().min(1).max(200).optional()
const Cursor = z.string().min(1).max(NAME_CURSOR_CHARS).optional()
const read = { method: 'GET', params: Org, auth: 'session_or_token', scope: 'org', scopes: ['usage:read'] } as const

export const OWN_USE_ROUTES = {
  'budgets.use': defineRoute({ ...read, id: 'budgets.use', path: '/api/v1/orgs/:orgId/budgets/mine/use', query: z.strictObject(Span), response: OwnUse }),
  'budgets.places': defineRoute({ ...read, id: 'budgets.places', path: '/api/v1/orgs/:orgId/budgets/mine/places', query: z.strictObject({ ...Span, q: z.string().max(200).optional(), cursor: Cursor }), response: OwnUsePlaces }),
  'budgets.chat': defineRoute({
    ...read,
    id: 'budgets.chat',
    path: '/api/v1/orgs/:orgId/budgets/mine/chat',
    query: z
      .strictObject({ workspaceId: Id, sessionId: PlaceId, threadId: PlaceId, runnerProjectId: PlaceId })
      // a thread with the chat that it has now: a workspace of an older version names the chat alone
      .refine((q) => (q.runnerProjectId === undefined ? q.sessionId !== undefined || q.threadId !== undefined : q.sessionId === undefined && q.threadId === undefined), { message: 'names a chat, a thread or a project, and one of them', path: ['sessionId'] }),
    response: OwnUseOfChat,
  }),
  'budgets.each': defineRoute({ ...read, id: 'budgets.each', path: '/api/v1/orgs/:orgId/budgets/each', query: z.strictObject({ ...Span, q: z.string().max(200).optional(), cursor: Cursor }), response: UseOfEach }),
} as const
