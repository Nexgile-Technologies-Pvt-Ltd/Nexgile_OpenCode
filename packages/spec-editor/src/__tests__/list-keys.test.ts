/** Backspace between two lists of one kind makes them one again; a list and something else stay apart. */
import { describe, expect, it } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { joinListsBackward } from '../list-keys.ts'
import { specSchema } from '../schema.ts'

const schema = specSchema('design')

/** The document after Backspace with the caret `at` places behind the start of the text block `text`, and the text before and after the caret; null when the key is the editor's own. */
function backspace(markdown: string, text: string, at = 0) {
  const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc)
  let caret = -1
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) caret = pos + 1 + at
  })
  expect(caret).not.toBe(-1)
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, caret) })
  let after: EditorState | null = null
  if (!joinListsBackward(state, (tr) => (after = state.apply(tr)))) return null
  const { $from } = after!.selection
  after!.doc.check()
  return { lists: after!.doc.childCount, markdown: serializeSpecDoc(after!.doc), caret: `${$from.parent.textBetween(0, $from.parentOffset)}|${$from.parent.textBetween($from.parentOffset, $from.parent.content.size)}` }
}

describe('Backspace between two lists', () => {
  it('takes the words of the paragraph between them to the item above, and the lists are one', () => {
    expect(backspace('1. one\n2. two\n\nbetween\n\n4. four\n5. five\n', 'between')).toEqual({ lists: 1, markdown: '1. one\n2. twobetween\n4. four\n5. five\n', caret: 'two|between' })
    expect(backspace('- one\n\nbetween\n\n- two\n', 'between')).toMatchObject({ lists: 1, caret: 'one|between' })
  })

  it('goes to the last line of the list above, also in a list inside its last item', () => {
    expect(backspace('1. one\n   - inner\n\nx\n\n2. two\n', 'x')).toMatchObject({ lists: 1, caret: 'inner|x' })
  })

  it('at the start of a list right under another of its kind, puts the two together', () => {
    const joined = backspace('- one\n\n* two\n* three\n', 'two')
    expect(joined).toMatchObject({ lists: 1, caret: '|two' })
  })

  it('leaves every other place to the editor', () => {
    expect(backspace('1. one\n\nbetween\n\n- two\n', 'between')).toBeNull()
    expect(backspace('1. one\n\nbetween\n', 'between')).toBeNull()
    expect(backspace('1. one\n\nbetween\n\n2. two\n', 'between', 3)).toBeNull()
    expect(backspace('- one\n\n* two\n* three\n', 'three')).toBeNull()
    expect(backspace('Words.\n\n1. one\n', 'one')).toBeNull()
  })
})
