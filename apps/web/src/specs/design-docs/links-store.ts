/**
 * The links of the open documents (SPC-09), shared by the Links tab, the link statuses in the editor and the link
 * picker: one read of `specs.designDocs.links` per document, read again
 *
 * - when the project's event stream says the document changed, and once more `LINKS_REBUILD_MS` later (the server
 *   rebuilds a document's links just after its new revision's event). The page's one shared stream (`onProjectEvent`):
 *   a stream of its own would take one of the browser's six connections to the site, and the editor's ticket waits;
 * - after the check the links say is queued (`check.nextCheckAt`: the end of the minute of a change, "Check again", a
 *   retry), `CHECK_PICKUP_MS` after its time and every `CHECK_PICKUP_MS` while it has not run, for at most
 *   `CHECK_WAIT_MAX_MS` past its time (a finished check sends no event);
 * - a few times after "Check again", until the check has run (`followCheck`, for the button's own state);
 * - every `CODE_LINKS_READ_MS` while nothing else is waited for and the document has code links its repository checks
 *   (BRN-3.3): a push to the default branch re-checks them (BRN-3.1) and tells the page nothing, so this is how the
 *   statuses a push changed show without a reload.
 *
 * Timed reads are made only while a page shows the document, and wait while the browser tab is hidden.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { DocumentLinkList } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { oneReading, type OneReading } from '../../shell/one-reading'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { lookSoon } from '../hooks/looks-in-a-row'
import { onProjectEvent } from '../versions/store'

export type LinksView =
  | { status: 'loading'; list: null }
  | { status: 'ready'; list: DocumentLinkList }
  | { status: 'error'; list: DocumentLinkList | null; error: unknown }

const LOADING: LinksView = Object.freeze({ status: 'loading', list: null })

/** After a project event, the links are read once more this much later. */
export const LINKS_REBUILD_MS = 2000
/** A queued check is read for this long after its time, and again as often while it has not run. */
export const CHECK_PICKUP_MS = 5000
/** A check that has not run this long after its time is not waited for (a stopped job runner). */
export const CHECK_WAIT_MAX_MS = 120_000
/** A document with code links is read this often while nothing else is waited for (the checks a push queues). */
export const CODE_LINKS_READ_MS = 30_000

const views = new Map<string, LinksView>()
const listeners = new Set<() => void>()
const readings = new Map<string, OneReading<void>>()
/** How many mounted parts of the page show each document, and each document's next timed read. */
const watchers = new Map<string, number>()
const timers = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>()

/** When to read the links again for their queued check (ms from `now`), or null when none is to be waited for. */
export function nextReadDelay(list: Pick<DocumentLinkList, 'check'>, now: number): number | null {
  const next = list.check.nextCheckAt ? Date.parse(list.check.nextCheckAt) : Number.NaN
  if (!Number.isFinite(next) || list.check.paused || now - next > CHECK_WAIT_MAX_MS) return null
  return Math.max(next - now, 0) + CHECK_PICKUP_MS
}

/**
 * When to read the links again for a push's check (ms), or null: only for code links the repository checks, while
 * the checks are not paused.
 */
export function pushReadDelay(list: Pick<DocumentLinkList, 'check' | 'items' | 'repositoryId'>): number | null {
  if (list.check.paused || list.repositoryId === null) return null
  return list.items.some(l => l.kind === 'code' && l.targetPath !== null && l.status !== 'outside_repo') ? CODE_LINKS_READ_MS : null
}

/** Runs `read` now, or once the browser tab is shown again (a hidden tab reads nothing). */
function whenShown(read: () => void): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return read()
  const shown = () => {
    if (document.visibilityState === 'hidden') return
    document.removeEventListener('visibilitychange', shown)
    read()
  }
  document.addEventListener('visibilitychange', shown)
}

/** Reads the document's links at `at` (the earliest of the asked times), while a page shows it. */
function readAt(client: Pick<SpecsClient, 'call'>, orgId: string, documentId: string, at: number): void {
  if (!watchers.get(documentId)) return
  const current = timers.get(documentId)
  if (current && current.at <= at) return
  if (current) clearTimeout(current.timer)
  const timer = setTimeout(() => {
    timers.delete(documentId)
    whenShown(() => {
      if (watchers.get(documentId)) void loadLinks(client, orgId, documentId)
    })
  }, Math.max(at - Date.now(), 0))
  timers.set(documentId, { at, timer })
}

function set(documentId: string, view: LinksView): void {
  views.set(documentId, view)
  for (const l of listeners) l()
}

