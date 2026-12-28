/**
 * AGT-5: a person's chat history in Ask the agent, as the list and the drawer's tabs show it.
 *
 * - `chatGroups`: the chats in the list's groups: **Pinned** first, then **Today**, **Yesterday** and one group per
 *   earlier day, by each chat's last question or answer (`updatedAt`) in the person's time zone (the browser's).
 *   Within a group, newest first, as the server orders them.
 * - `chatRows`: a group's rows. The chats that one automation started stand in one row, else an automation that runs
 *   on every pull request pushes the person's own chats out of sight.
 * - `chatMark`: the one mark a chat shows, the most pressing first: working (an answer is being written), needs your
 *   input (GRN-2's open Questions card), unread (an answer finished since the person last read it).
 * - The drawer's tabs: the chats the person opened there, at most `MAX_CHAT_TABS`, kept per person, organisation and
 *   project in this browser. Opening a ninth drops the one opened longest ago (never the one being opened).
 * - `chatFileName`: the name a downloaded chat is saved under, from the answer's `Content-Disposition`.
 */
import type { AgentChat } from '@nexgile/platform-client'
import { dayOf } from '../../versions/history-model'

export const MAX_CHAT_TABS = 8

export type ChatGroupKey = 'pinned' | 'today' | 'yesterday' | 'day'

export interface ChatGroup {
  key: ChatGroupKey
  /** `YYYY-MM-DD` in the time zone, for `day` (and today's and yesterday's dates for theirs; '' for pinned). */
  day: string
  chats: AgentChat[]
}

/** Newest first by the last question or answer, then by id, as the server's list. */
function newestFirst(a: AgentChat, b: AgentChat): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** The day before a `YYYY-MM-DD` day. */
export function dayBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const at = new Date(Date.UTC(y!, m! - 1, d!))
  at.setUTCDate(at.getUTCDate() - 1)
  return at.toISOString().slice(0, 10)
}

/** The list's groups (see the module's comment); `timeZone` absent: the browser's. */
export function chatGroups(chats: readonly AgentChat[], opts: { now: Date; timeZone?: string }): ChatGroup[] {
  const today = dayOf(opts.now, opts.timeZone)
  const yesterday = dayBefore(today)
  const seen = new Set<string>()
  const unique = chats.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
  const pinned = unique.filter((c) => c.pinnedAt !== null).sort(newestFirst)
  const groups: ChatGroup[] = pinned.length > 0 ? [{ key: 'pinned', day: '', chats: pinned }] : []
  for (const chat of unique.filter((c) => c.pinnedAt === null).sort(newestFirst)) {
    const day = dayOf(chat.updatedAt, opts.timeZone)
    // a chat whose clock ran ahead of this browser's still counts as today
    const key: ChatGroupKey = day >= today ? 'today' : day === yesterday ? 'yesterday' : 'day'
    const groupDay = key === 'today' ? today : day
    const last = groups[groups.length - 1]
    if (last && last.key === key && last.day === groupDay) last.chats.push(chat)
    else groups.push({ key, day: groupDay, chats: [chat] })
  }
  return groups
}

/** A row of a group: one chat, or the chats that one automation started that day (two at least, newest first). */
export type ChatListRow = { key: string; chat: AgentChat } | { key: string; automation: string; name: string; chats: AgentChat[] }

/** The group's rows, each automation at the place of its newest chat. A pinned chat stands for itself. */
export function chatRows(group: ChatGroup): ChatListRow[] {
  const byAutomation = new Map<string, AgentChat[]>()
  if (group.key !== 'pinned') {
    for (const chat of group.chats) {
      if (!chat.automation) continue
      const chats = byAutomation.get(chat.automation.id)
      if (chats) chats.push(chat)
      else byAutomation.set(chat.automation.id, [chat])
    }
  }
  return group.chats.flatMap((chat): ChatListRow[] => {
    const own = chat.automation && byAutomation.get(chat.automation.id)
    if (!own || own.length < 2) return [{ key: chat.id, chat }]
    return own[0] === chat ? [{ key: `automation:${chat.automation!.id}`, automation: chat.automation!.id, name: chat.automation!.name, chats: own }] : []
  })
}

