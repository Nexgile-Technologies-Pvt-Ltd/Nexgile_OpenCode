/**
 * SPC-03 step 5: Enter, Tab and Shift+Tab on task lines, the box's states and duplicate ids, on SPC-15's schema and
 * codec (the stored Markdown is what the serializer writes, so each case checks the lines that changed).
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, readSpecTasks, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { markdownSlice, pasteTransaction } from '../smart-paste'
import { addTypedDetail, cycleTaskState, deleteInTasks, dropTypedTaskStart, duplicateTasks, enterInListLine, enterInTask, indentTask, nextTaskState, startTaskAt, useNextFreeId } from '../task-ids'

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

/** The starter tasks.md (SPC-01) with a paragraph after its heading holding `text`, the cursor after `cursorAt` characters. */
function withParagraph(text: string, cursorAt = text.length, markdown = '# Implementation Plan: Account lockout\n\n<!-- Numbered checkbox tasks -->\n'): EditorState {
  const schema = specSchema('tasks')
  const json = parseSpecMarkdown(markdown, 'tasks').doc
  const content = [...(json.content ?? [])]
  content.splice(1, 0, { type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })
  const doc = schema.nodeFromJSON({ ...json, content })
  let pos = 0
  doc.forEach((node, offset, index) => { if (index === 1) pos = offset + 1 + cursorAt })
  return EditorState.create({ schema, doc, selection: TextSelection.create(doc, pos) })
}

/** A space typed at the cursor: `startTaskAt` first, as the editor's plugin does, else the plain text. */
function typeSpace(state: EditorState): { state: EditorState; taken: boolean } {
  const { from, to } = state.selection
  let next = state
  const taken = startTaskAt(state, tr => { next = state.apply(tr) }, from, to, ' ')
  return { state: taken ? next : state.apply(state.tr.insertText(' ', from, to)), taken }
}

const typeText = (state: EditorState, text: string) => state.apply(state.tr.insertText(text))

/**
 * The starter tasks.md with, after its heading, the line as the editor's list input rule leaves it once `- ` is typed:
 * a bullet list whose `items` each hold a paragraph; the cursor after `cursorAt` characters of the first item.
 */
function withBullet(items: string[], cursorAt = items[0]!.length): EditorState {
  const schema = specSchema('tasks')
  const json = parseSpecMarkdown('# Implementation Plan: Account lockout\n\n<!-- Numbered checkbox tasks -->\n', 'tasks').doc
  const content = [...(json.content ?? [])]
  content.splice(1, 0, { type: 'bulletList', content: items.map(text => ({ type: 'listItem', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] })) })
  const doc = schema.nodeFromJSON({ ...json, content })
  let pos = 0
  doc.forEach((node, offset, index) => { if (index === 1) pos = offset + 3 + cursorAt })
  return EditorState.create({ schema, doc, selection: TextSelection.create(doc, pos) })
}

