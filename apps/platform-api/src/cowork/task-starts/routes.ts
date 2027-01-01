/**
 * The tasks of a Cowork workspace, what starts them from outside and what came in (AUT-1; the routes and their rights stand in
 * `packages/platform-client/src/schemas/task-starts.ts`). Another organisation's workspace is 404, one that the person was not added to 403,
 * as every route of a workspace. The page of a task asks `tasks.read` while it is open, so that is one answer with everything on it.
 */
import type { OrgTx } from '@nexgile/db'
import { mayThere, ownsIt, type TASK_START_ROUTES, type TaskMessageContent, type TaskOverview } from '@nexgile/platform-client'
import { TASK_START_LIMITS } from '@nexgile/platform-client'
import { isServiceToken, memberIdOf, orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { cut } from '../../modules/identity/store.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { shownTriggers } from '../task-triggers/change.ts'
import { triggersOfTask } from '../task-triggers/store.ts'
import { addressJson, makeAddress, removeAddress, updateAddress, urlOf } from './address.ts'
import { auditedBy, taskStartsEnvOf, type Actor } from './env.ts'
import { TASK_READS, TASK_WRITES } from './limits.ts'
import { cutTo, fieldsOf, type Content } from './message.ts'
import { checkRoom, decide } from '../task-checks/change.ts'
import { checkJson, readCheck, turnedAround } from '../task-checks/store.ts'
import { planStart } from './start.ts'
import { addMessages, contentsOf, iso, keepCheck, messageJson, messagesOf, readAddress, readMessage, readTask, taskJson, tasksOfWorkspace, waitingOf, whyOf, type MessagePlace, type TaskKey, type TaskRow } from './store.ts'

const OWN_AUDIT = 'written in the transaction of the change: workspace.task_address_made, .task_address_changed, .task_address_removed, .task_started_again, .task_question_answered'
/** Fields to pick from that the page shows, and how much of a value. */
const KNOWN_FIELDS = 200
const EXAMPLE = 120

/** Also of the routes of its triggers (AUT-2). */
export const onWorkspace = (action: 'workspace.tasks.read' | 'workspace.tasks.run' | 'workspace.tasks.manage') => ({
  action,
  orgFrom: 'params.orgId' as const,
  resource: (input: { params: { orgId: string; workspaceId: string } }) => ({ type: 'workspace', id: input.params.workspaceId, orgId: input.params.orgId }),
})

/** Who asks; for a change, a person: what an address starts has the rights of whoever made it, and a service token is nobody. */
export function actorOf(ctx: RequestContext, o: { changes: boolean } = { changes: true }): Actor {
  const { principal } = ctx
  const userId = memberIdOf(principal)
  if (userId === null) throw new ApiError('unauthenticated')
  if (o.changes && isServiceToken(principal)) throw new ApiError('forbidden', 'A run has the rights of a person, and a service token belongs to nobody. Use a personal token.', { details: { reason: 'service_token' } })
  return { userId, tokenId: principal.kind === 'api_token' ? principal.tokenId : null, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

export const keyOf = (params: { workspaceId: string; taskId: string }): TaskKey => ({ workspaceId: params.workspaceId.toLowerCase(), taskId: params.taskId })

export async function taskOr404(tx: OrgTx, key: TaskKey, opts?: { lock?: boolean }): Promise<TaskRow> {
  const task = await readTask(tx, key, opts)
  if (!task) throw new ApiError('not_found')
  return task
}

// ---- pages of a list ----

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
const encode = (text: string): string => Buffer.from(text, 'utf8').toString('base64url')
const decode = (cursor: string): string => (/^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : '')

function messagePlace(cursor: string | undefined): MessagePlace | null {
  if (cursor === undefined) return null
  const m = /^(\d{1,15})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(decode(cursor))
  if (!m || Number(m[1]) > 8.64e15) throw badCursor()
  return { at: new Date(Number(m[1])), id: m[2]! }
}

/** One row more than the page says whether there is a next one. */
function page<T>(rows: T[], limit: number, cursorOf: (last: T) => string): { rows: T[]; nextCursor: string | null } {
  const shown = rows.slice(0, limit)
  return { rows: shown, nextCursor: rows.length > limit ? cursorOf(shown.at(-1)!) : null }
}

/** The fields that the latest messages had, the newest message first, each with a value of it. */
export function knownFields(contents: readonly string[]): TaskOverview['known'] {
  const known = new Map<string, string>()
  for (const text of contents) {
    for (const { name, value } of fieldsOf(JSON.parse(text) as Content, KNOWN_FIELDS).fields) {
      if (known.size >= KNOWN_FIELDS) break
      if (name.length <= TASK_START_LIMITS.fieldName && !known.has(name)) known.set(name, cutTo(value, EXAMPLE))
    }
  }
  return [...known].map(([name, example]) => ({ name, example }))
}

function contentJson(content: string | null): TaskMessageContent['content'] {
  if (content === null) return null
  const { kind, value } = JSON.parse(content) as Content
  return { kind, text: value === null && kind === 'empty' ? '' : kind === 'text' ? value : JSON.stringify(value, null, 2) }
}

type RouteIds = Exclude<keyof typeof TASK_START_ROUTES, 'starts.receive'>

export function taskStartHandlers(deps: AppDeps): Pick<Handlers<typeof TASK_START_ROUTES>, RouteIds> {
  const env = taskStartsEnvOf(deps)
  const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
  return {
    'tasks.list': {
      authz: onWorkspace('workspace.tasks.read'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const workspaceId = params.workspaceId.toLowerCase()
        let after: { name: string; taskId: string } | null = null
        if (query.cursor !== undefined) {
          const taskId = decode(query.cursor)
          const [last] = await tx.named('cowork.task_cursor')<{ name: string }>`
            select lower(name) as name from cowork_tasks where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
          if (!last) throw badCursor()
          after = { name: last.name, taskId }
        }
        const { rows, nextCursor } = page(await tasksOfWorkspace(tx, workspaceId, after, query.limit + 1), query.limit, (t) => encode(t.taskId))
        return { tasks: rows.map(taskJson), nextCursor }
      },
    },
    'tasks.read': {
      authz: onWorkspace('workspace.tasks.read'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const key = keyOf(params)
        const task = await taskOr404(tx, key)
        const address = await readAddress(tx, key)
        const { count, queue } = await waitingOf(tx, key)
        const messages = await messagesOf(tx, key, { limit: TASK_START_LIMITS.contents + 1 })
        const { userId } = actorOf(ctx, { changes: false })
        const place = await placeFor(tx, key.workspaceId, userId)
        const check = await readCheck(tx, key, new Date(env.now()))
        return {
          task: taskJson(task),
          address: address && addressJson(address),
          triggers: await shownTriggers(tx, env, userId, await triggersOfTask(tx, key), new Date(env.now())),
          waiting: count === 0 ? null : { count, reason: queue?.reason ?? 'waking', since: iso(queue?.since ?? task.lastMessageAt ?? new Date(env.now())), nextTryAt: queue && queue.tries > 0 && queue.nextAt ? iso(queue.nextAt) : null },
          skipped: task.limitSkipped,
          check: check && (await checkJson(tx, key, check)),
          messages: messages.slice(0, TASK_START_LIMITS.contents).map(messageJson),
          more: messages.length > TASK_START_LIMITS.contents,
          known: knownFields(await contentsOf(tx, key)),
          may: { run: mayThere(place, 'cowork.threads.start'), manage: ownsIt(place) && mayThere(place, 'cowork.settings') },
        }
      },
    },
    'tasks.address.make': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        const { address, secret } = await makeAddress(orgScope(ctx).tx, env, actorOf(ctx), keyOf(params), body.madeAt)
        return { address: addressJson(address), url: urlOf(env, secret) }
      },
    },
    'tasks.address.update': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        const { address, signingSecret } = await updateAddress(orgScope(ctx).tx, env, actorOf(ctx), keyOf(params), body)
        return { address: addressJson(address), signingSecret }
      },
    },
    'tasks.address.remove': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeAddress(orgScope(ctx).tx, env, actorOf(ctx), keyOf(params))
        return { deleted: true }
      },
    },
    'tasks.messages.list': {
      authz: onWorkspace('workspace.tasks.read'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const key = keyOf(params)
        await taskOr404(tx, key)
        const found = await messagesOf(tx, key, { after: messagePlace(query.cursor), ...(query.q ? { q: query.q } : {}), ...(query.state ? { state: query.state } : {}), limit: query.limit + 1 })
        const { rows, nextCursor } = page(found, query.limit, (m) => encode(`${new Date(m.receivedAt).getTime()}.${m.id}`))
        return { messages: rows.map(messageJson), nextCursor }
      },
    },
    'tasks.messages.read': {
      authz: onWorkspace('workspace.tasks.read'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const key = keyOf(params)
        await taskOr404(tx, key)
        const message = await readMessage(tx, key, params.messageId.toLowerCase())
        if (!message) throw new ApiError('not_found')
        return { message: messageJson(message), content: contentJson(message.content) }
      },
    },
    'tasks.messages.again': {
      authz: onWorkspace('workspace.tasks.run'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const key = keyOf(params)
        const task = await taskOr404(tx, key, { lock: true })
        const message = await readMessage(tx, key, params.messageId.toLowerCase())
        if (!message) throw new ApiError('not_found')
        if (message.state === 'checking') throw new ApiError('conflict', 'The check of the task looks at this message still.', { details: { reason: 'checking' } })
        if (message.state === 'asking') throw new ApiError('conflict', 'This message waits for an answer: say whether it runs.', { details: { reason: 'asking' } })
        if (message.state === 'waiting') throw new ApiError('conflict', 'This message waits for its workspace already.', { details: { reason: 'waiting' } })
        if (message.content === null || message.number === null) throw new ApiError('conflict', 'What this message held is not kept any more, so the task cannot start from it again.', { details: { reason: 'no_content' } })
        const now = new Date(env.now())
        checkRoom(task, now.getTime())
        // before the message is there: whoever writes several of these rows takes the queue of the workspace last
        await turnedAround(tx, key, message.id, actor.userId, now)
        const content = JSON.parse(message.content) as Content
        const again = { title: message.title, content, bytes: Buffer.byteLength(message.content), keyHash: null, inNameOf: actor.userId, againOf: message.number }
        // of a trigger it says which one still; a person starts it, so it is about nothing that could go round in a circle
        const from = message.event ? { startId: message.startId, event: message.event, why: whyOf(message.why), subject: null, chainDepth: 0 } : null
        const { taken, isNew } = await addMessages(tx, key, [from ? { ...again, kind: from.startId ? 'trigger' : 'event', trigger: from } : { ...again, kind: 'address' }], now)
        const [one] = taken
        if (one?.result !== 'taken') throw new ApiError('conflict', 'Too many messages of this task wait for its workspace already.', { details: { reason: 'too_many' } })
        await keepCheck(tx, message.id, one.id)
        if (isNew) await planStart(tx, env, key.workspaceId, now)
        await env.audit.record(
          {
            action: 'workspace.task_started_again',
            orgId: tx.orgId,
            ...auditedBy(actor),
            target: { type: 'workspace', id: key.workspaceId },
            outcome: 'success',
            details: { task_id: key.taskId, message_id: one.id, number: one.number, again_of: message.number },
          },
          tx,
        )
        return { message: messageJson((await readMessage(tx, key, one.id))!) }
      },
    },
    'tasks.messages.decide': {
      authz: onWorkspace('workspace.tasks.run'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const key = keyOf(params)
        const id = params.messageId.toLowerCase()
        await decide(tx, env, actorOf(ctx), key, id, body.run)
        return { message: messageJson((await readMessage(tx, key, id))!) }
      },
    },
  }
}
