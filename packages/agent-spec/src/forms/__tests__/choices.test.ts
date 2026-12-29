/** Where a form asks for something that a company has set up in one of its systems (CNX-7), and what of it the package says already. */
import { describe, expect, test } from 'bun:test'
import type { AppActionFacts, AppFacts, KnownSystems } from '../../apps/index.ts'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import { EXAMPLE_APPS } from '../../check/examples/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import type { StepPath } from '../../schema/index.ts'
import { choiceAt, type ChoiceHere } from '../index.ts'

const todoist = EXAMPLE_APPS.todoist!
const with_ = (id: string, choices: AppActionFacts['choices']): Record<string, readonly AppActionFacts[]> => ({ [id]: todoist.actions[id]!.map((one) => ({ ...one, choices })) })
const APP: AppFacts = {
  ...todoist,
  choices: { project: { title: 'Project' }, label: { title: 'Label', within: { project: 'optional' } }, view: { title: 'View', within: { project: 'needed' } } },
  actions: { ...todoist.actions, ...with_('find-tasks', { project: 'project', filter: 'view' }), ...with_('make-task', { project: 'project', labels: 'label' }) },
  starts: { 'task-finished': todoist.starts['task-finished']!.map((one) => ({ ...one, choices: { project: 'project' } })) },
}
const SYSTEMS: KnownSystems = { apps: { todoist: APP } }
const [OPEN, ADD, FLOW] = ['ontology/reads/open-tasks.yaml', 'ontology/actions/add-task.yaml', 'workflows/follow-up.yaml']
const tasks = good('tasks')
const changed = (path: string, ...swaps: Array<[string, string]>): PackageFiles => {
  const now = swaps.reduce((before, [from, to]) => {
    if (!before.includes(from)) throw new Error(`"${from}" is not in ${path}.`)
    return before.replace(from, () => to)
  }, text(tasks.get(path)))
  return new Map(tasks).set(path, bytes(now))
}
const both = (...all: PackageFiles[]): PackageFiles => new Map(all.flatMap((files) => [...files].filter(([path, content]) => content !== tasks.get(path)))) as PackageFiles
const at = (files: PackageFiles, file: string, path: StepPath, systems = SYSTEMS): ChoiceHere | null => choiceAt(files, file, path, systems)
const here = (choice: string, isMany: boolean, within: Record<string, string> = {}): ChoiceHere => ({ app: 'todoist', connection: 'to-do', choice, isMany, within })

const VALUES = 'values: { priority: high }'

describe('a value of a call', () => {
  test('is one of them, or several where the system takes several', () => {
    expect(at(tasks, ADD, ['call', 'values', 'project'])).toEqual(here('project', false))
    expect(at(tasks, ADD, ['call', 'values', 'labels'])).toEqual(here('label', true))
  })
  test('is within what the same call says already', () => {
    expect(at(changed(ADD, [VALUES, 'values: { project: Shop }']), ADD, ['call', 'values', 'labels'])).toEqual(here('label', true, { project: 'Shop' }))
    // it is no part of itself
    expect(at(changed(ADD, [VALUES, 'values: { project: Shop }']), ADD, ['call', 'values', 'project'])).toEqual(here('project', false))
  })
  test('is within what the input can only be', () => {
    const files = (shape: string) => changed(ADD, [VALUES, 'values: { project: "${input.where}" }'], ['    due: {', `    where: ${shape}\n    due: {`])
    expect(at(files('{ type: string, enum: [Shop] }'), ADD, ['call', 'values', 'labels'])).toEqual(here('label', true, { project: 'Shop' }))
    expect(at(files('{ type: string, enum: [Shop, Office] }'), ADD, ['call', 'values', 'labels'])).toEqual(here('label', true))
    expect(at(files('{ type: string }'), ADD, ['call', 'values', 'labels'])).toEqual(here('label', true))
  })
  test('with other words beside a value of the run says nothing about it', () =>
    expect(at(changed(ADD, [VALUES, 'values: { project: "Shop ${input.order}" }']), ADD, ['call', 'values', 'labels'])).toEqual(here('label', true)))
  test('that is something else has no choice', () => {
    for (const path of [['call', 'values', 'priority'], ['call', 'values'], ['call', 'action'], ['call', 'values', 'labels', 0], ['title']] as StepPath[]) expect(at(tasks, ADD, path)).toBeNull()
  })
})

