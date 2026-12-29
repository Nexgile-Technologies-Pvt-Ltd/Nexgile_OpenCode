/** Who took the marks of a suggestion out of the text: the review bar tells the person of what went without them, not of their own Undo. */
import { describe, expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { decideSuggestion, parseSpecMarkdown, proposeSuggestion, specSchema } from '@nexgile/spec-editor'
import { isTakenBackHere } from '../decided-here'
import { marksStoreOf } from '../marks-in-document'

const schema = specSchema('design')
const ME = 'me'
const by = (id: string, source: 'person' | 'agent' = 'person', authorUserId: string | null = ME) => ({ id, source, authorUserId })

function opened(ids: string[]) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown('one\n\ntwo\n\nthree\n', 'design').doc) })
  const propose = (tr: Transaction, id: string) => {
    let at = 0
    tr.doc.descendants((node, pos) => {
      if (at === 0 && node.isText && !node.marks.length) at = pos
    })
    proposeSuggestion(tr, { id, from: at, to: at + 2, kind: 'delete' })
    return tr
  }
  for (const id of ids) state = state.apply(propose(state.tr, id))
  let heard: ((event: { transaction: Transaction; appendedTransactions: Transaction[] }) => void) | undefined
  const editor = { get state() { return state }, on: (_name: string, listener: typeof heard) => void (heard = listener) }
  const store = marksStoreOf(editor as unknown as Editor)
  const step = (change: (tr: Transaction) => void, shared?: { isChangeOrigin: boolean; isUndoRedoOperation: boolean }) => {
    const tr = state.tr
    change(tr)
    if (shared) tr.setMeta(ySyncPluginKey, shared)
    state = state.apply(tr)
    heard!({ transaction: tr, appendedTransactions: [] })
  }
  return { store, step, propose }
}

describe('a suggestion that went', () => {
  test('with the person’s own Undo or with a step in this window: they took it back', () => {
    const { store, step } = opened(['undone', 'deleted'])
    expect([...store.get().keys()].sort()).toEqual(['deleted', 'undone'])
    step((tr) => decideSuggestion(tr, 'undone', 'reject'), { isChangeOrigin: true, isUndoRedoOperation: true })
    step((tr) => decideSuggestion(tr, 'deleted', 'reject'))
    expect([...store.get().keys()]).toEqual([])
    expect(isTakenBackHere(by('undone'), ME)).toBe(true)
    expect(isTakenBackHere(by('deleted'), ME)).toBe(true)
    // what the agent or a colleague suggested is said, also when the person deleted the text that it was about
    expect(isTakenBackHere(by('undone', 'agent'), ME)).toBe(false)
    expect(isTakenBackHere(by('undone', 'person', 'ben'), ME)).toBe(false)
    expect(isTakenBackHere(by('undone', 'person', null), null)).toBe(false)
  })

  test('with somebody else’s step: it is said; and one that came back can go again', () => {
    const { step, propose } = opened(['theirs', 'again'])
    step((tr) => decideSuggestion(tr, 'theirs', 'reject'), { isChangeOrigin: true, isUndoRedoOperation: false })
    expect(isTakenBackHere(by('theirs'), ME)).toBe(false)
    step((tr) => decideSuggestion(tr, 'again', 'reject'))
    step((tr) => void propose(tr, 'again'), { isChangeOrigin: true, isUndoRedoOperation: true })
    step((tr) => decideSuggestion(tr, 'again', 'reject'), { isChangeOrigin: true, isUndoRedoOperation: false })
    expect(isTakenBackHere(by('again'), ME)).toBe(false)
  })
})
