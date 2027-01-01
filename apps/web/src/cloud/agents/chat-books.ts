import { platform } from '../../shell/platform'
import type { WebHost } from '../../host/create-web-host'
import { sessionStore } from '../../shell/session'
import { flagsStore } from '../../shell/flags'
import { ChatBook } from './direct-chat'
import { forgetHomeMessage } from './direct-home'

const books = new Map<string, ChatBook>()

/** A message from Home may come before the switches of the organisation were read. */
async function isOn(orgId: string, flag: 'cloud.platform_code_index' | 'cloud.company_map'): Promise<boolean> {
  if (flagsStore.readOffByDefault(orgId, flag) === 'wait') await flagsStore.load(orgId)
  return flagsStore.isSetOn(orgId, flag)
}

sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state !== 'signed-out') return
  books.forEach(book => book.stop())
  books.clear()
  forgetHomeMessage()
})

/** Home and the Cowork renderer share the same in-flight request. */
export function chatBookFor(userId: string, orgId: string) {
  const owner = userId + '/' + orgId
  const book = books.get(owner) ?? new ChatBook(owner, (body, signal) => {
    if (sessionStore.snapshot().session?.user.id !== userId) throw new Error('Signed out')
    return platform.download('ai.cowork', { params: { orgId }, body }, { signal })
  }, () => isOn(orgId, 'cloud.platform_code_index'), () => isOn(orgId, 'cloud.company_map'))
  books.set(owner, book)
  return book
}

/** The live workspace owns all tool approvals. Mirror only the first final
 * answer for the exact private task that was opened from this tab. */
export async function watchTaskReply(host: WebHost, userId: string, orgId: string, path: string, signal: AbortSignal) {
  if (signal.aborted || sessionStore.snapshot().session?.user.id !== userId) return
  const book = chatBookFor(userId, orgId)
  const session = await book.unfinishedTask()
  if (!session || signal.aborted) return
  const address = new URL(session, location.origin)
  const route = address.searchParams.get('route')
  if (address.origin !== location.origin || address.pathname !== path ||
    route !== new URLSearchParams(location.search).get('route')) return
  const id = route?.match(/^allSessions\/session\/([\w-]+)$/)?.[1]
  if (!id) return
  const done = (answer: string) => {
    if (signal.aborted || !answer.trim() || sessionStore.snapshot().session?.user.id !== userId) return
    unsubscribe()
    signal.removeEventListener('abort', unsubscribe)
    void book.finishTask(session, answer)
  }
  const unsubscribe = host.api.onSessionEvent(event => {
    if (event.sessionId === id && event.type === 'text_complete' && !event.parentToolUseId && !event.isIntermediate) done(event.text)
  })
  signal.addEventListener('abort', unsubscribe, { once: true })
  // The task may have finished while the workspace document was loading.
  const transcript = await host.api.getSessionMessages(id).catch(() => null)
  const message = transcript?.messages.find(item => item.role === 'assistant' && !item.isIntermediate && !item.parentToolUseId)
  if (message?.content) done(message.content)
}
