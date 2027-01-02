/**
 * SHW-4: the chats of this process that are shared alone, the chat of a thread among them (docs/cloud/share-a-chat.md): what each one is now, and
 * what their readers write and answer.
 *
 * What a reader writes comes from outside of the workspace (`MessageOutside`): it is no command, it steers no turn that somebody else began, and its turn
 * does what `@nexgile/shared/agent/shared-chat-guard` lists and nothing else.
 */
import { join } from 'node:path'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { SHARED_CHAT_DOOR } from '@nexgile/shared/threads/shared-chat'
import { getProjectThreadsPath } from '@nexgile/shared/threads/storage'
import { threadWaitNow } from '@nexgile/shared/threads/approvals'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { THREAD_WORDS } from '@nexgile/shared/all-work/types'
import type { SharedChatAsk } from '@nexgile/platform-client'
import type { ISessionManager } from '../handlers/session-manager-interface'
import type { ChatReader } from '../sessions/session-manager/shared-chats'
import { getThreadsService, threadsServiceStarted } from '../threads/service'
import { PASTED_FILES_DIR } from '../threads/attached-files'
import { deliverToChat } from '../all-work/deliver'
import { FoldersInGit } from '../all-work/repository'
import type { ChatToShare } from './entries.ts'

type Chats = Pick<ISessionManager, 'chatToShare' | 'lastTurnOfReader' | 'answerOfReader' | 'sendMessage' | 'personsOf'>

export interface SharedChatsHere {
  /** Null: the workspace has no such chat (any more). */
  chat(workspaceId: string, chatId: string): Promise<ChatToShare | null>
  /** Resolves once the message is kept in the chat. The same one again is there already. */
  say(workspaceId: string, chatId: string, words: { id: string; text: string; from: ChatReader }): Promise<'taken' | 'gone'>
  answer(workspaceId: string, chatId: string, askId: string, answer: { text: string } | { choices: string[][] }, by: ChatReader): Promise<'taken' | 'over'>
}

const REPORT_TOOL = /(^|__)report_to_project$/

function askOfThread(thread: ThreadRecord): SharedChatAsk | null {
  const wait = threadWaitNow(thread)
  if (!wait) return null
  if (!wait.question) return { kind: 'member' }
  const { text, suggestions } = wait.question
  return { kind: 'question', id: `${THREAD_WORDS}${wait.id}`, questions: [{ header: '', text, isMultiple: false, choices: suggestions.map(label => ({ label, description: '' })) }] }
}

/** Null: these chats can not be shared (a stand-in of a test). */
export function sharedChatsOfProcess(chats: Chats): SharedChatsHere | null {
  if (!chats.chatToShare) return null
  const git = new FoldersInGit()
  const threadOf = (workspaceId: string, chatId: string) => (threadsServiceStarted() ? getThreadsService().threadOfSession(workspaceId, chatId) : undefined)
  /** Waits that a reader has just answered: two who press at once are one answer. Later the thread says that it goes on. */
  const answered = new Map<string, string>()

  const deliver = (workspaceId: string, chatId: string, text: string, options: SendMessageOptions) => deliverToChat(chats, workspaceId, chatId, text, options)

  const wordsOf = (id: string, { id: person, name, mayChange }: ChatReader): SendMessageOptions =>
    ({ author: { id: person, name }, outside: { door: SHARED_CHAT_DOOR, id, ...(mayChange ? { mayChange: true as const } : {}) }, sentAs: `shared:${id}` })

  return {
    async chat(workspaceId, chatId) {
      const found = await chats.chatToShare!(workspaceId, chatId)
      const ofThread = found ? threadOf(workspaceId, chatId) : undefined
      const thread = ofThread?.thread
      // The chats of helpers and of the app's own work are in no list: nobody shares them
      if (!found || (found.isHidden && !thread)) return null
      const { isHidden: _, ...chat } = found
      const folder = thread?.workDir ?? thread?.worktree ?? chat.folder ?? thread?.folder ?? null
      const at = git.of(folder)
      const { repository } = at.repository ? at : git.of(thread?.folder)
      const { pr } = thread ?? {}
      const waits = thread && !chat.ask ? askOfThread(thread) : null
      return {
        ...chat,
        folder,
        outsideFolder: ofThread ? join(getProjectThreadsPath(chat.workspaceRoot, ofThread.slug), PASTED_FILES_DIR) : null,
        title: thread?.title || chat.title,
        isWorking: chat.isWorking || !!thread?.running,
        ask: chat.ask ?? waits,
        askedBy: waits ? chat.messages.findLast(({ role, toolName }) => role === 'tool' && REPORT_TOOL.test(toolName ?? ''))?.id ?? null : chat.askedBy,
        repository,
        branch: thread?.branch ?? at.branch,
        pullRequest: pr ? { number: pr.number, url: pr.url, state: pr.state } : chat.pullRequest,
      }
    },

    async say(workspaceId, chatId, { id, text, from }) {
      const chat = await this.chat(workspaceId, chatId)
      if (!chat) return 'gone'
      if (chat.messages.some(({ outside }) => outside?.id === id)) return 'taken'
      await deliver(workspaceId, chatId, text, wordsOf(id, from))
      return 'taken'
    },

    async answer(workspaceId, chatId, askId, answer, by) {
      const chat = await this.chat(workspaceId, chatId)
      if (chat?.ask?.kind !== 'question' || chat.ask.id !== askId) return 'over'
      if (!askId.startsWith(THREAD_WORDS)) return chats.answerOfReader!(chatId, askId, answer, by) ? 'taken' : 'over'

      const isOwn = 'text' in answer
      const text = isOwn ? answer.text : answer.choices[0]?.[0]
      const isOffered = isOwn || (answer.choices.length === 1 && answer.choices[0]!.length === 1 && chat.ask.questions[0]!.choices.some(({ label }) => label === text))
      if (!text || !isOffered || answered.get(chatId) === askId) return 'over'
      answered.set(chatId, askId)
      const { id, name } = by
      // A choice is in the words of the agent, and whoever it works for asked for them. Of a turn that answered a reader nobody knows whose words they are
      const lastReader = chats.lastTurnOfReader?.(chatId)
      const isTheirs = isOwn || !!lastReader
      const options: SendMessageOptions = isTheirs
        ? wordsOf(askId, { ...by, mayChange: by.mayChange && (isOwn || lastReader!.mayChange) })
        : { author: { id, name }, actsFor: chats.personsOf?.(chatId) ?? [], sentAs: `shared:${askId}` }
      try {
        await deliver(workspaceId, chatId, text, options)
      } catch (error) {
        answered.delete(chatId)
        throw error
      }
      return 'taken'
    },
  }
}