describe('the values that the input may have', () => {
  const named = changed(ADD, ['    due: {', '    project: { type: string }\n    labels: { type: array, items: { type: string } }\n    due: {'])
  test('are several, by the name that the field has over there', () => {
    expect(at(named, ADD, ['input', 'properties', 'project', 'enum'])).toEqual(here('project', true))
    expect(at(named, ADD, ['input', 'properties', 'labels', 'items', 'enum'])).toEqual(here('label', true))
  })
  test('go by what the call does with the field, not by its name', () => {
    const files = changed(ADD, [VALUES, 'values: { project: "${input.where}" }'], ['    due: {', '    where: { type: string }\n    project: { type: string }\n    due: {'])
    expect(at(files, ADD, ['input', 'properties', 'where', 'enum'])).toEqual(here('project', true))
    expect(at(files, ADD, ['input', 'properties', 'project', 'enum'])).toBeNull()
  })
  test('of a field that goes nowhere like this have none', () => {
    for (const path of [['input', 'properties', 'order', 'enum'], ['input', 'properties', 'project', 'title'], ['output', 'properties', 'project', 'enum']] as StepPath[]) expect(at(named, ADD, path)).toBeNull()
  })
})

describe('what a step gives', () => {
  const taken = changed(ADD, ['    due: {', '    project: { type: string }\n    tags: { type: array, items: { type: string } }\n    due: {'], [VALUES, 'values: { labels: "${input.tags}" }'])
  const flow = (given: string) => new Map([...tasks, ...both(taken), ...both(changed(FLOW, ['due: tomorrow }', `due: tomorrow, ${given} }`]))])
  const ADDS: StepPath = ['steps', 1, 'branches', 0, 'steps', 0, 'with']
  test('is asked for by the field of the action that it goes into', () => {
    expect(at(flow('project: Shop'), FLOW, [...ADDS, 'project'])).toEqual(here('project', false))
    expect(at(flow('project: Shop'), FLOW, [...ADDS, 'tags'])).toEqual(here('label', true, { project: 'Shop' }))
    expect(at(flow('project: "${input.order}"'), FLOW, [...ADDS, 'tags'])).toEqual(here('label', true))
    expect(at(flow('project: Shop'), FLOW, [...ADDS, 'due'])).toBeNull()
  })
  test('to a read too', () => {
    const files = new Map([...changed(OPEN, ['    order: {', '    project: { type: string }\n    order: {'])])
    expect(at(files, FLOW, ['steps', 0, 'with', 'project'])).toEqual(here('project', false))
  })
  test('to an action or a read that is not there has none', () => {
    const files = new Map(tasks)
    files.delete(OPEN)
    expect(at(files, FLOW, ['steps', 0, 'with', 'project'])).toBeNull()
  })
})

describe('what a start asks for', () => {
  const start = (rest: string) => changed(FLOW, ['  - { id: by-hand, kind: manual }', `  - { id: done, kind: app, connection: to-do, start: task-finished, version: "1"${rest} }`])
  const PATH: StepPath = ['triggers', 0, 'with', 'project']
  test('is one of them', () => {
    expect(at(start(''), FLOW, PATH)).toEqual(here('project', false))
    expect(at(start(', with: { project: Shop }'), FLOW, PATH)).toEqual(here('project', false))
  })
  test('has none for another field, for another start, and for a start of another kind', () => {
    expect(at(start(''), FLOW, ['triggers', 0, 'with', 'other'])).toBeNull()
    expect(at(changed(FLOW, ['  - { id: by-hand, kind: manual }', '  - { id: done, kind: app, connection: to-do, start: nothing-like-it, version: "1" }']), FLOW, PATH)).toBeNull()
    expect(at(tasks, FLOW, PATH)).toBeNull()
  })
})

test('a system without choices, one that is not known, and a file that nobody can read have none', () => {
  expect(at(tasks, ADD, ['call', 'values', 'project'], { apps: EXAMPLE_APPS })).toBeNull()
  expect(at(tasks, ADD, ['call', 'values', 'project'], { apps: {} })).toBeNull()
  expect(at(new Map(tasks).set(ADD, bytes('id: [')), ADD, ['call', 'values', 'project'])).toBeNull()
  expect(at(new Map(tasks).set('connections.yaml', bytes('connections: 7\n')), ADD, ['call', 'values', 'project'])).toBeNull()
  expect(at(tasks, 'connections.yaml', ['connections', 'to-do', 'app'])).toBeNull()
})
test('names that every object has are no fields', () => {
  for (const name of ['constructor', '__proto__', 'toString']) {
    expect(at(tasks, ADD, ['call', 'values', name])).toBeNull()
    expect(at(tasks, ADD, ['input', 'properties', name, 'enum'])).toBeNull()
  }
})
