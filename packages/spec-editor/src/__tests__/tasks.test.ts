import { describe, expect, it } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import { EditorState } from '@tiptap/pm/state'
import { parseTasks, setTaskMetaInText, setTaskStateInText, specTaskStateChar } from '@nexgile/spec-model/grammar'
import { parseTasksMd } from '@nexgile/spec-model'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { N, type TaskStateChar } from '../nodes.ts'
import { specSchema } from '../schema.ts'
import { insertTask, readSpecTasks, removeTask, setTaskMeta, setTaskState, type SpecTaskNode } from '../tasks.ts'
import { byteDiff, changedLines, corpusFile, corpusFiles, editMarkdown } from './corpus.ts'

const PLAN = corpusFile('measured-tasks-md-plan-depends/tasks.md').markdown
const taskFiles = corpusFiles().filter((file) => readSpecTasks(parseSpecMarkdown(file.markdown, file.kind).doc).length > 0)

function tasksOf(markdown: string, kind: Parameters<typeof parseSpecMarkdown>[1] = 'tasks'): SpecTaskNode[] {
  return readSpecTasks(parseSpecMarkdown(markdown, kind).doc)
}

function byId(tasks: readonly SpecTaskNode[]): Record<string, SpecTaskNode> {
  return Object.fromEntries(tasks.map((task) => [task.id, task]))
}

/** Whether the grammar reads the file as a task plan: no error, and every task line `parseTasksMd` reads is one of its tasks. */
function grammarValid(markdown: string): boolean {
  const parsed = parseTasks(markdown)
  return !parsed.diagnostics.some((d) => d.severity === 'error') && parsed.tasks.length === parseTasksMd(markdown).tasks.length
}

