/**
 * RUL-3.2: the keys 1 to 4 of the queue. They work wherever the focus is on the page, except where a person types or
 * chooses something, and a person can turn them off (kept in this browser), because single letters and digits get in the
 * way of who speaks to their computer.
 */
import type { RuleCheckAnswer } from '@nexgile/platform-client'
import { safeStorage } from '../agent/chat/drawer-state'

/** In the order of the buttons. */
export const ANSWER_BY_KEY: Readonly<Record<string, RuleCheckAnswer>> = { '1': 'right', '2': 'wrong', '3': 'unknown', '4': 'not_mine' }

/** One press answers one rule: this soon after a rule appeared nobody has read it, so a press is still about the one before. */
export const SETTLE_MS = 300

const TYPED_IN = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable]:not([contenteditable="false"]), dialog, [role="dialog"], [role="menu"], [role="listbox"]'

export type PressedKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat' | 'isComposing' | 'defaultPrevented'> & { target: unknown }

/** The answer a key gives, or null: with Ctrl, Alt or Cmd held, held down, or pressed where a person types, it is no answer. */
export function answerOfKey(event: PressedKey): RuleCheckAnswer | null {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return null
  const answer = Object.hasOwn(ANSWER_BY_KEY, event.key) ? ANSWER_BY_KEY[event.key]! : null
  if (!answer) return null
  const at = event.target as { closest?: (selector: string) => unknown } | null
  return at?.closest?.(TYPED_IN) ? null : answer
}

const STORAGE_KEY = 'nexgile.specs.ruleCheckKeys'

export function keysAreOn(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function keepKeys(on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()): void {
  try {
    if (on) storage?.removeItem(STORAGE_KEY)
    else storage?.setItem(STORAGE_KEY, 'off')
  } catch {
    // a full or blocked storage only loses the choice
  }
}
