/** The note on how tasks are written shows in an empty plan only (`start-note.ts`). */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { STARTER_TEXTS } from '@nexgile/spec-model/starter-texts'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import type { DecorationSet } from '@tiptap/pm/view'
import { startNoteDone, startNotePlugin } from '../start-note'

const schema = specSchema('tasks')
const docOf = (markdown: string): ProseMirrorNode => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'tasks').doc)
const TASK = '- [ ] 1. Lock the account\n  - _Requirements: 2.1_\n'
const leftOut = (doc: ProseMirrorNode): string | null => {
  const at = startNoteDone(doc)
  return at && doc.textBetween(at.from, at.to)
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

  test('it goes with the first task, comes back when the last one goes, and stays in the document', () => {
    const plugin = startNotePlugin()
    let state = EditorState.create({ schema, plugins: [plugin], doc: docOf(`# Plan\n\n${STARTER_TEXTS.en.tasks.note}\n\n${TASK}`) })
    const shown = () => (plugin.getState(state) as DecorationSet).find().length
    expect(shown()).toBe(1)
    expect(serializeSpecDoc(state.doc)).toContain(STARTER_TEXTS.en.tasks.note)
    const list = state.doc.lastChild!
    state = state.apply(state.tr.delete(state.doc.content.size - list.nodeSize, state.doc.content.size))
    expect(shown()).toBe(0)
    expect(serializeSpecDoc(state.doc)).toContain(STARTER_TEXTS.en.tasks.note)
  })
})
