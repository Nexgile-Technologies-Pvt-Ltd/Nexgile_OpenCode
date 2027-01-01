/** The list of all work (CLI-8) of this process: its chats and its threads, in the desktop app and on a runner. */
import type { ISessionManager } from '../handlers/session-manager-interface'
import { getThreadsService, whenThreadsServiceStarts } from '../threads/service'
import { deliverToChat } from './deliver'
import { WorkHere, type WorkHereDeps } from './here'

type Chats = Pick<ISessionManager, 'chatsNow' | 'onChatEvent' | 'respondToPermission' | 'respondToUserQuestion' | 'sendMessage' | 'getSession'>

/** Null: these chats can not be listed (a stand-in of a test). */
export function workOfProcess(chats: Chats, { home, log }: Pick<WorkHereDeps, 'home' | 'log'>): WorkHere | null {
  if (!chats.chatsNow) return null
  return new WorkHere({
    home,
    log,
    chats: workspaceId => chats.chatsNow!(workspaceId),
    allow: (sessionId, requestId, isAllowed) => chats.respondToPermission(sessionId, requestId, isAllowed, false),
    answer: (sessionId, requestId, answer) => chats.respondToUserQuestion(sessionId, requestId, answer),
    allowThread(workspaceId, projectId, threadId, askId, isAllowed) {
      const { runner } = getThreadsService()
      try {
        runner.answerAsk(workspaceId, projectId, threadId, askId, isAllowed ? 'approve' : 'deny')
        return true
      } catch (error) {
        // It throws for one thing only: somebody was first, or the thread is gone
        log?.warn(`[all-work] an answer came too late: ${error instanceof Error ? error.name : 'error'}`)
        return false
      }
    },
    tellThread: (workspaceId, projectId, threadId, text, author) => getThreadsService().sendToThread(workspaceId, projectId, threadId, text, author ? { author } : undefined),
    hasMessage: async (chatId, sentAs) => (await chats.getSession(chatId))?.messages.some(message => message.sentAs === sentAs) ?? false,
    say: (workspaceId, chatId, text, options) => deliverToChat(chats, workspaceId, chatId, text, options),
  })
}

/** Calls `changed` whenever something of a chat or a thread may have changed; often, and without saying what. */
export function followWork(chats: Chats, changed: () => void): () => void {
  const stopChats = chats.onChatEvent?.(changed)
  let threads: ReturnType<typeof getThreadsService> | undefined
  const stopStart = whenThreadsServiceStarts(service => {
    threads = service
    service.changeListeners.add(changed)
  })
  return () => {
    stopChats?.()
    stopStart()
    threads?.changeListeners.delete(changed)
  }
}
