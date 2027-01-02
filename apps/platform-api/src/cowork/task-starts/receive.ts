/**
 * A message arrives (AUT-1): POST /api/v1/starts/:secret, starts.receive. The secret in the address is all it knows of who sends: no cookie,
 * no session and no token is read. What it answers, in this order:
 *
 * 1. 429 for more calls from one network address than `START_FLOOD` (the route's rule), before anything is looked up.
 * 2. 413 over 256 KB (the binder).
 * 3. 404 for an address that is none, was one, or is of a task or a workspace that is gone, all alike; 429 after `WRONG_ADDRESSES` of them.
 * 4. 403 `feature_disabled` while the switch is off for the organisation.
 * 5. 429 for more than 3,600 messages of one address in a minute, with `Retry-After`: the tools send again.
 * 6. 401 for a signature that is missing, wrong or too old, where the address asks for one.
 * 7. 400, 415 or 422 for what cannot be read, in words that say why.
 * 8. 409 `task_off` while the task is switched off.
 * 9. 429 while a thousand messages of the task wait already.
 * 10. 202 with the message's number. It is kept: from here on it is not lost. One that was here before gives its number again. While a limit
 *     of the task skips what comes in (AUT-5), the answer says `skipped`: it stands in the list and wakes no workspace. A tool that is told
 *     of a failure would only send again.
 *
 * What was refused in the steps 6 to 8 stands in the task's list with its reason, for the person who looks why nothing happens.
 *
 * The messages of one address are taken by one transaction at a time, each batch together (`batches`), so they are counted in the order in
 * which they came. The sender's network address is used for the limits only: it is never stored, logged by this file or audited.
 */
