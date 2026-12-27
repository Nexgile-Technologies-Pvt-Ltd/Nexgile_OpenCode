/** The levels of a spec's plan: the spec, its requirements and the steps of its tasks. */
import { describe, expect, test } from 'bun:test'
import { progressOf, workPlanOf } from '../work-plan.ts'

const step = (id: string, requirements: string[] = [], parentId: string | null = null) => ({ id, parentId, requirements })
const shown = (plan: ReturnType<typeof workPlanOf>) => ({
  stories: Object.fromEntries(plan.stories.map((story) => [story.requirement.id, story.tasks.map((task) => (task.under ? `${task.step.id} under ${task.under.id}` : task.step.id))])),
  others: plan.others.map((task) => task.step.id),
})

describe('workPlanOf', () => {
  test('a task belongs to the first requirement that it names; a requirement without one is a story all the same', () => {
    expect(shown(workPlanOf([{ id: '1' }, { id: '2' }, { id: '3' }], [step('1', ['1.1', '2.1']), step('2', ['2.2']), step('3', ['1.2'])], 'cart'))).toEqual({
      stories: { 1: ['1', '3'], 2: ['2'], 3: [] }, others: [],
    })
  })
  test('a step with steps under it is no task; these take its requirement when they name none', () => {
    const steps = [step('1'), step('1.1', ['2.1'], '1'), step('1.2', [], '1'), step('2', ['1.4']), step('2.1', [], '2'), step('2.2', ['2.3'], '2')]
    expect(shown(workPlanOf([{ id: '1' }, { id: '2' }], steps, 'cart'))).toEqual({
      stories: { 1: ['2.1 under 2'], 2: ['1.1 under 1', '2.2 under 2'] }, others: ['1.2'],
    })
  })
  test('IDs that stay, the lines of a bug report, and the name of the own spec before a number', () => {
    expect(shown(workPlanOf([{ id: 'REQ-CHK-003' }], [step('1', ['AC-CHK-003.2']), step('2', ['AC-CHK-009.1'])], 'cart'))).toEqual({ stories: { 'REQ-CHK-003': ['1'] }, others: ['2'] })
    expect(shown(workPlanOf([{ id: 'E1' }, { id: 'U1' }], [step('1', ['E1']), step('2', ['U1', 'E1'])], 'cart'))).toEqual({ stories: { E1: ['1'], U1: ['2'] }, others: [] })
    expect(shown(workPlanOf([{ id: '2' }], [step('1', ['cart:2.3']), step('2', ['orders:2.3'])], 'cart'))).toEqual({ stories: { 2: ['1'] }, others: ['2'] })
  })
  test('nothing written yet', () => {
    expect(workPlanOf([], [], 'cart')).toEqual({ stories: [], others: [] })
    expect(shown(workPlanOf([], [step('1', ['1.1'])], 'cart')).others).toEqual(['1'])
  })
})

test('progressOf: done once every task is, and canceled ones do not count', () => {
  expect(progressOf([])).toEqual({ state: 'todo', done: 0, of: 0 })
  expect(progressOf(['backlog', 'ready', 'blocked'])).toEqual({ state: 'todo', done: 0, of: 3 })
  expect(progressOf(['ready', 'in_review'])).toEqual({ state: 'doing', done: 0, of: 2 })
  expect(progressOf(['done', 'ready'])).toEqual({ state: 'doing', done: 1, of: 2 })
  expect(progressOf(['done', 'canceled'])).toEqual({ state: 'done', done: 1, of: 1 })
  expect(progressOf(['canceled'])).toEqual({ state: 'todo', done: 0, of: 0 })
})
