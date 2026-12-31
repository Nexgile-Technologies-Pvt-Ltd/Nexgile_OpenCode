/**
 * Who is in a document, from SPC-02's awareness (SPC-03 step 6): the server sets each state's `user` to the person's
 * id, display name and colour, so the page shows what it says. A person with two tabs open counts once. Also the
 * polite announcement of where others edit ("Asha is editing Requirement 2"), at most once per 10 s, the outline's
 * headings, and the awareness the remote carets are drawn from (`coalescedAwareness`). Pure, so it is tested without
 * a browser.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N } from '@nexgile/spec-editor'
import { isWholeCriteriaHeading } from '@nexgile/spec-model/requirement-form'

export interface PresentPerson {
  id: string
  name: string
  color: string
  self: boolean
}

/** At most this many avatars; the rest are counted. */
export const MAX_AVATARS = 8

function userOf(state: unknown): { id: string; name: string; color: string } | null {
  const user = (state as { user?: unknown } | null)?.user as { id?: unknown; name?: unknown; color?: unknown } | undefined
  if (!user || typeof user.id !== 'string' || user.id === '') return null
  return {
    id: user.id,
    name: typeof user.name === 'string' && user.name.trim() ? user.name.slice(0, 100) : '?',
    color: typeof user.color === 'string' ? user.color : '',
  }
}

/**
 * The people of `states` (awareness client id → state), each once, the person themself first. The person's own
 * entry comes from their own client id (the server's name for them may not have come back yet), else from `self`.
 */
export function presentPeople(states: ReadonlyMap<number, unknown>, selfClientId: number, self: { id: string; name: string; color: string }): PresentPerson[] {
  const people = new Map<string, PresentPerson>()
  people.set(self.id, { ...self, self: true })
  for (const [clientId, state] of states) {
    const user = userOf(state)
    if (!user) continue
    if (clientId === selfClientId || user.id === self.id) continue
    if (!people.has(user.id)) people.set(user.id, { ...user, self: false })
  }
  return [...people.values()]
}

export { initialsOf } from '../../initials'

// ── Outline ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OutlineEntry {
  level: number
  text: string
  /** Where the heading starts in the editor's document. */
  pos: number
}

/** What each heading says: one that nobody changed is the same object in the next text, and the outline is read again for each key and each move of a caret. */
const headingTexts = new WeakMap<ProseMirrorNode, string>()

/** A heading's text as the Markdown copy has it: a pending suggested insertion is not part of it yet (SPC-04). */
function headingText(node: ProseMirrorNode): string {
  const known = headingTexts.get(node)
  if (known !== undefined) return known
  let text = ''
  node.descendants((child) => {
    if (child.isText && !child.marks.some((m) => m.type.name === N.suggestionInsert)) text += child.text ?? ''
  })
  headingTexts.set(node, text)
  return text
}

/**
 * The document's headings, in order (headings inside lists or quotes are not part of the outline). On the page of a feature
 * the outline ends at its requirements: the **Acceptance Criteria** below each says the same every time (DPH-1).
 */
export function outlineOf(doc: ProseMirrorNode, kind?: string): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  doc.forEach((node, offset) => {
    if (node.type.name !== N.heading) return
    const text = headingText(node).trim()
    if (text && !(kind === 'feature' && isWholeCriteriaHeading(text))) entries.push({ level: Number(node.attrs.level) || 1, text: text.slice(0, 200), pos: offset })
  })
  return entries
}

/** Where the text begins: after its front matter, which says something about the document and is no part of it. */
export function textStartOf(doc: ProseMirrorNode): { pos: number; node: ProseMirrorNode | null } {
  const first = doc.firstChild
  return first?.type.name === N.frontMatter ? { pos: first.nodeSize, node: doc.childCount > 1 ? doc.child(1) : null } : { pos: 0, node: first }
}

/** The words of the level 1 heading that the text begins with, or null; undefined while there is no text yet. */
export function firstHeadingOf(doc: ProseMirrorNode): string | null | undefined {
  const { pos, node } = textStartOf(doc)
  if (!node) return pos > 0 ? null : undefined
  if (pos === 0 && doc.childCount === 1 && node.content.size === 0) return undefined
  return node.type.name === N.heading && Number(node.attrs.level) === 1 ? headingText(node).trim() : null
}

