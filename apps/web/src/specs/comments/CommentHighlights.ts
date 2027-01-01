/**
 * Comment highlights in the editor (SPC-05 step 5): the text of each open thread is underlined with a light
 * background, and a marker button sits in the margin beside it, so a highlight never rests on colour alone. The marker
 * is a button: Tab reaches it, Enter (or a click) opens its thread in the Comments panel. The open thread's text is
 * drawn stronger. Resolved threads, and threads whose text is gone, show no highlight.
 *
 * RVW-2: a thread with a kind has the marks of a finding instead (`finding-marks.ts`), and the
 * view of the findings (`store.view()`) says which marks are shown: with one kind chosen only those of that kind, and
 * none while they are hidden for reading. The open thread is always marked.
 *
 * Where a thread's text is comes from its stored anchor (CRDT relative positions, then its quote: `commentPlaces` on the
 * shared document behind the editor), so it follows what others type, also when somebody answers the question by writing
 * something else there. The places are read again 200 ms after the document stops changing (meanwhile the highlights move
 * with the edits) and when the threads change; the store gets them (`setPlaced`) for the panel's document order.
 *
 * Ctrl+Alt+M (Cmd+Option+M on macOS) starts a comment on the selection (on the whole document without one) for people
 * who may comment.
 */
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import type { CommentAnchor, SpecCommentThread } from '@nexgile/platform-client'
import { SPEC_COLLAB_FIELD, yjsAdapter, type CollabDoc, type SpecAnchor, type SpecDocumentKind } from '@nexgile/spec-editor'
import { editMapping, passable } from '../editor/edit-mapping'
import { previewDecorations } from './answer-preview'
import { findingDecorations, type PlacedFinding } from './finding-marks'
import { countFlags, hasRows } from './flags'
import { viewFor, type FindingsView } from './findings-view'
import { countKinds, isOpenFinding, numberKinds } from './kinds'
import { commentAuthor, type Translate } from './model'
import { questionHostsOf, type QuestionHosts } from './question-hosts'
import type { AnswerPreview, CommentStore, NewThreadDraft, ThreadPlace } from './store'

export type RangeAnchor = Extract<CommentAnchor, { type: 'range' }>
export type Placement = ReadonlyMap<string, ThreadPlace>

type OnRange = SpecCommentThread & { anchor: RangeAnchor }

/**
 * The open range threads, placed in `doc` by `resolve` (one call for all); a place outside `doc` is left out. `read` is there too, the settled
 * one that the person opened: who reads an old answer sees in the text what it was about.
 */
export function placeThreads(threads: readonly SpecCommentThread[], doc: ProseMirrorNode, resolve: (threads: OnRange[]) => Array<ThreadPlace | null>, read: string | null = null): Placement {
  return placesOf(threads.filter((t) => t.status === 'open' || t.id === read), doc, resolve)
}

/** Where the settled ones stand in the text now, for the list of them. It is read when that is drawn: the text has no mark of theirs to follow. */
export function settledPlaces(state: EditorState, kind: SpecDocumentKind, threads: readonly SpecCommentThread[]): Placement {
  const doc = sharedDoc(state)
  if (!doc) return new Map()
  return placesOf(threads.filter((t) => t.status !== 'open'), state.doc, (on) =>
    yjsAdapter.commentPlaces(doc, kind, on.map((t) => t.anchor as unknown as SpecAnchor)).map((place) => place && { from: place.from, to: place.to, ...(place.textNow === null ? {} : { textNow: place.textNow }) }))
}

function placesOf(threads: readonly SpecCommentThread[], doc: ProseMirrorNode, resolve: (threads: OnRange[]) => Array<ThreadPlace | null>): Placement {
  const on = threads.filter((t): t is OnRange => t.anchor.type === 'range')
  const out = new Map<string, ThreadPlace>()
  if (on.length === 0) return out
  const ranges = resolve(on)
  const size = doc.content.size
  on.forEach((t, i) => {
    const r = ranges[i]
    if (r && r.from < r.to && r.from >= 0 && r.to <= size) out.set(t.id, r)
  })
  return out
}

