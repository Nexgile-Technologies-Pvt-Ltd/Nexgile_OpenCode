/** Who chose the selected words (PGE-2, LIV-5): the page for the person, or the person. The bar itself: `specs-document-bar.e2e.ts`. */
import { expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { specSchema } from '@nexgile/spec-editor'
import { choosingWords, followChosenWords } from '../chosen-words'

/** As much of the editor as this asks for, with real transactions. */
function text() {
  const schema = specSchema('requirements')
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('The shop keeps the basket.')])])
  let state = EditorState.create({ schema, doc })
  const listeners = new Set<(event: { transaction: Transaction }) => void>()
  const dispatch = (transaction: Transaction) => {
    state = state.apply(transaction)
    for (const listener of listeners) listener({ transaction })
  }
  const select = (tr: Transaction, from: number, to: number) => tr.setSelection(TextSelection.create(tr.doc, from, to))
  const editor = {
    on: (_: string, listener: (event: { transaction: Transaction }) => void) => listeners.add(listener),
    off: (_: string, listener: (event: { transaction: Transaction }) => void) => listeners.delete(listener),
    chain: () => {
      const { tr } = state
      const chain = {
        setTextSelection: ({ from, to }: { from: number; to: number }) => (select(tr, from, to), chain),
        setMeta: (key: string, value: unknown) => (tr.setMeta(key, value), chain),
        run: () => (dispatch(tr), true),
      }
      return chain
    },
  } as unknown as Editor
  return { editor, listeners, dispatch, tr: () => state.tr, selectByHand: (from: number, to: number) => dispatch(select(state.tr, from, to)), selected: () => state.selection }
}

test('words that the page chose are its own until the person chooses some, whoever writes meanwhile', () => {
  const { editor, listeners, dispatch, tr, selectByHand, selected } = text()
  const words = followChosenWords(editor)
  expect(words.turn(), 'nothing is chosen yet').toBe(0)

  choosingWords(editor, { from: 5, to: 9 }).run()
  expect([selected().from, selected().to]).toEqual([5, 9])
  const first = words.turn()
  expect(first).toBeGreaterThan(0)

  // others write, and the server's text takes the place of what was there with the selection put back
  dispatch(tr().insertText('Every day: ', 1))
  expect([selected().from, selected().to]).toEqual([16, 20])
  const replaced = tr().insertText('!', 1)
  dispatch(replaced.setSelection(TextSelection.create(replaced.doc, 17, 21)))
  dispatch(tr().setMeta('anything', true))
  expect(words.turn()).toBe(first)

  // the next change of a review
  choosingWords(editor, { from: 2, to: 4 }).run()
  const second = words.turn()
  expect([0, first]).not.toContain(second)

  selectByHand(2, 6)
  expect(words.turn()).toBe(0)
  dispatch(tr().insertText('?', 1))
  expect(words.turn()).toBe(0)

  words.stop()
  expect(listeners.size).toBe(0)
})
