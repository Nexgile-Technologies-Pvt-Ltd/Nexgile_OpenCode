/** The plan of a spec and a project's epics, rendered with `react-dom/server` and the real English strings; the browser runs them in `e2e/specs/specs-plan.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { SpecWorkPlan, WorkPlanItem, WorkPlanStory, WorkPlanTask } from '@nexgile/platform-client'
import { render as html } from '../../__tests__/fixtures'
import { EpicRow } from '../EpicsPage'
import { countsProgress, openAtFirst, OPEN_AT_FIRST, storyProgress, totalsOf } from '../model'
import { PlanView, type PlanViewProps } from '../PlanTab'
import { WorkPlanTree } from '../WorkPlanTree'

const place = { orgSlug: 'acme-dev', projectKey: 'NEX' }
const item = (n: number, over: Partial<WorkPlanItem> = {}): WorkPlanItem => ({ id: `item${n}`, key: `NEX-${n}`, title: `Step ${n}`, status: 'ready', statusName: null, type: 'feature', version: 1, assigneeId: null, assigneeName: null, waitsFor: [], ...over }) as WorkPlanItem
const task = (n: number, of: WorkPlanItem | null = null, over: Partial<WorkPlanTask> = {}): WorkPlanTask => ({ id: String(n), title: `Step ${n}`, line: n, optional: false, under: null, item: of, ...over })
const story = (id: string, tasks: WorkPlanTask[], over: Partial<WorkPlanStory> = {}): WorkPlanStory => ({ id, title: `Story ${id}`, criteria: 2, notNow: false, tasks, ...over })
const planOf = (stories: WorkPlanStory[], others: WorkPlanTask[] = []): SpecWorkPlan => ({ spec: { id: 'spec1', projectId: 'p1', slug: 'returns', title: 'Returns in the shop', type: 'feature' }, stories, others, runs: [] })

const view = (over: Partial<PlanViewProps>) => html(<PlanView {...place} step={null} mayMake plan={planOf([])} busy={false} problem={null} onMake={() => {}} onApprove={() => {}} {...over} />)
const step = (state: 'waiting' | 'current' | 'inReview' | 'approved', actions: Array<'approve'> = []) => ({ state, actions, file: 'tasks.md' })

describe('what a plan comes to', () => {
  test('a story is as far as its items, and says nothing before it has one', () => {
    expect(storyProgress(story('1', [task(1)]))).toBeNull()
    expect(storyProgress(story('1', [task(1, item(1, { status: 'done' })), task(2, item(2)), task(3, item(3, { status: 'canceled' }))]))).toEqual({ state: 'doing', done: 1, of: 2 })
  })

  test('a story that is left out for now is counted by nothing but the items it has already', () => {
    const plan = planOf([story('1', [task(1, item(1)), task(2)]), story('2', [task(3), task(4, item(4))], { notNow: true }), story('3', [])], [task(5)])
    expect(totalsOf(plan)).toEqual({ stories: 2, tasks: 4, withoutItem: 2, progress: { state: 'todo', done: 0, of: 2 }, empty: 1 })
  })

  test('the stories with work left are open first, all when everything is done, and never a hundred at once', () => {
    const done = story('1', [task(1, item(1, { status: 'done' }))])
    const left = story('2', [task(2, item(2))])
    expect([...openAtFirst(planOf([done, left]))]).toEqual(['2'])
    expect([...openAtFirst(planOf([done]))]).toEqual(['1'])
    expect(openAtFirst(planOf(Array.from({ length: 100 }, (_, n) => story(String(n), [task(n)])))).size).toBe(OPEN_AT_FIRST)
  })

  test('an epic of the project’s list is as far as its counts', () => {
    expect(countsProgress({ todo: 0, doing: 0, done: 0 })).toBeNull()
    expect(countsProgress({ todo: 2, doing: 1, done: 0 })).toEqual({ state: 'doing', done: 0, of: 3 })
    expect(countsProgress({ todo: 0, doing: 0, done: 3 })).toEqual({ state: 'done', done: 3, of: 3 })
  })
})

describe('the tree', () => {
  test('a task shows its item’s key, status, person and what it waits for; one without an item says so', () => {
    const page = html(<WorkPlanTree place={place} plan={planOf([story('1', [task(1, item(1, { status: 'in_progress', assigneeName: 'Eddie Editor' })), task(2, item(2, { waitsFor: ['NEX-1'] })), task(3)])])} />)
    expect(page).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(page).toContain('In progress')
    expect(page).toContain('Assigned to Eddie Editor')
    expect(page).toContain('waits for NEX-1')
    expect(page).toContain('No work item yet')
    expect(page).toContain('Requirement 1, 2 criteria')
  })

  test('a heading of tasks.md, an optional step and an item without a line are said under the task', () => {
    const page = html(<WorkPlanTree place={place} plan={planOf([], [task(1, null, { under: { id: '2', title: 'The form' }, optional: true }), task(9, item(9), { line: null })])} />)
    expect(page).toContain('Part of 2. The form · Optional')
    expect(page).toContain('No line in the tasks')
    expect(page).toContain('Tasks without a requirement')
  })

  test('a story without a name, one left out for now and one without a task', () => {
    const page = html(<WorkPlanTree place={place} plan={planOf([story('4', [], { title: '' }), story('5', [], { notNow: true, criteria: 0 })])} lead={s => <input type="checkbox" data-choose={s.id} />} />)
    expect(page).toContain('Requirement 4</h3>')
    expect(page).toContain('No task yet')
    expect(page).toContain('Requirement 5 · Not now')
    expect(page).toContain('data-choose="4"')
    expect(page).not.toContain('<button')
  })
})

describe('the page', () => {
  const plan = planOf([story('1', [task(1), task(2)])])

  test('before tasks.md is approved: who may approves it here, everybody else reads what it waits for', () => {
    const may = view({ plan, step: step('current', ['approve']) })
    expect(may).toContain('data-plan-approve')
    expect(may).toContain('1 epic, 1 story, 2 tasks')
    expect(may).toContain('The spec becomes the plan')
    const other = view({ plan, step: step('waiting') })
    expect(other).not.toContain('data-plan-approve')
    expect(other).toContain('The work items are made when tasks.md is approved.')
    expect(other).not.toContain('data-plan-make')
  })

  test('afterwards new steps get their items by hand, from a person who may', () => {
    const later = planOf([story('1', [task(1, item(1)), task(2)])])
    expect(view({ plan: later, step: step('approved') })).toContain('data-plan-make')
    expect(view({ plan: later, step: step('approved') })).toContain('1 task has no work item yet.')
    const reads = view({ plan: later, step: step('approved'), mayMake: false })
    expect(reads).not.toContain('data-plan-make')
    expect(reads).toContain('An editor of the project makes it.')
    expect(view({ plan: planOf([story('1', [task(1, item(1))])]), step: step('approved') })).not.toContain('data-plan-new')
  })

  test('a spec with nothing in it, and one without a task, say what comes next', () => {
    expect(view({})).toContain('Begin with what it should do')
    expect(view({ plan: planOf([story('1', [])]) })).toContain('No task is planned yet.')
    expect(view({ plan: planOf([story('1', [task(1)]), story('2', [])]) })).toContain('1 story has no task yet.')
  })
})

test('an epic of the list links to its plan and opens to its stories', () => {
  const epic = { specId: 'spec1', slug: 'returns', title: 'Returns in the shop', type: 'bugfix' as const, todo: 1, doing: 0, done: 1 }
  const closed = html(<EpicRow epic={epic} place={place} open={false} onToggle={() => {}}>stories</EpicRow>)
  expect(closed).toContain('href="/o/acme-dev/specs/NEX/s/returns/plan"')
  expect(closed).toContain('1 of 2 tasks done')
  expect(closed).toContain('aria-expanded="false"')
  expect(closed).not.toContain('>stories<')
  expect(html(<EpicRow epic={{ ...epic, todo: 0, done: 0 }} place={place} open onToggle={() => {}}>stories</EpicRow>)).toContain('No work items yet')
})