export type ChatMark = 'working' | 'needsInput' | 'unread'

/** The one mark a chat shows (the most pressing), or null. */
export function chatMark(chat: Pick<AgentChat, 'streaming' | 'needsInput' | 'unread'>): ChatMark | null {
  if (chat.streaming) return 'working'
  if (chat.needsInput) return 'needsInput'
  if (chat.unread) return 'unread'
  return null
}

/** The tabs with `chatId` opened: added at the end, or kept where it is; past the limit, the oldest other one goes. */
export function openChatTab(tabs: readonly string[], chatId: string, max = MAX_CHAT_TABS): string[] {
  if (tabs.includes(chatId)) return [...tabs]
  const next = [...tabs, chatId]
  while (next.length > max) next.splice(next.findIndex((id) => id !== chatId), 1)
  return next
}

/** The tabs without `chatId`, and the tab to show instead when it was the one shown (its right neighbour, else its left). */
export function closeChatTab(tabs: readonly string[], chatId: string): { tabs: string[]; next: string | null } {
  const at = tabs.indexOf(chatId)
  if (at === -1) return { tabs: [...tabs], next: null }
  const rest = tabs.filter((id) => id !== chatId)
  return { tabs: rest, next: rest[at] ?? rest[at - 1] ?? null }
}

/** The tabs' key in `localStorage`: one person's, of one project. */
export function chatTabsKey(scope: { userId: string; orgId: string; projectId: string }): string {
  return `nexgile.specs.agentTabs.${scope.userId}.${scope.orgId}.${scope.projectId}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The kept tabs (ids only, at most the limit); none for a value that is not a list of ids. */
export function readChatTabs(storage: Pick<Storage, 'getItem'> | null, key: string): string[] {
  try {
    const raw = storage?.getItem(key)
    const v = raw ? (JSON.parse(raw) as unknown) : []
    if (!Array.isArray(v)) return []
    return [...new Set(v.filter((x): x is string => typeof x === 'string' && UUID.test(x)))].slice(-MAX_CHAT_TABS)
  } catch {
    return []
  }
}

export function writeChatTabs(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, key: string, tabs: readonly string[]): void {
  try {
    if (tabs.length === 0) storage?.removeItem(key)
    else storage?.setItem(key, JSON.stringify(tabs))
  } catch {
    // a full or blocked storage only loses the convenience
  }
}

/**
 * The chat with which a page that is loaded again begins: of the chats opened here, the one opened last whose agent asked something that
 * nobody answered, or still writes. Null: none of them goes on, and the panel begins with a new chat as ever.
 */
export function chatThatGoesOn(chats: ReadonlyArray<Pick<AgentChat, 'id' | 'streaming' | 'needsInput' | 'archivedAt'>>, tabs: readonly string[]): string | null {
  const goesOn = (id: string) => chats.some((chat) => chat.id === id && chat.archivedAt === null && (chat.needsInput || chat.streaming))
  return tabs.findLast(goesOn) ?? null
}

/** The saved file's name: the answer's `filename*` (any script), its `filename`, or `chat.md`. */
export function chatFileName(header: string | null): string {
  if (header) {
    const star = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1]
    if (star) {
      try {
        const name = decodeURIComponent(star.trim())
        if (name && !/[/\\]/.test(name)) return name
      } catch {
        // a broken encoding: the plain name below
      }
    }
    const plain = /filename="([^"/\\]+)"/.exec(header)?.[1]
    if (plain) return plain
  }
  return 'chat.md'
}

/** The person's time zone (the browser's), for the downloaded file's times; undefined when the browser does not say. */
export function browserTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return zone && /^[A-Za-z0-9_+\-/]{1,64}$/.test(zone) ? zone : undefined
  } catch {
    return undefined
  }
}
