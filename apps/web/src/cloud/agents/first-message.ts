/**
 * The first message of a chat, sent before its workspace shows (docs/cloud/home.md): the runner is woken through the normal
 * authenticated gateway, and the page gets the address of the chat. Only the session's id crosses the document's reload, never
 * the words, credentials or a link that sends by itself.
 *
 * With a repository the chat works in its checkout, once that is there. It starts before anybody trusted the repository:
 * nothing of it is loaded then, and a command asks first (RUN-05), which the chat says above its box.
 */
import { routes } from '@nexgile/app-ui/shared/routes'
import { RPC_CHANNELS, type CloudRepositoryStatus } from '@nexgile/shared/protocol'
import type { Workspace } from '@nexgile/platform-client'
import { connectRunner } from '../../host/connection'
import { CloudRpcClient } from '../../host/connectors/cloud-client'
import { isStillComing } from '../../host/connectors/close-codes'
import { connectToCloudWorkspace } from '../../host/connectors/platform'
import { createWebHost, type WebHost } from '../../host/create-web-host'
import { workspacePath } from './agents-model'
import { attachmentOf } from './chat-files'
import { ChatProblem } from './chat-start'
import { isPersonalWorkspace } from './personal-workspace'
import { isWorkspaceStatus } from './startup-phases'
import { repositoryProblemKeys } from './state-labels'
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

export async function sendFirstMessage(args: FirstMessage): Promise<string> {
  const { client, orgId, slug, workspaceId, userId, text, repository, signal } = args
  const connection = await connectToCloudWorkspace({
    client, orgId, workspaceId, signal,
    onWorkspace(ws) {
      if (!mayUse(ws, userId, repository)) throw new Error('The workspace is not one for this chat')
    },
    onStatus(status) {
      if (status.kind === 'failed') throw status.refusedStart ?? new Error(status.code)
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
      const stored = await Promise.all(attachments.map(one => host.api.storeAttachment(session.id, one)))
      signal.throwIfAborted()
      const sent = attachments.map((one, index) => ({
        ...one, storedPath: stored[index]!.storedPath, markdownPath: stored[index]!.markdownPath,
        mimeType: stored[index]!.mimeType, base64: stored[index]!.resizedBase64 ?? one.base64,
      }))
      args.onSession?.(host, session.id)
      if (attachments.length > 0) await host.api.sendMessage(session.id, text, sent, stored)
      else await host.api.sendMessage(session.id, text)
    } else {
      // A fresh runner may still need a model. Keep the first message in the member's normal runner draft while the
      // existing setup takes over.
      await host.api.setDraft(session.id, {
        text,
        ...(attachments.length > 0 ? { attachments: attachments.map(({ path, name, ...content }) => ({ path, name, content })) } : {}),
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
