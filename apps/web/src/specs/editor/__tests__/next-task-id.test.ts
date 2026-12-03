/**
 * SPC-03 step 5: Enter, Tab and Shift+Tab on task lines, the box's states and duplicate ids, on SPC-15's schema and
 * codec (the stored Markdown is what the serializer writes, so each case checks the lines that changed).
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, readSpecTasks, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { cycleTaskState, duplicateTasks, enterInTask, indentTask, nextTaskState, useNextFreeId } from '../task-ids'

const PLAN = [
  '# Implementation Plan',
  '',
  '- [ ] 1. Set up the project',
  '- [ ] 2. Build the toggle',
  '  - [ ] 2.1 Add the setting',
  '    - _Requirements: 1.1_',
  '  - [ ] 2.2 Wire the switch',
  '    - _Requirements: 1.2, 2.1_',
  '- [ ]* 3. Write the docs',
  '',
].join('\n')

function stateOf(markdown: string): EditorState {
  const schema = specSchema('tasks')
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'tasks').doc) })
}

function markdownOf(state: EditorState): string {
  return serializeSpecDoc(state.doc)
}

/** The state with the cursor at the end (or at `offset` characters into the title) of the task with `id`. */
function at(state: EditorState, id: string, offset?: number): EditorState {
  const task = readSpecTasks(state.doc).find(t => t.id === id)!
  const node = state.doc.nodeAt(task.pos)!
  const pos = offset === undefined ? task.pos + node.nodeSize - 1 : task.pos + 1 + offset
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

function run(state: EditorState, command: (s: EditorState, d: (tr: Transaction) => void) => boolean): { state: EditorState; taken: boolean } {
  let next = state
  const taken = command(state, tr => { next = state.apply(tr) })
  return { state: next, taken }
}

function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split('\n')
  const b = after.split('\n')
  return { removed: a.filter(line => !b.includes(line)), added: b.filter(line => !a.includes(line)) }
}

describe('Enter in a task line', () => {
  test('at the end of 2.2 opens 2.3 after it (after its meta line) and renumbers nothing', () => {
    const { state, taken } = run(at(stateOf(PLAN), '2.2'), enterInTask)
    expect(taken).toBe(true)
    const md = markdownOf(state)
    expect(changedLines(PLAN, md)).toEqual({ removed: [], added: ['  - [ ] 2.3 '] })
    expect(md.split('\n').indexOf('  - [ ] 2.3 ')).toBe(md.split('\n').indexOf('    - _Requirements: 1.2, 2.1_') + 1)
    // the cursor is in the new line, ready for its title
    expect(state.selection.$from.parent.attrs.id).toBe('2.3')
  })

  test('then typing a title writes it on the new line', () => {
    const { state } = run(at(stateOf(PLAN), '2.2'), enterInTask)
    const typed = state.apply(state.tr.insertText('Test the toggle'))
    expect(markdownOf(typed)).toContain('  - [ ] 2.3 Test the toggle\n')
  })

  test('in the middle of a title moves the rest of the title into the new task', () => {
    const { state } = run(at(stateOf(PLAN), '1', 'Set up'.length), enterInTask)
    const md = markdownOf(state)
    expect(md).toContain('- [ ] 1. Set up\n')
    // the next free top-level id is 4 (1, 2 and 3 are taken)
    expect(md).toContain('- [ ] 4. the project\n')
    expect(md).toContain('- [ ]* 3. Write the docs')
  })

  test('outside a task line it is not taken', () => {
    const state = stateOf(PLAN)
    const heading = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
    expect(run(heading, enterInTask).taken).toBe(false)
  })
})

