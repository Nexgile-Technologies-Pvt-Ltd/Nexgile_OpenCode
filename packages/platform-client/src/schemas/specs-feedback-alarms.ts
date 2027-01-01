/**
 * Alarms from production as feedback (BTN-4): an address with a secret in it, one for a project, that a monitoring tool posts
 * its alarms to. The same alarm again is the same item with a higher number, not a second one.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-alarms   specs.feedbackAlarms.read     feedback.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-alarms   specs.feedbackAlarms.make     feedback.triage (also a new address in the place of the old one)
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-alarms   specs.feedbackAlarms.update   feedback.triage (on or off)
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-alarms   specs.feedbackAlarms.remove   feedback.triage
 * POST   /api/v1/feedback/alarms/:secret                                specs.feedback.alarm          public (the secret in the address)
 *
 * The public route understands Prometheus Alertmanager, Grafana, Sentry, Datadog and PagerDuty without a setting, and a JSON of
 * our own (`OwnAlarm`). It stores nothing for a wrong secret and one that is switched off (both 404), for a body that is no
 * JSON (400), is over 1 MB (413) or is no alarm (422). See docs/specs/feedback.md#alarms-from-production.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** Who sends: known by the form of the message. `own`: our own JSON. */
export const ALARM_TOOLS = ['alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty', 'own'] as const
export type AlarmTool = (typeof ALARM_TOOLS)[number]
/** As the tools call themselves. Null: monitoring of one's own, which has no name. */
export const ALARM_TOOL_NAMES: Readonly<Record<AlarmTool, string | null>> = { alertmanager: 'Prometheus Alertmanager', grafana: 'Grafana', sentry: 'Sentry', datadog: 'Datadog', pagerduty: 'PagerDuty', own: null }

export const FEEDBACK_ALARM_LIMITS = {
  /** Calls one address takes in a minute (429 beyond, with `Retry-After`: every one of the tools sends again). */
  callsPerMinute: 600,
  /** Different alarms of a project that get an item of their own in an hour; the ones beyond stand together in one item. */
  differentAnHour: 50,
  /** An alarm that comes again within this is the same item, which opens again; later it is a new one that names the old. */
  sameWithinDays: 7,
  bodyBytes: 1024 * 1024,
  /** Alarms the item "Many alarms at once" lists; it says how many more there are. */
  listed: 200,
  /** The last hour in parts of five minutes. */
  parts: 12,
  /** What was merged shortly before an alarm began: at most this many, from the day before it. */
  merges: 5,
  mergedWithinHours: 24,
} as const

/** `nfa_`, then the organisation's id (16 bytes) and 24 random bytes in base64url. A secret: whoever has it can send alarms. */
export const FEEDBACK_ALARM_SECRET = /^nfa_[A-Za-z0-9_-]{54}$/

const AlarmStateSchema = z.enum(['firing', 'resolved'])
export type AlarmState = z.infer<typeof AlarmStateSchema>
/** How often it came in each five minutes of the last hour, the oldest first; the last part ends now. */
const LastHour = z.array(z.number().int().min(0)).length(FEEDBACK_ALARM_LIMITS.parts)
const Words = z.string().max(800)

/** What a list says of an alarm besides what every item has (`times`, `lastAt`). */
export const FeedbackAlarmSummary = z.strictObject({ state: AlarmStateSchema, lastHour: LastHour })
export type FeedbackAlarmSummary = z.infer<typeof FeedbackAlarmSummary>

/** A pull request that was merged shortly before the alarm began, and touches the same service. */
export const AlarmMerge = z.strictObject({
  repository: z.string().max(400),
  number: z.number().int().min(1),
  title: z.string().max(1000),
  url: z.string().max(2048).nullable(),
  mergedAt: Timestamp,
  minutesBefore: z.number().int().min(0),
})
export type AlarmMerge = z.infer<typeof AlarmMerge>

/** One alarm of the item "Many alarms at once". */
export const ListedAlarm = z.strictObject({ title: Words, state: AlarmStateSchema, times: z.number().int().min(1), lastAt: Timestamp })
export type ListedAlarm = z.infer<typeof ListedAlarm>

/** An alarm as its item shows it. */
export const FeedbackAlarm = z.strictObject({
  tool: z.enum(ALARM_TOOLS),
  state: AlarmStateSchema,
  service: Words.nullable(),
  environment: Words.nullable(),
  severity: Words.nullable(),
  /** The newest words, when they are not the ones the item began with. */
  text: z.string().max(16_000).nullable(),
  /** The alarm in the tool that sent it. */
  link: z.string().max(2048).nullable(),
  beganAt: Timestamp,
  resolvedAt: Timestamp.nullable(),
  lastHour: LastHour,
  /** The item of the same alarm that was quiet for more than a week. */
  follows: z.strictObject({ id: Id, key: z.string().max(20) }).nullable(),
  /** The parts of the system's design with the service's name. */
  parts: z.array(z.strictObject({ name: Words })).max(5),
  /** Null until somebody could look: no repository is connected, or it did not answer yet. */
  merges: z.array(AlarmMerge).max(FEEDBACK_ALARM_LIMITS.merges).nullable(),
  /** "Many alarms at once": what came, the newest first, and how many more there were. */
  many: z.strictObject({ alarms: z.array(ListedAlarm).max(FEEDBACK_ALARM_LIMITS.listed), more: z.number().int().min(0) }).nullable(),
})
export type FeedbackAlarm = z.infer<typeof FeedbackAlarm>

