/** Home on a line that begins with a mark (`line-start.ts`): where the caret goes, and what is left to the browser. */
import { describe, expect, test } from 'bun:test'
import { Schema } from '@tiptap/pm/model'
import { EditorState, NodeSelection, TextSelection, type Selection, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { toLineStart } from '../line-start'

const schema = new Schema({
  nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'text*' }, horizontal_rule: { group: 'block' }, text: {} },
})
const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Before it')]), schema.node('paragraph', null, [schema.text('THE SYSTEM SHALL show it')]), schema.node('horizontal_rule')])
/** Where the second paragraph and its text begin. */
const [BLOCK, START] = [11, 12]
/** Its first ten letters stand in the first line, the others in a second one. */
const lineOf = (pos: number) => (pos - START < 10 ? { left: 0, right: 0, top: 100, bottom: 120 } : { left: 0, right: 0, top: 128, bottom: 148 })

function press(selection: Selection, event: Partial<KeyboardEvent>, { first = 'mark', onMac = false }: { first?: 'mark' | 'text' | 'nothing'; onMac?: boolean } = {}) {
  const state = EditorState.create({ doc, selection })
  let after: EditorState | null = null
  const view = {
    state,
    nodeDOM: (pos: number) => ({ firstChild: first === 'nothing' ? null : first === 'mark' && pos === BLOCK ? { contentEditable: 'false' } : { data: 'text' } }),
    coordsAtPos: lineOf,
    dispatch: (tr: Transaction) => (after = state.apply(tr)),
  }
  const isDone = toLineStart(view as unknown as EditorView, { key: 'Home', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...event } as KeyboardEvent, onMac)
  const now = (after as EditorState | null)?.selection
  return { isDone, at: now ? [now.anchor, now.head] : null }
}
const caret = (offset: number, anchor = offset) => TextSelection.create(doc, START + anchor, START + offset)
const LEFT = { isDone: false, at: null }

describe('Home on a line that begins with a mark', () => {
  test('goes to its first letter, from everywhere on that line', () => {
    for (const offset of [0, 1, 9]) expect(press(caret(offset), {})).toEqual({ isDone: true, at: [START, START] })
  })
  test('with Shift it selects up to there; a selection ends', () => {
    expect(press(caret(5), { shiftKey: true })).toEqual({ isDone: true, at: [START + 5, START] })
    expect(press(caret(3, 8), { shiftKey: true })).toEqual({ isDone: true, at: [START + 8, START] })
    expect(press(caret(3, 8), {})).toEqual({ isDone: true, at: [START, START] })
  })
  test('the browser has every other line, block and key', () => {
    expect(press(caret(15), {})).toEqual(LEFT)
    expect(press(caret(5), {}, { first: 'text' })).toEqual(LEFT)
    expect(press(caret(5), {}, { first: 'nothing' })).toEqual(LEFT)
    expect(press(TextSelection.create(doc, 4), {})).toEqual(LEFT)
    expect(press(NodeSelection.create(doc, doc.content.size - 1), {})).toEqual(LEFT)
    for (const event of [{ key: 'End' }, { key: 'ArrowLeft' }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { key: 'ArrowLeft', metaKey: true }]) expect(press(caret(5), event)).toEqual(LEFT)
  })
  test('on a Mac it is Command and the left arrow, and Home scrolls the page', () => {
    expect(press(caret(5), { key: 'ArrowLeft', metaKey: true }, { onMac: true })).toEqual({ isDone: true, at: [START, START] })
    for (const event of [{}, { key: 'ArrowLeft' }, { key: 'ArrowLeft', metaKey: true, altKey: true }]) expect(press(caret(5), event, { onMac: true })).toEqual(LEFT)
  })
})