describe('Tab and Shift+Tab', () => {
  test('Enter at the end of 2.2 then Tab makes the new task 2.2.1, and no other id changes', () => {
    const entered = run(at(stateOf(PLAN), '2.2'), enterInTask).state
    const { state, taken } = run(entered, (s, d) => indentTask(s, d, 1))
    expect(taken).toBe(true)
    const md = markdownOf(state)
    expect(changedLines(PLAN, md)).toEqual({ removed: [], added: ['    - [ ] 2.2.1 '] })
    expect(readSpecTasks(state.doc).map(t => t.id)).toEqual(['1', '2', '2.1', '2.2', '2.2.1', '3'])
  })

  test('Shift+Tab on the last sub-task gives it the next free id at its parent\'s level', () => {
    const entered = run(at(stateOf(PLAN), '2.2'), enterInTask).state
    const nested = run(entered, (s, d) => indentTask(s, d, 1)).state
    const { state } = run(nested, (s, d) => indentTask(s, d, -1))
    expect(markdownOf(state)).toContain('  - [ ] 2.3 \n')
    expect(readSpecTasks(state.doc).map(t => t.id)).toEqual(['1', '2', '2.1', '2.2', '2.3', '3'])
  })

  test('Tab moves the meta lines a task owns with it', () => {
    const { state } = run(at(stateOf(PLAN), '2.2'), (s, d) => indentTask(s, d, 1))
    const md = markdownOf(state)
    expect(md).toContain('    - [ ] 2.1.1 Wire the switch\n      - _Requirements: 1.2, 2.1_\n')
    const read = readSpecTasks(state.doc).find(t => t.id === '2.1.1')!
    expect(read.requirements).toEqual(['1.2', '2.1'])
  })

  test('a task with sub-tasks, a first task and a middle sub-task keep their place (the key is still taken)', () => {
    for (const [id, direction] of [['2', 1], ['1', 1], ['2.1', -1]] as const) {
      const { state, taken } = run(at(stateOf(PLAN), id), (s, d) => indentTask(s, d, direction))
      expect(taken).toBe(true)
      expect(markdownOf(state)).toBe(PLAN)
    }
  })
})

describe('the task box', () => {
  test('cycles pending, in progress, done, pending; a queued task starts', () => {
    expect([' ', '-', 'x', 'X', '~'].map(nextTaskState)).toEqual(['-', 'x', ' ', ' ', '-'])
  })

  test('two clicks on 2.1 change only that line\'s state character', () => {
    let state = stateOf(PLAN)
    const pos = readSpecTasks(state.doc).find(t => t.id === '2.1')!.pos
    for (let i = 0; i < 2; i++) {
      const tr = state.tr
      expect(cycleTaskState(tr, pos)).toBe(true)
      state = state.apply(tr)
    }
    const md = markdownOf(state)
    expect(changedLines(PLAN, md)).toEqual({ removed: ['  - [ ] 2.1 Add the setting'], added: ['  - [x] 2.1 Add the setting'] })
    expect(md.length).toBe(PLAN.length)
  })
})

describe('duplicate ids', () => {
  const twice = PLAN.replace('- [ ]* 3. Write the docs', '  - [ ] 2.3 One\n  - [ ] 2.3 Two\n- [ ]* 3. Write the docs')

  test('the later occurrence in document order is the duplicate', () => {
    const state = stateOf(twice)
    const duplicates = duplicateTasks(state.doc)
    expect(duplicates.map(d => d.writtenId)).toEqual(['2.3'])
    expect(state.doc.nodeAt(duplicates[0]!.pos)!.textContent).toBe('Two')
  })

  test('Use next free id makes it 2.4 in one change, and nothing else changes', () => {
    const state = stateOf(twice)
    const tr = state.tr
    expect(useNextFreeId(tr, duplicateTasks(state.doc)[0]!.pos)).toBe('2.4')
    expect(tr.steps.length).toBe(1)
    const md = markdownOf(state.apply(tr))
    expect(changedLines(twice, md)).toEqual({ removed: ['  - [ ] 2.3 Two'], added: ['  - [ ] 2.4 Two'] })
    expect(duplicateTasks(state.apply(tr).doc)).toEqual([])
  })
})