/** The heading a position is under (the nearest one before it), or null before the first. */
export function sectionAt(outline: readonly OutlineEntry[], pos: number): string | null {
  let found: string | null = null
  for (const entry of outline) {
    if (entry.pos > pos) break
    found = entry.text
  }
  return found
}

// ── Announcements ───────────────────────────────────────────────────────────────────────────────────────────────

/** At most one announcement of others' carets every 10 s. */
export const ANNOUNCE_EVERY_MS = 10_000

export interface CaretAnnouncer {
  /** Where each person was last announced. */
  readonly where: Map<string, string>
  lastAt: number
}

export function createAnnouncer(): CaretAnnouncer {
  return { where: new Map(), lastAt: Number.NEGATIVE_INFINITY }
}

/**
 * The announcement to make now, if any: the first person whose caret moved to another section since they were last
 * announced, when the last announcement is 10 s old.
 */
export function nextAnnouncement(announcer: CaretAnnouncer, carets: ReadonlyArray<{ id: string; name: string; section: string | null }>, now: number): { name: string; section: string } | null {
  if (now - announcer.lastAt < ANNOUNCE_EVERY_MS) return null
  for (const caret of carets) {
    if (!caret.section || announcer.where.get(caret.id) === caret.section) continue
    announcer.where.set(caret.id, caret.section)
    announcer.lastAt = now
    return { name: caret.name, section: caret.section }
  }
  return null
}

// ── Remote carets ───────────────────────────────────────────────────────────────────────────────────────────────

/** The carets are drawn again, and the person's own caret is sent, at most this often (ms). */
export const CARET_REDRAW_MS = 50

/**
 * While the person types (their own caret moved less than `quietMs` ago), the others' carets are drawn again at most
 * once per `redrawMs`, and at once when they pause. Each drawing finds all 20 carets in the document and draws the
 * page's decorations again (about 12 ms in a 200 KB document, twice that on CI's machines); 20 a second while typing
 * took a quarter of the page's time and delayed the keys that came during one (SPC-03 AC8's p95, 99 ms on CI, 20 Dec).
 */
export const CARET_TYPING = { quietMs: 300, redrawMs: 1_000 }

/** What TipTap's CollaborationCaret and y-tiptap's caret plugin use of SPC-02's awareness. */
export interface CaretAwareness {
  readonly clientID: number
  readonly states: Map<number, Record<string, unknown>>
  getStates(): Map<number, Record<string, unknown>>
  getLocalState(): Record<string, unknown> | null
  setLocalState(state: Record<string, unknown> | null): void
  setLocalStateField(field: string, value: unknown): void
  on(event: 'change' | 'update', listener: (...args: never[]) => void): void
  off(event: 'change' | 'update', listener: (...args: never[]) => void): void
}

export interface CaretTimers {
  set(run: () => void, ms: number): unknown
  clear(timer: unknown): void
}

const realTimers: CaretTimers = { set: (run, ms) => setTimeout(run, ms), clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>) }

/** The clients an awareness `change` or `update` event names. */
function changedClients(args: unknown[]): number[] {
  const changes = args[0] as { added?: number[]; updated?: number[]; removed?: number[] } | undefined
  return [...(changes?.added ?? []), ...(changes?.updated ?? []), ...(changes?.removed ?? [])]
}

/**
 * The awareness the carets go through, both ways.
 *
 * - In: y-tiptap draws every caret again, and finds where each one is in the document, on each awareness `change`;
 *   20 carets that move every 100 ms would redraw 200 times a second and slow the person's own typing (SPC-03 AC8).
 *   Here each event reaches its listeners at once and then at most once per `wait` ms with the latest arguments, and
 *   a `change` that is only the person's own caret (which is not drawn) is not passed on. While the person types
 *   (`typing`: they wrote their own caret less than `quietMs` ago), an event waits, and reaches the listeners when
 *   they pause, or `redrawMs` after it came if they do not.
 * - Out: y-tiptap writes the person's caret on every keystroke, and each write is a message on SPC-02's socket next to
 *   the keystroke's own; a fast typist or a held key would pass the socket's 60 messages a second and be cut off
 *   (4429). Here the first write goes out at once, later ones at most once per `wait` ms with the latest state, and
 *   `getLocalState` answers with that latest state meanwhile, so y-tiptap sees what it wrote. The last write goes out
 *   when the editor lets go (its last listener leaves); `setLocalState(null)` goes out at once.
 *
 * Everything else goes straight to `awareness`.
 */
