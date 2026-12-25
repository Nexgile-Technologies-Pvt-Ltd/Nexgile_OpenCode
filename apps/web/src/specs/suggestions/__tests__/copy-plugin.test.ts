/** #1116: a copy of a text with suggestions that wait holds the text as it stands. */
import { describe, expect, test } from 'bun:test'
import { AllSelection, EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, proposeBlockSuggestion, proposeSuggestion, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { selectionAsItStands } from '../copy-plugin'

const KIND: SpecDocumentKind = 'design'
const schema = specSchema(KIND)
const stateOf = (md: string) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(md, KIND).doc) })
const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '\n')

/** Where `text` begins and ends in the document. */
function rangeOf(state: EditorState, text: string): { from: number; to: number } {
  const found: { from: number; to: number }[] = []
  state.doc.descendants((node, pos) => {
    const i = node.isText ? node.text!.indexOf(text) : -1
    if (i >= 0) found.push({ from: pos + i, to: pos + i + text.length })
  })
  if (found.length !== 1) throw new Error(`"${text}" is there ${found.length} times`)
  return found[0]!
}

function suggest(state: EditorState, id: string, exact: string, text: string): EditorState {
  const tr = state.tr
  proposeSuggestion(tr, { id, ...rangeOf(state, exact), ...(text === '' ? { kind: 'delete' as const } : { kind: 'replace' as const, text }) })
  return state.apply(tr)
}

const copied = (state: EditorState, selection = new AllSelection(state.doc) as EditorState['selection']) => {
  const settled = selectionAsItStands(state.apply(state.tr.setSelection(selection)))
  return settled && settled.selection.content().content.textBetween(0, settled.selection.content().content.size, '\n')
}

describe('a copy of a text with suggestions that wait', () => {
  test('has neither the suggested words nor a mark at the words that would go', () => {
    const state = suggest(suggest(stateOf('The pager waits 10 minutes.\n\nIt calls Ana.\n'), 'a', 'The', 'Each'), 'b', 'Ana', '')
    expect(textOf(state)).toBe('TheEach pager waits 10 minutes.\nIt calls Ana.')
    expect(copied(state)).toBe('The pager waits 10 minutes.\nIt calls Ana.')
    const settled = selectionAsItStands(state.apply(state.tr.setSelection(new AllSelection(state.doc))))!
    let marks = 0
    settled.selection.content().content.descendants((node) => {
      marks += node.marks.length
    })
    expect(marks).toBe(0)
    // the document itself is as it was
    expect(textOf(state)).toContain('TheEach')
  })

  test('a part of the text: only what was chosen, and a text no suggestion touches is left to the editor', () => {
    const state = suggest(stateOf('The pager waits 10 minutes.\n\nIt calls Ana.\n'), 'a', '10', '5')
    const part = TextSelection.create(state.doc, rangeOf(state, 'waits ').from, rangeOf(state, ' minutes').to)
    expect(copied(state, part)).toBe('waits 10 minutes')
    const other = rangeOf(state, 'calls')
    expect(copied(state, TextSelection.create(state.doc, other.from, other.to))).toBeNull()
  })

  test('nothing but suggested words: these words, as they were chosen', () => {
    const state = suggest(stateOf('It calls Ana.\n'), 'a', 'Ana', 'Ben')
    const ben = rangeOf(state, 'Ben')
    expect(copied(state, TextSelection.create(state.doc, ben.from, ben.to))).toBeNull()
  })

  test('a suggested paragraph is left out, whichever end of the selection it is at', () => {
    const start = stateOf('First.\n\nLast.\n')
    for (const at of [0, start.doc.child(0).nodeSize, start.doc.content.size]) {
      const tr = start.tr
      proposeBlockSuggestion(tr, { id: 'a', from: at, to: at, blocks: [stateOf('Suggested.').doc.child(0)] })
      const state = start.apply(tr)
      expect(textOf(state)).toContain('Suggested.')
      expect(copied(state)).toBe('First.\nLast.')
    }
  })
})
