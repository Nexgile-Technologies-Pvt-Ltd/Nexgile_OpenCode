/**
 * Messages on a phone or a computer while the web app is closed (EVR-1, docs/cloud/on-the-phone.md).
 *
 * GET    /api/v1/me/push                                   me.push.get              the key to subscribe with, the person's devices, when it is quiet, what a message shows
 * PUT    /api/v1/me/push/settings                          me.push.settings.set
 * POST   /api/v1/me/push/devices                           me.push.devices.add      this browser, for as long as this session lasts; the same one again changes it
 * DELETE /api/v1/me/push/devices/:deviceId                 me.push.devices.end
 * POST   /api/v1/me/push/devices/:deviceId/try             me.push.devices.try      one message now
 * POST   /api/v1/push/arrived                              push.arrived             the device itself, with the token of the message: it says that it arrived
 * GET    /api/v1/orgs/:orgId/settings/push                 orgs.push.get            the most that a message of this organisation shows
 * PUT    /api/v1/orgs/:orgId/settings/push                 orgs.push.set
 * POST   /api/v1/orgs/:orgId/push-messages/:messageId/answer  orgs.pushMessages.answer  one of the two answers under a question
 *
 * The switch `cloud.push` counts for a person as soon as it is on for one of their organisations; the messages of the others are not sent.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { isTimeZone, TIME_ZONE_MAX } from './workspaces.ts'

/** What is told: something waits for the person, work is over, a budget is nearly used, somebody shared something or named them. */
export const PUSH_KINDS = ['waits', 'finished', 'budget', 'named'] as const
export type PushKind = (typeof PUSH_KINDS)[number]

/** `waits`: only that something waits. `line`: also the first line of the question, and the name of the thread. */
export const PUSH_SHOWS = ['waits', 'line'] as const
export const PushShows = z.enum(PUSH_SHOWS)
export type PushShows = z.infer<typeof PushShows>

export const PUSH_DEVICE_KINDS = ['phone', 'tablet', 'computer'] as const
export const PUSH_SYSTEMS = ['android', 'ios', 'windows', 'macos', 'linux', 'chromeos', 'other'] as const
/** `app`: installed, on a system where the browser does not say its name. */
export const PUSH_BROWSERS = ['chrome', 'edge', 'firefox', 'safari', 'samsung', 'opera', 'app', 'other'] as const

export const PUSH_LIMITS = {
  /** Devices of one person; the one that was seen longest ago gives its place to a new one. */
  devices: 20,
  endpointChars: 2048,
} as const

/** Why a device gets nothing any more: its browser gave the address up, it never answered, the session ended by time, or the key was changed. */
export const PUSH_ENDED = ['gone', 'unanswered', 'signed_out', 'key'] as const

export const PushDevice = z.strictObject({
  id: Id,
  kind: z.enum(PUSH_DEVICE_KINDS),
  system: z.enum(PUSH_SYSTEMS),
  browser: z.enum(PUSH_BROWSERS),
  /** This session's own: the browser that asks. */
  isThis: z.boolean(),
  allowedAt: Timestamp,
  lastSentAt: Timestamp.nullable(),
  /** The last one of which the device said that it arrived. */
  lastArrivedAt: Timestamp.nullable(),
  /** Its browser paused the notifications for some hours (the bell's menu): it gets none until then, and none afterwards for that time. */
  pausedUntil: Timestamp.nullable(),
  /** Null while it gets messages. */
  ended: z.strictObject({ why: z.enum(PUSH_ENDED), at: Timestamp }).nullable(),
})
export type PushDevice = z.infer<typeof PushDevice>

/** A person's time zone by its name (`Europe/Berlin`). */
const TimeZoneName = z.string().min(1).max(TIME_ZONE_MAX).refine(isTimeZone, { message: 'must be an IANA time zone name such as Europe/Berlin or UTC' })

/** Minutes after midnight, 0 to 1439. */
const MinuteOfDay = z.number().int().min(0).max(1439)

export const PushSettings = z.strictObject({
  quiet: z.boolean(),
  quietFrom: MinuteOfDay,
  quietTo: MinuteOfDay,
  /** Quiet the whole of Saturday and Sunday too. */
  quietWeekend: z.boolean(),
  timeZone: TimeZoneName,
  shows: PushShows,
}).refine((s) => !s.quiet || s.quietFrom !== s.quietTo, { path: ['quietTo'], message: 'must differ from quietFrom' })
export type PushSettings = z.infer<typeof PushSettings>

export const PushState = z.strictObject({
  /** False: the switch is off for all organisations of the person. Nothing else is told then. */
  isOn: z.boolean(),
  /** The key that a browser subscribes with (`applicationServerKey`): the uncompressed point, base64url. */
  publicKey: z.string().max(100).nullable(),
  devices: z.array(PushDevice).max(100),
  settings: PushSettings.nullable(),
  /** The person's organisations with the switch on, and the most that a message of each may show. */
  orgs: z.array(z.strictObject({ orgId: Id, shows: PushShows })).max(1000),
})
export type PushState = z.infer<typeof PushState>

export const PushDeviceInput = z.strictObject({
  /** The key that the browser subscribed with: one that is not the current one is refused, and the browser subscribes again. */
  publicKey: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
  subscription: z.strictObject({
    endpoint: z.string().min(1).max(PUSH_LIMITS.endpointChars),
    keys: z.strictObject({ p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }),
  }),
  kind: z.enum(PUSH_DEVICE_KINDS),
  system: z.enum(PUSH_SYSTEMS),
  browser: z.enum(PUSH_BROWSERS),
  /** Where the person is, for the quiet hours; it counts until they chose something under them. */
  timeZone: TimeZoneName,
  /** The notifications are paused in this browser; at most a day. Absent or null: they are not. */
  pausedUntil: Timestamp.nullish(),
  /** The start of the SHA-256 of the address that this browser had before a sign-out, which it keeps: the device that it was then goes. */
  before: z.string().regex(/^[0-9a-f]{16}$/).optional(),
})
export type PushDeviceInput = z.infer<typeof PushDeviceInput>