describe('readSpecTasks', () => {
  it('reads the PLAN sample as both readers do: ids, states, optional, titles, parents, meta, lines', () => {
    const tasks = tasksOf(PLAN)
    expect(tasks.map((task) => task.id)).toEqual(['1', '2', '2.1', '2.2', '3', '4'])
    const t = byId(tasks)
    expect(t['1']).toMatchObject({
      writtenId: '1',
      state: ' ',
      optional: false,
      title: 'Set up the project structure',
      parentId: null,
      children: [],
      meta: { requirements: ['1.1, 2.3'] },
      requirements: ['1.1', '2.3'],
      depends: [],
      details: ['Create the folders'],
      itemKey: null,
      line: 3,
    })
    expect(t['2']).toMatchObject({ children: ['2.1', '2.2'], parentId: null, line: 6 })
    expect(t['2.1']).toMatchObject({ state: 'x', parentId: '2', requirements: ['1.2'], line: 7 })
    expect(t['2.2']).toMatchObject({ state: ' ', optional: true, parentId: '2', depends: ['2.1'], meta: { depends: ['2.1'] }, line: 9 })
    expect(t['3']!.state).toBe('-')
    expect(t['4']!.state).toBe('~')
  })

  it('gives the same tasks for the JSON and the ProseMirror node, with positions of the task line nodes', () => {
    for (const file of taskFiles) {
      const { doc } = parseSpecMarkdown(file.markdown, file.kind)
      const node = specSchema(file.kind).nodeFromJSON(doc)
      const fromJson = readSpecTasks(doc)
      expect(readSpecTasks(node)).toEqual(fromJson)
      for (const task of fromJson) {
        const line = node.nodeAt(task.pos)
        expect(line?.type.name).toBe(N.specTaskItem)
        expect(line?.attrs.id ?? null).toBe(task.writtenId)
        // `end` is the end of a line of the task's list, at or after the task line.
        const $end = node.resolve(task.end)
        expect($end.parent.type.name).toBe(N.specTaskList)
        expect(task.end).toBeGreaterThan(task.pos)
        expect(task.end).toBeLessThanOrEqual($end.end())
      }
    }
  })

  it('names a task without an id t<line> and a later duplicate <id>@<line>, as parseTasksMd does', () => {
    expect(tasksOf(corpusFile('edge-unnumbered-tasks/tasks.md').markdown).map((task) => [task.id, task.parentId, task.state])).toEqual([
      ['t3', null, ' '],
      ['t4', null, 'x'],
      ['t5', 't4', ' '],
      ['1', null, ' '],
    ])
    const duplicate = tasksOf(corpusFile('edge-duplicate-ids/tasks.md').markdown)
    expect(duplicate.map((task) => task.id)).toEqual(['1', '2', '3', '2@8'])
    expect(duplicate[3]).toMatchObject({ writtenId: '2', depends: ['1'], title: 'Second again (duplicate id)' })
    expect(parseTasksMd(corpusFile('edge-duplicate-ids/tasks.md').markdown).tasks.map((task) => task.id)).toEqual(['1', '2', '3', '2@8'])
  })

  it('reads ordered markers, four-level ids, tabs and fences as the readers do', () => {
    const ordered = tasksOf(corpusFile('edge-ordered-task-markers/tasks.md').markdown)
    expect(ordered.map((task) => [task.id, task.state, task.title])).toEqual([
      ['1', ' ', 'Ordered marker task'],
      ['2', 'x', 'Second'],
    ])
    expect(ordered[1]!.requirements).toEqual(['1.1'])
    expect(tasksOf(corpusFile('edge-deep-ids/tasks.md').markdown).map((task) => [task.id, task.parentId])).toEqual([
      ['1', null],
      ['1.2', '1'],
      ['1.2.3', '1.2'],
      ['1.2.3.4', '1.2.3'],
    ])
    const tabs = byId(tasksOf(corpusFile('edge-tabs/tasks.md').markdown))
    expect(tabs['1']!.children).toEqual(['1.1', '1.2'])
    expect(tabs['1.1']!.requirements).toEqual(['1.1'])
    expect(tabs['1.2']!.details).toEqual(['mixed tab and spaces detail'])
    expect(tabs['2']!.parentId).toBeNull()
    // Fenced code is transparent: the line after a fence at the margin still belongs to task 3.
    const fences = byId(tasksOf(corpusFile('edge-fences-in-tasks/tasks.md').markdown))
    expect(Object.keys(fences)).toEqual(['1', '2', '3'])
    expect(fences['1']!.meta).toEqual({ verify: ['bun test'] })
    expect(fences['2']!.requirements).toEqual(['1.1'])
    expect(fences['3']!.requirements).toEqual(['2.1'])
  })

  it('gives a meta line after sub-tasks to the task it is indented under (the parent), as both readers do', () => {
    const md = '- [ ] 1. A\n- [ ] 2. B\n  - [ ] 2.1 C\n  - [ ] 2.2 D\n  - _Depends: 1_\n'
    const t = byId(tasksOf(md))
    expect(t['2']!.depends).toEqual(['1'])
    expect(t['2.2']!.depends).toEqual([])
    expect(parseTasksMd(md).byId.get('2')!.dependsOn).toEqual(['1'])
    expect(parseTasks(md).tasks.find((task) => task.id === '2')!.depends).toEqual(['1'])
  })

  it('ends every open task at a heading or at text at the margin; fenced code is transparent', () => {
    const md = '- [ ] 1. A\n\n## Next\n\n- [ ] 2. B\n\nSome text.\n\n  - _Requirements: 9.9_\n- [ ] 3. C\n```\ncode\n```\n  - _Requirements: 3.1_\n'
    const t = byId(tasksOf(md))
    expect(t['1']!.requirements).toEqual([])
    expect(t['2']!.requirements).toEqual([])
    expect(t['3']!.requirements).toEqual(['3.1'])
    expect(parseTasks(md).tasks.map((task) => task.requirements)).toEqual([[], [], ['3.1']])
  })

  it('reads _Item:_ as the item key, the key without regard to case', () => {
    const t = byId(tasksOf('- [ ] 1. A\n  - _Item: NEX-12_\n- [ ] 2. B\n  - _item: NEX-13_\n- [ ] 3. C\n'))
    expect(t['1']!.itemKey).toBe('NEX-12')
    expect(t['1']!.meta).toEqual({ item: ['NEX-12'] })
    expect(t['2']!.itemKey).toBe('NEX-13')
    expect(t['3']!.itemKey).toBeNull()
  })

  it('reads an edited document from the Markdown it serializes to (lines and titles)', () => {
    const { doc } = parseSpecMarkdown(PLAN, 'tasks')
    const node = specSchema('tasks').nodeFromJSON(doc)
    const tr = editMarkdown(PLAN, 'tasks', (t) => {
      const first = readSpecTasks(t.doc)[0]!
      t.insertText(' now', first.pos + 1 + first.title.length)
      insertTask(t, { parentId: '1', title: 'A new child' })
    })
    const after = readSpecTasks(tr.doc)
    expect(after[0]!.title).toBe('Set up the project structure now')
    expect(after.map((task) => task.id)).toEqual(['1', '1.1', '2', '2.1', '2.2', '3', '4'])
    const lines = tr.markdown.split('\n')
    for (const task of after) expect(lines[task.line - 1]).toContain(task.title)
    expect(readSpecTasks(node)[0]!.title).toBe('Set up the project structure')
  })

  it('reads no tasks from a document without task lists, or from one whose only list holds meta lines', () => {
    expect(tasksOf('# Title\n\nText.\n', 'requirements')).toEqual([])
    expect(tasksOf('  - _Requirements: 1.1_\n')).toEqual([])
    expect(readSpecTasks({ type: N.doc, content: [{ type: N.paragraph }] })).toEqual([])
  })
})