import { createHash } from 'node:crypto'
import type { TASK_START_ROUTES, TaskMessageReason, TaskMessageReceived } from '@nexgile/platform-client'
import { orgHalted } from '../../authz/halted.ts'
import { batches } from '../../http/batches.ts'
import { WithStatus, type Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { mediaType } from '../../http/middleware/content-type.ts'
import { orgOfSecret, secretHash, signingSecretOf } from './address.ts'
import { isOn, TASK_STARTS_FLAG, type TaskStartsEnv } from './env.ts'
import { REFUSED_NOTED, START_FLOOD, START_MESSAGES, WRONG_ADDRESSES } from './limits.ts'
import { hidden, idOf, readContent, readForm, titleOf } from './message.ts'
import { signatureProblem, type SignatureProblem } from './signature.ts'
import { planLimitNotice } from './limit-notices.ts'
import { planAfter } from './start.ts'
import { addMessages, addRefused, dropOldContents, fullNow, openAddress, readTask, type AddressRow, type NewMessage, type Taken } from './store.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

/** Messages that one transaction takes at most. */
const TOGETHER = 50
/** The organisation of an address that names none: the same question to the database as for every other wrong one. */
const NOBODY = '00000000-0000-0000-0000-000000000000'
const NO_ADDRESS = 'This address starts nothing. It was made new or removed, or its task is gone. Copy the address of the task again, or make a new one.'
const SIGNATURE: Record<SignatureProblem, string> = {
  signature_missing: 'This address takes signed messages only, and this one has no signature in a header that is known here.',
  signature_wrong: 'The signature is not one of this message with the secret of this address.',
  signature_old: 'The signature is right, but more than 5 minutes old.',
}

type Outcome = Taken | { result: 'off' } | { result: 'gone' }

export function receiveHandler(deps: AppDeps, env: TaskStartsEnv): Pick<Handlers<typeof TASK_START_ROUTES>, 'starts.receive'> {
  const hit = (name: string, rule: RateLimitRule, subject: string) => deps.rateLimitStore.hit(`task-starts|${name}|${rule.windowSeconds}|${subject}`, rule.limit, rule.windowSeconds)
  const tooMany = (resetAt: number, message: string): ApiError => {
    const seconds = Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))
    return new ApiError('rate_limited', message, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
  }
  const refused = (ctx: RequestContext, outcome: string, err: ApiError): ApiError => {
    deps.metrics.taskMessages.inc({ outcome })
    ctx.log.info('A message to the address of a task was refused', { event: 'task_starts.refused', outcome, status: err.status })
    return err
  }

  /** The line in the task's list. Never a reason that the sender's own answer has to wait for or fail with. */
  async function note(ctx: RequestContext, orgId: string, address: AddressRow, reason: TaskMessageReason, bytes: number, detail?: string, title?: string | null): Promise<void> {
    try {
      if (!(await hit('noted', REFUSED_NOTED, address.id)).allowed) return
      await env.db.withOrg(orgId, async (tx) => {
        if (await readTask(tx, address, { lock: true })) await addRefused(tx, address, { kind: 'address', reason, bytes, ...(detail ? { detail } : {}), title: title ?? null }, new Date(env.now()))
      }, { name: 'cowork.task_message_refused' })
    } catch (err) {
      ctx.log.warn('A refused message is not in the list', { event: 'task_starts.not_noted', err })
    }
  }

  const take = batches<NewMessage, Outcome>(async (secret, messages) => {
    const orgId = orgOfSecret(secret)!
    return env.db.withOrg(
      orgId,
      async (tx) => {
        const found = await openAddress(tx, secretHash(secret))
        const task = found && (await readTask(tx, found, { lock: true }))
        // looked up again behind the task's lock: a new address ends the old one at once
        const address = task && (await openAddress(tx, secretHash(secret)))
        if (!address) return messages.map(() => ({ result: 'gone' as const }))
        if (!task.enabled) return messages.map(() => ({ result: 'off' as const }))
        const now = new Date(env.now())
        const { taken, skipped, ...next } = await addMessages(tx, address, messages.map((m) => ({ ...m, inNameOf: address.madeBy })), now, fullNow(task.full, now.getTime()))
        await planLimitNotice(tx, env, address, task.toldAt, skipped, now)
        await tx.named('cowork.task_address_used')`update cowork_task_starts set last_used_at = ${now} where org_id = ${tx.orgId} and id = ${address.id}`
        await dropOldContents(tx, address.workspaceId, [address.taskId])
        await planAfter(tx, env, address, next, now)
        return taken
      },
      { name: 'cowork.task_messages' },
    )
  }, TOGETHER)

  async function receive(ctx: RequestContext, secret: string, body: Uint8Array): Promise<TaskMessageReceived> {
    const orgId = orgOfSecret(secret)
    const nothing = async (): Promise<ApiError> => {
      const wrong = await hit('wrong', WRONG_ADDRESSES, `ip:${networkOf(ctx.clientIp)}`)
      return refused(ctx, 'address', wrong.allowed ? new ApiError('not_found', NO_ADDRESS) : tooMany(wrong.resetAt, 'Too many messages to addresses that start nothing. Try again later.'))
    }
    const { address, halted, signedWith } = await env.db.withOrg(
      orgId ?? NOBODY,
      async (tx) => {
        const address = await openAddress(tx, secretHash(secret))
        // nothing of a halted organisation is taken in: its key may not open the secret either
        const halted = address && (await orgHalted(tx))
        return { address, halted, signedWith: address && !halted ? await signingSecretOf(tx, env, address) : null }
      },
      { name: 'cowork.task_address_open' },
    )
    if (!address || !orgId) throw await nothing()
    if (!isOn(env, orgId)) throw refused(ctx, 'off', new ApiError('feature_disabled', undefined, { details: { flag: TASK_STARTS_FLAG } }))
    if (halted) throw refused(ctx, 'off', new ApiError(halted))
    const messages = await hit('messages', START_MESSAGES, address.id)
    if (!messages.allowed) throw refused(ctx, 'rate_limited', tooMany(messages.resetAt, 'This address got too many messages in this minute. Send this one again later.'))
    if (signedWith !== null) {
      const problem = signatureProblem(signedWith, ctx.headers, body, env.now())
      if (problem) {
        await note(ctx, orgId, address, problem, body.byteLength)
        throw refused(ctx, 'signature', new ApiError('unauthenticated', SIGNATURE[problem], { details: { reason: problem } }))
      }
    }
    const type = ctx.headers.get('content-type')
    const encoding = ctx.headers.get('content-encoding')
    const read =
      encoding && !/^identity$/i.test(encoding.trim())
        ? ({ ok: false, code: 'unsupported_media_type', problem: 'An address takes messages that are not compressed (Content-Encoding).' } as const)
        : mediaType(type) === 'multipart/form-data' && body.byteLength > 0
          ? await readForm(type!, body)
          : readContent(type, body)
    if (!read.ok) {
      await note(ctx, orgId, address, 'not_readable', body.byteLength, read.problem)
      throw refused(ctx, 'unreadable', new ApiError(read.code, read.problem, read.code === 'message_refused' ? { details: { reason: 'too_deep' } } : {}))
    }
    const id = idOf(address.settings.idFrom, ctx.headers, read.content)
    const content = hidden(read.content)
    const title = titleOf(content)
    // `address:`: what comes from another kind of start (AUT-3) counts for itself
    const outcome = await take(secret, { kind: 'address', title, content, bytes: body.byteLength, keyHash: id === null ? null : createHash('sha256').update(`address:${id}`).digest('hex'), inNameOf: null })
    if (!outcome || outcome.result === 'gone') throw await nothing()
    if (outcome.result === 'off') {
      await note(ctx, orgId, address, 'task_off', body.byteLength, undefined, title)
      throw refused(ctx, 'task_off', new ApiError('task_off', 'This task is switched off, so the message started nothing.'))
    }
    if (outcome.result === 'too_many') throw refused(ctx, 'too_many', tooMany(env.now() + 60_000, 'Too many messages of this task wait for its workspace. Send this one again later.'))
    deps.metrics.taskMessages.inc({ outcome: outcome.repeated ? 'repeated' : outcome.skipped ? 'skipped' : 'taken' })
    ctx.log.info('A message to the address of a task was taken', { event: 'task_starts.taken', org_id: orgId, workspace_id: address.workspaceId, message_id: outcome.id, number: outcome.number, repeated: outcome.repeated, skipped: outcome.skipped })
    return { number: outcome.number, repeated: outcome.repeated, ...(outcome.skipped ? { skipped: true as const } : {}) }
  }

  return {
    'starts.receive': {
      // the secret in the address is the proof, and it is checked above, before the message is read
      authz: async () => 'allow',
      rateLimit: START_FLOOD,
      audit: { none: 'the run that it starts is audited as workspace.task_started (start.ts); what was refused stands in the list of the task' },
      async handle(ctx, { params, rawBody }) {
        const started = performance.now()
        try {
          const answer = await receive(ctx, params.secret, rawBody ?? new Uint8Array())
          // Linear counts every answer but 200 as a failure, and stops sending after some of them
          return ctx.headers.get('linear-delivery') ? new WithStatus(200, answer) : answer
        } finally {
          deps.metrics.taskMessageSeconds.observe({}, (performance.now() - started) / 1000)
        }
      },
    },
  }
}
