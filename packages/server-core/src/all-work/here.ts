/**
 * The chats and threads of the workspaces that this process has, as entries of the list of all work (CLI-8): all workspaces of a computer in
 * the desktop app, the one of a runner in the cloud. It is read anew each time, so it says what is, whatever was missed; and it takes a
 * person's answer to what one of them asks.
 */
import { statSync } from 'node:fs'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { THREAD_WORDS, WORK_LIMITS, type WorkAnswer, type WorkAnswerResult, type WorkEntry, type WorkKind, type WorkTellResult } from '@nexgile/shared/all-work/types'
import { projectThreadsPaths, readThreadsIndex } from '@nexgile/shared/threads'
import type { ThreadsIndex } from '@nexgile/shared/threads/types'
import type { UserQuestionAnswer } from '@nexgile/shared/protocol'
import type { MessageAuthor } from '@nexgile/core/types'
import type { ChatNow } from '../sessions/session-manager/all-work'
import { askOfChat, chatEntry, line, threadEntry, type Where } from './entries'
import { LastWords } from './last-words'
import { FoldersInGit } from './repository'

const MARKS = 1_000
/** What the name of a message begins with that came out of a talk. */
const TOLD = 'talk:'

export interface WorkspaceHere {
  id: string
  name: string
  root: string
}

export interface WorkHereDeps {
  chats(workspaceId: string): ChatNow[]
  /** Answers what a chat asks in the middle of a turn. False: it is no longer asked. */
  allow(sessionId: string, requestId: string, isAllowed: boolean): boolean
  answer(sessionId: string, requestId: string, answer: UserQuestionAnswer): boolean
  /** The same of a thread. */
  allowThread(workspaceId: string, projectId: string, threadId: string, askId: string, isAllowed: boolean): boolean
  tellThread(workspaceId: string, projectId: string, threadId: string, text: string, author?: MessageAuthor): Promise<unknown>
  /** Whether the chat has a message that came under this name. */
  hasMessage(chatId: string, sentAs: string): Promise<boolean>
  /** Brings a person's words into a chat, also into that of a thread. Resolves once they are kept there. */
  say(workspaceId: string, chatId: string, text: string, options: { author?: MessageAuthor; sentAs: string }): Promise<void>
  /** The person's own folder, for `~/billing`; null where folders say nothing to a person. */
  home: string | null
  log?: { warn(message: string): void }
  now?: () => number
}

interface Found {
  entry: WorkEntry
  chat: ChatNow | undefined
}

export class WorkHere {
  private readonly words = new LastWords()
  private readonly git: FoldersInGit
  private readonly indexes = new Map<string, { stamp: string; index: ThreadsIndex | null }>()
  private readonly now: () => number
  /** Since when a chat asks what it asks, by its workspace: the question itself does not say. */
  private readonly asked = new Map<string, Map<string, number>>()
  /** What was answered, or is being: two people who press at once are one answer. An entry says a moment later that it asks no more. */
  private readonly answered = new Set<string>()
  /** Messages on their way, by their name. */
  private readonly telling = new Map<string, Promise<void>>()

  constructor(private readonly o: WorkHereDeps) {
    this.now = o.now ?? Date.now
    this.git = new FoldersInGit(this.now)
  }

  /** What waits and works first, then what changed last; at most `WORK_LIMITS.entries`. */
  async entries(workspace: WorkspaceHere): Promise<WorkEntry[]> {
    const entries = (await this.find(workspace)).map(({ entry }) => entry)
    if (entries.length <= WORK_LIMITS.entries) return entries
    const rank = ({ isWaiting, state }: WorkEntry) => (isWaiting ? 0 : state === 'works' || state === 'queued' ? 1 : 2)
    return entries.sort((a, b) => rank(a) - rank(b) || (a.changedAt < b.changedAt ? 1 : -1)).slice(0, WORK_LIMITS.entries)
  }

