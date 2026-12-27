/**
 * Keeping tasks.md and its work items in step (SPC-10 step 5), without a database: `planSync` and `applyDocOps` run on
 * real documents (SPC-15's Yjs adapter, as the server's `applyServerChange` runs them), with the records kept in memory
 * the way sync.ts stores them. Each case runs a second sync and expects nothing more to change (no loop).
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemStatus } from '@nexgile/platform-client'
import { parseSpecMarkdown, readSpecTasks, yjsAdapter } from '@nexgile/spec-editor'
import { parseTasksMd, selectRunnableTasks } from '@nexgile/spec-model'
import { applyDocOps, planSync, type DocOpsResult, type PlanItem, type StoredTaskRef } from '../tasks-doc.ts'

const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'

const LINKED = `# Implementation Plan

- [ ] 1. Set up the project structure
  - Create the folders
  - _Requirements: 1.1, 2.3_
  - _Item: NEX-1_
- [ ] 2. Implement the data models
  - _Depends: 1_
  - _Item: NEX-2_
  - [x] 2.1 Create the User model
    - _Requirements: 1.2_
    - _Item: NEX-3_
  - [ ]* 2.2 Write unit tests for the User model
    - _Item: NEX-4_
- [-] 3. Wire the API
  - _Item: NEX-5_
`

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const ref = (taskId: string, mark: StoredTaskRef['mark']): StoredTaskRef => ({ specId: SPEC, documentId: DOC, taskId, mark })

/** The five items generation made for LINKED, as it stores them. */
function generated(): PlanItem[] {
  return [
    { id: id(1), key: 'NEX-1', status: 'ready', title: 'Set up the project structure', parentId: null, requirementIds: ['1.1', '2.3'], taskRef: ref('1', ' '), pendingLink: false, detached: false },
    { id: id(2), key: 'NEX-2', status: 'ready', title: 'Implement the data models', parentId: null, requirementIds: [], taskRef: ref('2', ' '), pendingLink: false, detached: false },
    { id: id(3), key: 'NEX-3', status: 'done', title: 'Create the User model', parentId: id(2), requirementIds: ['1.2'], taskRef: ref('2.1', 'x'), pendingLink: false, detached: false },
    { id: id(4), key: 'NEX-4', status: 'ready', title: 'Write unit tests for the User model', parentId: id(2), requirementIds: [], taskRef: ref('2.2', ' '), pendingLink: false, detached: false },
    { id: id(5), key: 'NEX-5', status: 'in_progress', title: 'Wire the API', parentId: null, requirementIds: [], taskRef: ref('3', '-'), pendingLink: false, detached: false },
  ]
}

/** A document and its records, synced the way reconcileSpec does it. */
class World {
  doc = yjsAdapter.fromMarkdown(LINKED, 'tasks')
  items = generated()
  docChanges = 0
  history: Array<{ key: string; field: string; value: unknown }> = []

