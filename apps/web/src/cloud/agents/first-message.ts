/**
 * The first message of a chat, sent before its workspace shows (docs/cloud/home.md): the runner is woken through the normal
 * authenticated gateway, and the page gets the address of the chat. Only the session's id crosses the document's reload, never
 * the words, credentials or a link that sends by itself.
 *
 * With a repository the chat works in its checkout, once that is there. It starts before anybody trusted the repository:
 * nothing of it is loaded then, and a command asks first (RUN-05), which the chat says above its box.
 */
import { routes } from '@nexgile/app-ui/shared/routes'
import { notStoredBecause, RPC_CHANNELS, toSend, toStore, type CloudRepositoryStatus, type FileAttachment } from '@nexgile/shared/protocol'
import type { StoredAttachment } from '@nexgile/core/types'
import type { Workspace } from '@nexgile/platform-client'
import { connectRunner } from '../../host/connection'
import { CloudRpcClient } from '../../host/connectors/cloud-client'
import { isStillComing } from '../../host/connectors/close-codes'
import { connectToCloudWorkspace } from '../../host/connectors/platform'
import { createWebHost, type WebHost } from '../../host/create-web-host'
import { workspacePath } from './agents-model'
import { attachmentOf } from './chat-files'
import { ChatProblem, OUT_OF_LINE, type ChatInLine } from './chat-start'
import type { KeptQuestion } from './direct-chat'
import { isPersonalWorkspace } from './personal-workspace'
import { isWorkspaceStatus } from './startup-phases'
import { isInLine, repositoryProblemKeys, workspaceErrorKey, WORKSPACE_ERROR_UNKNOWN_KEY } from './state-labels'
import type { AgentsClient } from './workspaces-store'

/** How often a checkout that is on its way is asked for. */
const CHECKOUT_POLL_MS = 1_000

interface FirstMessage {
  client: AgentsClient
  orgId: string
  slug: string
  workspaceId: string
  userId: string
  text: string
  files?: readonly File[]
  /** `owner/name` of the repository that the chat is about; without one it is a chat of the personal workspace. */
  repository?: string
  /** What the chat may cost, in US dollars; null for no limit. */
  costLimitUsd?: number | null
  signal: AbortSignal
  /** TIM-4: with each answer about the workspace, its place while it waits in line because all are busy, otherwise null. */
  onLine?(line: ChatInLine | null): void
  /** The runner answers and has the code: what is left is to send the message. */
  onRunner?(): void
  onSession?(host: WebHost, sessionId: string): void
  /** Transfer ownership only after the session and its first message or draft exist. */
  keepConnection?(host: WebHost, workspace: Workspace): boolean
}

function mayUse(ws: Workspace, userId: string, repository: string | undefined): boolean {
  if (repository === undefined) return isPersonalWorkspace(ws, userId) && !!ws.cowork?.canRun && ws.repositories.length === 0
  return ws.myAccess === 'owner' && ws.repositories.some(one => !one.removed && one.fullName === repository)
}

/** Keeps the files in the chat. One that is refused ends the start with its name and the reason: the box still has the message, and no empty chat stays behind. */
async function keepFiles(host: WebHost, sessionId: string, files: readonly FileAttachment[]): Promise<StoredAttachment[]> {
  const answers = await Promise.allSettled(files.map(file => host.api.storeAttachment(sessionId, toStore(file))))
  const at = answers.findIndex(({ status }) => status === 'rejected')
  if (at < 0) return answers.flatMap(answer => (answer.status === 'fulfilled' ? [answer.value] : []))
  await host.api.deleteSession(sessionId).catch(() => {})
  const error = (answers[at] as PromiseRejectedResult).reason
  const reason = notStoredBecause(error)
  throw reason ? new ChatProblem({ key: 'cloud.start.files.refused', values: { name: files[at]!.name, reason } }) : error
}

