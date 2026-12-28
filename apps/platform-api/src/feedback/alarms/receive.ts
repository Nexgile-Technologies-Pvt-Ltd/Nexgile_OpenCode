/**
 * An alarm arrives (BTN-4): POST /api/v1/feedback/alarms/:secret, specs.feedback.alarm, `auth: 'public'`. The secret in the
 * address is all it knows of who sends: no cookie, no session and no token is read. The order of the checks, each with its reason in
 * `feedback_alarm_rejected_total`:
 *
 * 1. Calls from one network address (the route's rule), before anything is looked up.
 * 2. The secret's form (`secret`): 404 for one that is none.
 * 3. The organisation's switches (`off`): 403 `feature_disabled`.
 * 4. 600 calls a minute for one address (`rate_limited`): 429 with `Retry-After`; the tools send again.
 * 5. The body: 413 over 1 MB and 415 for anything but JSON (the binder), 400 for a body that is no JSON (`json`), 422 for one
 *    that is no alarm (`form`).
 * 6. The secret itself (`secret`): 404 for one that was changed, removed or switched off, all alike. Nothing is stored before.
 *
 * The calls of one address are taken by one transaction at a time: what comes while one runs waits and goes into the
 * next together, so a storm of one project holds one database connection and not all, and its senders are answered in
 * the time of two transactions. A call that fails is tried alone, so it takes no other with it.
 *
 * The sender's network address is used for the limit only: it is never stored, logged by this file or audited.
 */
import { type AlarmsReceived, type AlarmTool, type SPECS_FEEDBACK_ALARM_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError, isApiError } from '../../http/errors.ts'
import { ALARM_CALLS, ALARM_FLOOD } from '../limits.ts'
import { FEEDBACK_OWN_AUDIT, hitLimit } from '../public-form.ts'
import type { FeedbackEnv } from '../service.ts'
import { addressHeard, alarmSecretHash, lockOpenAddress, orgOfAlarmSecret } from './address.ts'
import { countAlarms, type AlarmOutcome } from './count.ts'
import { NOT_UNDERSTOOD, readAlarms, type Alarm } from './read.ts'

export const ALARM_SECRET = "the secret in the address of a project's alarms, which can only send alarms: it is looked up inside its own organisation, and a wrong one, a changed one and one that is switched off answer 404"
export const ALARMS_FLAG = 'specs.feedback_alarms'
export type AlarmRejection = 'secret' | 'off' | 'rate_limited' | 'json' | 'form'
/** The same for every address that takes none, so it says nothing of whether there ever was one. */
const NO_ADDRESS = "This address takes no alarms. Copy the project's address for alarms again, or make a new one."
/** Calls that one transaction takes at most. */
const TOGETHER = 50

export interface Call {
  tool: AlarmTool
  alarms: Alarm[]
}

interface Waiting {
  call: Call
  done: (outcomes: AlarmOutcome[] | null) => void
  failed: (err: unknown) => void
}

/** Takes the calls of each key one batch at a time (see the file comment). `take` answers for each call, or null when the key opens nothing. */
export function batches(take: (key: string, calls: readonly Call[]) => Promise<AlarmOutcome[][] | null>): (key: string, call: Call) => Promise<AlarmOutcome[] | null> {
  const queues = new Map<string, Waiting[]>()
  const drain = async (key: string, queue: Waiting[]): Promise<void> => {
    while (queue.length > 0) {
      const batch = queue.splice(0, TOGETHER)
      try {
        const outcomes = await take(key, batch.map((w) => w.call))
        batch.forEach((w, i) => w.done(outcomes && outcomes[i]!))
      } catch (err) {
        if (batch.length === 1) batch[0]!.failed(err)
        else for (const w of batch) await take(key, [w.call]).then((o) => w.done(o && o[0]!), w.failed)
      }
    }
    queues.delete(key)
  }
  return (key, call) =>
    new Promise((done, failed) => {
      const waiting = { call, done, failed }
      const queue = queues.get(key)
      if (queue) return void queue.push(waiting)
      const own = [waiting]
      queues.set(key, own)
      void drain(key, own)
    })
}

async function jsonOf(stream: ReadableStream<Uint8Array> | undefined): Promise<{ ok: true; value: unknown } | { ok: false; problem: string }> {
  const bytes = new Uint8Array(await new Response(stream ?? null).arrayBuffer())
  if (bytes.byteLength === 0) return { ok: false, problem: 'The request has no body. Send an alarm as JSON.' }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  } catch {
    return { ok: false, problem: 'The request body is not valid JSON.' }
  }
}

export function alarmHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_FEEDBACK_ALARM_ROUTES>, 'specs.feedback.alarm'> {
  const refused = (ctx: RequestContext, reason: AlarmRejection, err: ApiError): ApiError => {
    deps.metrics.feedbackAlarmsRejected.inc({ reason })
    ctx.log.info('An alarm was refused', { event: 'feedback.alarm_rejected', reason, status: err.status })
    return err
  }
  const env: FeedbackEnv = {
    audit: deps.auditSink,
    now: deps.now,
    log: deps.logger,
    onItem: (source) => deps.metrics.feedbackItems.inc({ source }),
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
  const take = batches((secret, calls) =>
    deps.db.withOrg(
      orgOfAlarmSecret(secret)!,
      async (tx) => {
        const address = await lockOpenAddress(tx, secret)
        if (!address) return null
        const now = deps.now()
        const outcomes = await countAlarms(tx, env, address.projectId, calls.flatMap((c) => c.alarms.map((alarm) => ({ tool: c.tool, alarm }))), now)
        await addressHeard(tx, address.projectId, calls.at(-1)!.tool, new Date(now))
        let at = 0
        return calls.map((c) => outcomes.slice(at, (at += c.alarms.length)))
      },
      { name: 'feedback.alarms' },
    ),
  )

  return {
    'specs.feedback.alarm': {
      authz: { public: ALARM_SECRET },
      rateLimit: ALARM_FLOOD,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, bodyStream }): Promise<AlarmsReceived> {
        const started = performance.now()
        try {
          const orgId = orgOfAlarmSecret(params.secret)
          if (!orgId) throw refused(ctx, 'secret', new ApiError('not_found', NO_ADDRESS))
          if (deps.flags.firstDisabled(['specs.enabled', ALARMS_FLAG], { orgId })) throw refused(ctx, 'off', new ApiError('feature_disabled'))
          try {
            await hitLimit(deps, 'alarm_calls', ALARM_CALLS, alarmSecretHash(params.secret))
          } catch (err) {
            throw isApiError(err) ? refused(ctx, 'rate_limited', err) : err
          }
          const json = await jsonOf(bodyStream)
          if (!json.ok) throw refused(ctx, 'json', new ApiError('bad_request', json.problem))
          const read = readAlarms(json.value)
          if (!read.ok) throw refused(ctx, 'form', new ApiError('invalid_feedback', read.problem, { details: { reason: read.problem === NOT_UNDERSTOOD ? 'not_an_alarm' : 'invalid_state' } }))
          const outcomes = await take(params.secret, read)
          if (!outcomes) throw refused(ctx, 'secret', new ApiError('not_found', NO_ADDRESS))
          for (const outcome of outcomes) deps.metrics.feedbackAlarms.inc({ tool: read.tool, outcome })
          return { received: true, alarms: read.alarms.length }
        } finally {
          deps.metrics.feedbackFormSeconds.observe({ route: 'alarm' }, (performance.now() - started) / 1000)
        }
      },
    },
  }
}
