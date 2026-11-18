/**
 * Message history in the message box, as in Claude Code: ↑ shows the message sent before (the
 * newest first, then older ones), ↓ goes back toward the newest, and one ↓ past the newest gives
 * back what was in the box before ↑ (the draft).
 *
 * ↑ moves through history only from the box's first line and ↓ only from its last (a line the
 * caret is on, wrapped lines included), so the arrows still move the caret inside a message of
 * several lines; while a recalled message is unchanged, both arrows keep moving through history.
 */
import type { Message } from '@nexgile/core/types'

/** The person's own sent messages of a chat, newest first: no hidden or app-sent ones, no repeats in a row */
export function sentPromptHistory(messages: readonly Message[]): string[] {
  const history: string[] = []
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role !== 'user' || m.hidden || m.sender) continue
    const text = m.content
    if (text.trim().length === 0) continue
    if (history[history.length - 1] === text) continue
    history.push(text)
  }
  return history
}

/**
 * Where the box is in the history: `index` -1 is the draft (not browsing), 0 the newest sent
 * message. `draft` is what the box held before ↑; `shown` is the history text put in the box,
 * to tell whether it was changed since.
 */
export interface PromptHistoryState {
  index: number
  draft: string
  shown: string
}

export const NOT_BROWSING: PromptHistoryState = { index: -1, draft: '', shown: '' }

/**
 * One step through the history, or null when there is nowhere to go (↑ at the oldest message,
 * ↓ while not browsing).
 *
 * @param current - What the box holds now (kept as the draft on the first ↑)
 */
export function stepPromptHistory(
  history: readonly string[],
  state: PromptHistoryState,
  direction: 'older' | 'newer',
  current: string,
): { state: PromptHistoryState; text: string } | null {
  if (direction === 'older') {
    const index = state.index + 1
    if (index >= history.length) return null
    const draft = state.index === -1 ? current : state.draft
    const text = history[index]!
    return { state: { index, draft, shown: text }, text }
  }
  if (state.index === -1) return null
  const index = state.index - 1
  if (index === -1) return { state: NOT_BROWSING, text: state.draft }
  const text = history[index]!
  return { state: { index, draft: state.draft, shown: text }, text }
}

/** Where the caret is, for `caretOnEdgeLine`: positions in the box's content, in pixels */
export interface CaretLinePosition {
  /** The box's text and the caret's offset in it */
  text: string
  caret: number
  /** The caret's top and bottom, measured from the top of the box's content (scrolling included) */
  caretTop?: number
  caretBottom?: number
  /** The caret's height (one line) */
  lineHeight?: number
  /** Where the text starts and ends in the box's content (its padding taken off) */
  contentTop?: number
  contentBottom?: number
}

/**
 * Whether the caret is on the box's first (`first`) or last (`last`) line, counting lines a long
 * line wraps onto. Without a measurement, only line breaks count.
 */
export function caretOnEdgeLine(edge: 'first' | 'last', position: CaretLinePosition): boolean {
  const { text, caret } = position
  if (text.length === 0) return true
  const breakBetween = edge === 'first' ? text.slice(0, caret).includes('\n') : text.slice(caret).includes('\n')
  if (breakBetween) return false

  const { caretTop, caretBottom, lineHeight, contentTop, contentBottom } = position
  if (caretTop === undefined || caretBottom === undefined || !lineHeight || contentTop === undefined || contentBottom === undefined) return true
  // Less than half a line between the caret and the edge: no other line fits there
  return edge === 'first'
    ? caretTop - contentTop < lineHeight / 2
    : contentBottom - caretBottom < lineHeight / 2
}
