/**
 * The chats of a thread that works on a machine of its own, told from one machine to the other (MCH-2): `ToldChats` on the thread's
 * machine finds what changed since the workspace said yes, `HeardChats` in the workspace puts it into the chats there.
 *
 * A chat's messages change at its end, almost always: a tool's result comes into its row, a text ends. So each look compares the last
 * messages, and all of them now and then (`whole`), which finds a reaction on an old message or a chat that was cut back.
 */
import type { Message } from '@nexgile/core/types'
import type { SessionManager } from '../../sessions/SessionManager'
import { CHAT_PART_CHARS, type ChatNews } from './protocol'

export type FarChats = Pick<SessionManager, 'sessionIdsOf' | 'sessionPicture' | 'takeFarSession' | 'restFarSession' | 'keepFarSession' | 'farThreadOf' | 'getSession' | 'flushSession' | 'waitForSessionsLoaded' | 'showWaitingInFarSession'>

/** How many messages at the end of a chat each look compares. */
const TAIL = 40

interface Told {
  /** The number of the news that the workspace said yes to last. */
  number: number
  /** The messages it has, as they were written. */
  texts: string[]
  /** The rest of the chat as it was told. */
  picture: string
  /** The chat was told in parts, and the last part is not told yet. */
  isPart: boolean
}

interface Sent { news: ChatNews; texts: string[]; picture: string }

export class ToldChats {
  private readonly told = new Map<string, Told>()
  private sent: Sent[] = []

  constructor(private readonly sessions: Pick<FarChats, 'sessionIdsOf' | 'sessionPicture'>, private readonly workspaceId: string) {}

  /** What changed. It counts as told once `said` was called; without that it is found again. `whole`: old messages are compared too. */
  news(whole: boolean): ChatNews[] {
    this.sent = []
    let room = CHAT_PART_CHARS
    for (const id of this.sessions.sessionIdsOf(this.workspaceId)) {
      if (room <= 0) break
      const now = this.sessions.sessionPicture(id)
      if (!now) continue
      const known = this.told.get(id)
      const picture = JSON.stringify(now.picture)
      const from = known ? firstChange(known.texts, now.messages, whole) : 0
      if (known && !known.isPart && from === now.messages.length && from === known.texts.length && picture === known.picture) continue
      const texts: string[] = []
      for (let i = from; i < now.messages.length && (room > 0 || texts.length === 0); i++) {
        const text = JSON.stringify(now.messages[i])
        texts.push(text)
        room -= text.length
      }
      const isPart = from + texts.length < now.messages.length
      const news: ChatNews = {
        picture: now.picture, after: known?.number ?? 0, number: (known?.number ?? 0) + 1, from,
        // as they were written just now: the chat goes on while the news is on its way
        messages: texts.map(text => JSON.parse(text) as Message), ...(isPart ? { more: true as const } : {}),
      }
      this.sent.push({ news, texts, picture })
    }
    return this.sent.map(sent => sent.news)
  }

  /** The workspace said yes to the last news, but for the chats in `again`, which it wants from their start. */
  said(again: readonly string[] = []): void {
    for (const { news, texts, picture } of this.sent) {
      const before = this.told.get(news.picture.id)?.texts ?? []
      this.told.set(news.picture.id, { number: news.number, texts: [...before.slice(0, news.from), ...texts], picture, isPart: !!news.more })
    }
    this.sent = []
    for (const id of again) this.told.delete(id)
  }

  /** Another workspace process listens now: everything is told from the start. */
  startOver(): void {
    this.told.clear()
    this.sent = []
  }

  /** The chats that the workspace has whole. */
  isTold(): boolean {
    return [...this.told.values()].every(chat => !chat.isPart)
  }
}

/** The first message that is not as it was told. */
function firstChange(told: readonly string[], now: readonly Message[], whole: boolean): number {
  const both = Math.min(told.length, now.length)
  let from = whole ? 0 : Math.max(0, both - TAIL)
  while (from < both && told[from] === JSON.stringify(now[from])) from++
  return from
}

export class HeardChats {
  private readonly heard = new Map<string, { number: number; parts?: Message[] }>()

  constructor(private readonly sessions: Pick<FarChats, 'takeFarSession' | 'sessionPicture'>, private readonly workspaceId: string) {}

  /** Puts `news` into the chats of the workspace. Returns those that have to be told from their start. */
  take(threadId: string, news: readonly ChatNews[]): string[] {
    const again: string[] = []
    for (const chat of news) {
      const { id } = chat.picture
      if (this.takeOne(threadId, chat)) continue
      this.heard.delete(id)
      again.push(id)
    }
    return again
  }

  private takeOne(threadId: string, news: ChatNews): boolean {
    const { picture, after, number, from, more } = news
    const known = this.heard.get(picture.id)
    if (after !== 0 && known?.number !== after) return false
    // Told in parts: the chat stays as it was until all of it is here
    const parts = after === 0 ? [] : known?.parts ?? (more ? [...this.sessions.sessionPicture(picture.id)?.messages ?? []] : undefined)
    if (parts) {
      if (parts.length < from) return false
      parts.length = from
      parts.push(...news.messages)
      this.heard.set(picture.id, { number, ...(more ? { parts } : {}) })
      return more ? true : this.sessions.takeFarSession(this.workspaceId, { threadId, picture, from: 0, messages: parts })
    }
    if (!this.sessions.takeFarSession(this.workspaceId, { threadId, picture, from, messages: news.messages })) return false
    this.heard.set(picture.id, { number })
    return true
  }

  forget(sessionIds: readonly string[]): void {
    for (const id of sessionIds) this.heard.delete(id)
  }
}
