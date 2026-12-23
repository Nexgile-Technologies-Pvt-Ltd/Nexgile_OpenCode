/**
 * JSY-4 (#1093): the ready mapping: each of the four processes, as the made-up Azure DevOps has them, is mapped without a
 * question; so are types and states that a customer added or gave another name.
 */
import { describe, expect, test } from 'bun:test'
import { PROCESSES, type AzureProcess, type FakeType } from '../../../../test/fakes/azure-processes.ts'
import { resolveMapping, type Found } from '../../mapping.ts'
import { shapeOf, typesOf } from '../fields.ts'

const answersOf = (types: FakeType[]) => ({
  types: { value: types.map((t) => ({ name: t.name, referenceName: t.reference, states: t.states, fieldInstances: t.fields.map((referenceName) => ({ referenceName })), transitions: {} })) },
  categories: { value: [...new Set(types.flatMap((t) => t.categories))].map((referenceName) => ({ referenceName, workItemTypes: types.filter((t) => t.categories.includes(referenceName)).map(({ name }) => ({ name })) })) },
})
/** What a person sees who changes nothing: each name with what it becomes. */
function mapped(types: FakeType[], resolutions: string[] = []) {
  const { types: said, categories } = answersOf(types)
  const shape = shapeOf(typesOf(said, categories), { value: [] })
  const found: Found = { types: shape.types, statuses: shape.statuses, resolutions, copied: [], ready: shape.ready! }
  const m = resolveMapping(found, null)
  return { shape, m, types: Object.fromEntries(m.types.map((t) => [t.name, t.to])), statuses: m.statuses.map((s) => [s.name, shape.statuses.find((x) => x.id === s.id)!.category, s.to]) }
}

const EXPECTED: Record<AzureProcess, { types: Record<string, string>; statuses: unknown[]; estimate: string; acceptance: boolean }> = {
  Agile: {
    types: { Epic: 'feature', Feature: 'feature', 'User Story': 'story', Bug: 'bug', Task: 'task', Issue: 'task', 'Test Case': 'left_out' },
    statuses: [['New', 'todo', 'backlog'], ['Active', 'doing', 'in_progress'], ['Resolved', 'doing', 'in_review'], ['Closed', 'done', 'done'], ['Removed', 'done', 'canceled'], ['Resolved', 'doing', 'in_review'], ['Design', 'todo', 'backlog'], ['Ready', 'doing', 'in_progress']],
    estimate: 'Story Points', acceptance: true,
  },
  Scrum: {
    types: { Epic: 'feature', Feature: 'feature', 'Product Backlog Item': 'story', Bug: 'bug', Task: 'task', Impediment: 'task', 'Test Case': 'left_out' },
    statuses: [['New', 'todo', 'backlog'], ['In Progress', 'doing', 'in_progress'], ['Done', 'done', 'done'], ['Removed', 'done', 'canceled'], ['Approved', 'todo', 'ready'], ['Committed', 'doing', 'in_progress'], ['To Do', 'todo', 'backlog'], ['Open', 'doing', 'in_progress'], ['Closed', 'done', 'done'], ['Design', 'todo', 'backlog'], ['Ready', 'doing', 'in_progress']],
    estimate: 'Effort', acceptance: true,
  },
  CMMI: {
    types: { Epic: 'feature', Feature: 'feature', Requirement: 'story', Bug: 'bug', 'Change Request': 'story', Issue: 'task', Review: 'task', Risk: 'left_out', Task: 'task', 'Test Case': 'left_out' },
    statuses: [['Proposed', 'todo', 'backlog'], ['Active', 'doing', 'in_progress'], ['Resolved', 'doing', 'in_review'], ['Closed', 'done', 'done'], ['Resolved', 'doing', 'in_review'], ['Design', 'todo', 'backlog'], ['Ready', 'doing', 'in_progress']],
    estimate: 'Size', acceptance: false,
  },
  Basic: {
    types: { Epic: 'feature', Issue: 'story', Task: 'task', 'Test Case': 'left_out' },
    statuses: [['To Do', 'todo', 'backlog'], ['Doing', 'doing', 'in_progress'], ['Done', 'done', 'done'], ['Design', 'todo', 'backlog'], ['Ready', 'doing', 'in_progress'], ['Closed', 'done', 'done']],
    estimate: 'Effort', acceptance: false,
  },
}

describe('the four processes', () => {
  test.each(Object.keys(EXPECTED) as AzureProcess[])('%s: every type, state and priority has its meaning, and nobody is asked', (process) => {
    const { types, statuses, m, shape } = mapped(PROCESSES[process]())
    const { estimate, acceptance, ...expected } = EXPECTED[process]
    expect({ types, statuses }).toEqual({ types: expected.types, statuses: expected.statuses } as never)
    expect([shape.ready!.name, shape.ready!.version]).toEqual([`Azure DevOps ${process}`, 1])
    expect([shape.ready!.fields.estimate?.name, shape.ready!.fields.acceptance !== null]).toEqual([estimate, acceptance])
    expect([1, 2, 3, 4].map((p) => shape.ready!.priorities[String(p)])).toEqual(['urgent', 'high', 'medium', 'low'])
    expect(m.types.length + m.statuses.length).toBe(shape.types.length + shape.statuses.length)
  })
})

describe('what a customer changed', () => {
  test('a type and a state of their own, a type with another name, and one that is on no board', () => {
    const types = PROCESSES.Agile()
    types.find((t) => t.name === 'User Story')!.name = 'Anforderung'
    types.push({ name: 'Störung', reference: 'Fabrikam.Stoerung', states: [{ name: 'Gemeldet', category: 'Proposed' }, { name: 'Zurückgestellt', category: 'Removed' }], fields: [], categories: ['Microsoft.BugCategory'] })
    types.push({ name: 'Idee', reference: 'Fabrikam.Idee', states: [{ name: 'New', category: 'Proposed' }], fields: [], categories: [] })
    const { types: to, statuses, shape } = mapped(types)
    expect([to.Anforderung, to.Störung, to.Idee]).toEqual(['story', 'bug', 'story'])
    expect(statuses.filter(([name]) => ['Gemeldet', 'Zurückgestellt'].includes(name as string))).toEqual([['Gemeldet', 'todo', 'backlog'], ['Zurückgestellt', 'done', 'canceled']])
    expect(shape.ready!.name).toBe('Azure DevOps Agile')
  })

  test('reasons with which a work item is closed without being built', () => {
    const { m } = mapped(PROCESSES.Agile(), ['Acceptance tests pass', 'Duplicate', 'As Designed', 'Obsolete', 'Fixed and verified'])
    expect(m.resolutions.map((r) => [r.name, r.dropped])).toEqual([['Acceptance tests pass', false], ['Duplicate', true], ['As Designed', true], ['Obsolete', true], ['Fixed and verified', false]])
  })

  test('answers that nobody documented: nothing breaks', () => {
    for (const odd of [null, [], 'x', { value: 'x' }, { value: [null, 1, {}, { name: 'X' }, { name: 'Y', referenceName: 'a.Y', states: 'x', transitions: [], fieldInstances: {} }] }]) expect(() => shapeOf(typesOf(odd, odd), odd)).not.toThrow()
    expect(shapeOf(typesOf({ value: [{ name: 'Y', referenceName: 'a.Y', states: [{ name: 'Open' }] }] }, null), null)).toMatchObject({ types: [{ name: 'Y', level: 'item' }], statuses: [{ name: 'Open', category: null }], ready: { name: 'Azure DevOps' } })
  })
})