/**
 * Reads a document's links again (one read at a time per document); a failed read keeps what was shown. `isChanged`: something changed a
 * moment ago, such as a link that this person added, which a read that is on its way can be from before.
 */
export function loadLinks(client: Pick<SpecsClient, 'call'>, orgId: string, documentId: string, isChanged = false): Promise<void> {
  const reading = readings.get(documentId) ?? oneReading(async () => {
    try {
      const list = await client.call('specs.designDocs.links', { params: { orgId, documentId } })
      set(documentId, { status: 'ready', list })
      const delay = nextReadDelay(list, serverNow()) ?? pushReadDelay(list)
      if (delay !== null) readAt(client, orgId, documentId, Date.now() + delay)
    } catch (error) {
      set(documentId, { status: 'error', list: views.get(documentId)?.list ?? null, error })
    }
  })
  readings.set(documentId, reading)
  return isChanged ? reading.anew() : reading.share()
}

/** After "Check again": read again at these delays until the check's last try is newer than `since`. */
export const CHECK_POLL_MS = [1500, 3000, 6000, 12000, 24000] as const

export async function followCheck(client: Pick<SpecsClient, 'call'>, orgId: string, documentId: string, since: string | null, wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms))): Promise<void> {
  for (const ms of CHECK_POLL_MS) {
    await wait(ms)
    await loadLinks(client, orgId, documentId)
    const check = views.get(documentId)?.list?.check
    if (check?.attemptedAt && (!since || check.attemptedAt > since)) return
  }
}

export function linksView(documentId: string): LinksView {
  return views.get(documentId) ?? LOADING
}

export function subscribeLinks(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tests: forget every document. */
export function resetLinks(): void {
  views.clear()
  readings.clear()
  for (const { timer } of timers.values()) clearTimeout(timer)
  timers.clear()
  watchers.clear()
}

/** Whether an event says that the reader has another role on the project, or on a part of it. */
export const isOwnRole = (event: Pick<ProjectEvent, 'objectType' | 'objectId'>, me = sessionStore.snapshot().session?.user.id): boolean => event.objectType === 'member' && event.objectId === me

/**
 * Calls `onChange` (at most every 250 ms) after an event of the project that `relevant` keeps, and after the shared
 * stream came back from a drop (events may have been missed). Also when the reader's own role changes: many answers say what
 * the reader may do.
 */
export function useProjectEventsOf(orgId: string, projectId: string | null, relevant: (event: ProjectEvent) => boolean, onChange: () => void): void {
  const latest = useRef({ relevant, onChange })
  latest.current = { relevant, onChange }
  useEffect(() => {
    if (!projectId) return
    let dropped = false
    const looks = lookSoon(() => latest.current.onChange())
    const stop = onProjectEvent(
      orgId,
      projectId,
      event => {
        if (isOwnRole(event) || latest.current.relevant(event)) looks.soon()
      },
      undefined,
      status => {
        if (status === 'reconnecting') dropped = true
        if (status === 'open' && dropped) {
          dropped = false
          looks.soon()
        }
      },
    )
    return () => {
      looks.stop()
      stop()
    }
  }, [orgId, projectId])
}

const NOTHING_ELSE = () => false

/** For a page that asks for itself from time to time: `onChange` when the reader's role changes. */
export function useOwnRoleChange(orgId: string, projectId: string, onChange: () => void): void {
  useProjectEventsOf(orgId, projectId, NOTHING_ELSE, onChange)
}

/** The document's links, read when it opens and after the project's events about it. */
export function useDocumentLinks(orgId: string, projectId: string, documentId: string, client: Pick<SpecsClient, 'call'> = platform): LinksView {
  useEffect(() => {
    watchers.set(documentId, (watchers.get(documentId) ?? 0) + 1)
    void loadLinks(client, orgId, documentId)
    return () => {
      const left = (watchers.get(documentId) ?? 1) - 1
      if (left > 0) return void watchers.set(documentId, left)
      watchers.delete(documentId)
      const pending = timers.get(documentId)
      if (pending) clearTimeout(pending.timer)
      timers.delete(documentId)
    }
  }, [client, documentId, orgId])
  useProjectEventsOf(orgId, projectId, event => event.documentId === undefined || event.documentId === documentId, () => {
    void loadLinks(client, orgId, documentId, true)
    readAt(client, orgId, documentId, Date.now() + LINKS_REBUILD_MS)
  })
  return useSyncExternalStore(subscribeLinks, () => linksView(documentId), () => LOADING)
}