export const PushOrgSettings = z.strictObject({
  /** `line`: people choose. `waits`: nobody's message says more than that something waits. */
  shows: PushShows,
})
export type PushOrgSettings = z.infer<typeof PushOrgSettings>

/**
 * What became of a tap on an answer: `sending`: it goes to the thread. `before`: it was answered already, here or on another
 * device. `too_late`: the thread does not wait for this answer any more.
 */
export const PushAnswerResult = z.strictObject({ state: z.enum(['sending', 'before', 'too_late']) })
export type PushAnswerResult = z.infer<typeof PushAnswerResult>

// ─── What the browser gets (encrypted; read by apps/web/src/push/service-worker.ts) ────────────────────────────────────

const Shown = z.strictObject({
  v: z.literal(1),
  do: z.literal('show'),
  /** Two messages with the same tag are one on the device: the newer stands in the place of the older. */
  tag: z.string().max(32),
  title: z.string().max(200),
  body: z.string().max(400),
  /** The page that a tap opens: a path of the app. */
  path: z.string().max(1000).regex(/^\/(?!\/)/),
  /** Rings again although one with this tag stands there. */
  again: z.boolean(),
  /** What it is about in the inbox: once all of it is read there, an open page of the app takes the message away. */
  notes: z.array(Id).max(20),
  /** Tags of messages from before, about something that is over: they are taken away with this one. */
  over: z.array(z.string().max(32)).max(20),
  /** For a question that takes one of two short answers: the answers, where they go, and what is said of each when it is on its way. */
  answers: z.strictObject({ to: z.string().max(200).regex(/^\/api\/v1\/orgs\//), texts: z.array(z.string().max(60)).length(2), said: z.array(z.string().max(200)).length(2), before: z.string().max(200), late: z.string().max(200), failed: z.string().max(200) }).optional(),
  /** Whose it is: a browser in which somebody else signed in meanwhile answers nothing with it. */
  user: Id,
  /** When it was made (ms). */
  at: z.number().int(),
  /** The token of `push.arrived`. */
  arrived: z.string().max(300),
})
const Closed = z.strictObject({
  v: z.literal(1),
  do: z.literal('close'),
  tag: z.string().max(32),
  /** One that was made later stays. */
  at: z.number().int(),
})
export const PushPayload = z.discriminatedUnion('do', [Shown, Closed])
export type PushPayload = z.infer<typeof PushPayload>
export type PushShownPayload = z.infer<typeof Shown>

const DeviceParams = z.strictObject({ deviceId: Id })
const OrgParams = z.strictObject({ orgId: Id })

export const PUSH_ROUTES = {
  'me.push.get': defineRoute({ id: 'me.push.get', method: 'GET', path: '/api/v1/me/push', response: PushState, auth: 'session', scope: 'user' }),
  'me.push.settings.set': defineRoute({ id: 'me.push.settings.set', method: 'PUT', path: '/api/v1/me/push/settings', body: PushSettings, response: PushSettings, auth: 'session', scope: 'user' }),
  'me.push.devices.add': defineRoute({
    id: 'me.push.devices.add',
    method: 'POST',
    path: '/api/v1/me/push/devices',
    body: PushDeviceInput,
    maxBodyBytes: 8192,
    response: z.strictObject({ device: PushDevice }),
    auth: 'session',
    scope: 'user',
  }),
  'me.push.devices.end': defineRoute({ id: 'me.push.devices.end', method: 'DELETE', path: '/api/v1/me/push/devices/:deviceId', params: DeviceParams, response: z.strictObject({ ended: z.literal(true) }), auth: 'session', scope: 'user', idempotency: 'supported' }),
  'me.push.devices.try': defineRoute({
    id: 'me.push.devices.try',
    method: 'POST',
    path: '/api/v1/me/push/devices/:deviceId/try',
    params: DeviceParams,
    /** `sent`: the push service has it. `gone`: the device is off the list now. `later`: the push service did not take it. */
    response: z.strictObject({ result: z.enum(['sent', 'gone', 'later']), at: Timestamp }),
    auth: 'session',
    scope: 'user',
  }),
  'push.arrived': defineRoute({
    id: 'push.arrived',
    method: 'POST',
    path: '/api/v1/push/arrived',
    body: z.strictObject({ t: z.string().min(1).max(300) }),
    maxBodyBytes: 1024,
    response: z.strictObject({ ok: z.literal(true) }),
    auth: 'public',
    scope: 'user',
  }),
  'orgs.push.get': defineRoute({ id: 'orgs.push.get', method: 'GET', path: '/api/v1/orgs/:orgId/settings/push', params: OrgParams, response: PushOrgSettings, auth: 'session', scope: 'org' }),
  'orgs.push.set': defineRoute({ id: 'orgs.push.set', method: 'PUT', path: '/api/v1/orgs/:orgId/settings/push', params: OrgParams, body: PushOrgSettings, response: PushOrgSettings, auth: 'session', scope: 'org' }),
  'orgs.pushMessages.answer': defineRoute({
    id: 'orgs.pushMessages.answer',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/push-messages/:messageId/answer',
    params: OrgParams.extend({ messageId: Id }),
    /** Which of the two answers that the message showed: never words, which could be others than those the thread offered. */
    body: z.strictObject({ answer: z.number().int().min(0).max(1) }),
    response: PushAnswerResult,
    auth: 'session',
    scope: 'org',
  }),
} as const
