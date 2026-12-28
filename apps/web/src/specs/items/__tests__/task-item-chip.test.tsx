/**
 * SPC-10 step 7: the chip on a task line (key, status, assignee avatar, a link to the item) and the Create work items
 * bar ("3 new task lines"), with the task lines read from a real `tasks.md` the way the editor reads them.
 */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown } from '@nexgile/spec-editor'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CreateWorkItemsBar, taskLinesOf } from '../CreateWorkItemsBar'
import { chipParts, initialsOf, newTaskLines } from '../model'
import { TaskItemChip } from '../TaskItemChip'
import { ME, workItem } from './fixtures'

const PLAN = `# Implementation Plan

- [ ] 1. Set up the project structure
  - _Item: NEX-1_
- [ ] 2. Implement the data models
  - _Item: NEX-2_
  - [x] 2.1 Create the User model
    - _Item: NEX-3_
  - [ ]* 2.2 Write unit tests for the User model
    - _Item: NEX-2_
- [-] 3. Wire the API
- [ ] 4. Write the docs
`

describe('TaskItemChip', () => {
  test('shows the key, says the status, draws the assignee initials and opens the item', () => {
    const html = render(<TaskItemChip item={workItem({ status: 'in_progress', assigneeId: ME, assigneeName: 'Dana Owner' })} href="/o/acme-dev/specs/NEX/items/NEX-3" />)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-3"')
    expect(html).toContain('data-task-item-chip="NEX-3"')
    expect(html).toContain('data-item-status="in_progress"')
    expect(html).toContain('data-task-item-avatar="">DO</span>')
    // Its name is its text: a label beside a visible key and initials is another name than the one that is seen (axe, UIK-5)
    expect(html).toContain(`<span class="sr-only">${en('specs.workItems.chip.labelAssigned', { key: 'NEX-3', title: 'Create the User model', status: 'In progress', name: 'Dana Owner' })}</span>`)
    expect(html).not.toContain('aria-label')
    expect(html).toContain('min-h-6')
    expect(textOf(html)).toContain('NEX-3')
  })

  test("a project's own status is said by its name, as on the board; the dot follows the category", () => {
    const html = render(<TaskItemChip item={workItem({ status: 'in_review', statusName: 'QA' })} href="/x" />)
    expect(html).toContain('data-item-status="in_review"')
    expect(html).toContain(`<span class="sr-only">${en('specs.workItems.chip.label', { key: 'NEX-3', title: 'Create the User model', status: 'QA' })}</span>`)
    expect(html).not.toContain('In review')
  })

  test('an unassigned item has no avatar; a former member is named so', () => {
    expect(render(<TaskItemChip item={workItem()} href="/x" />)).not.toContain('data-task-item-avatar')
    expect(chipParts(workItem({ assigneeId: ME, assigneeName: 'Gone', assigneeFormer: true }), en).assignee).toEqual({ name: 'Former member', initials: 'FM' })
    // a member whose account has no name yet has not left
    expect(chipParts(workItem({ assigneeId: ME, assigneeName: null }), en).assignee).toEqual({ name: 'Unnamed member', initials: 'UM' })
    expect(initialsOf('Ada')).toBe('A')
    expect(initialsOf('  ')).toBe('?')
    expect(initialsOf('Mira Okonkwo 🔭')).toBe('MO')
  })
})

describe('Create work items', () => {
  test('the task lines of a tasks.md with their keys, and how many get a new item', () => {
    const lines = taskLinesOf(parseSpecMarkdown(PLAN, 'tasks').doc)
    expect(lines.map(({ id, itemKey }) => ({ id, itemKey }))).toEqual([
      { id: '1', itemKey: 'NEX-1' },
      { id: '2', itemKey: 'NEX-2' },
      { id: '2.1', itemKey: 'NEX-3' },
      { id: '2.2', itemKey: 'NEX-2' },
      { id: '3', itemKey: null },
      { id: '4', itemKey: null },
    ])
    expect(lines.map((l) => l.parentId)).toEqual([null, null, '2', '2', null, null])
    // 2.2 is a pasted copy of NEX-2's key; 3 and 4 have none
    const known = new Set(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(newTaskLines(lines, known)).toEqual({ count: 3, notNow: 0 })
  })

  test('the bar says how many lines are new and offers the button; with none it is not shown', () => {
    const one = render(<CreateWorkItemsBar count={1} busy={false} problem={null} done={null} onCreate={() => {}} />)
    expect(textOf(one)).toContain('1 new task line')
    expect(textOf(one)).not.toContain('1 new task lines')
    expect(one).toContain('data-create-work-items-button=""')
    expect(textOf(render(<CreateWorkItemsBar count={3} busy={false} problem={null} done={null} onCreate={() => {}} />))).toContain('3 new task lines')
    expect(render(<CreateWorkItemsBar count={0} busy={false} problem={null} done={null} onCreate={() => {}} />)).toBe('')
    expect(textOf(render(<CreateWorkItemsBar count={0} busy={false} problem={null} done={{ created: 2 }} onCreate={() => {}} />))).toContain('2 work items created.')
  })
})