/** What a marker's button says: who began the thread, and how many comments follow. */
export function markerLabel(thread: SpecCommentThread | undefined, t: Translate): string {
  const first = thread?.comments[0]
  return first ? t('specs.comments.highlight.label', { name: commentAuthor(first, t), count: thread.comments.length, more: thread.comments.length - 1 }) : t('specs.comments.highlight.labelNoName')
}

/** The positions of the placed threads, as the order of the text needs them. */
export const startsOf = (placed: Placement): Map<string, number> => new Map([...placed].map(([id, range]) => [id, range.from]))

/** RVW-2: the marks of a document whose findings are told apart by their kind, as the person looks at them. */
export function kindDecorations(doc: ProseMirrorNode, placed: Placement, threads: ReadonlyMap<string, SpecCommentThread>, view: FindingsView, active: string | null, t: Translate, onOpen: (id: string) => void, mayDecide = false, questions?: Pick<QuestionHosts, 'show' | 'hide'>): DecorationSet {
  const all = [...threads.values()]
  const numbers = numberKinds(all, startsOf(placed))
  const { kind, hidden, isUnfolded } = viewFor(view, countKinds(all))
  const findings: PlacedFinding[] = []
  const others = new Map<string, { from: number; to: number }>()
  for (const [id, range] of placed) {
    const thread = threads.get(id)
    if (!thread || (id !== active && (hidden || (kind !== null && thread.kind !== kind)))) continue
    if (isOpenFinding(thread)) findings.push({ finding: thread, ...range, ...numbers.get(id)! })
    else others.set(id, range)
  }
  return commentDecorations(doc, others, threads, active, t, onOpen).add(doc, findingDecorations(doc, findings, active, t, onOpen, { hasRows: hasRows(countFlags(all), isUnfolded), mayDecide, questions }))
}

