/**
 * Comments on the spec page's editor (SPC-05): `attachComments` is called by `SpecDocumentEditor` for each editor. It
 * draws the highlights, keeps the document's threads live (`comment.changed` on the project event stream), starts a
 * comment from Ctrl+Alt+M, and opens the thread of a `?thread=<id>` link (SPC-16's inbox links): the Comments tab opens
 * on it and the document scrolls to its text.
 *
 * `startComment` and `openThread` are what the selection menu's **Comment** and a highlight's marker do.
 */
import type { Editor } from '@tiptap/core'
import type { PlatformClient } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { slideThere } from '@nexgile/ui/reduced-motion'
import { onLinkWithin } from '../../shell/router'
import { scrollerOf } from '../editor/open-at-text'
import { showSpecSidePanel } from '../editor/registries'
import { keepInSight, showPlace } from '../editor/reveal'
import { installCommentHighlights, selectionAnchor } from './CommentHighlights'
import { threadOfSearch, type Translate } from './model'
import { commentStoreFor, type CommentStore, type NewThreadDraft } from './store'
import { walkStoreFor } from './walk/useWalk'

export const COMMENTS_PANEL_ID = 'comments'

/** Opens a thread in the Comments tab. `isByLink`: the link that led to the page names it. */
export function openThread(store: CommentStore, id: string, isByLink = false): void {
  store.startNewThread(null)
  if (store.notice() !== null) store.setNotice(null)
  store.select(id)
  showSpecSidePanel(COMMENTS_PANEL_ID, { isByLink, isAtLine: true })
}

/** Starts a new thread on a selection's anchor (or says why it cannot be). */
export function startComment(store: CommentStore, draft: NewThreadDraft | 'tooLong' | null): void {
  if (draft === null) return
  if (draft === 'tooLong') store.setNotice('specs.comments.new.tooLong')
  else {
    store.select(null)
    store.startNewThread(draft)
  }
  showSpecSidePanel(COMMENTS_PANEL_ID, { isAtLine: true })
}

/**
 * Scrolls a placed thread's text into the middle of the view (its highlight is drawn stronger while the thread is open).
 * The selection is left where it is: text typed next goes where the person was writing, not over the commented words.
 * A page that opens at a thread goes there at once (`auto`): what is drawn into the text meanwhile (the tests of each
 * criterion) moves the place, and a scroll under way ends where the place was.
 */
export function showThreadText(editor: Pick<Editor, 'isDestroyed' | 'view'> | null, store: CommentStore, id: string, behavior: ScrollBehavior = slideThere()): boolean {
  const range = store.placed().get(id)
  if (!editor || editor.isDestroyed || !range) return false
  // its own highlight first: the text may stand in one long block (an API contract, DSI-1)
  const highlight = editor.view.dom.querySelector<HTMLElement>(`[data-comment-thread="${CSS.escape(id)}"]`)
  if (highlight) highlight.scrollIntoView?.({ block: 'center', behavior })
  else showPlace(editor.view, range.from, behavior)
  return true
}

export interface AttachCommentsOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  /** Null on a document shared with the person (EDT-7): the threads are read again on a timer, not on its events. */
  projectId: string | null
  documentId: string
  kind: SpecDocumentKind
  /** The project's `allowed`: Ctrl+Alt+M needs `document.comment`. */
  allowed: readonly string[]
  t: Translate
  mac: boolean
  /** The address's search, for `?thread=` (the page's, by default). */
  search?: string
}

export function attachComments(editor: Editor, options: AttachCommentsOptions): () => void {
  const store = commentStoreFor(options.client, options.orgId, options.documentId)
  const canComment = options.allowed.includes('document.comment')
  const search = options.search ?? (typeof window === 'undefined' ? '' : window.location.search)
  // RVW-2: the address says how the person looks at the findings
  store.readView(search)
  const off = installCommentHighlights(editor, {
    store,
    kind: options.kind,
    t: options.t,
    mac: options.mac,
    mayDecide: options.allowed.includes('document.suggest'),
    hasQuestions: true,
    onOpen: (id) => {
      openThread(store, id)
      // who came to the mark with the keyboard goes on in what it opened
      if (document.activeElement?.matches('[data-comment-marker], [data-finding-chip]')) focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-thread-view="${CSS.escape(id)}"] h3`))
    },
    ...(canComment ? { onNewComment: (draft: NewThreadDraft | 'tooLong') => startComment(store, draft) } : {}),
  })
  const stopWatching = store.watch(options.projectId)
  // RVW-5: `?walk=1` leads into the questions, one for each finding
  if (options.projectId !== null && options.allowed.includes('document.suggest') && walkStoreFor(options.client, store).openByAddress(search)) showSpecSidePanel(COMMENTS_PANEL_ID, { isByLink: true })
  // `?thread=`: once the threads are read, open it and go to its text (once per page)
  const linked = threadOfSearch(search)
  let pending = linked
  let opened = false
  const openLinked = (isReadSince = false) => {
    if (!pending || !store.loaded()) return
    const id = pending
    const thread = store.get(id)
    if (!thread) {
      // the threads of before may lack a new one: only what was read since says that it is gone, or not for this person
      if (!isReadSince || store.failed()) return
      pending = null
      store.setNotice('specs.comments.linkGone')
      showSpecSidePanel(COMMENTS_PANEL_ID, { isByLink: true })
      return
    }
    if (!opened) {
      opened = true
      openThread(store, id, true)
    }
    // its text is placed once the editor has the document: then go there (a thread without text: nothing to go to)
    const isShown = thread.anchor.type === 'range' && !thread.orphanedAt && showThreadText(editor, store, id, 'auto')
    if (isShown || thread.anchor.type !== 'range' || thread.orphanedAt) pending = null
    // and stay there: what comes into the text later, such as the tests below each criterion, would push it out of the window. Where the
    // text does not scroll in a box of its own, the thread itself can stand below it, and the page goes there
    if (isShown && scrollerOf(editor.view.dom)) keepInSight(editor, undefined, { placeOf: () => store.placed().get(id)?.from ?? null })
  }
  const readLinked = () => {
    openLinked()
    void store.refresh().then(() => openLinked(true))
  }
  const unsubscribe = store.subscribe(() => openLinked())
  readLinked()
  // a thread of this document that a notice, a search result (SPC-14) or an answer of the agent leads to while it is open
  const stopLinks = onLinkWithin(() => {
    const thread = threadOfSearch(window.location.search)
    if (!thread) return
    pending = thread
    opened = false
    readLinked()
    // after a dialog that the link stood in, which gives the focus back as it goes
    setTimeout(() => focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-thread-view="${CSS.escape(thread)}"] h3`)))
  })
  return () => {
    pending = null
    stopLinks()
    unsubscribe()
    stopWatching()
    off()
  }
}

/** The new thread the selection menu's **Comment** starts. */
export function commentOnSelection(editor: Editor | null, store: CommentStore, kind: SpecDocumentKind): void {
  if (!editor || editor.isDestroyed) return
  const { from, to } = editor.state.selection
  startComment(store, selectionAnchor(kind, editor.state, from, to))
}
