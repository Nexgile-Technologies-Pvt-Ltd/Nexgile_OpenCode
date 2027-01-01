/**
 * LIV-2: which folded parts of an answer a person opened, so that a chat looks the same after a reload, also days later. Kept
 * per browser (`localStorage`, `nexgile.specs.agentChat.open`) for the answers touched last; a browser that refuses storage
 * keeps it until the page closes.
 */
import { AGENT_CHAT_HELPER_LIMITS } from '@nexgile/platform-client'
import { useCallback, useSyncExternalStore } from 'react'
import { safeStorage } from './drawer-state'

const STORAGE_KEY = 'nexgile.specs.agentChat.open'
/** Answers whose parts are remembered: the ones touched last. */
export const ANSWERS_REMEMBERED = 100

/**
 * `answer`: what a finished answer did; `steps`: the list under the line that sums up; `done`: the finished lines of a long to-do
 * list; `helpers`: the cards of helpers that have all ended, and `h1` to `h8` the card of one; `model`: which model it was.
 */
export type AnswerPart = 'answer' | 'steps' | 'done' | 'helpers' | 'model' | `h${number}`
const PARTS: readonly AnswerPart[] = ['answer', 'steps', 'done', 'helpers', 'model', ...Array.from({ length: AGENT_CHAT_HELPER_LIMITS.perAnswer }, (_, i) => `h${i + 1}` as const)]

type OpenParts = Record<string, AnswerPart[]>

function stored(): OpenParts {
  try {
    const value: unknown = JSON.parse(safeStorage()?.getItem(STORAGE_KEY) ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).flatMap(([id, parts]) => (Array.isArray(parts) ? [[id, PARTS.filter((p) => parts.includes(p))]] : [])))
  } catch {
    return {}
  }
}

let open: OpenParts | null = null
const listeners = new Set<() => void>()
const now = (): OpenParts => (open ??= stored())

export function isPartOpen(messageId: string, part: AnswerPart): boolean {
  return now()[messageId]?.includes(part) ?? false
}

export function setPartOpen(messageId: string, part: AnswerPart, on: boolean): void {
  const { [messageId]: parts = [], ...others } = now()
  const next = on ? PARTS.filter((p) => p === part || parts.includes(p)) : parts.filter((p) => p !== part)
  // the answer touched last stands at the end; an answer with nothing open needs no place
  open = Object.fromEntries([...Object.entries(others), ...(next.length > 0 ? [[messageId, next] as const] : [])].slice(-ANSWERS_REMEMBERED))
  try {
    safeStorage()?.setItem(STORAGE_KEY, JSON.stringify(open))
  } catch {
    // full or refused: it holds until the page closes
  }
  for (const listener of [...listeners]) listener()
}

/** Tests: as after a reload. */
export function forgetOpenParts(): void {
  open = null
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether the part is open, and what a press of its button does. */
export function useOpenPart(messageId: string, part: AnswerPart): [boolean, () => void] {
  const read = () => isPartOpen(messageId, part)
  const isOpen = useSyncExternalStore(subscribe, read, read)
  const toggle = useCallback(() => setPartOpen(messageId, part, !isPartOpen(messageId, part)), [messageId, part])
  return [isOpen, toggle]
}
