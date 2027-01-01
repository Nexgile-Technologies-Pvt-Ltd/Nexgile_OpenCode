/**
 * The public form's two routes (SAG-05 step 10): the one write without a sign-in. They are `auth: 'public'`, so the
 * binder's Origin and CSRF middlewares skip them and this file applies its own rules, in this order:
 *
 * 1. `Origin` must be one of PLATFORM_ALLOWED_ORIGINS (without one, `Sec-Fetch-Site: same-origin`), also when no
 *    cookie is sent: 403 `csrf_invalid` (reason `origin`).
 * 2. `specs.enabled` and the kill switch `specs.feedback_form` for the organisation of the path: 403
 *    `feature_disabled` (the binder checks both for everyone first).
 * 3. The token must be a form of `:orgId` that is on, of a live project of a live organisation: 404 otherwise (reason
 *    `disabled`), so a link of another organisation, a rotated link and a form turned off look the same.
 * 4. The hidden `website` field filled: 201 `{ received: true }` and nothing stored (reason `honeypot`).
 * 5. A form without anonymous posts needs a signed-in member: 401 without a session, 403 `csrf_invalid` without the
 *    session's `X-CSRF-Token` (reason `csrf`), 404 for a person without a role on the project (reason `sign_in`).
 *    PLT-03's authenticator gives public routes no session, so this file reads the session cookie itself, as a
 *    session route would, only for such a form. Reading such a form answers that 404 too, so nobody writes for nothing.
 * 6. 5 posts per address an hour and 2,000 per organisation a day, counted here with PLT-01's rate limit store, then
 *    500 items per form a UTC day, counted from the project's `web_form` items under the form's row lock: 429
 *    `rate_limited` with `Retry-After` (reason `rate_limited`).
 * 7. Step 2's field limits: 422 `invalid_feedback` naming the field (reason `validation`).
 *
 * The answer to a stored post is 201 `{ received: true }` (no id: the sender cannot read the inbox). The sender's
 * address is used for the limits and PLT-01's access line only: it is never stored, logged by this file or audited.
 */
import type { AnyRouteDef, SPECS_FEEDBACK_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { Principal, RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { feedbackActionsOn } from './authz.ts'
import { FORM_ITEMS_PER_DAY, FORM_POST_FLOOD, FORM_POSTS_PER_IP, FORM_POSTS_PER_ORG, FORM_READS, secondsToNextUtcDay, startOfUtcDay } from './limits.ts'
import { checkItemFields, createFeedbackItem, formIntake, type FeedbackEnv } from './service.ts'
import { formByToken, webFormItemsSince, type PublicFormRow } from './store.ts'
import { networkOf } from '../http/middleware/client-ip.ts'

export const PUBLIC_FORM = "public form, found by an unguessable token; the token must belong to :orgId or the route answers 404"
export const FEEDBACK_OWN_AUDIT = 'the feedback module writes its own audit rows (feedback.*) in the transaction of each change, with ids and numbers only'

/** Why a public form post was refused or dropped (`feedback_form_rejected_total{reason}`, `feedback.form_rejected`). */
export type FormRejection = 'honeypot' | 'rate_limited' | 'disabled' | 'origin' | 'validation' | 'csrf' | 'sign_in'

/** Whether a request's `Origin` (or, without one, `Sec-Fetch-Site`) is the web app's. */
export function sameOriginPost(headers: { get(name: string): string | null }, allowedOrigins: readonly string[]): boolean {
  const origin = headers.get('origin')
  if (origin !== null) return allowedOrigins.includes(origin)
  return headers.get('sec-fetch-site') === 'same-origin'
}

/** 429 `rate_limited` with `Retry-After` (seconds), as PLT-01's middleware answers. */
export function rateLimited(retryAfterSeconds: number, limit: number): ApiError {
  const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds))
  return new ApiError('rate_limited', undefined, {
    headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(limit), 'RateLimit-Remaining': '0', 'RateLimit-Reset': String(retryAfter) },
    details: { retryAfterSeconds: retryAfter },
  })
}

/** Count one hit of `rule` for `subject` in the app's rate limit store; 429 when it is spent. */
export async function hitLimit(deps: Pick<AppDeps, 'rateLimitStore' | 'now'>, name: string, rule: RateLimitRule, subject: string): Promise<void> {
  const result = await deps.rateLimitStore.hit(`feedback|${name}|${rule.windowSeconds}|${subject}`, rule.limit, rule.windowSeconds)
  if (!result.allowed) throw rateLimited((result.resetAt - deps.now()) / 1000, rule.limit * (deps.rateLimitStore.factor ?? 1))
}

/**
 * The signed-in person behind the request's session cookie, or null (no cookie, or a cookie PLT-03 refuses: expired,
 * signed out, unknown). Asked of the app's authenticator as for a `session` route, so a bearer token is not a session.
 */
async function sessionPerson(deps: Pick<AppDeps, 'authenticator' | 'config'>, ctx: RequestContext, request: Request): Promise<Extract<Principal, { kind: 'user' }> | null> {
  if (!ctx.headers.get('cookie')) return null
  try {
    const route = { ...ctx.route, auth: 'session' } as AnyRouteDef
    const principal = await deps.authenticator.authenticate({ request, route, requestId: ctx.requestId, clientIp: ctx.clientIp, log: ctx.log })
    return principal.kind === 'user' ? principal : null
  } catch (err) {
    if (err instanceof ApiError && (err.status === 400 || err.status === 401)) return null
    throw err
  }
}

