/**
 * SRC-13 (#916): what the messages of both chats have in common (slack/webhook.ts, teams/webhook.ts): which connections one is for,
 * what the person who sent it may do here, and what is written down of it.
 *
 * **What a message says is only who, which thread and which project.** Who that person is here is asked of the chat: the address of
 * their account there. What was written is not read from the message; the sync reads the thread (reader.ts).
 */
import type { Db } from '@nexgile/db'
import type { ChatConnectionKind } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { BusyProblem, ConnectionProblem } from '../connections/kinds.ts'
import { noteConnection, type ConnectionDeps } from '../connections/service.ts'
import type { KnowledgeContext } from '../files.ts'
import { noteRefusal } from '../../specs/connection-tries/refusals.ts'
import { offerTo, saveThread, type Offer, type Saved, type ThreadToSave } from './save.ts'
import { isRefusal } from './try.ts'
import type { DialogProblem } from './words.ts'

/** Connections to one workspace or tenant that are looked at: it can be connected by several organisations, each with an app of its own. */
const CONNECTIONS_TRIED = 20

export interface ThreadWebhookDeps {
  db: Db
  auditSink: AuditSink
  connections: ConnectionDeps
  /** For one organisation: the switch of threads, and those of knowledge and of connections. */
  /** With a kind: whether that chat is open, which each is by itself (SWI-2). */
  enabled(orgId: string, kind: ChatConnectionKind): boolean
  knowledge: KnowledgeContext
  now(): number
  /** The web app's address, for the link to the project. */
  appUrl: string
  /** `knowledge_thread_messages_total{result}` */
  messages?: Counter
}

export interface ChatMessage {
  body: Uint8Array
  log: Logger
  /** Counts one more message of the connection; true when it is over the limit of a minute. */
  overLimit(connectionId: string): Promise<boolean>
  /** Whether a wrong signature may be written down for the connection now (once a minute). */
  mayNote(connectionId: string): Promise<boolean>
}

export interface Connected {
  id: string
  orgId: string
  orgSlug: string
  paused: boolean
  /** Of an app in Teams. */
  clientId: string | null
}

/** `asked`: the dialog is open; `ignored`: nothing of ours; `dropped`: too many at once; `refused`: not signed for an app that is connected. */
export type ThreadResult = 'asked' | 'saved' | 'again' | 'ignored' | 'dropped' | 'refused' | DialogProblem

/** Counts and logs what became of a message: never who sent it, or what it was about. */
export async function noteResult(deps: Pick<ThreadWebhookDeps, 'db' | 'messages' | 'now'>, log: Logger, kind: ChatConnectionKind, result: ThreadResult, { at, reason }: { at?: Connected | undefined; reason?: string } = {}): Promise<void> {
  deps.messages?.inc({ result })
  const isWrong = result === 'refused' || result === 'dropped' || result === 'failed'
  log[isWrong ? 'warn' : 'info']('Message from a chat', { event: 'knowledge.thread_message', from: kind, result, ...(reason ? { reason } : {}), ...(at ? { org_id: at.orgId, connection_id: at.id } : {}) })
  if (at && isRefusal(result)) await noteRefusal(deps.db, log, at.orgId, kind, result, deps.now())
}

/** The connections to the workspace or tenant, of organisations that are not suspended or deleted. */
export const connectionsTo = (db: Db, kind: ChatConnectionKind, workspaceId: string): Promise<Connected[]> =>
  db.system(
    'webhook.route',
    (tx) => tx.named('knowledge.threads.route')<Connected>`
      select c.id, c.org_id as "orgId", o.slug as "orgSlug", c.state = 'paused' as paused, c.config ->> 'clientId' as "clientId" from knowledge_connections c join organizations o on o.id = c.org_id
      where c.config ? 'workspaceId' and c.config ->> 'workspaceId' = ${workspaceId} and c.kind = ${kind} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
      order by c.created_at, c.id limit ${CONNECTIONS_TRIED}`,
    { name: 'knowledge.threads' },
  )

/** Somebody sent a message for this connection with a signature that is wrong. */
export async function noteRefused(deps: Pick<ThreadWebhookDeps, 'auditSink' | 'db' | 'now'>, message: Pick<ChatMessage, 'log' | 'mayNote'>, kind: ChatConnectionKind, connected: readonly Connected[]): Promise<void> {
  for (const at of connected) {
    if (!(await message.mayNote(at.id))) continue
    await noteRefusal(deps.db, message.log, at.orgId, kind, 'refused', deps.now())
    await deps.auditSink.record({ action: 'specs.knowledge.thread_refused', orgId: at.orgId, actor: { type: 'webhook', id: `${kind}:${at.id}` }, target: { type: 'knowledge_connection', id: at.id }, outcome: 'failure', details: { kind, reason: 'invalid' } })
  }
}

/** A message that could not be answered: what stays wrong with the connection is written on it. */
export async function noteFailure(deps: ThreadWebhookDeps, log: Logger, at: Connected, err: unknown): Promise<void> {
  if (err instanceof ConnectionProblem && !(err instanceof BusyProblem) && err.code !== 'unreachable') await noteConnection(deps.connections, at.orgId, at.id, err.code)
  log.warn('Message from a chat could not be answered', { event: 'knowledge.thread_message_failed', connection_id: at.id, org_id: at.orgId, error: err instanceof ConnectionProblem ? err.code : err instanceof Error ? err.name : 'error' })
}

/** The first of these organisations where the person with this address may add files to a project. */
export async function firstOffer(deps: Pick<ThreadWebhookDeps, 'db'>, connected: readonly Connected[], kind: ChatConnectionKind, address: string): Promise<{ at: Connected; offer: Offer } | Extract<DialogProblem, 'no_project' | 'not_a_member'>> {
  let known = false
  for (const at of connected) {
    const offer = await deps.db.withOrg(at.orgId, (tx) => offerTo(tx, kind, address), { name: 'knowledge.threads.offer' })
    known ||= offer !== null
    if (offer && offer.projects.length > 0) return { at, offer }
  }
  return known ? 'no_project' : 'not_a_member'
}

export const saveAt = (deps: ThreadWebhookDeps, at: Connected, thread: Omit<ThreadToSave, 'connectionId'>): Promise<Saved> =>
  deps.db.withOrg(at.orgId, (tx) => saveThread(tx, deps.knowledge, { ...thread, connectionId: at.id }, new Date(deps.now())), { name: 'knowledge.threads.save', files: 'platform' })

/** Where the project's files are. */
export const filesUrlOf = (deps: Pick<ThreadWebhookDeps, 'appUrl'>, at: Connected, project: { key: string }): string => `${deps.appUrl}/o/${encodeURIComponent(at.orgSlug)}/specs/${encodeURIComponent(project.key)}/knowledge`