  get md(): string {
    return yjsAdapter.toMarkdown(this.doc, 'tasks')
  }
  item(key: string): PlanItem {
    return this.items.find((i) => i.key === key) as PlanItem
  }
  /** A person's edit of the document. */
  type(change: (md: string) => string): void {
    yjsAdapter.applyMarkdown(this.doc, change(this.md), 'tasks', 'person')
  }
  /** A change on the record (the API), as service.ts makes it. */
  setStatus(key: string, status: WorkItemStatus): void {
    const item = this.item(key)
    if (item.status === 'canceled' && status !== 'canceled' && item.taskRef) item.taskRef = { ...item.taskRef, line: 'wanted' }
    item.status = status
  }
  sync(): ReturnType<typeof planSync> {
    const tasks = readSpecTasks(yjsAdapter.read(this.doc, 'tasks'))
    const plan = planSync({ specId: SPEC, documentId: DOC, tasks, items: this.items })
    for (const [itemId, change] of plan.changes) {
      const item = this.items.find((i) => i.id === itemId) as PlanItem
      for (const [field, value] of Object.entries(change)) this.history.push({ key: item.key, field, value })
      if (change.title !== undefined) item.title = change.title
      if (change.parentId !== undefined) item.parentId = change.parentId
      if (change.requirementIds !== undefined) item.requirementIds = change.requirementIds
      if (change.status !== undefined) item.status = change.status
      if (change.detached !== undefined) item.detached = change.detached
    }
    for (const [itemId, r] of plan.refs) (this.items.find((i) => i.id === itemId) as PlanItem).taskRef = r
    for (const itemId of plan.clearPending) (this.items.find((i) => i.id === itemId) as PlanItem).pendingLink = false
    for (const [itemId, waits] of plan.dependencies) (this.items.find((i) => i.id === itemId) as PlanItem).waitsFor = waits
    if (plan.docOps.length) {
      let result!: DocOpsResult
      yjsAdapter.edit(this.doc, 'tasks', (tr) => (result = applyDocOps(tr, plan.docOps)), 'work_items')
      this.docChanges++
      for (const op of plan.docOps) {
        if (op.kind === 'insert' && result.inserted.has(op.itemId)) (this.items.find((i) => i.id === op.itemId) as PlanItem).taskRef = { specId: SPEC, documentId: DOC, taskId: result.inserted.get(op.itemId) as string, mark: op.mark }
        if (op.kind === 'mark' && result.marked.has(op.key)) {
          const item = this.item(op.key)
          item.taskRef = { ...(item.taskRef as StoredTaskRef), mark: op.mark }
        }
      }
    }
    return plan
  }
  /** Sync until nothing changes; how many syncs changed something. */
  settle(): number {
    let busy = 0
    for (let i = 0; i < 5; i++) {
      const plan = this.sync()
      if (plan.changes.size === 0 && plan.docOps.length === 0) return busy
      busy++
    }
    throw new Error('the sync loops')
  }
}

const boxOf = (md: string, key: string) => {
  const task = readSpecTasks(parseSpecMarkdown(md, 'tasks').doc).find((t) => t.itemKey === key)
  return task ? task.state : null
}

describe('a box ticked in tasks.md', () => {
  test('ticking 2.1 sets NEX-3 Done; [-] on 1 sets NEX-1 In progress; un-ticking sets Ready; one history event each, no document change', () => {
    const w = new World()
    w.items[2]!.status = 'ready'
    w.items[2]!.taskRef = ref('2.1', ' ')
    w.type((md) => md.replace('- [x] 2.1', '- [ ] 2.1'))
    // the record already says Ready: nothing to do
    expect(w.settle()).toBe(0)
    w.type((md) => md.replace('- [ ] 2.1', '- [x] 2.1').replace('- [ ] 1.', '- [-] 1.'))
    expect(w.settle()).toBe(1)
    expect([w.item('NEX-3').status, w.item('NEX-1').status]).toEqual(['done', 'in_progress'])
    expect(w.history).toEqual([
      { key: 'NEX-1', field: 'status', value: 'in_progress' },
      { key: 'NEX-3', field: 'status', value: 'done' },
    ])
    expect(w.docChanges).toBe(0)
  })

  test('[~] written by the Conductor changes no status; [-] on an In review item keeps In review', () => {
    const w = new World()
    w.items[4]!.status = 'in_review'
    w.type((md) => md.replace('- [ ] 1.', '- [~] 1.'))
    expect(w.settle()).toBe(0)
    expect([w.item('NEX-1').status, w.item('NEX-5').status]).toEqual(['ready', 'in_review'])
  })
})

describe('a status changed on the record', () => {
  test('In review writes [-]; Blocked writes [ ]; In progress again writes [-]; each is one document change and no history event', () => {
    const w = new World()
    w.setStatus('NEX-4', 'in_review')
    expect(w.settle()).toBe(1)
    expect(boxOf(w.md, 'NEX-4')).toBe('-')
    w.setStatus('NEX-4', 'blocked')
    expect(w.settle()).toBe(1)
    expect(boxOf(w.md, 'NEX-4')).toBe(' ')
    w.setStatus('NEX-4', 'in_progress')
    expect(w.settle()).toBe(1)
    expect(boxOf(w.md, 'NEX-4')).toBe('-')
    expect(w.docChanges).toBe(3)
    expect(w.history).toEqual([])
  })

  test('a status that keeps the box writes nothing (Ready on [ ], In review on [-])', () => {
    const w = new World()
    w.setStatus('NEX-1', 'backlog')
    w.setStatus('NEX-5', 'in_review')
    expect(w.settle()).toBe(0)
    expect(w.docChanges).toBe(0)
  })
})

