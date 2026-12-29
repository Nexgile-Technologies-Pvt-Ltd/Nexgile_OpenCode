/** An empty plan says so in plain words, with a button for its first task; with a task the note is left out (`start-note.ts`). */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { STARTER_TEXTS } from '@nexgile/spec-model/starter-texts'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { beginPlan, startNoteKey, startNoteOf, startNotePlugin } from '../start-note'

const schema = specSchema('tasks')
const docOf = (markdown: string): ProseMirrorNode => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'tasks').doc)
const TASK = '- [ ] 1. Lock the account\n  - _Requirements: 2.1_\n'
const leftOut = (doc: ProseMirrorNode): string | null => {
  const at = startNoteOf(doc)
  return at?.isDone ? doc.textBetween(at.from, at.to) : null
}
const plugin = startNotePlugin((key) => key)
const stateOf = (markdown: string) => EditorState.create({ schema, plugins: [plugin], doc: docOf(markdown) })
/** What stands on the page for the note: `words`, `nothing`, or the comment as it is. */
const shows = (state: EditorState): 'words' | 'nothing' | 'comment' => {
  const found = startNoteKey.getState(state)!.set.find()
  return found.length === 2 ? 'words' : found.length === 1 ? 'nothing' : 'comment'
}

describe('the note of an empty plan', () => {
  for (const [language, { tasks }] of Object.entries(STARTER_TEXTS)) {
    test(`${language}: it shows while the plan is empty, and not beside a task`, () => {
      const empty = `# ${tasks.title}\n\n${tasks.note}\n`
      expect(leftOut(docOf(empty))).toBeNull()
      expect(leftOut(docOf(`${empty}\n${TASK}`))).toBe(tasks.note)
    })
  }

  test('a new plan of a spec begins with it', () => {
    expect(leftOut(docOf(`${buildStarterDocument('tasks', 'Lockout', undefined)}\n${TASK}`))).toBe(STARTER_TEXTS.en.tasks.note)
  })

  test("a comment of a person's own always shows, before the tasks and after them", () => {
    expect(leftOut(docOf(`# Plan\n\n<!-- Ask Tom before task 2 -->\n\n${TASK}`))).toBeNull()
    expect(leftOut(docOf(`# Plan\n\n${TASK}\n${STARTER_TEXTS.en.tasks.note}\n`))).toBeNull()
  })

  test('it goes with the first task, the words come back when the last one goes, and it stays in the document', () => {
    let state = stateOf(`# Plan\n\n${STARTER_TEXTS.en.tasks.note}\n\n${TASK}`)
    expect(shows(state)).toBe('nothing')
    expect(serializeSpecDoc(state.doc)).toContain(STARTER_TEXTS.en.tasks.note)
    const list = state.doc.lastChild!
    state = state.apply(state.tr.delete(state.doc.content.size - list.nodeSize, state.doc.content.size))
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)))
    expect(shows(state)).toBe('words')
    expect(serializeSpecDoc(state.doc)).toContain(STARTER_TEXTS.en.tasks.note)
  })

  test('the comment shows while the caret is in it, so that nobody types unseen', () => {
    let state = stateOf(`# Plan\n\n${STARTER_TEXTS.en.tasks.note}\n`)
    const { from, to } = startNoteOf(state.doc)!
    expect(shows(state)).toBe('words')
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from + 3)))
    expect(shows(state)).toBe('comment')
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, to - 1)))
    expect(shows(state)).toBe('comment')
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)))
    expect(shows(state)).toBe('words')
  })

  test('the button writes the first task with the caret in it; an empty line at the end makes room, one with words stays', () => {
    const begin = (markdown: string, change: (state: EditorState) => EditorState = (state) => state, editable = true) => {
      let state = change(stateOf(markdown))
      let isFocused = false
      beginPlan({ get state() { return state }, dispatch: (tr) => { state = state.apply(tr) }, focus: () => { isFocused = true }, editable } as Parameters<typeof beginPlan>[0])
      return { state, isFocused }
    }
    const empty = `# Plan\n\n${STARTER_TEXTS.en.tasks.note}\n`
    const { state, isFocused } = begin(empty)
    expect(isFocused).toBe(true)
    expect(shows(state)).toBe('nothing')
    expect(state.selection.$from.parent.type.name).toBe('specTaskItem')
    expect(serializeSpecDoc(state.apply(state.tr.insertText('Send the reminder')).doc)).toBe(`${empty}\n- [ ] 1. Send the reminder\n`)
    const withLine = (words: string) => begin(empty, (one) => one.apply(one.tr.insert(one.doc.content.size, schema.nodes.paragraph!.create(null, words ? schema.text(words) : null)))).state.doc
    expect(withLine('').childCount).toBe(3)
    expect(withLine('First the easy ones').child(2).textContent).toBe('First the easy ones')
    // whoever cannot write there begins nothing
    expect(begin(empty, undefined, false)).toMatchObject({ isFocused: false })
  })
})