describe('setTaskState', () => {
  it('writes what the grammar writes, for every task of every corpus file and every state, and changes one character', () => {
    let checked = 0
    for (const file of taskFiles) {
      for (const task of tasksOf(file.markdown, file.kind)) {
        for (const state of [' ', '-', 'x'] as const) {
          const out = editMarkdown(file.markdown, file.kind, (tr) => setTaskState(tr, task.id, state))
          expect(out.result).toBe(true)
          if (grammarValid(file.markdown)) {
            const grammarState = state === ' ' ? 'pending' : state === '-' ? 'in_progress' : 'done'
            expect(byteDiff(setTaskStateInText(file.markdown, task.id, grammarState)!, out.markdown)).toBe('')
          }
          expect(out.markdown.length).toBe(file.markdown.length)
          let diff = 0
          for (let i = 0; i < out.markdown.length; i++) if (out.markdown[i] !== file.markdown[i]) diff++
          expect(diff).toBeLessThanOrEqual(1)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(400)
  })

  it('leaves [X] for x, does nothing for the same state, refuses an unknown id and a state the box cannot hold', () => {
    const md = '- [X] 1. Done in capitals\n- [ ] 2. Open\n'
    expect(editMarkdown(md, 'tasks', (tr) => setTaskState(tr, '1', 'x')).markdown).toBe(md)
    expect(editMarkdown(md, 'tasks', (tr) => setTaskState(tr, '2', ' ')).markdown).toBe(md)
    const missing = editMarkdown(md, 'tasks', (tr) => setTaskState(tr, '9', 'x'))
    expect(missing.result).toBe(false)
    expect(missing.markdown).toBe(md)
    expect(() => editMarkdown(md, 'tasks', (tr) => setTaskState(tr, '1', '?' as TaskStateChar))).toThrow(RangeError)
    expect(editMarkdown(md, 'tasks', (tr) => setTaskState(tr, '2', '~')).markdown).toBe('- [X] 1. Done in capitals\n- [~] 2. Open\n')
  })

  it('rewrites one character for a box ticked by any transaction (a browser checkbox sets the attribute)', () => {
    const md = '-   [ ]   1.   Spaced *out* title  \n'
    const out = editMarkdown(md, 'tasks', (tr) => {
      tr.setNodeAttribute(readSpecTasks(tr.doc)[0]!.pos, 'state', 'x')
    })
    expect(out.markdown).toBe('-   [x]   1.   Spaced *out* title  \n')
    // Any other change to the line writes it in the canonical style.
    const optional = editMarkdown(md, 'tasks', (tr) => {
      tr.setNodeAttribute(readSpecTasks(tr.doc)[0]!.pos, 'optional', true)
    })
    expect(optional.markdown).toBe('- [ ]* 1. Spaced *out* title\n')
  })

  it('acts on tasks named by generated ids', () => {
    const md = corpusFile('edge-unnumbered-tasks/tasks.md').markdown
    expect(editMarkdown(md, 'tasks', (tr) => setTaskState(tr, 't5', 'x')).markdown).toBe(md.replace('  - [ ] Check', '  - [x] Check'))
    const dup = corpusFile('edge-duplicate-ids/tasks.md').markdown
    expect(editMarkdown(dup, 'tasks', (tr) => setTaskState(tr, '2@8', 'x')).markdown).toBe(dup.replace('- [ ] 2. Second again', '- [x] 2. Second again'))
  })

  it('writes no forged text: a task line whose source says something else is written as the editor holds it', () => {
    const { doc } = parseSpecMarkdown('- [ ] 1. Real title\n- [ ] 2. B\n', 'tasks')
    const list = doc.content![0]!
    const line = list.content![0]!
    line.attrs = { ...line.attrs, src: '- [ ] 1. Forged <script>alert(1)</script>' }
    const node = specSchema('tasks').nodeFromJSON(doc)
    const tr = EditorState.create({ schema: node.type.schema, doc: node }).tr
    setTaskState(tr, '1', 'x')
    const out = serializeSpecDoc(tr.doc)
    expect(out).not.toContain('Forged')
    expect(out).toBe('- [x] 1. Real title\n- [ ] 2. B\n')
  })
})

describe('setTaskMeta', () => {
  it('writes what the grammar writes, for every task of every grammar-valid corpus file and three keys', () => {
    let checked = 0
    for (const file of taskFiles.filter((f) => grammarValid(f.markdown))) {
      for (const task of tasksOf(file.markdown, file.kind)) {
        for (const [key, value] of [
          ['Item', 'NEX-12'],
          ['Requirements', '4.1, 4.2'],
          ['Branch', 'nexgile/batch-1/02'],
        ] as const) {
          const out = editMarkdown(file.markdown, file.kind, (tr) => setTaskMeta(tr, task.id, key, value))
          expect(out.result).toBe(true)
          const expected = setTaskMetaInText(file.markdown, task.id, key, value)!
          if (out.markdown !== expected) throw new Error(`${file.name} task ${task.id} ${key}: ${byteDiff(expected, out.markdown)}`)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(300)
  })

  it('replaces the value of a line of the key by any of its names and case, and only the value', () => {
    const md = '- [ ] 1. A\n  * _requirement :  1.1, 2.3_   \n  - _Files: a.ts_\n'
    const out = editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '1', 'Requirements', '9.9'))
    expect(out.markdown).toBe('- [ ] 1. A\n  * _requirement :  9.9_   \n  - _Files: a.ts_\n')
    expect(out.markdown).toBe(setTaskMetaInText(md, '1', 'Requirements', '9.9')!)
    expect(editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '1', 'FILES', 'b.ts')).markdown).toBe('- [ ] 1. A\n  * _requirement :  1.1, 2.3_   \n  - _Files: b.ts_\n')
  })

  it('adds a new line after the task’s own lines and before its first sub-task, ending as the file does', () => {
    const crlf = corpusFile('edge-crlf/tasks.md').markdown
    const out = editMarkdown(crlf, 'tasks', (tr) => setTaskMeta(tr, '2', 'Item', 'NEX-2'))
    expect(out.markdown).toBe(crlf.replace('- [ ] 2. Implement the data models\r\n', '- [ ] 2. Implement the data models\r\n  - _Item: NEX-2_\r\n'))
    const last = corpusFile('edge-no-final-newline/tasks.md').markdown
    const end = editMarkdown(last, 'tasks', (tr) => setTaskMeta(tr, '1', 'Item', 'NEX-1'))
    expect(end.markdown).toBe(last + '\n  - _Item: NEX-1_')
    expect(end.markdown).toBe(setTaskMetaInText(last, '1', 'Item', 'NEX-1')!)
  })

  it('keeps blank lines where they were when a line is added', () => {
    const md = '- [ ] 1. A\n  - _Requirements: 1.1_\n\n- [ ] 2. B\n'
    const out = editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '1', 'Item', 'NEX-1'))
    expect(out.markdown).toBe('- [ ] 1. A\n  - _Requirements: 1.1_\n  - _Item: NEX-1_\n\n- [ ] 2. B\n')
    expect(out.markdown).toBe(setTaskMetaInText(md, '1', 'Item', 'NEX-1')!)
  })

  it('cleans the value as the grammar does, removes the lines of a key for null, and refuses a bad key or an unknown task', () => {
    const md = '- [ ] 1. A\n  - _Item: NEX-1_\n  - _Item: NEX-2_\n- [ ] 2. B\n'
    expect(editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '2', 'Note', ' a_b`c\nd ')).markdown).toBe(md + '  - _Note: abcd_\n')
    expect(editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '1', 'Item', null)).markdown).toBe('- [ ] 1. A\n- [ ] 2. B\n')
    expect(editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '2', 'Item', null)).markdown).toBe(md)
    expect(() => editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '1', '1bad', 'x'))).toThrow(RangeError)
    expect(() => editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '1', 'a_b', 'x'))).toThrow(RangeError)
    const missing = editMarkdown(md, 'tasks', (tr) => setTaskMeta(tr, '7', 'Item', 'x'))
    expect(missing.result).toBe(false)
    expect(missing.markdown).toBe(md)
  })

  it('takes the ids of one readSpecTasks call for a whole batch in one transaction, even unnumbered ones', () => {
    const md = corpusFile('live-deepseek-bugfix-tasks/tasks.md').markdown
    const tasks = tasksOf(md)
    expect(tasks.length).toBe(12)
    const out = editMarkdown(md, 'tasks', (tr) => tasks.map((task, k) => setTaskMeta(tr, task.id, 'Item', `NEX-${k + 1}`)))
    expect(out.result.every(Boolean)).toBe(true)
    const after = tasksOf(out.markdown)
    expect(after.map((task) => task.itemKey)).toEqual(tasks.map((_task, k) => `NEX-${k + 1}`))
    expect(after.map((task) => task.title)).toEqual(tasks.map((task) => task.title))
    // Every line that was there is still there, unchanged (the last one now ends with a line ending).
    expect(changedLines(md + '\n', out.markdown + (out.markdown.endsWith('\n') ? '' : '\n')).removed).toEqual([])
  })
})

