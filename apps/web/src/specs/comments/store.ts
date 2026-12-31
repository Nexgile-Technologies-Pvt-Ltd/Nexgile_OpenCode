/**
 * The comment threads of one document on the spec page (SPC-05), shared by the highlights in the editor and the
 * Comments panel: every thread (open and resolved) with its comments, read with `specs.comments.listThreads` (500 a
 * page), read again when the project event stream says a comment of this document changed (`comment.changed`) and
 * after this person's own changes. It also holds what the two share: where each thread's text is in the document (the
 * highlights place them), the thread that is open, how the person looks at the findings (RVW-2, `findings-view.ts`), and the
 * anchor of a new thread waiting for its first comment.
 *
 * One store per organisation and document for the page's life (`commentStoreFor`).
 */
import type { CommentAnchor, CommentAnchorInput, CommentOffer, PlatformClient, SpecCommentThread } from '@nexgile/platform-client'
import { subscribeProjectEvents, type ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { ALL_FINDINGS, sameView, viewOfSearch, writeViewToAddress, type FindingsView } from './findings-view'

/** A new thread's anchor, with the quoted text the form shows. */
export interface NewThreadDraft {
  anchor: CommentAnchorInput
  quote: string
}

/** Where the text of a thread is. */
export interface ThreadPlace {
  from: number
  to: number
  /** What stands there now, where it is not what the thread was started on. */
  textNow?: string
}

/** RVW-5: the answer that a person looks at now, drawn into the text where it would go. */
export interface AnswerPreview {
  threadId: string
  /** The words that the agent's answers were written for; null when there are none. */
  anchor: CommentAnchor | null
  /** Null: no answer is chosen, or it changes another place. */
  change: Pick<CommentOffer, 'change' | 'text'> | null
  /** The person's own words, which are for the text as it is now, whatever the agent's answers were written for. */
  isOwn: boolean
}

export interface CommentStore {
  readonly orgId: string
  readonly documentId: string
  refresh(): Promise<void>
  /** Puts a thread as the server answered it (after a change of this person's). */
  upsert(thread: SpecCommentThread): void
  /**
   * The person opened the thread, and `told` tells the server: its dot goes, and stays gone when an answer comes that
   * the server gave before it knew of it. When it could not be told, the next read says how it is.
   */
  opened(id: string, told: Promise<unknown>): void
  /** RVW-4: puts threads as a change of this person's left them, and reads again: an answer that was under way before it is dropped. */
  change(threads: readonly SpecCommentThread[]): void
  list(): readonly SpecCommentThread[]
  get(id: string): SpecCommentThread | undefined
  loaded(): boolean
  /** The last read's failure, or null. */
  failed(): unknown
  /** Where each placed thread's text is, set by the highlights. */
  placed(): ReadonlyMap<string, ThreadPlace>
  /** RVW-4: the findings whose words are others by now than those that their change was offered for. */
  outdated(): ReadonlySet<string>
  /** `isMoving`: somebody types, and the places only went along with the text. Then `subscribe` hears of them once they stand still. */
  setPlaced(placed: ReadonlyMap<string, ThreadPlace>, outdated?: ReadonlySet<string>, isPreviewOld?: boolean, isMoving?: boolean): void
  preview(): AnswerPreview | null
  setPreview(preview: AnswerPreview | null): void
  /** The words of the previewed answers are others by now. */
  isPreviewOld(): boolean
  selected(): string | null
  select(id: string | null): void
  /** RVW-2: how the person looks at the findings: the marks in the text, the bar and the list show it alike. */
  view(): FindingsView
  /** Changes it, and the address with it. */
  setView(change: Partial<FindingsView>): void
  /** Takes it from the address, when the document opens and when a link leads to another one. */
  readView(search: string): void
  /** RVW-2: when an agent last reviewed the document; null when none did, or while nothing was read. */
  reviewedAt(): string | null
  newThread(): NewThreadDraft | null
  startNewThread(draft: NewThreadDraft | null): void
  /** A sentence (an i18n key) the panel shows once, such as why a selection cannot be commented on. */
  notice(): string | null
  setNotice(key: string | null): void
  /**
   * Reads again on `comment.changed` events of this document while anyone watches; returns the function that stops it.
   * With no project (a document shared with the person, EDT-7, whose project's events answer 404) it reads again every
   * `SHARED_POLL_MS` instead.
   */
  watch(projectId: string | null): () => void
  subscribe(listener: () => void): () => void
  /** What `subscribe` tells, and each move of the places while somebody types: for what stands beside a line, not for a list of them all. */
  subscribePlaces(listener: () => void): () => void
  /** Changes on every change of the store that `subscribe` tells. */
  version(): number
  /** Changes when the threads, the open one, the previewed answer or the view of the findings change (not when only the places do). */
  revision(): number
}

const NONE: ReadonlySet<string> = new Set()
/** A page of threads (the panel reads them all: at most 2,000 a document). */
const PAGE = 500
/** Events are settled this long before the threads are read again. */
const SETTLE_MS = 150
/** How often a shared document's threads are read again (EDT-7: no project events). */
export const SHARED_POLL_MS = 30_000

export interface CommentStoreOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  documentId: string
  /** SPC-02's `subscribeProjectEvents` (tests pass a fake). */
  subscribe?: typeof subscribeProjectEvents
}