// ---- the address ----

export const FeedbackAlarmAddress = z.strictObject({
  enabled: z.boolean(),
  /** The last four characters of the secret, to tell two addresses apart. The whole is shown once, when it is made. */
  ends: z.string().length(4),
  madeAt: Timestamp,
  madeBy: Id.nullable(),
  lastHeardAt: Timestamp.nullable(),
  lastHeardFrom: z.enum(ALARM_TOOLS).nullable(),
})
export type FeedbackAlarmAddress = z.infer<typeof FeedbackAlarmAddress>
export const FeedbackAlarmAddressState = z.strictObject({ address: FeedbackAlarmAddress.nullable() })
export type FeedbackAlarmAddressState = z.infer<typeof FeedbackAlarmAddressState>
/** The only time the address is shown. */
export const FeedbackAlarmAddressMade = z.strictObject({ address: FeedbackAlarmAddress, url: z.string().max(2048) })
export type FeedbackAlarmAddressMade = z.infer<typeof FeedbackAlarmAddressMade>
/** `madeAt` as the person saw it (null for none): when another address was made since, 409 `stale` and nothing changes. */
export const MakeFeedbackAlarmAddressBody = z.strictObject({ madeAt: Timestamp.nullable() })
export type MakeFeedbackAlarmAddressBody = z.infer<typeof MakeFeedbackAlarmAddressBody>
export const UpdateFeedbackAlarmAddressBody = z.strictObject({ enabled: z.boolean() })
export type UpdateFeedbackAlarmAddressBody = z.infer<typeof UpdateFeedbackAlarmAddressBody>

// ---- our own form ----

/**
 * The JSON of a tool that is none of the five: one of these, a list of them, or `{ "alarms": [...] }`. It needs a `name`, a
 * `title` or a `text`. Documentation and a type for programs: the server takes what it understands and passes over the rest.
 */
export interface OwnAlarm {
  /** What stays the same when it comes again: `PaymentTimeouts`. */
  name?: string
  /** One line for people, with today's numbers: `38 timeouts in 10 minutes`. */
  title?: string
  text?: string
  state?: 'firing' | 'resolved'
  service?: string
  environment?: string
  severity?: string
  kind?: string
  /** An https address where a person can see it. */
  link?: string
  /** RFC 3339, or seconds or milliseconds since 1970. */
  began?: string | number
  ended?: string | number
  labels?: Record<string, string | number | boolean>
  /** Your own mark of "the same alarm", instead of name, service, environment and kind. */
  same?: string
  /** Your id of this message: the same one again within a day is not counted twice. */
  id?: string
}

/** `alarms`: how many were in the message. */
export const AlarmsReceived = z.strictObject({ received: z.literal(true), alarms: z.number().int().min(0) })
export type AlarmsReceived = z.infer<typeof AlarmsReceived>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
/** Checked against its pattern by the handler (404 for anything else), so a wrong one says nothing. */
const SecretParams = z.strictObject({ secret: z.string().min(1).max(256) })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-alarms'

export const SPECS_FEEDBACK_ALARM_ROUTES = {
  'specs.feedbackAlarms.read': defineRoute({ id: 'specs.feedbackAlarms.read', method: 'GET', path: PATH, params: ProjectParams, response: FeedbackAlarmAddressState, auth: 'session', scope: 'org' }),
  'specs.feedbackAlarms.make': defineRoute({
    id: 'specs.feedbackAlarms.make',
    method: 'POST',
    path: PATH,
    params: ProjectParams,
    body: MakeFeedbackAlarmAddressBody,
    response: FeedbackAlarmAddressMade,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: { refuse: 'the answer holds the secret address, which is shown once' },
  }),
  'specs.feedbackAlarms.update': defineRoute({
    id: 'specs.feedbackAlarms.update',
    method: 'PATCH',
    path: PATH,
    params: ProjectParams,
    body: UpdateFeedbackAlarmAddressBody,
    response: FeedbackAlarmAddressState,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackAlarms.remove': defineRoute({
    id: 'specs.feedbackAlarms.remove',
    method: 'DELETE',
    path: PATH,
    params: ProjectParams,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.alarm': defineRoute({
    id: 'specs.feedback.alarm',
    method: 'POST',
    path: '/api/v1/feedback/alarms/:secret',
    params: SecretParams,
    response: AlarmsReceived,
    auth: 'public',
    scope: 'none',
    maxBodyBytes: FEEDBACK_ALARM_LIMITS.bodyBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
  }),
} as const
