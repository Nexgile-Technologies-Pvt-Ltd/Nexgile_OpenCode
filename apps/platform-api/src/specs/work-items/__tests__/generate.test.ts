/**
 * Generation's planning and its `_Item:` lines (SPC-10 steps 3 and 4), without a database: which lines get an item,
 * with which title, parent, requirement ids, purpose and status; keys matched by value, never by task number; a copied
 * key; a stopped run's pending items linked instead of made again; and the file both readers (`parseTasksMd` and the
 * grammar's `parseTasks`) read with the same ids and no new diagnostic once the lines are written.
 */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, readSpecTasks, yjsAdapter, type SpecTaskNode } from '@nexgile/spec-editor'
import { parseTasksMd } from '@nexgile/spec-model'
import { parseTasks } from '@nexgile/spec-model/grammar'
import { applyDocOps, linkLines, newLineCount, planGeneration, titleOf, type DocOp, type DocOpsResult, type PlanItem } from '../tasks-doc.ts'

const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'

/** The PLAN sample of the SPC-10 seed (infra/dev/seed/spec-project/demo-tasks.md) with a `_Depends:` line. */
const PLAN = `# Implementation Plan

- [ ] 1. Set up the project structure
  - Create the folders
  - _Requirements: 1.1, 2.3_
- [ ] 2. Implement the data models
  - _Depends: 1_
  - [x] 2.1 Create the User model
    - _Requirements: 1.2_
  - [ ]* 2.2 Write unit tests for the User model
- [-] 3. Wire the API
`

const tasksOf = (md: string): SpecTaskNode[] => readSpecTasks(parseSpecMarkdown(md, 'tasks').doc)

function edit(md: string, ops: DocOp[]): { md: string; result: DocOpsResult } {
  const doc = yjsAdapter.fromMarkdown(md, 'tasks')
  let result!: DocOpsResult
  yjsAdapter.edit(doc, 'tasks', (tr) => (result = applyDocOps(tr, ops)), 'test')
  return { md: yjsAdapter.toMarkdown(doc, 'tasks'), result }
}

let n = 0
function anItem(key: string, over: Partial<PlanItem> = {}): PlanItem {
  return { id: `01a2273d-97a2-7000-9e62-${String(++n).padStart(12, '0')}`, key, status: 'ready', title: 'x', parentId: null, requirementIds: [], taskRef: { specId: SPEC, documentId: DOC, taskId: '1' }, pendingLink: false, detached: false, ...over }
}

/** The ids each reader gives and the grammar's errors. */
function readers(md: string) {
  const grammar = parseTasks(md)
  return { tasksMd: parseTasksMd(md).tasks.map((t) => t.id), grammar: grammar.tasks.map((t) => t.id), errors: grammar.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code) }
}