  /** `over`: it is gone, somebody was first, or it asks for something else by now. */
  async answer(workspace: WorkspaceHere, kind: WorkKind, id: string, askId: string, answer: WorkAnswer, author?: MessageAuthor): Promise<WorkAnswerResult> {
    const found = (await this.find(workspace)).find(({ entry }) => entry.kind === kind && entry.id === id)
    const ask = found?.entry.ask
    const mark = `${kind}/${id}/${askId}`
    if (!found || !ask || ask.id !== askId || this.answered.has(mark)) return 'over'
    // What is not shown whole in the list is not answered there, whoever asks
    if (ask.kind === 'open' || ('text' in answer) !== (ask.kind === 'question')) return 'over'
    this.answered.add(mark)
    if (this.answered.size > MARKS) this.answered.delete(this.answered.values().next().value!)
    try {
      return (await this.give(workspace, found, askId, answer, author)) ? 'taken' : 'over'
    } catch (error) {
      this.answered.delete(mark)
      throw error
    }
  }

  /**
   * EVR-4: a person's message to a chat or a thread, from where they talk. `key`: the same again is one message. `not_begun`: a thread that waits for its
   * turn has no chat yet.
   */
  async tell(workspace: WorkspaceHere, kind: WorkKind, id: string, key: string, text: string, author?: MessageAuthor): Promise<WorkTellResult> {
    const found = (await this.find(workspace)).find(({ entry }) => entry.kind === kind && entry.id === id)
    if (!found || !text.trim()) return 'gone'
    if (!found.chat) return kind === 'thread' && found.entry.state === 'queued' ? 'not_begun' : 'gone'
    const [chatId, sentAs] = [found.chat.id, `${TOLD}${key}`]
    // Two at once are one. Whether it is there already is asked before the thread hears of it, which would begin a turn for words that it has
    const running = this.telling.get(sentAs)
    if (running) await running
    else {
      const sending = this.o.hasMessage(chatId, sentAs).then(isThere => (isThere ? undefined : this.o.say(workspace.id, chatId, text.trim(), { ...(author ? { author } : {}), sentAs })))
      this.telling.set(sentAs, sending)
      try {
        await sending
      } finally {
        this.telling.delete(sentAs)
      }
    }
    return 'taken'
  }

  private async give({ id: workspaceId }: WorkspaceHere, { entry, chat }: Found, askId: string, answer: WorkAnswer, author?: MessageAuthor): Promise<boolean> {
    const isInChat = !!chat && askOfChat(chat.asks)?.id === askId
    if ('isAllowed' in answer) {
      if (entry.kind === 'chat') return this.o.allow(entry.id, askId, answer.isAllowed)
      return this.o.allowThread(workspaceId, entry.project!.id, entry.id, askId, answer.isAllowed)
    }
    const text = answer.text.trim()
    if (!text) return false
    if (isInChat) {
      const [asked] = chat.asks.pendingUserQuestions ?? []
      const isLabel = asked?.kind === 'questions' && asked.questions[0]?.options.some(({ label }) => label.trim() === text)
      return this.o.answer(chat.id, askId, { action: 'answer', ...(isLabel ? { answers: [[text]] } : { text }) })
    }
    if (chat?.waitedFor?.id === askId) {
      await this.o.say(workspaceId, chat.id, text, { ...(author ? { author } : {}), sentAs: `${TOLD}${askId}` })
      return true
    }
    if (entry.kind !== 'thread' || !askId.startsWith(THREAD_WORDS)) return false
    await this.o.tellThread(workspaceId, entry.project!.id, entry.id, text, author)
    return true
  }

