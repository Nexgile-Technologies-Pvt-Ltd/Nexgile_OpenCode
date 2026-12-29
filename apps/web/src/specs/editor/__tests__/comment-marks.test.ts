/** The marks of a comment are left out of the page while the caret is elsewhere (`comment-marks.ts`). */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { STARTER_TEXTS } from '@nexgile/spec-model/starter-texts'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { commentMarksPlugin, commentsOf } from '../comment-marks'

const schema = specSchema('tasks')
const plugin = commentMarksPlugin()
const stateOf = (markdown: string) => EditorState.create({ schema, plugins: [plugin], doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'tasks').doc) })
/** What the page leaves out. */
const hidden = (state: EditorState) => (plugin.getState(state)!.set.find() as Array<{ from: number; to: number }>).map(({ from, to }) => state.doc.textBetween(from, to))
const caretAt = (state: EditorState, at: number) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))

describe('the marks of a comment', () => {
  for (const [language, { tasks }] of Object.entries(STARTER_TEXTS)) {
    test(`${language}: the note of a new plan reads without them, and the document keeps them`, () => {
      const state = stateOf(`# ${tasks.title}\n\n${tasks.note}\n`)
      expect(hidden(state)).toEqual(['<!-- ', ' -->'])
      expect(serializeSpecDoc(state.doc)).toContain(tasks.note)
    })
  }

  test('show while the caret is in it, also at its ends, and go when it leaves', () => {
    const state = stateOf('# Plan\n\n<!-- Ask Tom -->\n\n<!--\nTwo\nlines\n-->\n\nText\n')
    const [one, two] = commentsOf(state.doc)
    expect(hidden(state)).toEqual(['<!-- ', ' -->', '<!--\n', '\n-->'])
    for (const at of [one!.from, one!.from + 8, one!.to]) expect(hidden(caretAt(state, at))).toEqual(['<!--\n', '\n-->'])
    expect(hidden(caretAt(caretAt(state, two!.from), 2))).toHaveLength(4)
    // both chosen
    expect(hidden(state.apply(state.tr.setSelection(TextSelection.create(state.doc, one!.from, two!.to))))).toHaveLength(2)
  })

  test('follow what is written before them, and a comment that is none any more shows as it is', () => {
    let state = stateOf('# Plan\n\n<!-- Ask Tom -->\n')
    state = state.apply(state.tr.insertText('New ', 1))
    expect(hidden(state)).toEqual(['<!-- ', ' -->'])
    const [one] = commentsOf(state.doc)
    state = state.apply(state.tr.delete(one!.to - 1, one!.to))
    expect(hidden(state)).toEqual([])
  })

  test('are found where they are after each change, though only the blocks that changed are read', () => {
    let state = stateOf('# Plan\n\n<!-- One -->\n\n> A quote\n>\n> <!-- Two -->\n\nText\n\n<!-- Three -->\n')
    const anew = () => commentsOf(schema.nodeFromJSON(state.doc.toJSON()))
    const words = () => commentsOf(state.doc).map(({ from, to }) => state.doc.textBetween(from, to))
    expect(words()).toEqual(['<!-- One -->', '<!-- Two -->', '<!-- Three -->'])
    const at = (text: string) => {
      let found = -1
      state.doc.descendants((node, pos) => { if (node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text) })
      return found
    }
    for (const change of [
      () => state.tr.insertText('New ', 1),
      () => state.tr.insertText(' and more', at('quote') + 5),
      () => state.tr.insertText('Zwei', at('Two'), at('Two') + 3),
      () => state.tr.delete(0, state.doc.child(0).nodeSize),
      () => state.tr.insert(state.doc.content.size, state.doc.child(0)),
    ]) {
      state = state.apply(change())
      expect(commentsOf(state.doc)).toEqual(anew())
    }
    expect(words()).toEqual(['<!-- One -->', '<!-- Zwei -->', '<!-- Three -->', '<!-- One -->'])
  })

  test('stay where there is nothing else, and in other Markdown', () => {
    expect(hidden(stateOf('# Plan\n\n<!-- -->\n\n<div>One</div>\n'))).toEqual([])
  })
})