describe('cancel and restore', () => {
  test('canceling NEX-5 removes its line, and the Conductor no longer sees it; restoring puts it back with its key and number', () => {
    const w = new World()
    w.setStatus('NEX-5', 'canceled')
    expect(w.settle()).toBe(1)
    expect(w.md).not.toContain('Wire the API')
    expect(selectRunnableTasks(parseTasksMd(w.md), { includeOptional: true }).map((t) => t.id)).not.toContain('3')
    expect(w.item('NEX-5').detached).toBe(false)
    w.setStatus('NEX-5', 'in_progress')
    expect(w.settle()).toBe(1)
    expect(w.md).toContain('- [-] 3. Wire the API\n  - _Item: NEX-5_')
    expect(w.item('NEX-5').taskRef).toEqual(ref('3', '-'))
  })

  test('a line of a canceled item put back in the document is removed again', () => {
    const w = new World()
    w.setStatus('NEX-5', 'canceled')
    w.settle()
    w.type((md) => `${md}- [ ] 3. Wire the API\n  - _Item: NEX-5_\n`)
    expect(w.settle()).toBe(1)
    expect(w.md).not.toContain('NEX-5')
  })

  test('#1815: restoring an item puts its line back with what the task said: its detail lines', () => {
    const w = new World()
    w.type((md) => md.replace('  - Create the folders\n', '  - Create the folders `src/` and `test/`, see [the layout](https://example.test/layout)\n  - Keep **every** old path <script>alert(1)</script> 📁\n'))
    w.settle()
    const before = w.md
    expect(before).toContain('- [ ] 1. Set up the project structure\n  - Create the folders `src/` and `test/`, see [the layout](https://example.test/layout)\n  - Keep **every** old path <script>alert(1)</script> 📁\n  - _Requirements: 1.1, 2.3_\n  - _Item: NEX-1_\n')
    w.setStatus('NEX-1', 'canceled')
    expect(w.settle()).toBe(1)
    expect(w.md).not.toContain('Create the folders')
    expect(w.item('NEX-1').taskRef?.details).toEqual(['Create the folders `src/` and `test/`, see [the layout](https://example.test/layout)', 'Keep **every** old path <script>alert(1)</script> 📁'])
    w.setStatus('NEX-1', 'ready')
    w.settle()
    // the plan says again what it said: the same lines under the task (the line itself is written at the end of the plan)
    expect(w.md).toContain('- [ ] 1. Set up the project structure\n  - Create the folders `src/` and `test/`, see [the layout](https://example.test/layout)\n  - Keep **every** old path <script>alert(1)</script> 📁\n  - _Requirements: 1.1, 2.3_\n  - _Item: NEX-1_\n')
    expect(w.md.length).toBe(before.length)
    // and they are kept once: the next cancel takes what the line says then
    expect(w.item('NEX-1').taskRef).toEqual(ref('1', ' '))
    expect(w.settle()).toBe(0)
  })

  test('#1815: a title with signs of Markdown comes back as it was', () => {
    const w = new World()
    w.type((md) => md.replace('3. Wire the API', '3. Wire `GET /v1/items` to the *new* API_v2 [docs]'))
    w.settle()
    const before = w.md
    const title = w.item('NEX-5').title
    w.setStatus('NEX-5', 'canceled')
    w.settle()
    w.setStatus('NEX-5', 'in_progress')
    w.settle()
    expect(w.md).toBe(before)
    expect(w.item('NEX-5').title).toBe(title)
    expect(w.history.filter((h) => h.key === 'NEX-5' && h.field === 'title')).toEqual([{ key: 'NEX-5', field: 'title', value: title }])
  })

  test('#1815: a title that a person changed on the record while the item was canceled is written as plain words', () => {
    const w = new World()
    w.setStatus('NEX-5', 'canceled')
    w.settle()
    w.item('NEX-5').title = 'Wire the *API* [x](javascript:x)'
    w.setStatus('NEX-5', 'ready')
    w.settle()
    expect(w.md).toContain('3. Wire the \\*API\\* \\[x\\](javascript:x)\n')
  })

  test('#1815: a bare line that somebody types for a canceled item does not take away what its task said', () => {
    const w = new World()
    w.setStatus('NEX-1', 'canceled')
    w.settle()
    w.type((md) => `${md}- [ ] 9. Set up the project structure\n  - _Item: NEX-1_\n`)
    w.settle()
    expect(w.md).not.toContain('NEX-1')
    w.setStatus('NEX-1', 'ready')
    w.settle()
    expect(w.md).toContain('Set up the project structure\n  - Create the folders\n  - _Requirements: 1.1, 2.3_\n  - _Item: NEX-1_\n')
  })

  test('restoring an item keeps what it waits for: its new line names it again', () => {
    const w = new World()
    w.settle()
    w.setStatus('NEX-2', 'canceled')
    w.setStatus('NEX-3', 'canceled')
    w.setStatus('NEX-4', 'canceled')
    w.settle()
    expect(w.md).not.toContain('Implement the data models')
    w.setStatus('NEX-2', 'ready')
    w.settle()
    expect(w.md).toContain('- [ ] 2. Implement the data models\n  - _Depends: 1_\n  - _Item: NEX-2_\n')
    expect(w.item('NEX-2').waitsFor).toEqual([id(1)])
  })

  /** NEX-5 waits for NEX-2 and NEX-1, and both NEX-5 and NEX-2 are canceled. */
  const bothCanceled = () => {
    const w = new World()
    w.type((md) => md.replace('Wire the API\n', 'Wire the API\n  - _Depends: 2, 1_\n'))
    w.settle()
    expect(w.item('NEX-5').waitsFor).toEqual([id(2), id(1)])
    for (const key of ['NEX-5', 'NEX-2', 'NEX-3', 'NEX-4']) w.setStatus(key, 'canceled')
    w.settle()
    expect(w.md).not.toContain('NEX-5')
    return w
  }

  test.each([
    ['first the one that waits', ['NEX-5', 'NEX-2']],
    ['first the one it waits for', ['NEX-2', 'NEX-5']],
  ])('two canceled items of which one waits for the other are restored, %s', (_, keys) => {
    const w = bothCanceled()
    for (const key of keys) {
      w.setStatus(key, 'ready')
      w.settle()
    }
    expect(w.md).toContain('- [ ] 3. Wire the API\n  - _Depends: 2, 1_\n  - _Item: NEX-5_\n')
    expect(w.item('NEX-5').waitsFor).toEqual([id(2), id(1)])
    expect(w.item('NEX-2').waitsFor).toEqual([id(1)])
  })

  test('two of them that come back with one sync name each other by the ids they have then', () => {
    const w = bothCanceled()
    w.type((md) => `${md}- [ ] 2. Something else\n`)
    // the one that waits comes first in the plan, and the id of the other is taken meanwhile
    w.items.reverse()
    w.setStatus('NEX-5', 'ready')
    w.setStatus('NEX-2', 'ready')
    w.settle()
    const tasks = readSpecTasks(parseSpecMarkdown(w.md, 'tasks').doc)
    const two = tasks.find((t) => t.itemKey === 'NEX-2')!
    expect(two.id).not.toBe('2')
    expect(tasks.find((t) => t.itemKey === 'NEX-5')!.depends).toEqual([two.id, '1'])
    expect(w.item('NEX-5').waitsFor).toEqual([id(2), id(1)])
  })

  test('a restored item does not wait for another task that has the id of the canceled one now', () => {
    const w = bothCanceled()
    w.type((md) => `${md}- [ ] 2. Something else\n`)
    w.setStatus('NEX-5', 'ready')
    w.settle()
    expect(w.md).toContain('Wire the API\n  - _Depends: 1_\n  - _Item: NEX-5_\n')
  })

  test('restoring a sub-task puts it back under its parent with the next free id when its own is taken', () => {
    const w = new World()
    w.setStatus('NEX-4', 'canceled')
    w.settle()
    w.type((md) => md.replace('    - _Item: NEX-3_\n', '    - _Item: NEX-3_\n  - [ ] 2.2 Something new\n'))
    w.setStatus('NEX-4', 'ready')
    w.settle()
    const tasks = readSpecTasks(parseSpecMarkdown(w.md, 'tasks').doc)
    expect(tasks.find((t) => t.itemKey === 'NEX-4')).toMatchObject({ id: '2.3', parentId: '2', title: 'Write unit tests for the User model' })
  })
})

