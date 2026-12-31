/** A single first send per tab, including when the user switches products while a runner wakes. */
import { useSyncExternalStore } from 'react'
import type { Workspace } from '@nexgile/platform-client'
import type { WebHost } from '../../host/create-web-host'
import { platform } from '../../shell/platform'
import { currentPath, normalisePath, workspaceVisibility } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { ChatStarter, type ChatRequest, type ChatStartDeps } from './chat-start'

export const starter = new ChatStarter()
// The page that takes the connection installs its own ConnectionWatch and disposes it on unmount.
// Keep it only for the route transition. A tab switch, a different request or sign-out must not leak it.
let ready: { host: WebHost; workspace: Workspace; request: ChatRequest; timer: ReturnType<typeof setTimeout> } | undefined

function discardConnection() {
  if (!ready) return
  clearTimeout(ready.timer)
  ready.host.dispose()
  ready = undefined
}

// Fast replies can beat the renderer bundle. Display only this session's
// completed assistant text until the normal transcript takes over.
function watchFirstReply(host: WebHost, request: ChatRequest, sessionId: string) {
  const stop = host.api.onSessionEvent(event => {
    if (event.type === 'text_complete' && event.sessionId === sessionId && !event.isIntermediate && !event.parentToolUseId) {
      starter.showReply(request, event.text)
    }
  })
  const unsubscribe = starter.subscribe(() => {
    const state = starter.getSnapshot()
    if (state?.request === request && !state.problem && !state.reply) return
    stop()
    unsubscribe()
  })
}

starter.subscribe(() => {
  if (ready && ready.request !== starter.getSnapshot()?.request) discardConnection()
})

export function takeChatConnection(orgId: string, workspaceId: string) {
  const chat = starter.getSnapshot()
  const userId = sessionStore.snapshot().session?.user.id
  if (!ready || !userId || !chat?.href || ready.request !== chat.request ||
    chat.request.owner !== `${userId}/${orgId}` || ready.workspace.id !== workspaceId ||
    normalisePath(chat.href) !== currentPath() || ready.host.client.getConnectionState().status !== 'connected') return
  const { host, workspace, timer } = ready
  clearTimeout(timer)
  ready = undefined
  return { host, workspace }
}

sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state === 'signed-out') starter.forget()
})

export function chatDeps(orgId: string, slug: string, userId: string, mayCreate: boolean): ChatStartDeps {
  return {
    workspace: async (request, signal) => {
      const [{ openChatWorkspace }, { workspacesStoreFor }] = await Promise.all([import('./chat-workspace'), import('./workspaces-store')])
      signal.throwIfAborted()
      return openChatWorkspace({ client: platform, store: workspacesStoreFor(orgId), userId, mayCreate, request, signal })
    },
    send: async ({ workspace, request, signal, onStep, onLine }) => {
      // Loading Home alone should never load the runner client.
      const { sendFirstMessage } = await import('./first-message')
      signal.throwIfAborted()
      return sendFirstMessage({
        client: platform, workspaceId: workspace.id, orgId, slug, userId, text: request.text, files: request.files,
        repository: request.repository?.fullName, costLimitUsd: request.settings.limitUsd, signal, onLine, onRunner: () => onStep('message'),
        onSession: request.fromHome ? (host, id) => watchFirstReply(host, request, id) : undefined,
        keepConnection(host, connected) {
          // Only a first visit from Home needs a host. An already mounted Cowork has its own.
          if (!request.fromHome || request.repository || starter.getSnapshot()?.request !== request ||
            !workspaceVisibility.isActive() || currentPath() !== `/o/${encodeURIComponent(slug)}/agents/open`) return false
          discardConnection()
          ready = { host, workspace: connected, request, timer: setTimeout(discardConnection, 15_000) }
          return true
        },
      })
    },
  }
}

export function useHomeChat(orgId: string, userId: string | undefined) {
  const state = useSyncExternalStore(starter.subscribe, starter.getSnapshot, starter.getSnapshot)
  return state?.request.fromHome && state.request.owner === `${userId}/${orgId}` ? state : null
}
