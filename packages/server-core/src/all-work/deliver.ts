/**
 * Words of a person that come from outside of a chat's own page into that chat: from a reader of a shared chat (SHW-4), and from somebody who talks with the
 * agent (EVR-4).
 */
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { outsideMessageText } from '@nexgile/shared/threads/outside'
import type { ISessionManager } from '../handlers/session-manager-interface'
import { getThreadsService, threadsServiceStarted } from '../threads/service'

/**
 * Into the chat, or by its thread, whose record, budget and rules hold for it as for words in its pane. Resolves once the message is kept; one with the same
 * `sentAs` is there already. No command of the app comes this way.
 */
export function deliverToChat(chats: Pick<ISessionManager, 'sendMessage'>, workspaceId: string, chatId: string, text: string, options: SendMessageOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const send = (words: string, given: SendMessageOptions | undefined): Promise<void> => {
      const sent = chats.sendMessage(chatId, words, undefined, undefined, given, undefined, undefined, () => resolve())
      // The turn itself fails in the chat, where it is said; before the message was kept, here
      sent.then(resolve, reject)
      return sent
    }
    const direct = () => { void send(outsideMessageText(text), options).catch(() => undefined) }
    if (!threadsServiceStarted()) return direct()
    getThreadsService().sendFromChat(workspaceId, chatId, text, { options, deliver: send, notSent: reject }).then(isTaken => { if (!isTaken) direct() }, reject)
  })
}