export function createCommentStore(options: CommentStoreOptions): CommentStore {
  const { client, orgId, documentId } = options
  const subscribeEvents = options.subscribe ?? subscribeProjectEvents
  let threads = new Map<string, SpecCommentThread>()
  let isLoaded = false
  let failure: unknown = null
  let placedMap: ReadonlyMap<string, ThreadPlace> = new Map()
  let outdatedSet: ReadonlySet<string> = new Set()
  let shownPreview: AnswerPreview | null = null
  let isOldPreview = false
  let selectedId: string | null = null
  let shownView = ALL_FINDINGS
  let reviewed: string | null = null
  let draft: NewThreadDraft | null = null
  let noticeKey: string | null = null
  let v = 0
  let rev = 0
  const listeners = new Set<() => void>()
  const followers = new Set<() => void>()
  /** The places moved since the listeners were told. */
  let hasMoved = false
  let round = 0
  let running: Promise<void> | null = null
  let again = false
  /** The newest comment of each thread that the person opened, when they did. */
  const openedAt = new Map<string, string | undefined>()
  const asOpened = (thread: SpecCommentThread): SpecCommentThread =>
    thread.unread && openedAt.has(thread.id) && openedAt.get(thread.id) === thread.comments.at(-1)?.id ? { ...thread, unread: false, newFrom: undefined } : thread
  const emit = () => {
    v++
    hasMoved = false
    for (const l of [...listeners, ...followers]) l()
  }

  const read = async () => {
    const mine = ++round
    const next = new Map<string, SpecCommentThread>()
    let lastReview: string | null = null
    let cursor: string | undefined
    try {
      do {
        const page = await client.call('specs.comments.listThreads', { params: { orgId, documentId }, query: { status: 'all', limit: PAGE, ...(cursor ? { cursor } : {}) } })
        for (const t of page.items) next.set(t.id, asOpened(t))
        lastReview = page.reviewedAt ?? null
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      if (mine !== round) return
      threads = next
      reviewed = lastReview
      isLoaded = true
      failure = null
      rev++
    } catch (error) {
      if (mine !== round) return
      failure = error
    }
    emit()
  }

  const refresh = async (): Promise<void> => {
    // one read at a time; a refresh asked for during one runs once after it
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await read()
      } while (again)
    })().finally(() => {
      running = null
    })
    return running
  }

  const look = (next: FindingsView) => {
    if (sameView(next, shownView)) return
    shownView = next
    rev++
    emit()
  }

  /**
   * Whether the event is about these threads: one of them changed, (RVW-6) the agent looks at some of them or is done, or (RVW-4) a suggestion
   * where one that is open offers a change, or (QAL-2) a difference while one that is open marks some.
   */
  const tellsOf = ({ type, documentId: changed }: ProjectEvent): boolean => {
    if (type === 'comment.changed') return changed === undefined || changed === documentId
    if (type === 'agent_job.changed') return changed === documentId
    if (type === 'drift_difference.changed') return [...threads.values()].some(({ status, difference }) => status === 'open' && !!difference)
    if (type !== 'suggestion.changed') return false
    // SOU-2: an answer of a flag changes the text here or at the other place too, and no comment is written with it
    return [...threads.values()].some(({ status, offer, other, flag }) => status === 'open' && (((offer !== null || !!flag) && changed === documentId) || (other?.readable === true && (other.offer !== null || !!flag) && other.document?.id === changed)))
  }

  let watchers = 0
  let stream: { close(): void } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  return {
    orgId,
    documentId,
    refresh,
    upsert(thread) {
      threads = new Map(threads).set(thread.id, thread)
      rev++
      emit()
    },
    opened(id, told) {
      told.catch(() => openedAt.delete(id))
      const thread = threads.get(id)
      if (!thread) return
      openedAt.set(id, thread.comments.at(-1)?.id)
      threads = new Map(threads).set(id, asOpened(thread))
      rev++
      emit()
    },
    change(changed) {
      threads = new Map(threads)
      for (const thread of changed) threads.set(thread.id, thread)
      round++
      rev++
      emit()
      void refresh()
    },
    list: () => [...threads.values()],
    get: (id) => threads.get(id),
    loaded: () => isLoaded,
    failed: () => failure,
    placed: () => placedMap,
    outdated: () => outdatedSet,
    preview: () => shownPreview,
    isPreviewOld: () => isOldPreview,
    setPreview(next) {
      const was = shownPreview
      if (was?.threadId === next?.threadId && was?.anchor === next?.anchor && was?.change?.change === next?.change?.change && was?.change?.text === next?.change?.text) return
      if (was?.threadId !== next?.threadId || was?.anchor !== next?.anchor) isOldPreview = false
      shownPreview = next
      rev++
      emit()
    },
    setPlaced(next, outdated = NONE, isPreviewOld = false, isMoving = false) {
      const isSame = next.size === placedMap.size && [...next].every(([id, r]) => { const was = placedMap.get(id); return was?.from === r.from && was.to === r.to && was.textNow === r.textNow })
      const isAlike = isPreviewOld === isOldPreview && outdated.size === outdatedSet.size && [...outdated].every((id) => outdatedSet.has(id))
      if (isSame && isAlike && (isMoving || !hasMoved)) return
      if (isMoving && isAlike && next.size === placedMap.size && [...next.keys()].every((id) => placedMap.has(id))) {
        placedMap = next
        hasMoved = true
        for (const l of [...followers]) l()
        return
      }
      placedMap = next
      outdatedSet = outdated
      isOldPreview = isPreviewOld
      emit()
    },
    selected: () => selectedId,
    select(id) {
      if (id === selectedId) return
      selectedId = id
      rev++
      emit()
    },
    view: () => shownView,
    setView(change) {
      look({ ...shownView, ...change })
      writeViewToAddress(shownView)
    },
    readView: (search) => look(viewOfSearch(search)),
    reviewedAt: () => reviewed,
    newThread: () => draft,
    startNewThread(next) {
      draft = next
      if (next) noticeKey = null
      emit()
    },
    notice: () => noticeKey,
    setNotice(key) {
      noticeKey = key
      emit()
    },
    watch(projectId) {
      watchers++
      if (watchers === 1 && projectId === null) {
        const poll = setInterval(() => {
          if (isLoaded) void refresh()
        }, SHARED_POLL_MS)
        stream = { close: () => clearInterval(poll) }
      } else if (watchers === 1 && projectId !== null && (options.subscribe !== undefined || typeof (globalThis as { EventSource?: unknown }).EventSource === 'function')) {
        stream = subscribeEvents(orgId, projectId, (e: ProjectEvent) => {
          if (timer || !tellsOf(e)) return
          timer = setTimeout(() => {
            timer = null
            void refresh()
          }, SETTLE_MS)
        }, {
          atOnce: (e) => e.type === 'comment.changed' && e.documentId === documentId,
          onStatus: (s) => {
            // back after a drop: what was missed
            if (s === 'open' && isLoaded) void refresh()
          },
        })
      }
      return () => {
        watchers--
        if (watchers > 0) return
        stream?.close()
        stream = null
        if (timer) clearTimeout(timer)
        timer = null
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    subscribePlaces(listener) {
      followers.add(listener)
      return () => followers.delete(listener)
    },
    version: () => v,
    revision: () => rev,
  }
}

const stores = new Map<string, CommentStore>()

/** The page's store of a document (one per organisation and document). */
export function commentStoreFor(client: Pick<PlatformClient, 'call'>, orgId: string, documentId: string): CommentStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) {
    store = createCommentStore({ client, orgId, documentId })
    stores.set(key, store)
  }
  return store
}

/** Reads the threads of every document that was opened again: somebody changed who reads them, of many at once. */
export function refreshCommentStores(): void {
  for (const store of stores.values()) if (store.loaded()) void store.refresh()
}