describe('a meta line that a person typed', () => {
  /** What the editor makes of `_Depends: 2_` typed below a step: a list line whose words are in italics. */
  const italics = (words: string, marker = '-') => ({ type: N.specListLine, attrs: { marker, indent: '  ' }, content: [{ type: N.text, text: words, marks: [{ type: N.italic }] }] })
  const plan = (...typed: JSONContent[]): JSONContent => {
    const { doc } = parseSpecMarkdown('- [ ] 1. First\n  - A step\n  - _Requirements: 1.1_\n- [ ] 2. Second\n', 'tasks')
    const list = doc.content![0]!
    return { ...doc, content: [{ ...list, content: [list.content![0]!, list.content![1]!, ...typed, ...list.content!.slice(2)] }] }
  }

  it('is read as the file is: what a task waits for, and not one of its steps', () => {
    const doc = plan(italics('Depends: 2'))
    expect(serializeSpecDoc(doc)).toBe('- [ ] 1. First\n  - A step\n  - _Depends: 2_\n  - _Requirements: 1.1_\n- [ ] 2. Second\n')
    const [first] = readSpecTasks(doc)
    expect(first).toMatchObject({ depends: ['2'], requirements: ['1.1'], details: ['A step'], meta: { depends: ['2'] } })
    expect(first).toMatchObject({ depends: tasksOf(serializeSpecDoc(doc))[0]!.depends })
  })

  it('stays a step when the file does not say more: other words beside it, a numbered line, other italics', () => {
    const beside = { ...italics('Depends: 2'), content: [{ type: N.text, text: 'See ' }, ...italics('Depends: 2').content] }
    for (const line of [beside, italics('Depends: 2', '1.'), italics('really')]) {
      const [first] = readSpecTasks(plan(line))
      expect(first!.depends).toEqual([])
      expect(first!.details).toHaveLength(2)
      expect(tasksOf(serializeSpecDoc(plan(line)))[0]!.depends).toEqual([])
    }
  })

  it('gets a new value in its place, is left alone with the same one, and goes when the value goes', () => {
    const edit = (value: string | null) => {
      const state = EditorState.create({ doc: specSchema('tasks').nodeFromJSON(plan(italics('Depends: 2'))) })
      const tr = state.tr
      expect(setTaskMeta(tr, '1', 'Depends on', value)).toBe(true)
      return serializeSpecDoc(tr.doc)
    }
    expect(edit('2, 3')).toBe('- [ ] 1. First\n  - A step\n  - _Depends: 2, 3_\n  - _Requirements: 1.1_\n- [ ] 2. Second\n')
    expect(edit('2')).toBe(serializeSpecDoc(plan(italics('Depends: 2'))))
    expect(edit(null)).toBe('- [ ] 1. First\n  - A step\n  - _Requirements: 1.1_\n- [ ] 2. Second\n')
  })
})

