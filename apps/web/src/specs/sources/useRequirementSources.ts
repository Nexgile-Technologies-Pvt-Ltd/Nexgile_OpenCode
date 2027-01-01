/**
 * `useRequirementSources`: the sources of the open document (TRC-1.3) for as long as its editor is there: they are read
 * when it opens and kept up to date (`store.ts`), each is followed to where its place is in the text as people type
 * (400 ms after the last change, anyone's), and each place with a source gets its mark (`source-marks.ts`).
 *
 * The text is read only while the document has a source, the form for a new one is open, or the project wants a source for
 * every requirement (TRC-7: the tab says how many have one). A press of a mark opens the
 * Sources tab at its place.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { DecorationSet } from '@tiptap/pm/view'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { serializedDoc } from '../checks/serialized'
import { waitAfter } from '../editor/edit-mapping'
import { showSpecSidePanel } from '../editor/registries'
import { reportEditorProblem } from '../editor/report'
import { OPENING_MS } from '../editor/open-at-text'
import { keepInSight, revealRange, type RevealOptions } from '../editor/reveal'
import { badgeOf } from '../knowledge/state-model'
import { dayWords } from '../knowledge/validity-model'
import { useSourceRequired } from './coverage'
import { ASSUMPTION_KEYS, assumptionOf, doubtOf, groupSources, isSource, placeName, SOURCED_KINDS, startsOn, toCheck, type SourceGroup } from './model'
import { anchorAt, placeAnchors, setSourceMarks, sourceMarksKey, type PlacedAnchor, type SourceMark } from './source-marks'
import { sourcesStoreFor, type SourcesClient, type SourcesStore } from './store'

type Translate = (key: string, values?: Record<string, unknown>) => string

export const SOURCES_PANEL_ID = 'sources'
/** The wait after the last change before the text is read, as long as the checks' (`CHECKS_DEBOUNCE_MS`): both read it once. */
export const FOLLOW_DEBOUNCE_MS = 400

export type SourcesEditor = Pick<Editor, 'state' | 'view' | 'on' | 'off' | 'isDestroyed'>

let last: { doc: SourcesEditor['state']['doc']; kind: string; placed: readonly PlacedAnchor[] } | null = null

/** The places of the document as it is in `editor` now, read once for each state of it: numbers, sources, findings and comments all ask. */
export function placesIn(editor: Pick<SourcesEditor, 'state'>, kind: string): readonly PlacedAnchor[] {
  const doc = editor.state.doc
  if (last?.doc !== doc || last.kind !== kind) {
    const serialized = serializedDoc(doc)
    last = { doc, kind, placed: placeAnchors(sourceAnchorsOf(serialized.markdown, kind), { doc, ...serialized }) }
  }
  return last.placed
}

/** Puts the caret at a place of the text and brings it into view; nothing when the text has no such place. */
export function goToPlace(editor: Pick<Editor, 'state' | 'view' | 'isDestroyed'> | null, kind: string, anchor: string, options: RevealOptions = {}): boolean {
  if (!editor || editor.isDestroyed) return false
  const place = placesIn(editor, kind).find((p) => p.anchor.id === anchor)
  if (!place) return false
  const { $from } = TextSelection.near(editor.state.doc.resolve(Math.min(place.from, editor.state.doc.content.size)))
  // the caret at its start; for somebody who only reads, and has no caret, its words
  revealRange(editor, { from: $from.pos, to: editor.view.editable ? $from.pos : $from.end() }, options)
  return true
}

/**
 * The same for a link, which may be faster than the text: now, or as soon as there is a text, and still there once the rest
 * of the page stands. `done` hears whether the text has the place. The function returned stops the waiting for a text.
 */
export function goToPlaceSoon(editor: SourcesEditor | null, kind: string, anchor: string, done: (found: boolean) => void): () => void {
  return whenPlaced(editor, kind, (at) => {
    const found = goToPlace(at, kind, anchor)
    if (found) keepInSight(at)
    done(found)
  })
}