/** The highlight and marker of each placed thread; `active` is the open one. */
export function commentDecorations(doc: ProseMirrorNode, placed: Placement, threads: ReadonlyMap<string, SpecCommentThread>, active: string | null, t: Translate, onOpen: (id: string) => void): DecorationSet {
  const decos: Decoration[] = []
  for (const [id, r] of placed) {
    const thread = threads.get(id)
    const label = markerLabel(thread, t)
    // One person may have begun several: the words that it is about tell them apart
    const words = doc.textBetween(r.from, r.to, ' ').trim().slice(0, 80)
    decos.push(
      Decoration.inline(r.from, r.to, {
        class: id === active ? 'spec-comment-range spec-comment-range-active' : 'spec-comment-range',
        'data-comment-thread': id,
      }),
    )
    decos.push(
      Decoration.widget(r.from, () => markerButton(id, label, words, id === active, onOpen), {
        side: -1,
        key: `comment-marker-${id}-${id === active ? 'a' : 'i'}-${thread?.comments.length ?? 0}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    )
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

function markerButton(id: string, label: string, words: string, active: boolean, onOpen: (id: string) => void): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'spec-comment-marker'
  button.setAttribute('data-over-picture', '')
  button.contentEditable = 'false'
  button.setAttribute('aria-label', label)
  if (words) button.setAttribute('aria-description', words)
  button.setAttribute('aria-pressed', active ? 'true' : 'false')
  button.title = label
  button.dataset.commentMarker = id
  button.addEventListener('mousedown', (e) => e.preventDefault())
  button.addEventListener('click', (e) => {
    e.preventDefault()
    // The keyboard is on this very marker; the mouse only ever reaches the topmost of those on one line
    onOpen(e.detail === 0 ? id : nextOnTheLine(button))
  })
  return passable(button)
}

/**
 * The markers of all comments on one line lie on each other, because each stands in the margin at its line. So a click
 * opens the first of them, and one more click the next.
 */
export function nextOnTheLine(marker: HTMLElement): string {
  const top = (one: Element) => one.getBoundingClientRect().top
  const all = marker.closest('.spec-editor-content')?.querySelectorAll<HTMLElement>('.spec-comment-marker') ?? []
  const here = [...all].filter((one) => Math.abs(top(one) - top(marker)) < 8)
  const open = here.findIndex((one) => one.getAttribute('aria-pressed') === 'true')
  return (here[(open + 1) % here.length] ?? marker).dataset.commentMarker!
}

/** The anchor of `from..to` in the shared document behind `state`, or null when the editor is not bound to one. */
export function selectionAnchor(kind: SpecDocumentKind, state: EditorState, from: number, to: number): NewThreadDraft | 'tooLong' | null {
  if (from === to) return { anchor: { type: 'document' }, quote: '' }
  const doc = sharedDoc(state)
  if (!doc) return null
  try {
    const a = yjsAdapter.anchorAt(doc, kind, from, to)
    if (a.quote.exact === '') return null
    return { anchor: { type: 'range', start: a.start, end: a.end, quote: a.quote, ...(a.alike && { alike: a.alike }) } as NewThreadDraft['anchor'], quote: a.quote.exact }
  } catch (error) {
    // more text than a quote holds
    if (error instanceof RangeError) return 'tooLong'
    throw error
  }
}

/** Where the words of a comment that is being written stand now; null for one on the whole document. */
export function lineOfDraft(editor: Pick<Editor, 'state' | 'isDestroyed'> | null, kind: SpecDocumentKind, { anchor }: Pick<NewThreadDraft, 'anchor'>): number | null {
  if (!editor || editor.isDestroyed || anchor.type !== 'range') return null
  const doc = sharedDoc(editor.state)
  return doc ? (yjsAdapter.commentPlaces(doc, kind, [anchor as unknown as SpecAnchor])[0]?.from ?? null) : null
}

function sharedDoc(state: EditorState): CollabDoc | null {
  const ystate = ySyncPluginKey.getState(state) as { doc?: CollabDoc } | undefined
  const doc = ystate?.doc
  return doc && doc.getXmlFragment(SPEC_COLLAB_FIELD) ? doc : null
}

interface HighlightState {
  decorations: DecorationSet
  placed: Placement
  /** RVW-4: the findings whose words are not those any more that their change, or the answers of their flag, were offered for. */
  outdated: ReadonlySet<string>
  /** RVW-5: the words that the previewed answers were written for are others now. */
  isPreviewOld: boolean
  /** The text changed since the places were read: they only moved with the edits. */
  stale: boolean
}

export const commentHighlightsKey = new PluginKey<HighlightState>('specCommentHighlights')

/** Ctrl+Alt+M, or Cmd+Option+M on macOS (the key, whatever character Option makes of it). */
export function isNewCommentShortcut(e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code' | 'key'>, mac: boolean): boolean {
  return (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && e.altKey && !e.shiftKey && (e.code === 'KeyM' || e.key.toLowerCase() === 'm')
}

/** Settled this long after the document stops changing, the threads are placed again. */
export const REPLACE_AFTER_MS = 200

export interface CommentHighlightOptions {
  store: CommentStore
  kind: SpecDocumentKind
  t: Translate
  /** Opens a thread in the Comments panel. */
  onOpen(id: string): void
  /** Starts a new comment on the selection (Ctrl/Cmd+Alt+M); absent for people who may not comment. */
  onNewComment?: (draft: NewThreadDraft | 'tooLong') => void
  /** SOU-2: the button of a flag says **Decide**; without it **Show**. */
  mayDecide?: boolean
  /** DPH-5: whether the page draws the open questions into the text (`OpenQuestions.tsx`). */
  hasQuestions?: boolean
  mac?: boolean
  /** Where the shortcut is listened for (the window; tests pass their own). */
  keys?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/** Draws the comment highlights of `editor`'s document (every mode); the function returned removes them. */
export function installCommentHighlights(editor: Pick<Editor, 'view' | 'state' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>, options: CommentHighlightOptions): () => void {
  const { store, kind, t, onOpen } = options
  const questions = options.hasQuestions ? questionHostsOf(store) : undefined
  /** Words that somebody moved are found by what they say. From then on they are followed at their new place, where they may change too. */
  const followed = new Map<string, { of: string; anchor: SpecAnchor }>()
  const resolveIn = (state: EditorState) => (threads: OnRange[]): Array<ThreadPlace | null> => {
    const doc = sharedDoc(state)
    if (!doc) return threads.map(() => null)
    const anchors = threads.map((x) => {
      const now = followed.get(x.id)
      return now && now.of === JSON.stringify(x.anchor.start) ? now.anchor : (x.anchor as unknown as SpecAnchor)
    })
    const places = yjsAdapter.commentPlaces(doc, kind, anchors)
    // a page that opens reads its text in parts: what is not there yet did not move
    const moved = places.flatMap((place, i) => (place?.isMoved ? [i] : []))
    const isThere = yjsAdapter.hasArrived(doc, moved.map((i) => anchors[i]!))
    const settled = moved.filter((_, k) => isThere[k])
    if (settled.length > 0) {
      const own = yjsAdapter.placesAt(doc, kind, settled.map((i) => places[i]!))
      settled.forEach((i, k) => followed.set(threads[i]!.id, { of: JSON.stringify(threads[i]!.anchor.start), anchor: { ...anchors[i]!, ...own[k]! } }))
    }
    return places.map((place) => place && { from: place.from, to: place.to, ...(place.textNow === null ? {} : { textNow: place.textNow }) })
  }
  /** Which of `anchors` are not the words any more that they were. */
  const changedIn = (state: EditorState, anchors: readonly RangeAnchor[]): boolean[] => {
    const doc = anchors.length > 0 ? sharedDoc(state) : null
    if (!doc) return anchors.map(() => false)
    const theirs = anchors as unknown as SpecAnchor[]
    const places = yjsAdapter.unchangedPassages(doc, kind, theirs)
    // while the page still reads the text, a passage that is not there yet is no changed one
    const isThere = yjsAdapter.hasArrived(doc, theirs)
    return anchors.map((_, i) => isThere[i] === true && places[i] === null)
  }
  const outdatedIn = (state: EditorState, threads: readonly SpecCommentThread[]): ReadonlySet<string> => {
    const offering = threads.filter((x): x is SpecCommentThread & { anchor: RangeAnchor } => x.status === 'open' && (x.offer !== null || !!x.flag?.question) && x.anchor.type === 'range')
    const isChanged = changedIn(state, offering.map((x) => x.anchor))
    return new Set(offering.filter((_, i) => isChanged[i]).map((x) => x.id))
  }
  /** Where the previewed answer goes: the words that the agent wrote it for; for own words, all that stands there now. */
  const previewPlace = (state: EditorState, { anchor, isOwn }: AnswerPreview, thread: SpecCommentThread | undefined) => {
    const place = isOwn ? thread?.anchor : anchor
    const doc = place?.type === 'range' ? sharedDoc(state) : null
    const found = doc && yjsAdapter.passagesNow(doc, kind, [place as unknown as SpecAnchor])[0]
    return found && found.to <= state.doc.content.size ? found : null
  }
  // the one in front of the person, and whether it was open there: its mark goes with their own "Resolve"
  let last: { id: string | null; wasOpen: boolean } = { id: null, wasOpen: false }
  const settledOne = (): string | null => {
    const id = store.selected()
    if (id !== last.id) last = { id, wasOpen: false }
    if (id !== null && store.get(id)?.status === 'open') last.wasOpen = true
    return last.wasOpen ? null : id
  }
  const build = (state: EditorState): HighlightState => {
    const threads = store.list()
    const placed = placeThreads(threads, state.doc, resolveIn(state), settledOne())
    const byId = new Map(threads.map((x) => [x.id, x]))
    const decorations = kindDecorations(state.doc, placed, byId, store.view(), store.selected(), t, onOpen, options.mayDecide, questions)
    const preview = store.preview()
    const isPreviewOld = preview?.anchor?.type === 'range' && changedIn(state, [preview.anchor])[0] === true
    const at = preview?.change && (preview.isOwn || !isPreviewOld) ? previewPlace(state, preview, byId.get(preview.threadId)) ?? placed.get(preview.threadId) : undefined
    return {
      placed,
      outdated: outdatedIn(state, threads),
      isPreviewOld,
      decorations: at ? decorations.add(state.doc, previewDecorations(state.doc, at, preview!.change!, t, preview!.isOwn)) : decorations,
      stale: false,
    }
  }
  const plugin = new Plugin<HighlightState>({
    key: commentHighlightsKey,
    state: {
      init: (_config, state) => build(state),
      apply: (tr, value, _old, state) => {
        if (tr.getMeta(commentHighlightsKey)) return build(state)
        if (!tr.docChanged) return value
        // until the places are read again, the highlights move with the edit
        const mapping = editMapping(tr)
        const placed = new Map<string, ThreadPlace>()
        for (const [id, r] of value.placed) {
          const from = mapping.map(r.from, 1)
          const to = mapping.map(r.to, -1)
          if (from < to) placed.set(id, { ...r, from, to })
        }
        return { ...value, placed, decorations: value.decorations.map(mapping, tr.doc), stale: true }
      },
    },
    props: {
      decorations: (state) => commentHighlightsKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
    view(view: EditorView) {
      let timer: ReturnType<typeof setTimeout> | null = null
      let queued = false
      const rebuild = () => {
        if (queued) return
        queued = true
        queueMicrotask(() => {
          queued = false
          if (!editor.isDestroyed) view.dispatch(view.state.tr.setMeta(commentHighlightsKey, true).setMeta('addToHistory', false))
        })
      }
      const publish = () => {
        const state = commentHighlightsKey.getState(view.state)
        if (state) store.setPlaced(state.placed, state.outdated, state.isPreviewOld, state.stale)
      }
      publish()
      // another plugin came or went (Suggesting was turned on): the views are made again, and the shared document drew its
      // whole text anew before this one was there to see it, so no place moved along
      if (commentHighlightsKey.getState(view.state)?.stale) rebuild()
      // the threads or the open one changed (a change of places alone comes from here)
      let seen = store.revision()
      const off = store.subscribe(() => {
        if (store.revision() === seen) return
        seen = store.revision()
        rebuild()
      })
      return {
        update(v, prev) {
          if (v.state.doc !== prev.doc) {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = null
              rebuild()
            }, REPLACE_AFTER_MS)
          }
          if (commentHighlightsKey.getState(v.state) !== commentHighlightsKey.getState(prev)) publish()
        },
        destroy() {
          off()
          if (timer) clearTimeout(timer)
        },
      }
    },
  })
  editor.registerPlugin(plugin)
  const keys = options.keys === undefined ? (typeof window === 'undefined' ? null : window) : options.keys
  const onKeyDown = (e: KeyboardEvent) => {
    if (!options.onNewComment || !isNewCommentShortcut(e, options.mac ?? false) || editor.isDestroyed) return
    // not while writing in a form field (a comment's own text box among them)
    const tag = (e.target as { tagName?: string } | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    e.preventDefault()
    const { from, to } = editor.state.selection
    const draft = selectionAnchor(kind, editor.state, from, to)
    if (draft) options.onNewComment(draft)
  }
  keys?.addEventListener('keydown', onKeyDown as EventListener)
  return () => {
    keys?.removeEventListener('keydown', onKeyDown as EventListener)
    if (!editor.isDestroyed) editor.unregisterPlugin(commentHighlightsKey)
  }
}