describe('lines changed in the document', () => {
  test('title, parent and requirement ids follow the line; the `_Depends:` line gives the dependencies', () => {
    const w = new World()
    w.type((md) => md.replace('2.1 Create the User model', '2.1 Create the Account model').replace('_Requirements: 1.2_', '_Requirements: 1.2, 1.3_').replace('- [-] 3. Wire the API\n  - _Item: NEX-5_', '  - [-] 2.3 Wire the API\n    - _Item: NEX-5_'))
    const plan = w.sync()
    expect(plan.dependencies.get(id(2))).toEqual([id(1)])
    expect(w.item('NEX-3')).toMatchObject({ title: 'Create the Account model', requirementIds: ['1.2', '1.3'] })
    expect(w.item('NEX-5')).toMatchObject({ parentId: id(2), taskRef: ref('2.3', '-') })
    expect(w.settle()).toBe(0)
  })

  test('a linked line deleted detaches its item; undoing the deletion re-attaches it', () => {
    const w = new World()
    const before = w.md
    w.type((md) => md.replace('- [-] 3. Wire the API\n  - _Item: NEX-5_\n', ''))
    w.settle()
    expect(w.item('NEX-5')).toMatchObject({ detached: true, status: 'in_progress' })
    w.type(() => before)
    w.settle()
    expect(w.item('NEX-5').detached).toBe(false)
    expect(w.docChanges).toBe(0)
  })

  test('a line whose words alone were deleted leaves its key under the task before it, until its item is put back', () => {
    const w = new World()
    w.type((md) => md.replace('  - [ ]* 2.2 Write unit tests for the User model\n', ''))
    w.settle()
    expect(w.md).toContain('    - _Item: NEX-3_\n    - _Item: NEX-4_\n')
    expect(w.item('NEX-4').detached).toBe(true)
    // "Put back in tasks.md"
    const item = w.item('NEX-4')
    item.taskRef = { ...(item.taskRef as StoredTaskRef), line: 'wanted' }
    item.detached = false
    w.settle()
    expect(w.md).toContain('  - [x] 2.1 Create the User model\n    - _Requirements: 1.2_\n    - _Item: NEX-3_\n  - [ ] 2.2 Write unit tests for the User model\n    - _Item: NEX-4_\n')
    expect(w.md.match(/NEX-4/g)).toHaveLength(1)
  })

  test('renumbering keeps each item on its line (the key, not the number)', () => {
    const w = new World()
    w.type((md) => md.replace('- [-] 3. Wire the API', '- [-] 4. Wire the API'))
    w.settle()
    expect(w.item('NEX-5').taskRef?.taskId).toBe('4')
    expect(w.history).toEqual([])
  })
})