/** Brings the place of a link into sight whose own thing is open beside the text: the caret and the focus stay where they are. */
export function showPlaceSoon(editor: SourcesEditor | null, kind: string, anchor: string): () => void {
  return whenPlaced(editor, kind, (at) => {
    let read: { doc: SourcesEditor['state']['doc']; from: number | null } | null = null
    const placeOf = () => {
      const { doc } = at.state
      if (read?.doc !== doc) read = { doc, from: placesIn(at, kind).find((p) => p.anchor.id === anchor)?.from ?? null }
      return read.from
    }
    keepInSight(at, OPENING_MS, { placeOf })
  })
}

/** Calls `then` once, now or as soon as the text has places. The function returned stops the waiting. */
function whenPlaced(editor: SourcesEditor | null, kind: string, then: (editor: SourcesEditor) => void): () => void {
  const look = () => {
    if (!editor || editor.isDestroyed || placesIn(editor, kind).length === 0) return
    editor.off('update', look)
    then(editor)
  }
  editor?.on('update', look)
  look()
  return () => void editor?.off('update', look)
}

/** Opens the Sources tab with the form for a new source, at `anchor` or at the place of the caret (or of the start of the selection). */
export function startAddingSource(editor: Pick<SourcesEditor, 'state'>, store: SourcesStore, kind: string, anchor?: string): void {
  const placed = placesIn(editor, kind)
  store.setText(placed.map((p) => p.anchor))
  const at = anchor === undefined ? anchorAt(placed, editor.state.selection.from) : (placed.find((p) => p.anchor.id === anchor)?.anchor ?? null)
  // the document's title is where the caret is before anybody put it somewhere: the person chooses then
  store.startAdding(at && at !== placed[0]?.anchor ? at.id : null)
  showSpecSidePanel(SOURCES_PANEL_ID)
}

/** Opens the Sources tab at a place, from anywhere on the document's page. */
export function showSourcesOf(client: SourcesClient, orgId: string, documentId: string, anchor: string): void {
  sourcesStoreFor(client, orgId, documentId).show(anchor)
  showSpecSidePanel(SOURCES_PANEL_ID)
}

/** The marks of `groups`: at the end of each place's line, with the number there and what `words` says of a group. */
export function placedMarks<G extends { anchor: string; sources: readonly unknown[] }>(groups: readonly G[], placed: readonly PlacedAnchor[], words: (group: G, place: SourceAnchor) => Pick<SourceMark, 'label' | 'toCheck' | 'doubtful' | 'text'>): SourceMark[] {
  const at = new Map(placed.map((p) => [p.anchor.id, p]))
  return groups.flatMap((group) => {
    const place = at.get(group.anchor)
    return place ? [{ anchor: group.anchor, pos: place.to, count: group.sources.length, ...words(group, place.anchor) }] : []
  })
}

/** The marks of the sources: how many a place has, how many of them are to check (RUL-1.2), and whether one is a draft or replaced (REG-3) or an assumption (REG-4), and from when on they hold (TRC-4). */
export function marksOf(groups: readonly SourceGroup[], placed: readonly PlacedAnchor[], t: Translate): SourceMark[] {
  // why the agent concluded a rule (RUL-2) is no source: a place with nothing else has no mark
  const sourced = groups.map((g) => ({ ...g, sources: g.sources.filter(isSource) })).filter((g) => g.sources.length > 0)
  return placedMarks(sourced, placed, (group, place) => {
    const checks = group.sources.filter(toCheck).length
    const doubt = doubtOf(group.sources)
    const counted = t('specs.sources.mark', { count: group.sources.length, place: placeName(place, t) })
    const named = checks > 0 ? `${counted}. ${t('specs.sources.markToCheck', { count: checks })}` : counted
    const assumed = group.sources.map(assumptionOf)
    const states = [...(doubt ? [badgeOf(doubt).key] : []), ...(['wrong', 'open'] as const).flatMap((s) => (assumed.includes(s) ? [ASSUMPTION_KEYS[s]] : []))]
    const doubted = states.reduce((mark, key) => t('specs.sources.markDoubt', { mark, state: t(key) }), named)
    const start = startsOn(group.sources)
    const from = start && t('specs.knowledge.validity.period.from', { from: dayWords(start) })
    const label = from ? t('specs.sources.markFrom', { count: group.sources.length, mark: doubted, from }) : doubted
    return { toCheck: checks, label, ...(states.length > 0 ? { doubtful: true as const } : {}), ...(from ? { from } : {}) }
  })
}

