/**
 * ACC-3's **Continue where you left off**: the documents, work items and files a person opened in a project, kept in this
 * browser (`localStorage`), never on the server, so no new personal data is stored there.
 *
 * - One list per person, organisation and project (`nexgile.specs.recent.<userId>.<orgId>.<projectId>`), newest
 *   first, each thing once (opening it again moves it to the top), at most `RECENT_KEPT` entries; the home shows the
 *   first `RECENT_SHOWN`.
 * - An entry keeps what the link needs: the kind, the thing's id, its words as they were when it was opened, and the
 *   path it was opened at (without a `?thread=` or `?chat=` that opened it). A thing that is deleted, or whose page answers not
 *   found, leaves the list (`forgetRecentHref`), a spec with all its documents.
 * - Signing out deletes the lists (`security/clear-browser-data.ts`): the next person at this computer does not read
 *   the titles. A session that ended by itself keeps them for the same person.
 * - A browser that refuses storage, or a list that is not what this module wrote, only loses the list.
 */
import { useEffect } from 'react'
import { RECENT_LIST_PREFIX } from '../../security/clear-browser-data'

/** `file`: one of Knowledge that is no page written there; such a page is a document. */
export type RecentKind = 'document' | 'workItem' | 'file'

const KINDS: readonly unknown[] = ['document', 'workItem', 'file'] satisfies RecentKind[]

export interface RecentEntry {
  kind: RecentKind
  /** The document's, the work item's or the file's id. */
  id: string
  /** The words the link shows: a spec document's "Spec › Requirements", a project document's title, an item's key and title. */
  label: string
  /** The path it was opened at, in this app. */
  href: string
  /** When it was opened (ms since the epoch). */
  at: number
}

export interface RecentScope {
  userId: string
  orgId: string
  projectId: string
}

/** Entries the home shows. */
export const RECENT_SHOWN = 5
/** Entries kept per person and project. */
export const RECENT_KEPT = 20
/** Characters of a label kept. */
export const RECENT_LABEL_MAX = 300

type RecentStorage = Pick<Storage, 'getItem' | 'setItem'>

export function recentKey(scope: RecentScope): string {
  return `${RECENT_LIST_PREFIX}${scope.userId}.${scope.orgId}.${scope.projectId}`
}

function safeStorage(): RecentStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); ACC-3 keeps this list in the browser on purpose
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** An address of this app: a path that starts with one `/` (never another site's). */
function isAppHref(href: unknown): href is string {
  return typeof href === 'string' && href.length <= 2000 && href.startsWith('/') && !href.startsWith('//') && !href.includes('\\')
}

function isEntry(v: unknown): v is RecentEntry {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return (
    KINDS.includes(e.kind) &&
    typeof e.id === 'string' &&
    e.id.length > 0 &&
    e.id.length <= 64 &&
    typeof e.label === 'string' &&
    e.label.length <= RECENT_LABEL_MAX &&
    isAppHref(e.href) &&
    typeof e.at === 'number' &&
    Number.isFinite(e.at)
  )
}

/** The kept list, newest first; empty when there is none or it cannot be read. */
export function readRecent(scope: RecentScope, storage: Pick<Storage, 'getItem'> | null = safeStorage()): RecentEntry[] {
  try {
    const raw = storage?.getItem(recentKey(scope))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const out: RecentEntry[] = []
    for (const v of parsed) {
      if (!isEntry(v)) continue
      const id = `${v.kind}:${v.id}`
      if (seen.has(id)) continue
      seen.add(id)
      out.push({ kind: v.kind, id: v.id, label: v.label, href: v.href, at: v.at })
    }
    return out.sort((a, b) => b.at - a.at).slice(0, RECENT_KEPT)
  } catch {
    return []
  }
}

function write(scope: RecentScope, list: readonly RecentEntry[], storage: RecentStorage | null): void {
  try {
    storage?.setItem(recentKey(scope), JSON.stringify(list))
  } catch {
    // a full or blocked storage only loses the list
  }
}

/** Puts `entry` first (once), keeps `RECENT_KEPT`; answers the new list. A label that is empty or an address that is not the app's is not kept. */
export function recordRecent(scope: RecentScope, entry: Omit<RecentEntry, 'at'>, now: number, storage: RecentStorage | null = safeStorage()): RecentEntry[] {
  const label = entry.label.trim().slice(0, RECENT_LABEL_MAX)
  const before = readRecent(scope, storage)
  if (!label || !entry.id || !isAppHref(entry.href)) return before
  const next = [{ kind: entry.kind, id: entry.id, label, href: entry.href, at: now }, ...before.filter((e) => !(e.kind === entry.kind && e.id === entry.id))].slice(0, RECENT_KEPT)
  write(scope, next, storage)
  return next
}

/** A thing that is gone leaves the list, with what stands below its address (without the query): the documents of a spec. */
export function forgetRecentHref(scope: RecentScope, href: string, storage: RecentStorage | null = safeStorage()): RecentEntry[] {
  const path = href.split('?')[0]!
  const before = readRecent(scope, storage)
  const next = before.filter((e) => !`${e.href.split('?')[0]}/`.startsWith(`${path}/`))
  if (next.length !== before.length) write(scope, next, storage)
  return next
}

/** The page's path now (without its query and hash). */
function currentPath(): string | null {
  return typeof window === 'undefined' ? null : window.location.pathname
}

/**
 * A page that shows one document or work item records it once it is in (and again when it changes). `entry` is
 * compared by its kind, id and label, so a new object each render costs nothing; null records nothing. `href`: where it is as a
 * page, for one that stands beside a list.
 */
export function useRecordOpened(scope: RecentScope | null, entry: (Omit<RecentEntry, 'at' | 'href'> & { href?: string }) | null): void {
  const key = scope && entry ? `${recentKey(scope)}\u0000${entry.kind}\u0000${entry.id}\u0000${entry.label}` : ''
  useEffect(() => {
    if (!scope || !entry) return
    // the thread or chat a link opened (`?thread=`, `?chat=`) is not part of what the person opened: only the path is kept
    const href = entry.href ?? currentPath()
    if (href) recordRecent(scope, { ...entry, href }, Date.now())
    // the key says when the entry changed; the objects themselves change every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}