describe('items that ask for a line', () => {
  test('an item made on the record for the spec gets a line at the end of its parent with the next free id and its `_Item:` line', () => {
    const w = new World()
    w.items.push({ id: id(6), key: 'NEX-6', status: 'ready', title: 'Write the docs', parentId: id(2), requirementIds: ['2.1'], taskRef: null, pendingLink: false, detached: false })
    w.items.push({ id: id(7), key: 'NEX-7', status: 'in_progress', title: 'Ship it', parentId: null, requirementIds: [], taskRef: null, pendingLink: false, detached: false })
    expect(w.settle()).toBe(1)
    const tasks = readSpecTasks(parseSpecMarkdown(w.md, 'tasks').doc)
    expect(tasks.find((t) => t.itemKey === 'NEX-6')).toMatchObject({ id: '2.3', parentId: '2', state: ' ', requirements: ['2.1'] })
    expect(tasks.find((t) => t.itemKey === 'NEX-7')).toMatchObject({ id: '4', parentId: null, state: '-' })
    expect(parseTasksMd(w.md).tasks.map((t) => t.id)).toEqual(['1', '2', '2.1', '2.2', '2.3', '3', '4'])
  })

  test('a parent and its sub-tasks that ask for a line at once: the parent first, the others under it, also when they were made before it', () => {
    const w = new World()
    const asks = (n: number, over: Partial<PlanItem> = {}): PlanItem => ({ id: id(n), key: `NEX-${n}`, status: 'ready', title: `Item ${n}`, parentId: null, requirementIds: [], taskRef: null, pendingLink: false, detached: false, ...over })
    w.items.push(asks(6, { parentId: id(7) }), asks(7, { parentId: id(8) }), asks(8), asks(9, { parentId: id(8) }), asks(10, { parentId: id(5) }))
    expect(w.settle()).toBe(1)
    expect(readSpecTasks(parseSpecMarkdown(w.md, 'tasks').doc).filter((t) => ['NEX-6', 'NEX-7', 'NEX-8', 'NEX-9', 'NEX-10'].includes(t.itemKey ?? '')).map((t) => [t.id, t.itemKey])).toEqual([
      ['3.1', 'NEX-10'],
      ['4', 'NEX-8'],
      ['4.1', 'NEX-7'],
      ['4.1.1', 'NEX-6'],
      ['4.2', 'NEX-9'],
    ])
    expect(w.items.slice(5).map((i) => i.parentId)).toEqual([id(7), id(8), null, id(8), id(5)])
    expect(w.settle()).toBe(0)
  })

  test('a line that a stopped sync left half made (`writing`) is written once; one that is there already is linked', () => {
    const w = new World()
    const writing: StoredTaskRef = { specId: SPEC, documentId: DOC, taskId: '', line: 'writing' }
    w.items.push({ id: id(6), key: 'NEX-6', status: 'ready', title: 'Write the docs', parentId: null, requirementIds: [], taskRef: writing, pendingLink: false, detached: false })
    w.items[4]!.taskRef = { ...writing }
    expect(w.settle()).toBe(1)
    expect(w.items.map((i) => [i.key, i.taskRef?.taskId, i.taskRef?.line])).toEqual([['NEX-1', '1', undefined], ['NEX-2', '2', undefined], ['NEX-3', '2.1', undefined], ['NEX-4', '2.2', undefined], ['NEX-5', '3', undefined], ['NEX-6', '4', undefined]])
  })

  test("IMP-2: items that hold today's behaviour go before the plan's own tasks, in their order; each line keeps its item and its box", () => {
    const w = new World()
    const tests = (n: number, over: Partial<PlanItem> = {}): PlanItem => ({ id: id(n), key: `NEX-${n}`, status: 'ready', title: `Write tests ${n}`, parentId: null, requirementIds: [], taskRef: null, pendingLink: false, detached: false, holds: true, ...over })
    const order = () => readSpecTasks(parseSpecMarkdown(w.md, 'tasks').doc).filter((t) => t.parentId === null).map((t) => t.itemKey)
    w.items.push(tests(6), tests(7, { status: 'in_progress' }), { ...tests(8), title: 'Ship it', holds: false })
    expect(w.settle()).toBe(1)
    expect(order()).toEqual(['NEX-6', 'NEX-7', 'NEX-1', 'NEX-2', 'NEX-5', 'NEX-8'])
    expect(['NEX-1', 'NEX-3', 'NEX-5', 'NEX-6', 'NEX-7'].map((key) => boxOf(w.md, key))).toEqual([' ', 'x', '-', ' ', '-'])
    expect(w.items.map((i) => i.status)).toEqual(['ready', 'ready', 'done', 'ready', 'in_progress', 'ready', 'in_progress', 'ready'])
    // both readers still know which task is which
    expect(new Set(parseTasksMd(w.md).tasks.map((t) => t.id)).size).toBe(8)
    // those that are asked for later go after the first ones; a line that a person moved stays where it is
    w.items.push(tests(9))
    expect(w.settle()).toBe(1)
    expect(order().slice(0, 4)).toEqual(['NEX-6', 'NEX-7', 'NEX-9', 'NEX-1'])
    expect(w.settle()).toBe(0)
  })

  test('a pending item whose line has its key is linked (pending cleared); one without its line waits for generation', () => {
    const w = new World()
    w.items[0]!.pendingLink = true
    w.items.push({ id: id(8), key: 'NEX-8', status: 'ready', title: 'Stopped run', parentId: null, requirementIds: [], taskRef: ref('9', ' '), pendingLink: true, detached: false })
    const plan = w.sync()
    expect(plan.clearPending).toEqual([id(1)])
    expect(plan.changes.has(id(8))).toBe(false)
    expect(plan.docOps).toEqual([])
  })
})