describe('insertTask', () => {
  it('adds a task at the end of its parent with the next free id, and both readers see it there', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '2', title: 'Add the Order model', meta: { Item: 'NEX-9', Requirements: '1.3' } }))
    expect(out.result).toBe('2.3')
    expect(out.markdown).toBe(
      PLAN.replace('    - _Depends: 2.1_\n', '    - _Depends: 2.1_\n  - [ ] 2.3 Add the Order model\n    - _Item: NEX-9_\n    - _Requirements: 1.3_\n'),
    )
    expect(parseTasks(out.markdown).tasks.find((task) => task.id === '2.3')).toMatchObject({ parentId: '2', requirements: ['1.3'], meta: { Item: ['NEX-9'] } })
    expect(parseTasksMd(out.markdown).byId.get('2.3')!.parentId).toBe('2')
    expect(changedLines(PLAN, out.markdown).removed).toEqual([])
  })

  it('adds after a sibling, at the top level, and as the first sub-task', () => {
    const after = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { afterId: '2.1', title: 'Between' }))
    expect(after.result).toBe('2.3')
    expect(after.markdown).toContain('    - _Requirements: 1.2_\n  - [ ] 2.3 Between\n  - [ ]* 2.2')
    const top = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title: 'Ship it', optional: true }))
    expect(top.result).toBe('5')
    expect(top.markdown).toBe(PLAN + '- [ ]* 5. Ship it\n')
    const child = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '3', title: 'First child', state: '-' }))
    expect(child.result).toBe('3.1')
    expect(child.markdown).toContain('- [-] 3. Wire the API\n  - [-] 3.1 First child\n- [~] 4.')
    const explicit = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '2', id: '2.9', title: 'Explicit' }))
    expect(explicit.result).toBe('2.9')
  })

  it('goes before the first task of the plan with `first`, and leaves every other line as it is', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { first: true, title: 'Before all', meta: { Item: 'NEX-9' } }))
    expect(out.result).toBe('5')
    expect(changedLines(PLAN, out.markdown)).toEqual({ added: ['- [ ] 5. Before all\n', '  - _Item: NEX-9_\n'], removed: [] })
    expect(tasksOf(out.markdown).map((task) => task.id)).toEqual(['5', '1', '2', '2.1', '2.2', '3', '4'])
    expect(grammarValid(out.markdown)).toBe(grammarValid(PLAN))
    // under the heading of the first task, with blank lines between tasks, and in a numbered list
    const phases = '# Plan\n\n## One\n\n- [ ] 1. A\n\n- [ ] 2. B\n\n## Two\n\n- [ ] 3. C\n'
    expect(editMarkdown(phases, 'tasks', (tr) => insertTask(tr, { first: true, title: 'New' })).markdown).toBe(phases.replace('- [ ] 1. A', '- [ ] 4. New\n- [ ] 1. A'))
    expect(editMarkdown('1. [ ] A\n2. [ ] B\n', 'tasks', (tr) => insertTask(tr, { first: true, title: 'New' })).markdown).toStartWith('1. [ ] New\n1. [ ] A\n')
    // a plan without a task, and a place that is named
    expect(editMarkdown('# Plan\n', 'tasks', (tr) => insertTask(tr, { first: true, title: 'New' })).markdown).toBe('# Plan\n\n- [ ] 1. New\n')
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { first: true, afterId: '2.1', title: 'x' })).result).toBe('2.3')
  })

  it('starts a task list at the end of a document that has none, and keeps the unnumbered style of unnumbered siblings', () => {
    const none = editMarkdown('# Plan\n\nNothing yet.\n', 'tasks', (tr) => insertTask(tr, { title: 'First task', meta: [['Item', 'NEX-1']] }))
    expect(none.result).toBe('1')
    expect(none.markdown).toBe('# Plan\n\nNothing yet.\n\n- [ ] 1. First task\n  - _Item: NEX-1_\n')
    const bugfix = corpusFile('live-deepseek-bugfix-tasks/tasks.md').markdown
    const out = editMarkdown(bugfix, 'tasks', (tr) => insertTask(tr, { title: 'One more' }))
    expect(out.markdown).toContain('13. [ ] One more')
    expect(out.result).toBe(`t${out.markdown.split('\n').findIndex((line) => line.includes('One more')) + 1}`)
  })

  it('refuses an unknown parent or sibling, a sibling under another parent, a bad id and a bad key', () => {
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '9', title: 'x' })).result).toBeNull()
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { afterId: '9', title: 'x' })).result).toBeNull()
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '1', afterId: '2.1', title: 'x' })).result).toBeNull()
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: null, afterId: '2.1', title: 'x' })).result).toBeNull()
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '2', afterId: '2.1', title: 'ok' })).result).toBe('2.3')
    expect(() => editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { id: '2.x', title: 'x' }))).toThrow(RangeError)
    expect(() => editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title: 'x', meta: { 'no_underscores': 'x' } }))).toThrow(RangeError)
  })

  it('a later edit in the same transaction names the new task by the id insertTask returned', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => {
      const id = insertTask(tr, { parentId: '2', title: 'Add the Order model' })!
      return [id, setTaskState(tr, id, 'x'), setTaskMeta(tr, id, 'Branch', 'nexgile/2-3'), insertTask(tr, { parentId: id, title: 'Its test' }), setTaskState(tr, '2.1', '-')]
    })
    expect(out.result).toEqual(['2.3', true, true, '2.3.1', true])
    expect(out.markdown).toBe(
      PLAN.replace('  - [x] 2.1 ', '  - [-] 2.1 ').replace(
        '    - _Depends: 2.1_\n',
        '    - _Depends: 2.1_\n  - [x] 2.3 Add the Order model\n    - _Branch: nexgile/2-3_\n    - [ ] 2.3.1 Its test\n',
      ),
    )
    expect(parseTasks(out.markdown).tasks.find((task) => task.id === '2.3.1')!.parentId).toBe('2.3')
    expect(parseTasksMd(out.markdown).byId.get('2.3')!.status).toBe('done')
  })

  it('a new unnumbered task is named by its generated id now, unless a task of the first read still has that id', () => {
    const md = '# Plan\n\n- [ ] Write the README\n- [x] Pick a name\n  - [ ] Check the domain\n'
    const end = editMarkdown(md, 'tasks', (tr) => {
      const id = insertTask(tr, { title: 'Last' })!
      return [id, setTaskState(tr, id, '-'), removeTask(tr, 't3'), setTaskState(tr, id, 'x')]
    })
    // Removing line 3 moved it to line 5: a generated id names a line, so `t6` names no task now.
    expect(end.result).toEqual(['t6', true, true, false])
    expect(end.markdown).toBe('# Plan\n\n- [x] Pick a name\n  - [ ] Check the domain\n- [-] Last\n')
    // The new line is line 4: `t4` named "Pick a name" when the transaction began, and still does.
    const between = editMarkdown(md, 'tasks', (tr) => {
      const id = insertTask(tr, { afterId: 't3', title: 'Second' })!
      return [id, setTaskState(tr, id, '-')]
    })
    expect(between.result).toEqual(['t4', true])
    expect(between.markdown).toBe('# Plan\n\n- [ ] Write the README\n- [ ] Second\n- [-] Pick a name\n  - [ ] Check the domain\n')
  })

  it('a task split off in the transaction is named by its id now', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => {
      const three = readSpecTasks(tr.doc).find((task) => task.id === '3')!
      const node = tr.doc.nodeAt(three.pos)!
      tr.split(three.pos + 1 + node.content.size - 4, 1, [{ type: node.type, attrs: {} }])
      const split = readSpecTasks(tr.doc).find((task) => task.title === 'API')!
      return [split.id, setTaskState(tr, split.id, 'x'), setTaskState(tr, '3', ' ')]
    })
    expect(out.result).toEqual(['t12', true, true])
    expect(out.markdown).toContain('- [ ] 3. Wire the\n- [x] API\n')
  })

  it('writes the space after the id of a task without a title, so the Conductor reads its id too', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title: '  ' }))
    expect(out.result).toBe('5')
    expect(out.markdown).toBe(PLAN + '- [ ] 5. \n')
    expect(parseTasksMd(out.markdown).byId.get('5')!.title).toBe('')
    expect(parseTasks(out.markdown).tasks.map((task) => task.id)).toContain('5')
    // A title deleted in the editor too.
    const cleared = editMarkdown(PLAN, 'tasks', (tr) => {
      const three = readSpecTasks(tr.doc).find((task) => task.id === '3')!
      tr.delete(three.pos + 1, three.pos + 1 + tr.doc.nodeAt(three.pos)!.content.size)
    })
    expect(cleared.markdown).toContain('\n- [-] 3. \n')
    expect(parseTasksMd(cleared.markdown).byId.get('3')!.status).toBe(parseTasksMd(PLAN).byId.get('3')!.status)
    expect(tasksOf(cleared.markdown).map((task) => task.id)).toEqual(parseTasksMd(cleared.markdown).tasks.map((task) => task.id))
  })

  it('#1815: writes the detail lines of a task under it, as the Markdown they are, before its meta lines', () => {
    const details = ['Create `src/` and **test/**, see [the layout](https://example.test/layout)', '', 'Keep <b>every</b> old path 📁\nof the list']
    const out = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title: 'Set up', details, meta: [['Requirements', '1.1'], ['Item', 'NEX-9']] }))
    expect(out.markdown).toContain('5. Set up\n  - Create `src/` and **test/**, see [the layout](https://example.test/layout)\n  - Keep <b>every</b> old path 📁 of the list\n  - _Requirements: 1.1_\n  - _Item: NEX-9_\n')
    const task = tasksOf(out.markdown).find((entry) => entry.id === '5')!
    expect(task.details).toEqual([details[0]!, 'Keep <b>every</b> old path 📁 of the list'])
    expect(task.requirements).toEqual(['1.1'])
    expect(task.itemKey).toBe('NEX-9')
  })

  it('#1815: a title that is the Markdown of a line is written as it is, when the caller says so', () => {
    const title = 'Wire `GET /v1/items` to the *new* API_v2 [docs]'
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title, titleMarkdown: true })).markdown).toContain(`5. ${title}\n`)
    expect(editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title })).markdown).toContain('5. Wire \\`GET /v1/items\\` to the \\*new\\* API\\_v2 \\[docs\\]\n')
  })

  it('writes a title that would read as markup as text', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { title: '_Requirements: 1.1_ **not** a [link](javascript:x)\nsecond line' }))
    const task = tasksOf(out.markdown).find((entry) => entry.id === '5')!
    expect(task.requirements).toEqual([])
    expect(parseTasks(out.markdown).tasks.find((entry) => entry.id === '5')!.requirements).toEqual([])
    expect(out.markdown.split('\n').filter((line) => line.includes('second line')).length).toBe(1)
  })
})

