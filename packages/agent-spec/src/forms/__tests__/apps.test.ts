/** What a form offers for a ready connection when the page knows the systems: their names, what they do, and the fields that this takes. */
import { describe, expect, test } from 'bun:test'
import type { KnownSystems } from '../../apps/index.ts'
import { EXAMPLE_APPS } from '../../check/examples/index.ts'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import type { PackageFiles } from '../../files/index.ts'
import type { StepPath } from '../../schema/index.ts'
import { formAt, referencesFor, type FormField } from '../index.ts'

const SYSTEMS: KnownSystems = { apps: EXAMPLE_APPS, all: [{ name: 'other', title: 'Another one' }, { name: 'todoist', title: 'Todoist', about: 'Tasks, projects, comments' }] }
const tasks = good('tasks')
const OPEN = 'ontology/reads/open-tasks.yaml'
const ADD = 'ontology/actions/add-task.yaml'
const FLOW = 'workflows/follow-up.yaml'

const written = (path: string, content: string): PackageFiles => new Map(tasks).set(path, bytes(content))
const swapped = (path: string, from: string | RegExp, to: string): PackageFiles => {
  const before = text(tasks.get(path))
  const now = before.replace(from, () => to)
  if (now === before) throw new Error(`"${from}" is not in ${path}.`)
  return written(path, now)
}
function field(files: PackageFiles, file: string, path: StepPath, systems: KnownSystems | null = SYSTEMS): FormField {
  const walk = (one: FormField): FormField | undefined => {
    if (one.path.join('/') === path.join('/')) return one
    const { input } = one
    return (input.kind === 'group' || input.kind === 'named' ? input.fields : input.kind === 'list' ? input.items : []).map(walk).find((found) => found !== undefined)
  }
  const found = walk(formAt(files, file, [], systems ?? undefined)!)
  if (!found) throw new Error(`There is no field ${path.join('/')}.`)
  return found
}
const names = ({ input }: FormField) => (input.kind === 'name' ? input.names.map(({ name, title }) => (title ? `${name}: ${title}` : name)) : input.kind)
const inside = ({ input }: FormField) => (input.kind === 'named' || input.kind === 'group' ? input.fields.map(({ name, isRequired, isFree }) => `${name}${isRequired ? ' !' : ''}${isFree ? ' free' : ''}`) : input.kind)

test('without the systems, the same places take any text', () => {
  const none = { apps: {} }
  for (const systems of [null, none]) {
    const open = formAt(tasks, OPEN, [], systems ?? undefined)
    expect(open).toEqual(formAt(tasks, OPEN))
    expect(field(tasks, 'connections.yaml', ['connections', 'to-do', 'app'], systems).input.kind).toBe('text')
  }
})

describe('the connection', () => {
  const at = (rest: string) => field(written('connections.yaml', `connections:\n  one: { ${rest} }\n`), 'connections.yaml', ['connections', 'one', 'app'])
  test('of the kind "app" names one of all systems, and has to', () => {
    expect(names(field(tasks, 'connections.yaml', ['connections', 'to-do', 'app']))).toEqual(['other: Another one', 'todoist: Todoist'])
    expect(at('kind: app')).toMatchObject({ isRequired: true, input: { kind: 'name' } })
  })
  test('of another kind has none, and is not asked for one', () => expect(at('kind: http')).toMatchObject({ isRequired: false, isIdle: true }))
})