export async function sendFirstMessage(args: FirstMessage): Promise<string> {
  const { client, orgId, slug, workspaceId, userId, text, repository, signal } = args
  let waited = false
  const connection = await connectToCloudWorkspace({
    client, orgId, workspaceId, signal,
    retryFailedOnEntry: repository === undefined,
    onWorkspace(ws) {
      if (!mayUse(ws, userId, repository)) throw new Error('The workspace is not one for this chat')
      const inLine = isInLine(ws)
      args.onLine?.(inLine ? { workspaceId: ws.id, place: ws.line! } : null)
      // Taken out in the list of who is busy, or on another page: nothing starts it for this message
      if (waited && !inLine && ws.desiredState === 'stopped') throw new ChatProblem({ key: OUT_OF_LINE })
      waited = inLine
    },
    onStatus(status) {
      if (status.kind !== 'failed') return
      if (status.refusedStart) throw status.refusedStart
      const key = workspaceErrorKey(status.code)
      if (key !== WORKSPACE_ERROR_UNKNOWN_KEY) throw new ChatProblem({ key })
      throw Object.assign(new Error(status.code), { code: status.code })
    },
  })
  signal.throwIfAborted()
  const host = createWebHost(connection, {
    createClient: (url, options) => new CloudRpcClient(url, options),
  })
  // A disposed web host intentionally leaves outstanding calls unresolved.
  // Race cancellation so the page always unlocks after a startup timeout.
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(signal.reason) })
  signal.addEventListener('abort', abort, { once: true })
  const checkoutOf = async (name: string): Promise<CloudRepositoryStatus> => {
    for (;;) {
      const status = await host.client.invoke(RPC_CHANNELS.cloudWorkspace.GET_STATUS)
      signal.throwIfAborted()
      const mine = isWorkspaceStatus(status) ? status.repositories.find(one => one.nameWithOwner.toLowerCase() === name.toLowerCase()) : undefined
      if (mine?.state === 'ready') return mine
      if (mine && mine.state !== 'cloning') throw new ChatProblem({ key: repositoryProblemKeys(mine)[0] ?? 'cloud.workspace.startup.disconnected' })
      await new Promise(resolve => setTimeout(resolve, CHECKOUT_POLL_MS))
      signal.throwIfAborted()
    }
  }
  const write = async () => {
    await connectRunner(host.client, isStillComing)
    signal.throwIfAborted()
    const [engine] = await host.api.getWorkspaces()
    if (!engine) throw new Error('Workspace was not initialized')
    await host.api.switchWorkspace(engine.id)
    const checkout = repository === undefined ? null : await checkoutOf(repository)
    const setup = await host.api.getSetupNeeds()
    if (setup.isFullyConfigured || !args.onSession) args.onRunner?.()
    const attachments = await Promise.all((args.files ?? []).map(attachmentOf))
    signal.throwIfAborted()
    const session = await host.api.createSession(engine.id, {
      ...(checkout ? { workingDirectory: checkout.path } : {}),
      ...(args.costLimitUsd ? { costLimitUsd: args.costLimitUsd } : {}),
    })
    signal.throwIfAborted()
    if (setup.isFullyConfigured) {
      const kept = await keepFiles(host, session.id, attachments)
      signal.throwIfAborted()
      const sent = toSend(attachments, kept)
      args.onSession?.(host, session.id)
      if (attachments.length > 0) await host.api.sendMessage(session.id, text, sent.attachments, sent.stored)
      else await host.api.sendMessage(session.id, text)
    } else {
      // A fresh runner may still need a model. Keep the first message in the member's normal runner draft while the
      // existing setup takes over.
      await host.api.setDraft(session.id, {
        text,
        ...(attachments.length > 0 ? { attachments: attachments.map(toStore).map(({ path, name, ...content }) => ({ path, name, content })) } : {}),
      })
    }
    return workspacePath(slug, workspaceId) + '?' + new URLSearchParams({ route: routes.view.allSessions(session.id) })
  }
  let transferred = false
  try {
    const href = await Promise.race([write(), cancelled])
    if (!signal.aborted) transferred = args.keepConnection?.(host, connection.workspace) ?? false
    return href
  } finally {
    signal.removeEventListener('abort', abort)
    if (!transferred) host.dispose()
  }
}

/** Stands before what was said in the chat before, in the message that a workspace gets. */
const BEFORE = '\n\nPrevious discussion for context only:\n'

/** Keep the first execution reply in Cowork. The workspace conversation remains
 * the place to handle approvals, setup, and longer-running tasks. Subscribe
 * before sendMessage because a fast result can arrive before the RPC returns. */
export async function executeInChat({ before = '', ...args }: Omit<FirstMessage, 'onSession' | 'keepConnection'> & { before?: string }) {
  type Result = { answer: string; needsApproval?: boolean }
  let finish!: (result: Result) => void
  const reply = new Promise<Result>(resolve => { finish = resolve })
  // The rules of the organisation did something with the words (CTL-13): this browser keeps them as the workspace does
  let kept: KeptQuestion | undefined
  let unsubscribe: (() => void) | undefined
  let connection: WebHost | undefined
  try {
    const session = await sendFirstMessage({
      ...args,
      text: before ? args.text + BEFORE + before : args.text,
      onSession(host, id) {
        unsubscribe = host.api.onSessionEvent(event => {
          if (event.sessionId !== id) return
          if (event.type === 'user_message' && event.message.underRules) kept = { question: event.message.content.split(BEFORE)[0]!, underRules: event.message.underRules }
          if (event.type === 'text_complete' && !event.isIntermediate && !event.parentToolUseId) finish({ answer: event.text })
          if (event.type === 'permission_request') finish({ answer: '', needsApproval: true })
          if (['error', 'typed_error', 'auth_request', 'interrupted', 'complete'].includes(event.type)) finish({ answer: '' })
        })
      },
      keepConnection(host) {
        if (!unsubscribe) return false
        connection = host
        return true
      },
    })
    if (!connection) return { session }
    const stop = () => finish({ answer: '' })
    const timer = setTimeout(stop, 120_000)
    if (args.signal.aborted) stop()
    else args.signal.addEventListener('abort', stop, { once: true })
    return { session, ...(kept && { kept }), reply: reply.then(result => ({ ...result, ...(kept && { kept }) })).finally(() => {
      clearTimeout(timer)
      args.signal.removeEventListener('abort', stop)
      unsubscribe?.()
      connection?.dispose()
    }) }
  } finally {
    if (!connection) unsubscribe?.()
  }
}