describe('removeTask', () => {
  it('removes a task with its meta lines and sub-tasks, and leaves every other line', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => removeTask(tr, '2'))
    expect(out.result).toBe(true)
    expect(out.markdown).toBe(PLAN.replace(/- \[ \] 2\. [\s\S]*?(?=- \[-\] 3)/, ''))
    expect(changedLines(PLAN, out.markdown).added).toEqual([])
    expect(parseTasks(out.markdown).tasks.map((task) => task.id)).toEqual(['1', '3'])
    const leaf = editMarkdown(PLAN, 'tasks', (tr) => removeTask(tr, '2.1'))
    expect(leaf.markdown).toBe(PLAN.replace('  - [x] 2.1 Create the User model\n    - _Requirements: 1.2_\n', ''))
  })

  it('keeps blank lines, removes an emptied list, and refuses an unknown id', () => {
    const md = '# Plan\n\n- [ ] 1. A\n\n- [ ] 2. B\n\n- [ ] 3. C\n'
    expect(editMarkdown(md, 'tasks', (tr) => removeTask(tr, '2')).markdown).toBe('# Plan\n\n- [ ] 1. A\n\n- [ ] 3. C\n')
    expect(editMarkdown('- [ ] 1. A\n- [ ] 2. B\n\n- [ ] 3. C\n', 'tasks', (tr) => removeTask(tr, '2')).markdown).toBe('- [ ] 1. A\n\n- [ ] 3. C\n')
    expect(editMarkdown('- [ ] 1. A\n\n- [ ] 2. B\n- [ ] 3. C\n', 'tasks', (tr) => removeTask(tr, '2')).markdown).toBe('- [ ] 1. A\n\n- [ ] 3. C\n')
    expect(editMarkdown(md, 'tasks', (tr) => removeTask(tr, '1')).markdown).toBe('# Plan\n\n- [ ] 2. B\n\n- [ ] 3. C\n')
    expect(editMarkdown(md, 'tasks', (tr) => removeTask(tr, '3')).markdown).toBe('# Plan\n\n- [ ] 1. A\n\n- [ ] 2. B\n')
    const only = '# Plan\n\n- [ ] 1. Only\n\n## Notes\n'
    expect(editMarkdown(only, 'tasks', (tr) => removeTask(tr, '1')).markdown).toBe('# Plan\n\n## Notes\n')
    expect(editMarkdown('- [ ] 1. Only\n', 'tasks', (tr) => removeTask(tr, '1')).markdown).toBe('')
    const missing = editMarkdown(md, 'tasks', (tr) => removeTask(tr, '9'))
    expect(missing.result).toBe(false)
    expect(missing.markdown).toBe(md)
  })

  it('removes a task named by a generated id, and a later edit in the batch still finds its task', () => {
    const md = corpusFile('edge-unnumbered-tasks/tasks.md').markdown
    const out = editMarkdown(md, 'tasks', (tr) => [removeTask(tr, 't3'), setTaskState(tr, 't5', 'x'), removeTask(tr, 't3')])
    expect(out.result).toEqual([true, true, false])
    expect(out.markdown).toBe('# Plan\n\n- [x] Pick a name\n  - [x] Check the domain\n- [ ] 1. A numbered one\n')
  })
})