  private async find({ id, root }: WorkspaceHere): Promise<Found[]> {
    const now = this.now()
    const chats = this.sinceAsked(id, this.o.chats(id), now)
    const byId = new Map(chats.map(chat => [chat.id, chat]))
    const projects = loadWorkspaceProjects(root)
    const names = new Map(projects.map(({ config }) => [config.id, { id: config.id, name: line(config.name, WORK_LIMITS.title) ?? config.slug }]))
    /** Chats that a thread or a coordinator has. */
    const taken = new Set<string>()
    const found: Found[] = []
    for (const { config } of projects) {
      const index = this.indexOf(root, config.slug)
      if (!index) continue
      if (index.coordinatorSessionId) taken.add(index.coordinatorSessionId)
      for (const thread of index.threads) if (thread.sessionId) taken.add(thread.sessionId)
      if (config.archivedAt) continue
      for (const thread of index.threads) {
        const chat = thread.sessionId ? byId.get(thread.sessionId) : undefined
        const where = this.where(thread.workDir ?? thread.worktree ?? thread.folder, thread.folder)
        found.push({ chat, entry: threadEntry(thread, index.threads, names.get(config.id)!, chat, { ...where, branch: thread.branch ?? where.branch }, now) })
      }
    }
    const listed = chats.filter(chat => !chat.isHidden && !chat.isEmpty && !taken.has(chat.id) && (!chat.parentId || !byId.has(chat.parentId) || askOfChat(chat.asks)))
    const last = await this.words.of(root, listed)
    for (const chat of listed) found.push({ chat, entry: chatEntry(chat, (chat.projectId && names.get(chat.projectId)) || null, this.where(chat.folder, chat.folder), last.get(chat.id) ?? null, now) })
    return found
  }

  /** A chat that asks in the middle of a turn is as it is since it asks, not since the turn began. */
  private sinceAsked(workspaceId: string, chats: readonly ChatNow[], now: number): ChatNow[] {
    const before = this.asked.get(workspaceId)
    const since = new Map<string, number>()
    this.asked.set(workspaceId, since)
    return chats.map(chat => {
      const ask = askOfChat(chat.asks)
      if (!ask) return chat
      const mark = `${chat.id}/${ask.id}`
      since.set(mark, before?.get(mark) ?? now)
      return { ...chat, changedAt: since.get(mark)! }
    })
  }

  /** `works`: the folder it works in; `known`: the one that the person knows. */
  private where(works: string | null, known: string | null): Where {
    const at = this.git.of(works)
    const { repository, branch } = at.repository || works === known ? at : { ...this.git.of(known), branch: at.branch }
    return { repository: line(repository, WORK_LIMITS.place), folder: this.shortFolder(known), branch: line(branch, WORK_LIMITS.place) }
  }

  private shortFolder(folder: string | null): string | null {
    const { home } = this.o
    return home === null || !folder ? null : shortFolder(folder, home)
  }

  /** The threads of a workstream, read again when their file changed; null when it can not be read. */
  private indexOf(root: string, slug: string): ThreadsIndex | null {
    const path = projectThreadsPaths(root, slug).threads
    let stamp = 'none'
    try {
      const { mtimeMs, size, ino } = statSync(path)
      stamp = `${mtimeMs}/${size}/${ino}`
    } catch {
      // A workstream without threads
    }
    const before = this.indexes.get(path)
    if (before?.stamp === stamp) return before.index
    let index: ThreadsIndex | null = null
    try {
      index = readThreadsIndex(root, slug)
    } catch (error) {
      this.o.log?.warn(`[all-work] the threads of ${slug} can not be read: ${error instanceof Error ? error.name : 'error'}`)
      // Written by a newer version, or broken: what was read last stays
      index = before?.index ?? null
    }
    this.indexes.set(path, { stamp, index })
    return index
  }
}

/** A folder as a person knows it: `~/billing` for one of their own, else its path, without its beginning when it is very long. */
export function shortFolder(folder: string, home: string, isWindows = process.platform === 'win32'): string {
  // Windows writes one folder in several ways: `c:/users/mia` is `C:\Users\Mia`
  const same = (path: string) => (isWindows ? path.replaceAll('/', '\\').toLowerCase() : path)
  const own = home.replace(isWindows ? /[\\/]+$/ : /\/+$/, '')
  const rest = same(folder).startsWith(same(own)) ? folder.slice(own.length) : null
  const isIn = rest !== null && (rest === '' || rest.startsWith('/') || (isWindows && rest.startsWith('\\')))
  const short = isIn ? `~${rest}` : folder
  return short.length <= WORK_LIMITS.place ? short : `…${short.slice(1 - WORK_LIMITS.place)}`
}
