/**
 * The routes of the messages on phones and computers (EVR-1, docs/cloud/on-the-phone.md): a person's own devices and what they
 * want there, "it arrived" from a device, the most that an organisation's messages show, and an answer pressed in a message.
 *
 * `cloud.push` is on for some organisations and a device belongs to a person, so the person's own routes check the switch
 * themselves: it counts as on when it is on for one of the person's organisations. Turning a device off always works.
 */
import { randomBytes } from 'node:crypto'
import type { OrgTx, Tx } from '@nexgile/db'
import type { PushSettings, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { actingPerson } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { sessionOf } from '../../modules/identity/sessions.ts'
import { arrivalIsFrom, readArrivalToken } from './keys.ts'
import { addDevice, devicesOf, endDevice, orgShows, settingsOf, setOrgShows, showsOfOrgs, writeSettings } from './store.ts'
import { takeAnswer } from './threads.ts'
import { encryptPush, pushService } from './web-push.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const DEVICES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
const TRIES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 600 }
/** A whole office may be behind one address; a token that is none costs one database lookup at most. */
const ARRIVALS: RateLimitRule = { key: 'ip', limit: 600, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (sessionOf(ctx.principal) ? 'allow' : 'deny') as 'allow' | 'deny'

function personOf(ctx: RequestContext) {
  const s = sessionOf(ctx.principal)
  if (!s) throw new ApiError('unauthenticated')
  return s
}

const requestInfo = (ctx: RequestContext) => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') })

export function pushHandlers(deps: AppDeps): {
  'me.push.get': HandlerDef<Routes['me.push.get']>
  'me.push.settings.set': HandlerDef<Routes['me.push.settings.set']>
  'me.push.devices.add': HandlerDef<Routes['me.push.devices.add']>
  'me.push.devices.end': HandlerDef<Routes['me.push.devices.end']>
  'me.push.devices.try': HandlerDef<Routes['me.push.devices.try']>
  'push.arrived': HandlerDef<Routes['push.arrived']>
  'orgs.push.get': HandlerDef<Routes['orgs.push.get']>
  'orgs.push.set': HandlerDef<Routes['orgs.push.set']>
  'orgs.pushMessages.answer': HandlerDef<Routes['orgs.pushMessages.answer']>
} {
  const { db, push } = deps
  const testOrigin = deps.config.notifications.pushTestOrigin

  const orgsOf = async (tx: Tx, userId: string) => (await showsOfOrgs(tx, userId)).filter((o) => push.isOn(o.orgId, userId))

  /** The person's own act, on the platform's chain of the audit log. */
  const record = <A extends 'user.push_device_allowed' | 'user.push_device_ended'>(tx: Tx, ctx: RequestContext, userId: string, action: A, details: AuditDetailsOf<A>) =>
    deps.auditSink.record({ action, orgId: null, actor: { type: 'user', id: userId }, target: { type: 'user', id: userId }, outcome: 'success', details, ...requestInfo(ctx) }, tx)

  async function mustBeOn(userId: string): Promise<void> {
    if ((await db.withUser(userId, (tx) => orgsOf(tx, userId), { name: 'push.is_on' })).length === 0) throw new ApiError('feature_disabled')
  }

  return {
    'me.push.get': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { userId, sessionId } = personOf(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const state = await db.withUser(userId, async (tx) => ({ orgs: await orgsOf(tx, userId), devices: await devicesOf(tx, userId, sessionId, new Date(deps.now())), settings: await settingsOf(tx, userId) }), { name: 'push.get' })
        if (state.orgs.length === 0) return { isOn: false, publicKey: null, devices: [], settings: null, orgs: [] }
        return { isOn: true, publicKey: (await push.keys.current()).publicKey, ...state }
      },
    },

    'me.push.settings.set': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: "when the person wants it quiet on their own devices, and how much is shown there" },
      async handle(ctx, { body }) {
        const userId = actingPerson(ctx)
        await mustBeOn(userId)
        const settings: PushSettings = body
        await db.withUser(
          userId,
          async (tx) => {
            await writeSettings(tx, userId, settings, new Date(deps.now()))
            // what waits for the end of the hours that were before is looked at again
            await push.queue.quietChanged(tx, userId)
          },
          { name: 'push.settings_set' },
        )
        return settings
      },
    },

    'me.push.devices.add': {
      authz: signedIn,
      rateLimit: DEVICES,
      audit: { none: 'recorded as user.push_device_allowed when the device is new' },
      async handle(ctx, { body }) {
        const { userId, sessionId } = personOf(ctx)
        await mustBeOn(userId)
        const key = await push.keys.current()
        // the browser gave its address to a key that is not used any more: it asks for a new one
        if (body.publicKey !== key.publicKey) throw new ApiError('conflict', undefined, { details: { reason: 'push_key' } })
        const to = pushService(body.subscription.endpoint, testOrigin)
        if (!to) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.subscription.endpoint', message: 'is not the address of a push service that is known here' }] })
        try {
          // a point that is not on the curve is found now, not at the first message
          encryptPush(randomBytes(1), body.subscription.keys)
        } catch {
          throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.subscription.keys', message: 'are not the keys of a subscription' }] })
        }
        const added = await addDevice(db, { userId, sessionId, key, service: to.service, endpoint: to.endpoint, input: body, at: new Date(deps.now()) })
        if (added.isNew) await db.withUser(userId, (tx) => record(tx, ctx, userId, 'user.push_device_allowed', { kind: body.kind, system: body.system, browser: body.browser }), { name: 'push.device_audit' })
        return { device: added.device }
      },
    },

    'me.push.devices.end': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: 'recorded as user.push_device_ended in the transaction of the change' },
      async handle(ctx, { params }) {
        const { userId } = personOf(ctx)
        await db.withUser(
          userId,
          async (tx) => {
            if (!(await endDevice(tx, userId, params.deviceId))) throw new ApiError('not_found')
            await record(tx, ctx, userId, 'user.push_device_ended', {})
          },
          { name: 'push.device_end' },
        )
        return { ended: true as const }
      },
    },

    'me.push.devices.try': {
      authz: signedIn,
      rateLimit: TRIES,
      audit: { none: "a message to the person's own device that says nothing" },
      async handle(ctx, { params }) {
        const { userId } = personOf(ctx)
        await mustBeOn(userId)
        const at = new Date(deps.now()).toISOString()
        const result = await push.sender(deps.runnerCalls).tryDevice(userId, params.deviceId)
        if (result === null) throw new ApiError('not_found')
        return { result, at }
      },
    },

    'push.arrived': {
      authz: { public: 'the browser says that a message arrived, also while nobody is signed in there; the token in the message is the proof, and says nothing else' },
      rateLimit: ARRIVALS,
      audit: { none: 'only the time at which a device was reached' },
      async handle(_ctx, { body }) {
        const arrival = readArrivalToken(body.t)
        const key = arrival ? await push.keys.byId(arrival.kid) : null
        if (!arrival || !key || !arrivalIsFrom(key, arrival)) throw new ApiError('not_found')
        const at = new Date(deps.now())
        await db.system('push.devices', (tx) => tx.named('push.device_arrived')`update push_devices set last_arrived_at = greatest(last_arrived_at, ${at}::timestamptz), unanswered = 0 where id = ${arrival.deviceId}`, { name: 'push.device_arrived' })
        const { message } = arrival
        if (message) {
          await db.withOrg(
            message.orgId,
            (tx) => tx.named('push.delivery_arrived')`update push_deliveries set arrived_at = coalesce(arrived_at, ${at}::timestamptz) where org_id = ${message.orgId} and message_id = ${message.id} and device_id = ${arrival.deviceId}`,
            { name: 'push.delivery_arrived' },
          )
        }
        return { ok: true as const }
      },
    },

    'orgs.push.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { shows: await orgShows(orgScope(ctx).tx) }
      },
    },

    'orgs.push.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'recorded as org.push_shows_changed when it changed' },
      async handle(ctx, { params, body }) {
        const userId = actingPerson(ctx)
        const { tx } = orgScope(ctx)
        if (await setOrgShows(tx, body.shows)) {
          await deps.auditSink.record({ action: 'org.push_shows_changed', orgId: params.orgId, actor: { type: 'user', id: userId }, target: { type: 'organization', id: params.orgId }, outcome: 'success', details: { shows: body.shows }, ...requestInfo(ctx) }, tx)
        }
        return { shows: body.shows }
      },
    },

    // The right to the workspace is checked on its own row: a member of the organisation who may not write to the thread is refused.
    'orgs.pushMessages.answer': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'recorded as workspace.question_answered when the answer counts' },
      async handle(ctx, { params, body }) {
        const { userId } = personOf(ctx)
        const tx: OrgTx = orgScope(ctx).tx
        const { state, thread } = await takeAnswer(tx, push.jobs, { messageId: params.messageId, userId, answer: body.answer, at: new Date(deps.now()) })
        if (thread) {
          await deps.auditSink.record(
            { action: 'workspace.question_answered', orgId: params.orgId, actor: { type: 'user', id: userId }, target: { type: 'workspace', id: thread.workspaceId }, outcome: 'success', details: { thread_id: thread.threadId }, ...requestInfo(ctx) },
            tx,
          )
        }
        return { state }
      },
    },
  }
}
