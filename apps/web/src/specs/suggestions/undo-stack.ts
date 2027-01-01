/**
 * LIV-5: the decisions on suggestions that the person made in this window, the last one on top, so that **Undo** brings back the
 * last one, also "Accept all", also one in a document that they left meanwhile. The server keeps what a decision changed for a day
 * (`specs.suggestions.undo`, docs/specs/suggestions.md); here stands only what to ask it for.
 *
 * - Of a decision on many suggestions one id for each document is enough: the server undoes a decision as a whole.
 * - It is kept for the session (`sessionStorage`), for each person who signs in here, so a reload keeps it and a new window begins
 *   without one.
 */
import { useSyncExternalStore } from 'react'

export type Decision = 'accept' | 'reject'

/** What a decision did in one document. */
export interface DecidedPart {
  documentId: string
  /** The document's name as the person saw it, and its page. */
  name: string
  href: string | null
  /** One of the suggestions that were decided there. */
  id: string
  count: number
}

export interface DecidedEntry {
  key: string
  at: number
  orgId: string
  /** The project, so that a decision in another one is not brought back from here. */
  projectId: string
  /** The agent chat (or the job of one answer for several differences, DFT-6, or the run that wrote documents from the code, OLD-1) whose changes were gone through, or null: its numbers go over all its documents. */
  chatId: string | null
  decision: Decision
  parts: DecidedPart[]
}

/** The server keeps a decision for a day. */
export const KEPT_MS = 24 * 60 * 60 * 1000
/** More than this many are not brought back one by one. */
export const KEPT_ENTRIES = 100
const STORAGE = 'nexgile.specs.decided'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface UndoStack {
  /** The decisions, the last one first. */
  entries(): readonly DecidedEntry[]
  /** `at`: when the person decided, where the server's answer came later. The answer is the entry; null where nothing of it can be brought back. */
  add(entry: Omit<DecidedEntry, 'key' | 'at'>, at?: number): DecidedEntry | null
  remove(key: string): void
  subscribe(listener: () => void): () => void
}

const isPart = (p: unknown): p is DecidedPart => {
  const part = p as Partial<DecidedPart> | null
  return typeof part?.documentId === 'string' && typeof part.name === 'string' && (part.href === null || typeof part.href === 'string') && typeof part.id === 'string' && typeof part.count === 'number'
}
const isEntry = (e: unknown): e is DecidedEntry => {
  const entry = e as Partial<DecidedEntry> | null
  return typeof entry?.key === 'string' && typeof entry.at === 'number' && typeof entry.orgId === 'string' && typeof entry.projectId === 'string' && (entry.chatId === null || typeof entry.chatId === 'string') && (entry.decision === 'accept' || entry.decision === 'reject') && Array.isArray(entry.parts) && entry.parts.length > 0 && entry.parts.every(isPart)
}

export function createUndoStack(storage: Storage | null, name: string, now: () => number = Date.now): UndoStack {
  const fresh = (list: readonly DecidedEntry[]) => list.filter((e) => now() - e.at < KEPT_MS).slice(0, KEPT_ENTRIES)
  let entries: readonly DecidedEntry[] = []
  try {
    const stored: unknown = JSON.parse(storage?.getItem(name) ?? '[]')
    if (Array.isArray(stored)) entries = fresh(stored.filter(isEntry))
  } catch {
    // what cannot be read is no decision to bring back
  }
  let made = 0
  const listeners = new Set<() => void>()
  const set = (next: readonly DecidedEntry[]) => {
    entries = next
    try {
      storage?.setItem(name, JSON.stringify(next))
    } catch {
      // a browser that keeps nothing: the decisions of this page are still here
    }
    for (const listener of [...listeners]) listener()
  }
  return {
    entries: () => entries,
    add(entry, at = now()) {
      const parts = entry.parts.filter((p) => p.count > 0)
      if (parts.length === 0) return null
      const added: DecidedEntry = { ...entry, parts, key: `${at}-${++made}`, at }
      set(fresh([added, ...entries].sort((a, b) => b.at - a.at)))
      return added
    },
    remove(key) {
      const next = entries.filter((e) => e.key !== key)
      if (next.length !== entries.length) set(next)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const stacks = new Map<string, UndoStack>()

/** The decisions of the person who is signed in (`userId`; null while that is not known). */
export function undoStackFor(userId: string | null): UndoStack {
  const name = `${STORAGE}.${userId ?? ''}`
  let stack = stacks.get(name)
  if (!stack) {
    let storage: Storage | null = null
    try {
      storage = userId && typeof window !== 'undefined' ? window.sessionStorage : null
    } catch {
      // a browser that refuses its storage
    }
    stacks.set(name, (stack = createUndoStack(storage, name)))
  }
  return stack
}

export function useDecided(stack: UndoStack): readonly DecidedEntry[] {
  return useSyncExternalStore(stack.subscribe, stack.entries, stack.entries)
}

/** What was accepted and rejected here: of a chat's changes in all its documents, else in the document. */
export function decidedCounts(entries: readonly DecidedEntry[], of: { chatId: string | null; documentId: string }): Record<Decision, number> {
  const counts = { accept: 0, reject: 0 }
  for (const e of entries) for (const p of e.parts) if (of.chatId === null ? p.documentId === of.documentId : e.chatId === of.chatId) counts[e.decision] += p.count
  return counts
}
