import { routes } from '@nexgile/app-ui/shared/routes'
import { createWebHost } from '../../host/create-web-host'
import { connectRunner } from '../../host/connection'
import { CloudRpcClient } from '../../host/connectors/cloud-client'
import { connectToCloudWorkspace } from '../../host/connectors/platform'
import { workspacePath } from './agents-model'
import { isPersonalWorkspace } from './personal-workspace'
import type { AgentsClient } from './workspaces-store'

interface StartChat {
  client: AgentsClient
  orgId: string
  slug: string
  workspaceId: string
  userId: string
  text: string
  signal: AbortSignal
  /** The runner answers: what is left is to send the message. */
  onRunner?(): void
}

/** Wake through the normal authenticated gateway. Only the session ID crosses
 * the document reload, never the prompt, credentials, or an auto-send link. */
export async function startPersonalChat(args: StartChat): Promise<string> {
  const { client, orgId, slug, workspaceId, userId, text, signal } = args
  const connection = await connectToCloudWorkspace({
    client, orgId, workspaceId, signal,
    onWorkspace(ws) {
      if (!isPersonalWorkspace(ws, userId) || !ws.cowork?.canRun || ws.repositories.length) throw new Error('Personal workspace unavailable')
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
  // Race cancellation so the composer always unlocks after a startup timeout.
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(signal.reason) })
  signal.addEventListener('abort', abort, { once: true })
  const write = async () => {
    await connectRunner(host.client)
    signal.throwIfAborted()
    args.onRunner?.()
    const [engine] = await host.api.getWorkspaces()
    if (!engine) throw new Error('Workspace was not initialized')
    await host.api.switchWorkspace(engine.id)
    const setup = await host.api.getSetupNeeds()
    signal.throwIfAborted()
    const session = await host.api.createSession(engine.id)
    signal.throwIfAborted()
    // A fresh runner may still need a model. Keep the first prompt in the
    // member's normal runner draft while the existing setup UI takes over.
    if (setup.isFullyConfigured) await host.api.sendMessage(session.id, text)
    else await host.api.setDraft(session.id, { text })
    return workspacePath(slug, workspaceId) + '?' + new URLSearchParams({ route: routes.view.allSessions(session.id) })
  }
  try {
    return await Promise.race([write(), cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
    host.dispose()
  }
}