describe('a call', () => {
  test('of a read offers what reads, and one of an action what changes something', () => {
    expect(names(field(tasks, OPEN, ['call', 'action']))).toEqual(['find-tasks: Find tasks', 'read-task: Read a task'])
    expect(names(field(tasks, ADD, ['call', 'action']))).toEqual(['make-task: Make a task', 'delete-task: Delete a task', 'finish-task: Finish a task', 'reopen-task: Open a finished task again', 'comment-on-task: Comment on a task'])
    expect(names(field(tasks, ADD, ['call', 'version']))).toEqual(['1'])
  })
  test('says which values it can set itself: not those that the input gives already', () => {
    expect(inside(field(tasks, ADD, ['call', 'values']))).toEqual(['text', 'priority', 'labels', 'project'])
    expect(field(tasks, ADD, ['call', 'values', 'priority'])).toMatchObject({ title: 'Priority', value: 'high', input: { kind: 'choice', options: ['urgent', 'high', 'medium', 'normal'] } })
  })
  test('asks for a value that the system needs and nobody gives', () => {
    const files = swapped(OPEN, /\n {2}values: .*/, '')
    expect(field(files, OPEN, ['call', 'values'])).toMatchObject({ isRequired: true, value: undefined })
    expect(inside(field(files, OPEN, ['call', 'values']))).toEqual(['filter !', 'project'])
    // the input has it now
    expect(field(swapped(OPEN, /order: \{/, 'filter: {'), OPEN, ['call', 'values']).isRequired).toBeFalse()
  })
  test('of a list asks how long it may be, and one of a single entry has no such field', () => {
    expect(field(swapped(OPEN, /\n {2}limit: 50/, ''), OPEN, ['call', 'limit'])).toMatchObject({ isRequired: true })
    expect(field(tasks, 'ontology/reads/one-task.yaml', ['call', 'limit'])).toMatchObject({ isRequired: false, isIdle: true })
  })
  test('of an action or a version that the system does not have keeps what is written', () => {
    const files = swapped(ADD, 'make-task', 'make-tasks')
    expect(field(files, ADD, ['call', 'action'])).toMatchObject({ value: 'make-tasks', input: { kind: 'name' } })
    expect(inside(field(files, ADD, ['call', 'values']))).toEqual(['priority free'])
  })
  test('through a connection that is not there, or is no ready one, takes any text', () => {
    for (const connection of ['nowhere', 'constructor']) expect(field(swapped(ADD, 'connection: to-do', `connection: ${connection}`), ADD, ['call', 'action']).input.kind).toBe('text')
  })
  test('offers the fields of the input for a value, those that fit first', () => {
    const found = referencesFor(tasks, ADD, ['call', 'values', 'text'], SYSTEMS)
    expect(found.filter(({ fits }) => fits).map(({ text: one }) => one)).toContain('${input.order}')
    expect(referencesFor(tasks, ADD, ['call', 'values', 'labels'], SYSTEMS).some(({ fits }) => fits)).toBeFalse()
  })
})

describe('a start', () => {
  const start = 'triggers:\n  - id: finished\n    kind: app\n    connection: to-do\n    start: task-finished\n    version: "1"\n    with: { project: abc }\n    input: { order: "" }\n'
  const files = swapped(FLOW, /triggers:\n(?: {2}.*\n)+/, start)
  test('names what can happen, and what of it is meant', () => {
    expect(names(field(files, FLOW, ['triggers', 0, 'start']))).toEqual(['task-finished: A task was finished'])
    expect(names(field(files, FLOW, ['triggers', 0, 'version']))).toEqual(['1'])
    expect(inside(field(files, FLOW, ['triggers', 0, 'with']))).toEqual(['project'])
    expect(field(files, FLOW, ['triggers', 0, 'connection']).input).toMatchObject({ kind: 'name', of: [{ part: 'connections', before: '' }] })
  })
  test('gives the input what has happened', () => {
    const found = referencesFor(files, FLOW, ['triggers', 0, 'input', 'order'], SYSTEMS)
    expect(found.filter(({ fits }) => fits).map(({ text: one }) => one)).toContain('${output.title}')
    expect(found.find(({ text: one }) => one === '${output.labels}')).toMatchObject({ fits: false })
    expect(referencesFor(files, FLOW, ['triggers', 0, 'input', 'order'])).toEqual([])
  })
})

test('a half-written file never stops the form', () => {
  for (const content of ['', 'connections:', 'connections: 3', 'connections: { to-do: 3 }', 'connections: { to-do: { kind: app } }', 'connections: { to-do: { kind: app, app: [] } }']) {
    const files = written('connections.yaml', content)
    for (const file of [OPEN, ADD, FLOW]) expect(formAt(files, file, [], SYSTEMS)).not.toBeNull()
  }
  for (const content of ['connection: to-do\ncall: 3', 'connection: to-do\ncall: { action: 3, version: [] }', 'connection: {}\ncall: { action: find-tasks }', 'connection: to-do\ncall: { action: find-tasks, version: "1", values: 3 }\ninput: 4']) {
    for (const file of [OPEN, ADD]) expect(formAt(written(file, content), file, [], SYSTEMS)).not.toBeNull()
  }
})