describe('ordered list items keep their numbers', () => {
  const md = '### Acceptance Criteria\n\n1. WHEN a THEN b\n2. WHEN c THEN d\n3. WHEN e THEN f\n'

  function listItems(doc: JSONContent) {
    return doc.content!.find((block) => block.type === N.orderedList)!
  }

  it('an edited item keeps its number after an earlier one is deleted, and a split-off item takes the next one', () => {
    const out = editMarkdown(md, 'requirements', (tr) => {
      // Delete item 2, then edit item 3.
      let list = -1
      tr.doc.forEach((block, offset) => {
        if (block.type.name === N.orderedList) list = offset
      })
      const node = tr.doc.nodeAt(list)!
      const second = list + 1 + node.child(0).nodeSize
      tr.delete(second, second + node.child(1).nodeSize)
      const third = list + 1 + tr.doc.nodeAt(list)!.child(0).nodeSize
      tr.insertText(' now', third + 1 + 1 + 'WHEN e THEN f'.length)
    })
    expect(out.markdown).toBe('### Acceptance Criteria\n\n1. WHEN a THEN b\n3. WHEN e THEN f now\n')
    const split = editMarkdown(md, 'requirements', (tr) => {
      let list = -1
      tr.doc.forEach((block, offset) => {
        if (block.type.name === N.orderedList) list = offset
      })
      // Split item 3's paragraph and list item after "WHEN e " as TipTap's splitListItem does: the
      // attributes that are not kept on a split (the number, the sources) are left off the new item.
      const schema = tr.doc.type.schema
      tr.split(list + 1 + tr.doc.nodeAt(list)!.child(0).nodeSize + tr.doc.nodeAt(list)!.child(1).nodeSize + 2 + 'WHEN e '.length, 2, [
        { type: schema.nodes[N.listItem]!, attrs: {} },
        { type: schema.nodes[N.paragraph]! },
      ])
    })
    expect(split.markdown).toBe('### Acceptance Criteria\n\n1. WHEN a THEN b\n2. WHEN c THEN d\n3. WHEN e\n4. THEN f\n')
    expect(listItems(parseSpecMarkdown(md, 'requirements').doc).content!.map((item) => item.attrs!.number)).toEqual([1, 2, 3])
  })

  it('a forged number in an item source is not written', () => {
    const { doc } = parseSpecMarkdown('Intro.\n\n' + md, 'requirements')
    const list = listItems(doc)
    const item = list.content![1]!
    // The list was edited (its own source no longer holds), and item 2 claims the number 7.
    list.attrs = { ...list.attrs, srcHash: 'stale' }
    item.attrs = { ...item.attrs, src: '7. WHEN c THEN d' }
    expect(serializeSpecDoc(doc)).toBe('Intro.\n\n' + md)
  })
})

describe('the task reader and the grammar state names', () => {
  it('maps the grammar states to the box characters setTaskState takes', () => {
    expect(specTaskStateChar('pending')).toBe(' ')
    expect(specTaskStateChar('in_progress')).toBe('-')
    expect(specTaskStateChar('done')).toBe('x')
  })
})