/** A form a link may reach: on, of a live project whose system was not switched off (`formByToken` already checks the organisation). */
const open = (form: PublicFormRow | null): form is PublicFormRow => Boolean(form && form.enabled && !form.projectClosed)

export function publicFormHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_FEEDBACK_ROUTES>, 'specs.feedback.publicForm' | 'specs.feedback.publicSubmit'> {
  const seconds = (route: 'read' | 'post', started: number) => deps.metrics.feedbackFormSeconds.observe({ route }, (performance.now() - started) / 1000)
  const refused = (ctx: RequestContext, reason: FormRejection, err: ApiError | null): ApiError | null => {
    deps.metrics.feedbackFormRejected.inc({ reason })
    ctx.log.info('Feedback form post refused', { event: 'feedback.form_rejected', reason, status: err?.status ?? 201 })
    return err
  }
  /** The organisation's own switches (the binder evaluates them without an organisation). */
  const switchedOff = (orgId: string) => deps.flags.firstDisabled(['specs.enabled', 'specs.feedback_form'], { orgId })

  return {
    'specs.feedback.publicForm': {
      authz: { public: PUBLIC_FORM },
      rateLimit: FORM_READS,
      audit: null,
      async handle(ctx, { params }) {
        const started = performance.now()
        try {
          const off = switchedOff(params.orgId)
          if (off) throw new ApiError('feature_disabled', undefined, { details: { flag: off } })
          const form = await deps.db.withOrg(params.orgId, (tx) => formByToken(tx, params.token), { name: 'feedback.public_form' })
          if (!open(form)) throw new ApiError('not_found')
          // a form for the project's people: who is signed in and has no role there is told now, not after they wrote their text
          if (!form.allowAnonymous) {
            const person = await sessionPerson(deps, ctx, new Request(new URL(ctx.route.path, deps.config.publicUrl).toString(), { headers: ctx.headers }))
            const actions = person && (await deps.db.withOrg(params.orgId, (tx) => feedbackActionsOn(tx, person.userId, form.projectId), { name: 'feedback.public_form' }))
            if (person && !actions?.has('feedback.submit')) throw new ApiError('not_found')
          }
          return { projectName: form.projectName, intro: form.intro, allowAnonymous: form.allowAnonymous }
        } finally {
          seconds('read', started)
        }
      },
    },

    'specs.feedback.publicSubmit': {
      authz: { public: PUBLIC_FORM },
      rateLimit: FORM_POST_FLOOD,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const started = performance.now()
        try {
          if (!sameOriginPost(ctx.headers, deps.config.allowedOrigins)) throw refused(ctx, 'origin', new ApiError('csrf_invalid'))
          const off = switchedOff(params.orgId)
          if (off) throw refused(ctx, 'disabled', new ApiError('feature_disabled', undefined, { details: { flag: off } }))
          const env: FeedbackEnv = {
            audit: deps.auditSink,
            now: deps.now,
            requestId: ctx.requestId,
            log: ctx.log,
            onItem: (source) => deps.metrics.feedbackItems.inc({ source }),
            onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
          }
          await deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const form = await formByToken(tx, params.token, { forUpdate: true })
              if (!open(form)) throw refused(ctx, 'disabled', new ApiError('not_found'))
              ctx.spanAttributes['nexgile.spec_project.id'] = form.projectId
              if (body.website !== undefined && body.website.trim() !== '') {
                refused(ctx, 'honeypot', null)
                return false
              }
              let member: string | null = null
              if (!form.allowAnonymous) {
                const request = new Request(new URL(ctx.route.path, deps.config.publicUrl).toString(), { method: 'POST', headers: ctx.headers })
                const person = await sessionPerson(deps, ctx, request)
                if (!person) throw refused(ctx, 'sign_in', new ApiError('unauthenticated'))
                const token = ctx.headers.get('x-csrf-token')
                const valid = token !== null && token.length > 0 && token.length <= 512 && (await deps.csrfVerifier.verify({ principal: person, token, request }))
                if (!valid) throw refused(ctx, 'csrf', new ApiError('csrf_invalid'))
                const actions = await feedbackActionsOn(tx, person.userId, form.projectId)
                if (!actions?.has('feedback.submit')) throw refused(ctx, 'sign_in', new ApiError('not_found'))
                member = person.userId
              }
              try {
                await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, `ip:${networkOf(ctx.clientIp)}`)
                await hitLimit(deps, 'form_org', FORM_POSTS_PER_ORG, `org:${params.orgId}`)
              } catch (err) {
                throw refused(ctx, 'rate_limited', err as ApiError)
              }
              const now = deps.now()
              if ((await webFormItemsSince(tx, form.projectId, startOfUtcDay(now))) >= FORM_ITEMS_PER_DAY) {
                throw refused(ctx, 'rate_limited', rateLimited(secondsToNextUtcDay(now), FORM_ITEMS_PER_DAY))
              }
              try {
                checkItemFields(member ? { title: body.title, body: body.body } : { title: body.title, body: body.body, name: body.name, email: body.email })
              } catch (err) {
                throw refused(ctx, 'validation', err as ApiError)
              }
              await createFeedbackItem(tx, env, formIntake(member, { name: body.name, email: body.email, agreed: body.agreed }, now), form.projectId, { title: body.title, body: body.body })
              return true
            },
            { name: 'feedback.public_submit' },
          )
          return { received: true as const }
        } finally {
          seconds('post', started)
        }
      },
    },
  }
}