test('JSY-2: the status of an item whose ticket in Jira sets it: the box follows the item, and one that was changed is put back once', () => {
  const w = new World()
  const item = w.item('NEX-1')
  item.statusInTicket = true
  w.type((md) => md.replace('- [ ] 1. Set up', '- [x] 1. Set up'))
  expect(w.settle()).toBe(1)
  expect([item.status, boxOf(w.md, 'NEX-1'), w.history]).toEqual(['ready', ' ', []])
  w.setStatus('NEX-1', 'done')
  expect(w.settle()).toBe(1)
  expect(boxOf(w.md, 'NEX-1')).toBe('x')
  // a person who writes what the ticket says already changes nothing
  w.setStatus('NEX-1', 'in_progress')
  w.type((md) => md.replace('- [x] 1. Set up', '- [-] 1. Set up'))
  expect(w.settle()).toBe(0)
  expect([boxOf(w.md, 'NEX-1'), w.history]).toEqual(['-', []])
})

describe('requests to other projects (SGN-5)', () => {
  const linesUnder = (md: string, key: string) => {
    const lines = md.split('\n')
    const at = lines.findIndex((l) => l.includes(`_Item: ${key}_`))
    return lines.slice(at, at + 2).map((l) => l.trim())
  }

  test('the keys are written below the `_Item:` line, follow the records, and go with the last request; one document change each', () => {
    const w = new World()
    w.item('NEX-1').requests = ['NEX-R1']
    w.item('NEX-3').requests = ['NEX-R2', 'NEX-R10']
    expect(w.settle()).toBe(1)
    expect(linesUnder(w.md, 'NEX-1')).toEqual(['- _Item: NEX-1_', '- _Request: NEX-R1_'])
    expect(linesUnder(w.md, 'NEX-3')).toEqual(['- _Item: NEX-3_', '- _Request: NEX-R2, NEX-R10_'])
    w.item('NEX-3').requests = ['NEX-R10']
    w.item('NEX-1').requests = []
    expect(w.settle()).toBe(1)
    expect(w.md.match(/_Request: .*_/g)).toEqual(['_Request: NEX-R10_'])
    expect(w.docChanges).toBe(2)
    expect(w.history).toEqual([])
    // the plan reads as before for the Conductor
    expect(selectRunnableTasks(parseTasksMd(w.md), { includeOptional: true }).map((t) => t.id)).toEqual(selectRunnableTasks(parseTasksMd(LINKED), { includeOptional: true }).map((t) => t.id))
  })

  test("what people write there stays: other words, another project's key, lower case; a key that is not the item's goes, and two lines become one", () => {
    const w = new World()
    w.item('NEX-1').requests = ['NEX-R1']
    w.type((md) => md.replace('  - _Item: NEX-1_\n', '  - _Item: NEX-1_\n  - _Request: call Berta, ACME-R4_\n'))
    w.settle()
    expect(w.md.match(/_Request: .*_/g)).toEqual(['_Request: NEX-R1, call Berta, ACME-R4_'])
    w.type((md) => md.replace('_Request: NEX-R1, call Berta, ACME-R4_', '_Request: nex-r1, NEX-R9_\n  - _Request: ACME-R4_'))
    w.settle()
    expect(w.md.match(/_Request: .*_/g)).toEqual(['_Request: NEX-R1, ACME-R4_'])
    w.item('NEX-1').requests = []
    w.settle()
    expect(w.md.match(/_Request: .*_/g)).toEqual(['_Request: ACME-R4_'])
  })

  test('a line of a person alone changes nothing; a restored item brings its keys', () => {
    const w = new World()
    w.type((md) => md.replace('  - _Item: NEX-5_', '  - _Item: NEX-5_\n  - _Request: something from the platform team_'))
    expect(w.sync().docOps).toEqual([])
    w.item('NEX-5').requests = ['NEX-R3']
    w.settle()
    w.setStatus('NEX-5', 'canceled')
    w.settle()
    expect(w.md).not.toContain('_Request:')
    w.setStatus('NEX-5', 'in_progress')
    w.settle()
    expect(linesUnder(w.md, 'NEX-5')).toEqual(['- _Item: NEX-5_', '- _Request: NEX-R3_'])
  })
})
