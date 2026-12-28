/**
 * LIV-5: what the review bar of the open document and the agent's box tell each other.
 *
 * - The changes that wait in the open document as the bar counts them, from the marks in its text (`setOpenChanges`). The box shows
 *   these numbers for that document and the server's for the others, so box, bar and text say the same at every moment, also while
 *   two people decide at once.
 * - Which document somebody went to, to go through its changes (`goThrough`: **Next** in the bar, a line of the box). Its bar shows
 *   the first change and takes the focus, once its text and its suggestions are there.
 */
import { useSyncExternalStore } from 'react'
import type { Suggestion } from '@nexgile/platform-client'

/** A change that waits in the open document. */
export interface OpenChange {
  id: string
  /** It only brings something new; the others delete or replace what is there. */
  isAdding: boolean
  /** The agent chat that it is from. */
  chatId: string | null
}

export const openChangeOf = (record: Pick<Suggestion, 'id' | 'kind' | 'source' | 'sourceRef'>): OpenChange => ({ id: record.id, isAdding: record.kind === 'insert', chatId: record.source === 'agent' ? (record.sourceRef.agentChatId?.toLowerCase() ?? null) : null })

export interface OpenReview {
  documentId: string
  changes: readonly OpenChange[]
}

let open: OpenReview | null = null
const openListeners = new Set<() => void>()
const tellOpen = () => {
  for (const listener of [...openListeners]) listener()
}

/** The bar of `documentId` says what waits there; the function returned takes it back when the page goes. */
export function setOpenChanges(documentId: string, changes: readonly OpenChange[]): void {
  const same = open?.documentId === documentId && open.changes.length === changes.length && changes.every((c, i) => c.id === open?.changes[i]?.id && c.isAdding === open.changes[i]?.isAdding)
  if (same) return
  open = { documentId, changes }
  tellOpen()
}

export function clearOpenChanges(documentId: string): void {
  if (open?.documentId !== documentId) return
  open = null
  tellOpen()
}

const subscribeOpen = (listener: () => void) => {
  openListeners.add(listener)
  return () => openListeners.delete(listener)
}

export const openReview = (): OpenReview | null => open

export function useOpenReview(): OpenReview | null {
  return useSyncExternalStore(subscribeOpen, openReview, openReview)
}

/** What of a chat waits in the open document, by what it does to the text; null for a document that is not open here. */
export function openCounts(review: OpenReview | null, documentId: string, chatId: string): { adds: number; takes: number } | null {
  if (review?.documentId !== documentId) return null
  const mine = review.changes.filter((c) => c.chatId === chatId)
  const adds = mine.filter((c) => c.isAdding).length
  return { adds, takes: mine.length - adds }
}

// ── going through a document's changes ───────────────────────────────────────

/** After this time the person did something else, and the focus stays where they are. */
export const GOING_MS = 15_000

let going: { documentId: string; at: number } | null = null
const goingListeners = new Set<() => void>()
const tellGoing = () => {
  for (const listener of [...goingListeners]) listener()
}

/** The person goes to this document to decide on its changes. */
export function goThrough(documentId: string): void {
  going = { documentId, at: Date.now() }
  tellGoing()
}

/** The bar has shown the first change (or there is none): done. */
export function wentThrough(): void {
  going = null
  tellGoing()
}

const isGoingTo = (documentId: string) => going?.documentId === documentId && Date.now() - going.at < GOING_MS

const subscribeGoing = (listener: () => void) => {
  goingListeners.add(listener)
  return () => goingListeners.delete(listener)
}

/** Whether the person came to this document to go through its changes, and its bar has not shown the first one yet. */
export function useGoingTo(documentId: string): boolean {
  return useSyncExternalStore(subscribeGoing, () => isGoingTo(documentId), () => false)
}
