/**
 * What happened to a document since the person was there last (PGE-3): the time until which they know its versions, kept in this
 * browser for each person. A document that is opened for the first time has nothing new. Their own versions are nothing new either.
 */
import { useEffect, useRef, useState } from 'react'
import type { DocumentVersionSummary } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { safeStorage } from '../agent/chat/drawer-state'
import { onProjectEvent, type VersionsClient } from './store'

const KEY = 'nexgile.specs.historySeen:'
/** The documents that were open longest ago are forgotten first: they then have nothing new. */
const KEPT = 300
/** As many of the newest versions are read; when all of them are new there may be more, and the number says so ("25+"). */
export const NEW_VERSIONS_MAX = 25
/** An event of the project stands for several changes. */
const SETTLE_MS = 500

type Store = Pick<Storage, 'getItem' | 'setItem'>

function readSeen(userId: string, storage: Store | null): Record<string, string> {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(KEY + userId) ?? '{}')
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}
  } catch {
    return {}
  }
}

export function seenUntil(userId: string, documentId: string, storage: Store | null = safeStorage()): string | null {
  const seen = readSeen(userId, storage)
  return Object.hasOwn(seen, documentId) ? seen[documentId]! : null
}

export function keepSeen(userId: string, documentId: string, until: string, storage: Store | null = safeStorage()): void {
  const { [documentId]: before, ...others } = readSeen(userId, storage)
  if (before !== undefined && before >= until) return
  try {
    storage?.setItem(KEY + userId, JSON.stringify(Object.fromEntries([...Object.entries(others), [documentId, until]].slice(-KEPT))))
  } catch {
    // A full or blocked storage: the next visit has nothing new
  }
}

/** What a person does on the page themselves, although the server writes it. */
const BY_HAND = ['suggestions', 'restore']

/** The versions after `since` in which somebody else had a part, or something that works while nobody looks (the agent, an automation, an import). */
export function newVersions(items: readonly DocumentVersionSummary[], since: string, userId: string): DocumentVersionSummary[] {
  const isMine = ({ createdBy, authors, sources }: DocumentVersionSummary) =>
    sources.every((source) => BY_HAND.includes(source)) && (authors.length > 0 ? authors.every((one) => one.id === userId) : createdBy === userId)
  return items.filter((version) => version.createdAt > since && !isMine(version))
}

/** How many of `items` (the newest first) are new, and whether there may be more than were read: `isPart`, and even the oldest of them is new. */
export function countNew(items: readonly DocumentVersionSummary[], isPart: boolean, since: string, userId: string): { count: number; isMore: boolean } {
  const count = newVersions(items, since, userId).length
  return { count, isMore: count > 0 && isPart && items.at(-1)!.createdAt > since }
}

/**
 * How many versions are new to the person. `isSeen`: they are looking at the history now. `projectId` null: no event says that there
 * is a new version (a document that is shared with them).
 */
export function useNewVersions(client: VersionsClient, { orgId, projectId, documentId, userId, isSeen }: { orgId: string; projectId: string | null; documentId: string; userId: string; isSeen: boolean }): { count: number; isMore: boolean } {
  const [items, setItems] = useState<readonly DocumentVersionSummary[]>([])
  /** There are older ones that were not read. */
  const [isPart, setPart] = useState(false)
  const [since, setSince] = useState(() => seenUntil(userId, documentId))
  /** All versions that were read are known from now on; the time is that of the newest one, so no clock has to be right. */
  const newest = useRef<string | null>(null)
  newest.current = items[0]?.createdAt ?? null

  useEffect(() => {
    let isGone = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = async () => {
      try {
        const page = await client.call('specs.versions.list', { params: { orgId, documentId }, query: { limit: NEW_VERSIONS_MAX } })
        if (isGone) return
        setItems(page.items)
        setPart(page.nextCursor !== null)
        setSince((was) => was ?? page.items[0]?.createdAt ?? new Date(serverNow()).toISOString())
      } catch {
        // The tab has no number then; the list in it says what is wrong
      }
    }
    void read()
    const stop = projectId === null ? null : onProjectEvent(orgId, projectId, (event) => {
      if (event.documentId !== documentId || timer !== null) return
      timer = setTimeout(() => {
        timer = null
        void read()
      }, SETTLE_MS)
    })
    return () => {
      isGone = true
      if (timer !== null) clearTimeout(timer)
      stop?.()
    }
  }, [client, orgId, projectId, documentId])

  // Seen when the person looks at the history, and what they did not look at in this visit is not new in the next one
  useEffect(() => {
    if (!isSeen || items.length === 0) return
    setSince(items[0]!.createdAt)
    keepSeen(userId, documentId, items[0]!.createdAt)
  }, [isSeen, items, userId, documentId])
  useEffect(() => {
    const leave = () => newest.current && keepSeen(userId, documentId, newest.current)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [userId, documentId])

  return since === null || isSeen ? { count: 0, isMore: false } : countNew(items, isPart, since, userId)
}