describe('starting a task with "- [ ]" and a space', () => {
  test('in an empty tasks.md: the paragraph becomes task 1, then Enter opens 2 and 3', () => {
    const { state: started, taken } = typeSpace(withParagraph('- [ ]'))
    expect(taken).toBe(true)
    expect(started.selection.$from.parent.type.name).toBe('specTaskItem')
    expect(started.selection.$from.parent.attrs.id).toBe('1')
    let state = typeText(started, 'Count failed sign-ins')
    state = run(state, enterInTask).state
    state = typeText(state, 'Lock the account')
    state = run(state, enterInTask).state
    state = typeText(state, 'Show the unlock time')
    const md = markdownOf(state)
    expect(md).toBe('# Implementation Plan: Account lockout\n\n- [ ] 1. Count failed sign-ins\n- [ ] 2. Lock the account\n- [ ] 3. Show the unlock time\n\n<!-- Numbered checkbox tasks -->\n')
    // read back as the tasks.md readers read it
    expect(readSpecTasks(stateOf(md).doc).map(t => [t.id, t.title, t.state])).toEqual([['1', 'Count failed sign-ins', ' '], ['2', 'Lock the account', ' '], ['3', 'Show the unlock time', ' ']])
  })

  test('the text after the cursor becomes the title; "*" and "+" work as "-" does', () => {
    const { state, taken } = typeSpace(withParagraph('* [ ]Lock the account', 5))
    expect(taken).toBe(true)
    expect(markdownOf(state)).toContain('\n- [ ] 1. Lock the account\n')
    expect(state.selection.$from.parentOffset).toBe(0)
    expect(typeSpace(withParagraph('+ [ ]')).taken).toBe(true)
  })

  test('typing "- " first made the line a bullet list: "[ ]" and a space there make it task 1 too', () => {
    const { state: started, taken } = typeSpace(withBullet(['[ ]Count failed sign-ins'], 3))
    expect(taken).toBe(true)
    expect(started.selection.$from.parent.type.name).toBe('specTaskItem')
    expect(started.selection.$from.parentOffset).toBe(0)
    expect(markdownOf(started)).toContain('\n- [ ] 1. Count failed sign-ins\n')
    expect(markdownOf(started)).not.toContain('- [ ] 1. Count failed sign-ins\n\n- ')
    // a bullet list of several items, or "[ ]" after other text, stays a bullet list
    expect(typeSpace(withBullet(['[ ]', 'Other'], 3)).taken).toBe(false)
    expect(typeSpace(withBullet(['Note [ ]'])).taken).toBe(false)
    expect(typeSpace(withBullet(['- [ ]'])).taken).toBe(false)
  })

  test('typed as the instruction in a new tasks.md writes it, line by line: the same tasks, and no task named "Requirements: 1.1"', () => {
    const type = (state: EditorState, text: string) => [...text].reduce((at, char) => {
      if (char === '\n') return run(at, enterInTask).state
      let next: EditorState | null = null
      const { from, to } = at.selection
      const taken = [startTaskAt, dropTypedTaskStart, addTypedDetail].some(rule => rule(at, tr => { next = at.apply(tr) }, from, to, char))
      return taken && next ? next : typeText(at, char)
    }, state)
    const typed = type(withParagraph(''), '- [ ] 1. Set up\n_Requirements: 1.1, 1.2_\n- [ ] 2. Build\n_Files: src/a.ts_\n3. Ship\n4 weeks of trial')
    expect(markdownOf(typed)).toContain('\n- [ ] 1. Set up\n  - _Requirements: 1.1, 1.2_\n- [ ] 2. Build\n  - _Files: src/a.ts_\n- [ ] 3. Ship\n- [ ] 4. 4 weeks of trial\n')
    // the first task has none above it, a line that is there already is not written over, and other words are a title
    for (const [before, line] of [['', '_Requirements: 1.1_'], ['Set up\n_Requirements: 1.1_\n', '_requirement: 1.2_'], ['Set up\n', '_Note: see 1.1_'], ['Set up\n', '_Requirements: _']] as const) {
      expect(readSpecTasks(type(withParagraph(''), `- [ ] ${before}${line}`).doc).at(-1)!.title).toContain(line.slice(1, -1).trim())
    }
  })

  test('after an existing task list: the task joins it with the next free top-level id', () => {
    const state = withParagraph('- [ ]', 5, '# Implementation Plan\n\n- [ ] 1. Set up\n- [ ] 2. Build\n')
    // the paragraph goes after the list for this case
    const schema = state.schema
    const json = state.doc.toJSON() as { content: Array<{ type: string }> }
    const [heading, paragraph, list] = json.content
    const doc = schema.nodeFromJSON({ ...json, content: [heading, list, paragraph] })
    const end = doc.content.size - 1
    const { state: started, taken } = typeSpace(EditorState.create({ schema, doc, selection: TextSelection.create(doc, end) }))
    expect(taken).toBe(true)
    expect(started.doc.childCount).toBe(2)
    expect(markdownOf(typeText(started, 'Ship it'))).toBe('# Implementation Plan\n\n- [ ] 1. Set up\n- [ ] 2. Build\n- [ ] 3. Ship it\n')
  })

  test('anything else is typed as text: not at the start, another box, another character, marked text, a selection', () => {
    expect(typeSpace(withParagraph('Note - [ ]')).taken).toBe(false)
    expect(typeSpace(withParagraph('- [x]')).taken).toBe(false)
    expect(typeSpace(withParagraph('- [ ] already')).taken).toBe(false)
    const plain = withParagraph('- [ ]')
    expect(startTaskAt(plain, () => {}, plain.selection.from, plain.selection.to, 'a')).toBe(false)
    const bold = plain.apply(plain.tr.addMark(plain.selection.from - 5, plain.selection.from, plain.schema.marks.bold!.create()))
    expect(typeSpace(bold).taken).toBe(false)
    expect(startTaskAt(plain, () => {}, plain.selection.from - 1, plain.selection.from, ' ')).toBe(false)
    // and the space is the paragraph's text: no task line is written
    const typed = typeSpace(withParagraph('Note - [ ]')).state
    expect(typed.doc.child(1).textContent).toBe('Note - [ ] ')
    expect(readSpecTasks(typed.doc)).toEqual([])
  })
})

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