export function coalescedAwareness(awareness: CaretAwareness, wait = CARET_REDRAW_MS, timers: CaretTimers = realTimers, typing: { quietMs: number; redrawMs: number } = CARET_TYPING): CaretAwareness {
  type Listener = (...args: unknown[]) => void
  interface Channel {
    listeners: Set<Listener>
    forward: Listener
    settle: () => void
    timer: unknown
    waiting: unknown[] | null
  }
  const channels = new Map<'change' | 'update', Channel>()
  const deliver = (channel: Channel, args: unknown[]) => {
    for (const listener of [...channel.listeners]) listener(...args)
  }
  // the person is typing: their own caret was written less than `typing.quietMs` ago
  let typingTimer: unknown = null
  const stopTyping = () => {
    if (typingTimer !== null) timers.clear(typingTimer)
    typingTimer = null
  }
  const open = (event: 'change' | 'update'): Channel => {
    const channel: Channel = { listeners: new Set(), timer: null, waiting: null, forward: () => undefined, settle: () => undefined }
    const settle = () => {
      channel.timer = null
      if (channel.waiting === null) return
      const args = channel.waiting
      channel.waiting = null
      channel.timer = timers.set(settle, typingTimer !== null ? typing.redrawMs : wait)
      deliver(channel, args)
    }
    channel.settle = settle
    channel.forward = (...args: unknown[]) => {
      if (event === 'change' && changedClients(args).every(client => client === awareness.clientID)) return
      if (channel.timer !== null) {
        channel.waiting = args
        return
      }
      if (typingTimer !== null) {
        channel.waiting = args
        channel.timer = timers.set(settle, typing.redrawMs)
        return
      }
      channel.timer = timers.set(settle, wait)
      deliver(channel, args)
    }
    return channel
  }
  // the person's own state: written at once, then at most once per `wait` ms
  let sendTimer: unknown = null
  let unsent: Record<string, unknown> | null = null
  const sendSettle = () => {
    sendTimer = null
    if (unsent === null) return
    const state = unsent
    unsent = null
    sendTimer = timers.set(sendSettle, wait)
    awareness.setLocalState(state)
  }
  const flushUnsent = () => {
    if (sendTimer !== null) timers.clear(sendTimer)
    sendTimer = null
    if (unsent === null) return
    const state = unsent
    unsent = null
    awareness.setLocalState(state)
  }
  const localState = () => unsent ?? awareness.getLocalState()
  // a pause in the person's typing: what waited is drawn now
  const paused = () => {
    typingTimer = null
    for (const channel of channels.values()) {
      if (channel.waiting === null) continue
      if (channel.timer !== null) timers.clear(channel.timer)
      channel.settle()
    }
  }
  const setLocalState = (state: Record<string, unknown> | null) => {
    stopTyping()
    if (state !== null) typingTimer = timers.set(paused, typing.quietMs)
    if (state === null) {
      if (sendTimer !== null) timers.clear(sendTimer)
      sendTimer = null
      unsent = null
      awareness.setLocalState(null)
      return
    }
    if (sendTimer !== null) {
      unsent = state
      return
    }
    sendTimer = timers.set(sendSettle, wait)
    awareness.setLocalState(state)
  }
  return {
    get clientID() {
      return awareness.clientID
    },
    get states() {
      return awareness.states
    },
    getStates: () => awareness.getStates(),
    getLocalState: localState,
    setLocalState,
    setLocalStateField(field, value) {
      const current = localState()
      if (current !== null) setLocalState({ ...current, [field]: value })
    },
    on(event, listener) {
      let channel = channels.get(event)
      if (!channel) {
        channel = open(event)
        channels.set(event, channel)
        awareness.on(event, channel.forward)
      }
      channel.listeners.add(listener as Listener)
    },
    off(event, listener) {
      const channel = channels.get(event)
      if (!channel) return
      channel.listeners.delete(listener as Listener)
      if (channel.listeners.size > 0) return
      awareness.off(event, channel.forward)
      if (channel.timer !== null) timers.clear(channel.timer)
      channels.delete(event)
      if (channels.size === 0) {
        stopTyping()
        flushUnsent()
      }
    },
  }
}