export interface FollowSourcesDeps {
  t: Translate
  report: (error: unknown) => void
  open: (anchor: string) => void
  /** The text is read also while the document has no source. */
  always?: boolean
  debounceMs?: number
}

/** Follows the sources of `store` in `editor` and marks their places; the function returned stops it and takes the marks away. */
export function followSources(editor: SourcesEditor, store: SourcesStore, kind: string, deps: FollowSourcesDeps): () => void {
  const debounceMs = deps.debounceMs ?? FOLLOW_DEBOUNCE_MS
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let marked = ''
  let read: { doc: unknown; placed: readonly PlacedAnchor[] } | null = null

  const show = (marks: readonly SourceMark[]) => {
    const drawn = editor.isDestroyed ? undefined : sourceMarksKey.getState(editor.state)
    // most documents have no source: they get no transaction either
    if (!drawn || (marks.length === 0 && drawn.decorations === DecorationSet.empty)) return
    const key = JSON.stringify(marks)
    if (key === marked) return
    marked = key
    editor.view.dispatch(setSourceMarks(editor.state.tr, marks, deps.open))
  }

  const run = () => {
    timer = null
    if (stopped || editor.isDestroyed) return
    const { active, adding } = store.snapshot()
    if (active.length === 0 && !adding && !deps.always) {
      show([])
      return
    }
    try {
      if (read?.doc !== editor.state.doc || store.snapshot().anchors === null) {
        read = { doc: editor.state.doc, placed: placesIn(editor, kind) }
        store.setText(read.placed.map((p) => p.anchor))
      }
      const now = store.snapshot()
      show(marksOf(groupSources(now.active, now.places, now.anchors ?? []), read.placed, deps.t))
    } catch (error) {
      // a text that cannot be written as Markdown right now (the checks say so too): no marks until the next change
      show([])
      deps.report(error)
    }
  }

  const soon = (ms: number) => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(run, ms)
  }
  const onUpdate = (event?: { transaction?: Transaction }) => {
    // the marks were mapped by the edit: they are drawn again even when nothing else changed
    marked = ''
    soon(waitAfter(event, debounceMs))
  }
  let seen = store.snapshot()
  const stopStore = store.subscribe(() => {
    const now = store.snapshot()
    const changed = now.active !== seen.active || (now.adding === null) !== (seen.adding === null)
    seen = now
    // after this turn: a list that arrives while the text is being read is drawn with it
    if (changed && timer === null) soon(0)
  })
  editor.on('update', onUpdate)
  run()

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    stopStore()
    editor.off('update', onUpdate)
    show([])
  }
}

export interface RequirementSourcesTarget {
  orgId: string
  /** The project whose events are followed; null on a document only shared with the person. */
  projectId: string | null
  documentId: string
  kind: string
  /** SGN-2.2: a guest is shown no sources (they name the organisation's own files and feedback), nor is somebody with a role on a part of the project (SGN-7): nothing is asked for. */
  guest?: boolean
}

export function useRequirementSources(editor: Editor | null, target: RequirementSourcesTarget, client: SourcesClient = platform): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, documentId, kind, guest = false } = target
  const on = useFlag('specs.requirement_sources', guest ? null : orgId) && !guest && SOURCED_KINDS.has(kind)
  const always = useSourceRequired(orgId, on && kind === 'requirements' ? projectId : null)
  useEffect(() => {
    if (!on) return
    const store = sourcesStoreFor(client, orgId, documentId)
    void store.refresh()
    return store.watch(projectId)
  }, [client, documentId, on, orgId, projectId])
  useEffect(() => {
    if (!on || !editor || editor.isDestroyed) return
    const store = sourcesStoreFor(client, orgId, documentId)
    return followSources(editor, store, kind, {
      t: (key, values) => translate.current(key, values),
      report: (error) => reportEditorProblem(error, 'sources', documentId),
      open: (anchor) => {
        store.show(anchor)
        showSpecSidePanel(SOURCES_PANEL_ID)
      },
      always,
    })
  }, [always, client, documentId, editor, kind, on, orgId])
}
