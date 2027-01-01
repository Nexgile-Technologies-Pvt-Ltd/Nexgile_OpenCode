/**
 * SHW-4: with whom the chats of one workspace are shared, as the **Share** button, the panel and the line under a chat show it. One store for each
 * workspace. It reads a chat that somebody looks at: at once, when the page comes into sight again, and every fifteen seconds while the chat is shared,
 * for who reads along. What is known stays when a read fails; that the person may not share it any more is an answer.
 */
import type { PlatformClient, SharedChat, SharedChatGiveRequest, SharedChatHides, SharedChatLook, SharedChatRule, SharedChatWhom } from '@nexgile/platform-client'
import { NOTHING_HIDDEN } from '@nexgile/platform-client'
import { codeOf, statusOf } from '../../shell/errors'
import { oneReading, type OneReading } from '../../shell/one-reading'

export const READ_MS = 15_000
/** A page that comes into sight reads again, but not twice for one step between two windows. */
const AGAIN_MS = 5_000

export interface SharesOfChat { share: SharedChat | null; most: SharedChatRule }

export interface ShareStoreOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  workspaceId: string
  now?: () => number
  isVisible?: () => boolean
  /** Calls back when the page comes into sight or gets the focus. */
  onSight?: (look: () => void) => () => void
}

const onSightOfPage = (look: () => void) => {
  document.addEventListener('visibilitychange', look)
  window.addEventListener('focus', look)
  return () => {
    document.removeEventListener('visibilitychange', look)
    window.removeEventListener('focus', look)
  }
}

export class ChatShareStore {
  private readonly known = new Map<string, SharesOfChat | 'refused'>()
  private readonly drafts = new Map<string, SharedChatHides>()
  private readonly readings = new Map<string, OneReading<void>>()
  private readonly readAt = new Map<string, number>()
  private readonly listeners = new Set<() => void>()
  /** Counts what was written here: an answer that was asked for before it is older than what is known. */
  private writes = 0
  /** How far the person may share the chats of this workspace: the same for each of them. */
  private most: SharedChatRule | null = null
  private version = 0

  constructor(private readonly o: ShareStoreOptions) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  readonly snapshot = (): number => this.version

  /** Null until it is known. */
  of(chatId: string): SharesOfChat | 'refused' | null {
    return this.known.get(chatId) ?? null
  }

  /** Whether the person can share the chat, or end what is shared of it. What another chat said about the rule counts until this one is read. */
  isOffered(chatId: string): boolean {
    const known = this.of(chatId)
    if (known === null) return this.most !== null && this.most !== 'nobody'
    return known !== 'refused' && (known.most !== 'nobody' || known.share !== null)
  }

  /** What is left out before the chat is shared: it stays when the panel is closed. */
  draftOf(chatId: string): SharedChatHides {
    return this.drafts.get(chatId) ?? NOTHING_HIDDEN
  }
  keepDraft(chatId: string, hides: SharedChatHides): void {
    this.drafts.set(chatId, hides)
    this.tell()
  }

  load(chatId: string): Promise<void> {
    return this.readingOf(chatId).share()
  }

  private readingOf(chatId: string): OneReading<void> {
    const known = this.readings.get(chatId)
    if (known) return known
    const reading = oneReading(() => this.read(chatId))
    this.readings.set(chatId, reading)
    return reading
  }

  /** Reads the chat while somebody looks at it. */
  watch(chatId: string): () => void {
    const { now = Date.now, isVisible = () => document.visibilityState !== 'hidden', onSight = onSightOfPage } = this.o
    const isDue = (after: number) => now() - (this.readAt.get(chatId) ?? -Infinity) >= after
    const look = () => { if (isVisible() && isDue(AGAIN_MS)) void this.load(chatId) }
    look()
    // Counted from the last time it was read, whoever read it: a look every fifteen seconds would show what was true half a minute ago
    const timer = setInterval(() => {
      const known = this.of(chatId)
      if (isDue(READ_MS) && (known === null || (known !== 'refused' && known.share)) && isVisible()) void this.load(chatId)
    }, 1_000)
    const off = onSight(look)
    return () => {
      clearInterval(timer)
      off()
    }
  }

  look(chatId: string, hides: SharedChatHides): Promise<SharedChatLook> {
    return this.o.client.call('sharedChats.look', { params: this.at(chatId), body: { hides } })
  }

  whom(chatId: string, words: string): Promise<SharedChatWhom> {
    return this.o.client.call('sharedChats.whom', { params: this.at(chatId), query: { words } })
  }

  give(chatId: string, body: SharedChatGiveRequest): Promise<SharedChat | null> {
    return this.change(chatId, () => this.o.client.call('sharedChats.give', { params: this.at(chatId), body }))
  }

  /** `revision`: the one that the person saw. */
  hide(chatId: string, hides: SharedChatHides, revision: number): Promise<SharedChat | null> {
    return this.change(chatId, () => this.o.client.call('sharedChats.hide', { params: this.at(chatId), body: { hides, revision } }))
  }

  /** One person or group less. The last one ends it. */
  async take(chatId: string, share: SharedChat, personId: string): Promise<void> {
    await this.change(chatId, async () => {
      const { isOver } = await this.o.client.call('sharedChats.take', { params: { orgId: this.o.orgId, sharedChatId: share.id, personId } })
      return isOver ? null : { ...share, people: share.people.filter(({ id }) => id !== personId) }
    })
    // the answer does not say how it is now, and neither does one that is on its way
    if (this.shareOf(chatId)) await this.readingOf(chatId).anew()
  }

  private at(chatId: string) {
    return { orgId: this.o.orgId, workspaceId: this.o.workspaceId, chatId }
  }

  private shareOf(chatId: string): SharedChat | null {
    const known = this.of(chatId)
    return known === null || known === 'refused' ? null : known.share
  }

  /** What was changed is shown at once. When it was refused, how it is now is read before anybody hears of the refusal. */
  private async change(chatId: string, act: () => Promise<SharedChat | null>): Promise<SharedChat | null> {
    try {
      const share = await act()
      this.writes += 1
      const known = this.of(chatId)
      // Shared again after its end, it leaves out what it left out before
      if (share) this.drafts.set(chatId, share.hides)
      this.set(chatId, { share, most: known === null || known === 'refused' ? this.most ?? 'read' : known.most })
      return share
    } catch (error) {
      this.writes += 1
      await this.read(chatId)
      throw error
    }
  }

  private async read(chatId: string): Promise<void> {
    const { now = Date.now } = this.o
    const before = this.writes
    this.readAt.set(chatId, now())
    try {
      const answer = await this.o.client.call('sharedChats.ofChat', { params: this.at(chatId) })
      if (before !== this.writes) return
      this.most = answer.most
      this.set(chatId, answer)
    } catch (error) {
      const status = statusOf(error)
      if (before === this.writes && (status === 403 || status === 404) && codeOf(error) !== 'feature_disabled') this.set(chatId, 'refused')
    }
  }

  private set(chatId: string, next: SharesOfChat | 'refused'): void {
    const known = this.known.get(chatId)
    // Every fifteen seconds the same answer: nothing is drawn again for it
    if (known !== undefined && JSON.stringify(known) === JSON.stringify(next)) return
    this.known.set(chatId, next)
    this.tell()
  }

  private tell(): void {
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }
}