describe('Enter in a list line between tasks and meta lines', () => {
  const TARGETS = [
    '# Requirements Document: Answers',
    '',
    '#### Acceptance Criteria',
    '',
    '1. WHEN asked THEN THE assistant SHALL be right in 95 of 100 cases',
    '',
    '   _Quality target: Right answers_',
    '',
    '2. WHEN asked THEN THE assistant SHALL answer in 2 seconds',
    '',
    '   _Quality target: Time of an answer_',
    '',
    '3. THE assistant SHALL say that it is AI',
    '',
    '## Behaviour and rules',
    '',
  ].join('\n')

  /** The state with the cursor right after `words`, which stand once in the document. */
  function after(markdown: string, words: string, kind: 'requirements' | 'tasks' = 'requirements'): EditorState {
    const schema = specSchema(kind)
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc) })
    let pos = -1
    state.doc.descendants((node, at) => {
      if (node.isText && node.text!.includes(words)) pos = at + node.text!.indexOf(words) + words.length
    })
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
  }
  const type = (state: EditorState, text: string) => state.apply(state.tr.insertText(text))
  const same = (state: EditorState, kind: 'requirements' | 'tasks' = 'requirements') => serializeSpecDoc(specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdownOf(state), kind).doc))

  test('at the end of a quality target: the next criterion after its meta line, never a task, and the numbers after it move up', () => {
    const { state, taken } = run(after(TARGETS, 'in 2 seconds'), enterInListLine)
    expect(taken).toBe(true)
    const typed = type(state, 'WHEN asked about prices THEN THE assistant SHALL name none')
    expect(markdownOf(typed)).toBe(TARGETS.replace('3. THE assistant', '3. WHEN asked about prices THEN THE assistant SHALL name none\n\n4. THE assistant'))
    expect(same(typed)).toBe(markdownOf(typed))
  })

  test('in the middle of a criterion the rest of it moves on, and its meta line stays', () => {
    const { state } = run(after(TARGETS, 'WHEN asked THEN THE assistant SHALL be'), enterInListLine)
    expect(changedLines(TARGETS, markdownOf(state))).toEqual({
      removed: ['1. WHEN asked THEN THE assistant SHALL be right in 95 of 100 cases', '2. WHEN asked THEN THE assistant SHALL answer in 2 seconds', '3. THE assistant SHALL say that it is AI'],
      added: ['1. WHEN asked THEN THE assistant SHALL be', '2. right in 95 of 100 cases', '3. WHEN asked THEN THE assistant SHALL answer in 2 seconds', '4. THE assistant SHALL say that it is AI'],
    })
  })

  test('at the end of the list a new line opens, and Enter in that empty line ends the list', () => {
    const opened = run(after(TARGETS, 'that it is AI'), enterInListLine).state
    expect(markdownOf(type(opened, 'x'))).toBe(TARGETS.replace('that it is AI', 'that it is AI\n\n4. x'))
    const left = run(opened, enterInListLine).state
    expect(left.selection.$from.parent.type.name).toBe('paragraph')
    expect(markdownOf(type(left, 'Not a criterion.'))).toBe(TARGETS.replace('that it is AI', 'that it is AI\n\nNot a criterion.'))
  })

  test('a selection inside the line is replaced', () => {
    const state = after(TARGETS, 'in 2 seconds')
    const { from } = state.selection
    const marked = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from - 'in 2 seconds'.length, from)))
    expect(markdownOf(type(run(marked, enterInListLine).state, 'y'))).toBe(TARGETS.replace(' in 2 seconds', '').replace('3. THE', '3. y\n\n4. THE'))
  })

  test('a step of a task gets another step below it, and no task', () => {
    const steps = ['- [ ] 1. Set up the project', '  - Create the folder', '  - _Requirements: 1.1_', '', '- [ ] 2. Build the toggle', ''].join('\n')
    const { state } = run(after(steps, 'Create the folder', 'tasks'), enterInListLine)
    expect(markdownOf(type(state, 'Write the test'))).toBe(steps.replace('folder\n', 'folder\n  - Write the test\n'))
    expect(readSpecTasks(state.doc)).toHaveLength(2)
  })

  test('anywhere else it is not taken', () => {
    expect(run(after(TARGETS, 'Requirements Document'), enterInListLine).taken).toBe(false)
    expect(run(at(stateOf(PLAN), '2.2'), enterInListLine).taken).toBe(false)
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

  test('what waits for the task goes on waiting for it, and a sub-task does not wait for its own parent', () => {
    const plan = [
      '- [ ] 1. Table', '- [ ] 2. Order', '  - _Depends: 1_', '- [ ] 3. Join', '  - _Requirements: 3.2_', '  - _Depends: 2_',
      '- [ ] 4. Pay', '  - _Depends: 1, 3_', '- [ ] 13. Ship', '  - _Depends on: 4, 3 , 3.1, 13_', '',
    ].join('\n')
    const nested = run(at(stateOf(plan), '3'), (s, d) => indentTask(s, d, 1)).state
    expect(markdownOf(nested)).toBe([
      '- [ ] 1. Table', '- [ ] 2. Order', '  - _Depends: 1_', '  - [ ] 2.1 Join', '    - _Requirements: 3.2_',
      '- [ ] 4. Pay', '  - _Depends: 1, 2.1_', '- [ ] 13. Ship', '  - _Depends on: 4, 2.1 , 3.1, 13_', '',
    ].join('\n'))
    // back at the top it has the next free id, and the others name that one
    const back = run(at(nested, '2.1'), (s, d) => indentTask(s, d, -1)).state
    expect(readSpecTasks(back.doc).map(t => [t.id, t.depends.join(' ')])).toEqual([['1', ''], ['2', '1'], ['14', ''], ['4', '1 14'], ['13', '4 14 3.1 13']])
    // it waits for something else besides its parent
    const both = run(at(stateOf(plan.replace('_Depends: 2_', '_Depends: 1, 2_')), '3'), (s, d) => indentTask(s, d, 1)).state
    expect(readSpecTasks(both.doc).find(t => t.id === '2.1')!.depends).toEqual(['1'])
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

describe('tasks pasted into a task list', () => {
  const paste = (state: EditorState, markdown: string) => state.apply(pasteTransaction(state, markdownSlice(markdown, state.schema)!))
  const TWO = '- [ ] 4. Test\n  - _Requirements: 1.1_\n- [ ] 5. Ship\n'

  test('on a line that Enter just opened they take its place: no empty task and no second 4 stay; Enter opens the next', () => {
    const opened = run(at(stateOf(PLAN), '3'), enterInTask).state
    const after = paste(opened, TWO)
    expect(changedLines(PLAN, markdownOf(after))).toEqual({ removed: [], added: ['- [ ] 4. Test', '  - _Requirements: 1.1_', '- [ ] 5. Ship'] })
    expect(readSpecTasks(after.doc).filter(t => t.title === '')).toEqual([])
    expect(duplicateTasks(after.doc)).toEqual([])
    expect(changedLines(PLAN, markdownOf(typeText(run(after, enterInTask).state, 'Tell people'))).added.at(-1)).toBe('- [ ] 6. Tell people')
  })

  test('an empty task that has lines of its own keeps them, and a task with a title stays', () => {
    const own = paste(at(stateOf('- [ ] 1. A\n- [ ] 2.\n  - _Requirements: 1.2_\n'), '2'), TWO)
    expect(readSpecTasks(own.doc).filter(t => t.requirements.includes('1.2'))).toHaveLength(1)
    expect(readSpecTasks(paste(at(stateOf(PLAN), '3'), TWO).doc).map(t => t.title)).toContain('Write the docs')
  })
})

describe('Backspace, Delete and a cut where a task line goes', () => {
  const ITEMS = [
    '# Plan',
    '',
    '- [x] 1. Copy the old data',
    '  - _Requirements: 1.1_',
    '  - _Item: SCR-1_',
    '- [ ] 2. Rehearse on a copy ☎',
    '  - Keep the old copy',
    '  - _Requirements: 2.1_',
    '  - _Item: SCR-2_',
    '  - [ ] 2.1 Count the rows',
    '    - _Item: SCR-3_',
    '- [ ] 3. Prepare the way back',
    '  - _Item: SCR-4_',
    '',
  ].join('\n')
  const without = (...lines: string[]): string => ITEMS.split('\n').filter(line => !lines.includes(line)).join('\n')
  /** From `offset` in the title of `id` to `toOffset` in the title of `toId` (undefined: its end). */
  const between = (id: string, offset: number | undefined, toId: string, toOffset?: number, markdown = ITEMS): EditorState => {
    const state = stateOf(markdown)
    const place = (which: string, o?: number) => at(state, which, o).selection.from
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, place(id, offset), place(toId, toOffset))))
  }
  const deleted = (state: EditorState, direction: 1 | -1 = -1) => {
    const result = run(state, (s, d) => deleteInTasks(s, d, direction))
    result.state.doc.check()
    return { ...result, markdown: markdownOf(result.state), before: result.state.selection.$from.parent.textContent.slice(0, result.state.selection.$from.parentOffset) }
  }
  const emptied = (id: string) => {
    const state = between(id, 0, id)
    return state.apply(state.tr.deleteSelection())
  }

  test('an emptied line goes with its work item and its requirements; its details and sub-tasks stay', () => {
    const { markdown, taken, before, state } = deleted(emptied('2'))
    expect(taken).toBe(true)
    expect(markdown).toBe(without('- [ ] 2. Rehearse on a copy ☎', '  - _Requirements: 2.1_', '  - _Item: SCR-2_'))
    // the cursor stands at the end of the text above
    expect(before).toBe('Copy the old data')
    // nothing of the line that went belongs to the task above
    expect(readSpecTasks(state.doc).map(task => [task.id, task.meta])).toEqual([['1', { requirements: ['1.1'], item: ['SCR-1'] }], ['2.1', { item: ['SCR-3'] }], ['3', { item: ['SCR-4'] }]])
  })

  test('Delete in an emptied line goes on with the line below, and the last line of a list can go', () => {
    expect(deleted(emptied('2'), 1).state.selection.$from.parent.textContent).toBe('Keep the old copy')
    const last = deleted(emptied('3'), 1)
    expect(last.markdown).toBe(without('- [ ] 3. Prepare the way back', '  - _Item: SCR-4_'))
    const only = stateOf('- [ ] 1. \n  - _Item: SCR-9_\n')
    expect(deleted(at(only, '1')).markdown.trim()).toBe('')
  })

  test('a line with text, or a cursor outside the plan, stays with the editor', () => {
    expect(deleted(at(stateOf(ITEMS), '2', 0)).taken).toBe(false)
    expect(deleted(at(stateOf(ITEMS), '2')).taken).toBe(false)
    expect(deleted(between('2', 1, '2', 5)).taken).toBe(false)
    const heading = stateOf(ITEMS)
    expect(deleted(heading.apply(heading.tr.setSelection(TextSelection.create(heading.doc, 1)))).taken).toBe(false)
  })

  test('from the end of one task to the end of the next: the next goes, the first keeps its own item', () => {
    const { markdown, before } = deleted(between('2.1', undefined, '3'))
    expect(markdown).toBe(without('- [ ] 3. Prepare the way back', '  - _Item: SCR-4_'))
    expect(before).toBe('Count the rows')
  })

  test('from the start of one task to the start of a later one: the later one stays, with its own item', () => {
    const { markdown, before, state } = deleted(between('2', 0, '3', 0))
    expect(markdown).toBe(without(...ITEMS.split('\n').slice(5, 11)))
    expect([before, state.selection.$from.parent.textContent]).toEqual(['', 'Prepare the way back'])
  })

  test('from the middle of one task to the middle of another: one line with the item of the first', () => {
    const { markdown, before } = deleted(between('1', 9, '3', 8))
    expect(markdown).toBe(['# Plan', '', '- [x] 1. Copy the the way back', '  - _Requirements: 1.1_', '  - _Item: SCR-1_', ''].join('\n'))
    expect(before).toBe('Copy the ')
  })

  test('from a detail line into the next task: the task that goes takes its item along', () => {
    const state = stateOf(ITEMS)
    let detail = 0
    state.doc.descendants((node, pos) => { if (node.textContent === 'Keep the old copy' && node.isTextblock) detail = pos + 1 + 'Keep the old'.length })
    const { markdown } = deleted(state.apply(state.tr.setSelection(TextSelection.create(state.doc, detail, at(state, '2.1').selection.from))))
    expect(markdown).toBe(without('  - [ ] 2.1 Count the rows', '    - _Item: SCR-3_').replace('Keep the old copy', 'Keep the old'))
  })
})
