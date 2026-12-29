/**
 * The suggestions in the open document as their marks are now: where each one starts and ends, and its texts. The Suggestions panel,
 * the review bar and the card at the change read them, and the agent's box counts them, so there is one store for each editor.
 *
 * It tells its readers in the same turn in which the text changed (`useSyncExternalStore`), so what they count is what stands in
 * the text whenever the page is painted.
 */
import { useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Suggestion } from '@nexgile/platform-client'
import { mayAddSuggestions, suggestionsIn } from '@nexgile/spec-editor'
import { takesOutHere } from './decided-here'

interface MarksOf {
  from: number
  /** Where its last mark ends (EDT-2: the review bar follows a caret placed in it). */
  to: number
  kind: Suggestion['kind']
  inserted: string
  deleted: string
}

type Marks = ReadonlyMap<string, MarksOf>
const NONE: Marks = new Map()

interface MarksStore {
  get(): Marks
  subscribe(listener: () => void): () => void
}

/** A step made in this window; what others write comes through the shared document, and so does the person's own Undo. */
const isOwn = (tr: Transaction): boolean => {
  const shared = tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined
  return !shared?.isChangeOrigin || shared.isUndoRedoOperation === true
}

const stores = new WeakMap<Editor, MarksStore>()

/**
 * Their texts come from the marks: a writer's record is filled only after the next Markdown copy, and someone may have typed in a
 * suggestion since.
 */
export function marksStoreOf(editor: Editor): MarksStore {
  const known = stores.get(editor)
  if (known) return known
  let marks = NONE
  let last = '[]'
  const listeners = new Set<() => void>()
  const read = (isOwnStep = false) => {
    const next = new Map<string, MarksOf>()
    for (const [id, s] of suggestionsIn(editor.state.doc)) next.set(id, { from: s.from, to: s.to, kind: s.kind, inserted: s.inserted, deleted: s.deleted })
    const key = JSON.stringify([...next])
    if (key === last) return
    last = key
    if (isOwnStep) takesOutHere([...marks.keys()].filter((id) => !next.has(id)), [...next.keys()].filter((id) => !marks.has(id)))
    marks = next
    for (const listener of [...listeners]) listener()
  }
  read()
  // it lives as long as the editor, which lets go of its listeners when it ends
  editor.on('transaction', ({ transaction, appendedTransactions }: { transaction: Transaction; appendedTransactions: Transaction[] }) => {
    const changes = [transaction, ...appendedTransactions].filter((tr) => tr.docChanged)
    if (changes.length === 0) return
    // a document without suggestions that steps without any changed (as typing does) still has none
    if (last === '[]' && !changes.some(mayAddSuggestions)) return
    read(changes.some(isOwn))
  })
  const store: MarksStore = {
    get: () => marks,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  stores.set(editor, store)
  return store
}

const noSubscription = () => () => {}
const noMarks = () => NONE

export function useMarksInDocument(editor: Editor | null): Marks {
  const store = editor && !editor.isDestroyed ? marksStoreOf(editor) : null
  return useSyncExternalStore(store?.subscribe ?? noSubscription, store?.get ?? noMarks, noMarks)
}

const says = (record: Suggestion, marks: MarksOf) => marks.kind === record.kind && marks.deleted === record.beforeText && marks.inserted === record.afterText
/** What a record was last made into. The marks move with each letter that somebody types, and nearly always say the same. */
const made = new WeakMap<Suggestion, Suggestion>()

/** A pending record with the kind and texts its marks have now (when they are in the document): the same object as long as they say the same. */
export function withMarks(record: Suggestion, marks: MarksOf | undefined): Suggestion {
  if (!marks || says(record, marks)) return record
  const last = made.get(record)
  if (last && says(last, marks)) return last
  const now = { ...record, kind: marks.kind, beforeText: marks.deleted, afterText: marks.inserted }
  made.set(record, now)
  return now
}
