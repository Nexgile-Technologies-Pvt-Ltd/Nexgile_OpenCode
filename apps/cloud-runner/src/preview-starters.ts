/**
 * How each kind of app is started again, and where a visitor's comment goes (SHW-2): what `preview-apps.ts` and `previews.ts` need of the engine.
 *
 * - `thread-app-<id>`: **Run app** on the thread's card.
 * - `project-<id>`: **Run** on the workstream's page.
 * - a chat's id: the command that was seen in that chat, in the folder it ran in, with the variables of the chat's workstream.
 */
import type { SessionManager } from '@nexgile/server-core/sessions'
import type { PreviewCommentArgs, PreviewCommentResult } from '@nexgile/platform-client/internal'
import type { DevServerHost } from '@nexgile/shared/dev-servers'
import { PREVIEW_DOOR, previewCommentText } from '@nexgile/shared/threads/previews'
import type * as ThreadsPreviews from '@nexgile/server-core/handlers/rpc/threads-previews'
import type { AppStarter } from './preview-apps.ts'

/** Messages that wait in a chat of its own; a comment beyond them is asked to come later. */
const MOST_WAITING = 20

export interface PreviewEngine {
  sessions(): Pick<SessionManager, 'sessions' | 'admitMessage'> | null
  host: DevServerHost
  threads: Pick<typeof ThreadsPreviews, 'previewThread' | 'runPreviewThreadApp' | 'previewProjectRun' | 'previewChatEnv' | 'commentForChat' | 'commentToThread'>
  threadOfApp(owner: string): string | null
  projectOfRun(owner: string): string | null
}

export function starterOf(engine: PreviewEngine, owner: string): AppStarter | 'gone' | null {
  const { threads, host } = engine
  const threadId = engine.threadOfApp(owner)
  if (threadId) {
    const thread = threads.previewThread(threadId)
    if (!thread || thread.isOver) return 'gone'
    // Its machine is not there any more, or it would have been asked: the next message for the thread brings another one
    if (thread.isElsewhere) return null
    return { start: async () => ({ port: (await threads.runPreviewThreadApp(threadId)).port }) }
  }
  const projectId = engine.projectOfRun(owner)
  if (projectId) {
    const project = threads.previewProjectRun(projectId)
    if (!project) return 'gone'
    return { start: async () => (await project.start(host), {}) }
  }
  const chat = engine.sessions()?.sessions.get(owner)
  if (!chat) return 'gone'
  return {
    async start(recipe) {
      if (!recipe) throw new Error('Nobody knows how this app was started.')
      const env = await threads.previewChatEnv(chat)
      await host.start(owner, { command: recipe.command, cwd: recipe.cwd, ...(Object.keys(env).length > 0 && { env }) })
      return {}
    },
  }
}

type Comment = Omit<PreviewCommentArgs, 'again'>

/** A visitor's words as a message of the app's chat, once. */
export function commentTaker(engine: PreviewEngine): (threadId: string | null, comment: Comment) => Promise<PreviewCommentResult> {
  const now = new Map<string, Promise<PreviewCommentResult>>()
  return (threadId, comment) => {
    const before = now.get(comment.id)
    if (before) return before.then(({ state }) => ({ state, isAgain: true }))
    const work = take(engine, threadId, comment).finally(() => now.delete(comment.id))
    now.set(comment.id, work)
    return work
  }
}

async function take(engine: PreviewEngine, threadId: string | null, { id, by, chat: chatId, picture, ...comment }: Comment): Promise<PreviewCommentResult> {
  const text = previewCommentText({ text: comment.text, place: comment.place, hasPicture: picture !== null })
  if (threadId) {
    const state = await engine.threads.commentToThread(threadId, { id, by, text, picture })
    return state === 'again' ? { state: 'sent', isAgain: true } : { state }
  }
  const sessions = engine.sessions()
  const chat = sessions?.sessions.get(chatId)
  if (!sessions || !chat) return { state: 'gone' }
  if (chat.messages.some(message => message.outside?.id === id) || chat.messageQueue.some(waiting => waiting.options?.outside?.id === id)) return { state: 'sent', isAgain: true }
  if (chat.messageQueue.length >= MOST_WAITING) return { state: 'busy' }
  const words = engine.threads.commentForChat(chat, text, picture)
  const wasBusy = chat.isProcessing
  await sessions.admitMessage(chatId, words, [], [], { author: by, outside: { door: PREVIEW_DOOR, id } })
  return { state: wasBusy ? 'queued' : 'sent' }
}
