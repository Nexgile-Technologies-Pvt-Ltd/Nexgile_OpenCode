/**
 * Messages whose sending failed with the connection (#1113), or got no answer in time. One that never left goes back into the message box at once.
 * One that was under way may have arrived: only the chat as the server has it tells, after the reconnect. Until then it
 * is remembered here, because that chat takes the place of the one on the screen, and the message was gone with it.
 * When the page loads again before that (somebody changed the person's rights: the connection ends, and the page with it), it waits in this tab for
 * the page that comes, which asks the chat as the server has it (`sendsOverReload`). So does a message that was sent while the page was going already.
 */
import type { MessageReplyRef } from '@nexgile/shared/sessions/reply-to'
import type { FileAttachment, Message } from '../../shared/types'
import { keptOverReload } from './kept-over-reload'

export interface FailedSend {
  /** The message in the chat on the screen */
  messageId: string
  /** What was sent, with the context the app added */
  content: string
  /** What the person typed */
  text: string
  attachments?: FileAttachment[]
  replyTo?: MessageReplyRef
  /** The messages with the same words that the page before had seen already; without it, those of the chat on the screen count. */
  seen?: readonly string[]
}

/** The ids of a message: a sent one keeps the id that this page gave it, beside the one of the server. */
const idsOf = ({ id, serverId }: Message): string[] => (serverId ? [id, serverId] : [id])

/** Those of a chat's failed sends that the server does not have (`before`: the chat on the screen, `server`: its own). */
export function undelivered(failed: readonly FailedSend[], before: readonly Message[], server: readonly Message[]): FailedSend[] {
  const known = new Set(before.flatMap(idsOf))
  const has = new Set(server.map(m => m.id))
  /** Each message that arrived stands for one send. */
  const counted = new Set<string>()
  return failed.filter((send) => {
    if (has.has(send.messageId)) return false
    const old = send.seen ? new Set(send.seen) : known
    // A message that the screen has not seen yet: a failed send that did arrive is one of them
    const arrived = server.find(m => m.role === 'user' && m.content === send.content && !old.has(m.id) && !counted.has(m.id))
    if (!arrived) return true
    counted.add(arrived.id)
    return false
  })
}

/**
 * Whether a chat on the screen holds nothing but what the server never got: a first message whose sending failed, and the line that says so. Then an
 * empty answer of the server is the truth about the chat, and no sign that its messages are not read yet.
 */
export const isAllUnsent = (shown: readonly Message[], failed: readonly FailedSend[]): boolean =>
  failed.length > 0 && shown.every(m => m.role === 'error' || m.role === 'warning' || failed.some(send => send.messageId === m.id))

/** How long to wait before each further question; the last one repeats. */
export const ASK_AGAIN_WAITS_MS = [2_000, 5_000, 15_000, 30_000]

export interface SendsToSettle {
  /** Asks for this chat, after `waitMs`, and again until `isOpen` says that it is settled. A question that waits already is asked sooner. */
  settle(sessionId: string, waitMs?: number): void
  stop(): void
}

/**
 * Asks the server for a chat until it has told whether the messages that failed there have arrived. One question is not enough: under load its own answer
 * can fail to come, or come before the server has read the chat, and then the words were neither in the chat nor in the box.
 */
export function sendsToSettle({ isOpen, ask, later = setTimeout, cancel = clearTimeout }: {
  isOpen: (sessionId: string) => boolean
  ask: (sessionId: string) => Promise<unknown>
  later?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  cancel?: (timer: ReturnType<typeof setTimeout>) => void
}): SendsToSettle {
  const waiting = new Map<string, ReturnType<typeof setTimeout>>()
  const asking = new Set<string>()
  /** Counts on with `stop`: a question from before it asks nothing more. */
  let run = 0
  const plan = (sessionId: string, ms: number, tries: number) => {
    const before = waiting.get(sessionId)
    if (before !== undefined) cancel(before)
    waiting.set(sessionId, later(() => {
      waiting.delete(sessionId)
      void question(sessionId, tries)
    }, ms))
  }
  const question = async (sessionId: string, tries: number): Promise<void> => {
    if (asking.has(sessionId) || !isOpen(sessionId)) return
    const mine = run
    asking.add(sessionId)
    await ask(sessionId).catch(() => undefined)
    asking.delete(sessionId)
    // Somebody may have asked for an earlier one meanwhile
    if (mine === run && isOpen(sessionId) && !waiting.has(sessionId)) plan(sessionId, ASK_AGAIN_WAITS_MS[Math.min(tries, ASK_AGAIN_WAITS_MS.length - 1)]!, tries + 1)
  }
  return {
    settle: (sessionId, waitMs = 0) => { if (isOpen(sessionId)) plan(sessionId, waitMs, 0) },
    stop() {
      run++
      waiting.forEach(timer => cancel(timer))
      waiting.clear()
    },
  }
}

export const SENDS_OVER_RELOAD_KEY = 'nexgile:sends-over-reload'

export interface SendsOverReload {
  /** All that failed or has no answer yet, by chat; `shown` has the messages of a chat on the screen. It takes the place of what was kept before. */
  keep(undecided: Iterable<readonly [sessionId: string, sends: readonly FailedSend[]]>, shown: (sessionId: string) => readonly Message[]): void
  /** What the page before kept for this person; it is gone from here afterwards. */
  take(): Array<[sessionId: string, sends: FailedSend[]]>
}

export function sendsOverReload(member: () => string | undefined, storage?: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): SendsOverReload {
  const { write, take } = keptOverReload<FailedSend[]>(SENDS_OVER_RELOAD_KEY, member, storage)
  return {
    keep(undecided, shown) {
      const all: Record<string, FailedSend[]> = {}
      for (const [sessionId, sends] of undecided) {
        const messages = shown(sessionId)
        // The server has told of it: only its answer to the send is not here yet
        const open = sends.filter(send => !messages.some(m => m.id === send.messageId && m.isPending === false))
        if (open.length === 0) continue
        all[sessionId] = [...(all[sessionId] ?? []), ...open.map(send => ({
          ...send,
          seen: send.seen ?? messages.filter(m => m.role === 'user' && m.id !== send.messageId && m.content === send.content).flatMap(idsOf),
        }))]
      }
      // Files can be too large for the tab: then the words go without them
      if (!write(all)) write(Object.fromEntries(Object.entries(all).map(([sessionId, sends]) => [sessionId, sends.map(({ attachments: _files, ...send }) => send)])))
    },
    take: () => Object.entries(take()),
  }
}