describe('planGeneration', () => {
  test('every line of the PLAN sample gets an item: titles, parents by nesting, requirement ids, purpose and status from the box', () => {
    const plan = planGeneration(tasksOf(PLAN), [])
    expect(plan.relink).toEqual([])
    expect(plan.create.map((c) => [c.task.id, c.title, c.parentTaskId, c.requirementIds, c.purpose, c.status])).toEqual([
      ['1', 'Set up the project structure', null, ['1.1', '2.3'], 'Create the folders', 'ready'],
      ['2', 'Implement the data models', null, [], '', 'ready'],
      ['2.1', 'Create the User model', '2', ['1.2'], '', 'done'],
      ['2.2', 'Write unit tests for the User model', '2', [], '', 'ready'],
      ['3', 'Wire the API', null, [], '', 'in_progress'],
    ])
    expect(newLineCount(tasksOf(PLAN), [])).toBe(5)
  })

  test('running again makes nothing: every line has its key; renumbering task 3 to 4 keeps it linked to NEX-5', () => {
    const keys = ['NEX-1', 'NEX-2', 'NEX-3', 'NEX-4', 'NEX-5']
    const { md } = edit(
      PLAN,
      tasksOf(PLAN).map((t, i) => ({ kind: 'link', taskId: t.id, key: keys[i] as string })),
    )
    const items = keys.map((key, i) => anItem(key, { taskRef: { specId: SPEC, documentId: DOC, taskId: tasksOf(PLAN)[i]!.id } }))
    expect(planGeneration(tasksOf(md), items).create).toEqual([])
    const renumbered = md.replace('- [-] 3. Wire the API', '- [-] 4. Wire the API')
    const links = linkLines(tasksOf(renumbered), items)
    expect(links.itemOfTask.get('4')?.key).toBe('NEX-5')
    expect(planGeneration(tasksOf(renumbered), items).create).toEqual([])
  })

  test('a key of another document, an unknown key, a malformed one and a second use of a key are no key; the copy is recorded', () => {
    const md = `# Plan

- [ ] 1. First
  - _Item: NEX-2_
- [ ] 2. Pasted copy of the first
  - _Item: NEX-2_
- [ ] 3. From another spec
  - _Item: NEX-9_
- [ ] 4. Typed by hand
  - _Item: not a key_
`
    const items = [anItem('NEX-2')]
    const plan = planGeneration(tasksOf(md), items)
    expect(plan.create.map((c) => [c.task.id, c.copiedFrom])).toEqual([
      ['2', 'NEX-2'],
      ['3', 'NEX-9'],
      ['4', 'not a key'],
    ])
  })

  test("a stopped run's pending items are linked to the lines with their task id, never made again; one whose line is gone is orphaned", () => {
    const pending = [anItem('NEX-1', { pendingLink: true, taskRef: { specId: SPEC, documentId: DOC, taskId: '1' } }), anItem('NEX-7', { pendingLink: true, taskRef: { specId: SPEC, documentId: DOC, taskId: '9' } })]
    const plan = planGeneration(tasksOf(PLAN), pending)
    expect(plan.relink.map((r) => [r.task.id, r.item.key])).toEqual([['1', 'NEX-1']])
    expect(plan.create.map((c) => c.task.id)).toEqual(['2', '2.1', '2.2', '3'])
    expect(plan.orphanedPending.map((p) => p.key)).toEqual(['NEX-7'])
  })

  test('titles are one line of at most 300 characters and never empty', () => {
    expect(titleOf({ id: '7', title: '' })).toBe('Task 7')
    expect(titleOf({ id: '7', title: '  Two   spaces ' })).toBe('Two spaces')
    const long = titleOf({ id: '1', title: 'é'.repeat(400) })
    expect([...long].length).toBe(300)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('the `_Item:` lines', () => {
  test('one edit writes all five; both readers read the same ids with no error, and readSpecTasks gives each its key', () => {
    const before = readers(PLAN)
    const keys = ['NEX-1', 'NEX-2', 'NEX-3', 'NEX-4', 'NEX-5']
    const { md, result } = edit(
      PLAN,
      tasksOf(PLAN).map((t, i) => ({ kind: 'link', taskId: t.id, key: keys[i] as string })),
    )
    expect([...result.linked].sort()).toEqual(keys)
    expect(md.match(/_Item: NEX-\d+_/g)).toEqual(['_Item: NEX-1_', '_Item: NEX-2_', '_Item: NEX-3_', '_Item: NEX-4_', '_Item: NEX-5_'])
    expect(readers(md)).toEqual({ tasksMd: ['1', '2', '2.1', '2.2', '3'], grammar: ['1', '2', '2.1', '2.2', '3'], errors: before.errors })
    expect(tasksOf(md).map((t) => t.itemKey)).toEqual(keys)
    // the other lines are as they were
    expect(md.replace(/\n\s*- _Item: NEX-\d+_/g, '')).toBe(PLAN)
  })

  test('a line that is gone is skipped, and the others are still written', () => {
    const { md, result } = edit(PLAN, [
      { kind: 'link', taskId: '9', key: 'NEX-9' },
      { kind: 'link', taskId: '3', key: 'NEX-5' },
    ])
    expect([...result.linked]).toEqual(['NEX-5'])
    expect(md).toContain('- [-] 3. Wire the API\n  - _Item: NEX-5_')
  })
})
