/** What of a ready connection is taken into a project, as commands of the editor, and what follows from a choice in a form. */
import { describe, expect, test } from 'bun:test'
import { factsFor, SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { AppCatalogue, AppFacts } from '@nexgile/agent-spec/apps'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { QUESTION_INPUT, QUESTION_OUTPUT } from '@nexgile/agent-spec/schema'
import { example } from '../../edit/__tests__/examples'
import { connectionsOf, headFor, takeAction, takeStart, type TakenAction } from '../take'
import { followsOf } from '../systems'

const DAY = '2027-01-01'
const apps: AppCatalogue = await factsFor(['todoist'])
const todoist: AppFacts = apps.todoist!
const tasks = example('tasks')
const refund = example('refund')

const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles => commands.reduce((now, command) => {
  const done = edit(now, command)
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}, files)
const valueOf = (files: PackageFiles, file: string) => lookAt(files, file)?.value as Record<string, unknown>
const taken = (id: string, more: Partial<TakenAction> = {}): TakenAction => ({ app: 'todoist', kind: 'action', id, connection: 'to-do', isNew: false, name: 'taken', title: 'Taken', takes: [], gives: ['task', 'title'], withBack: true, ...more })
const errors = (files: PackageFiles) => [...new Set(checkPackage(files, { apps }).findings.filter(({ severity }) => severity === 'error').map(({ file, path }) => `${file} ${path[0]}`))].sort()

describe('taking an action in', () => {
  test('brings the connection when it is a new one, and what takes the action back', () => {
    const { commands, made } = takeAction(refund, todoist, taken('make-task', { connection: 'todoist', isNew: 'person', name: 'make-a-task', title: 'Make a task' }), DAY)!
    expect(made).toEqual({ part: 'actions', id: 'make-a-task' })
    expect(commands.map((command) => ('part' in command ? `${command.part}/${command.id}` : command.do))).toEqual(['connections/todoist', 'actions/delete-a-task', 'actions/make-a-task'])
    const files = after(refund, commands)
    expect((valueOf(files, 'connections.yaml').connections as Record<string, unknown>).todoist).toEqual({ title: 'Todoist', kind: 'app', app: 'todoist', access: 'person' })
    expect(valueOf(files, 'ontology/actions/make-a-task.yaml')).toMatchObject({ connection: 'todoist', effect: 'reversible', undo: 'delete-a-task', state: 'draft', source: { kind: 'service', ref: 'todoist', place: 'make-task' } })
    expect(valueOf(files, 'ontology/actions/delete-a-task.yaml')).toMatchObject({ effect: 'final', undo: null, call: { action: 'delete-task', version: '1' } })
    // what a person decides is all that is missing
    expect(errors(files)).toEqual(['delete-a-task', 'make-a-task'].flatMap((id) => ['approval', 'check', 'key', 'limit', 'object'].map((field) => `ontology/actions/${id}.yaml ${field}`)))
  })
  test('two that take each other back name each other', () => {
    const files = after(refund, takeAction(refund, todoist, taken('finish-task', { connection: 'todoist', isNew: 'itself', name: 'tick' }), DAY)!.commands)
    expect(valueOf(files, 'ontology/actions/tick.yaml')).toMatchObject({ effect: 'reversible', undo: 'open-a-finished-task-again' })
    expect(valueOf(files, 'ontology/actions/open-a-finished-task-again.yaml')).toMatchObject({ effect: 'reversible', undo: 'tick' })
  })
  test('uses what the project has already, and leaves the decision open when the person does not want the other one', () => {
    const { commands } = takeAction(tasks, todoist, taken('make-task'), DAY)!
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ value: { undo: 'remove-task' } })
    const alone = takeAction(refund, todoist, taken('make-task', { connection: 'todoist', isNew: 'itself', withBack: false }), DAY)!.commands
    expect(alone).toHaveLength(2)
    expect(alone[1]).not.toHaveProperty('value.effect')
  })
  test('a connection that somebody else made meanwhile is not made a second time', () => {
    expect(takeAction(tasks, todoist, taken('read-task', { isNew: 'itself' }), DAY)!.commands).toHaveLength(1)
  })
  test('the names of the two never meet', () => {
    const { commands } = takeAction(refund, todoist, taken('make-task', { connection: 'todoist', isNew: 'itself', name: 'delete-a-task' }), DAY)!
    expect(commands.map((command) => 'id' in command && command.id)).toEqual(['todoist', 'delete-a-task-2', 'delete-a-task'])
  })
})

test('a read is ready to be used at once', () => {
  const files = after(tasks, takeAction(tasks, todoist, taken('find-tasks', { limit: 20 }), DAY)!.commands)
  expect(errors(files)).toEqual([])
  expect(valueOf(files, 'ontology/reads/taken.yaml')).toMatchObject({ call: { limit: 20 }, output: { maxItems: 20, items: { required: ['task', 'title'] } } })
})

test('a start goes to the end of the starts of the workflow, with a name of its own', () => {
  const start = { app: 'todoist', kind: 'start', id: 'task-finished', connection: 'to-do', isNew: false } as const
  const once = after(tasks, takeStart(tasks, todoist, start, 'follow-up')!.commands)
  const twice = after(once, takeStart(once, todoist, start, 'follow-up')!.commands)
  const triggers = valueOf(twice, 'workflows/follow-up.yaml').triggers as { id: string }[]
  expect(triggers.slice(0, -2)).toEqual(valueOf(tasks, 'workflows/follow-up.yaml').triggers as { id: string }[])
  expect(triggers.slice(-2)).toEqual([{ id: 'task-finished', kind: 'app', connection: 'to-do', start: 'task-finished', version: '1' }, { id: 'task-finished-2', kind: 'app', connection: 'to-do', start: 'task-finished', version: '1' }] as never)
})

test('what the system does not have gives nothing', () => {
  expect(takeAction(tasks, todoist, taken('launch-rocket'), DAY)).toBeNull()
  expect(takeStart(tasks, todoist, { app: 'todoist', kind: 'start', id: 'constructor', connection: 'to-do', isNew: false }, 'follow-up')).toBeNull()
})

test('an empty project gets a head first, and one that has a head keeps it', () => {
  expect(headFor(new Map(), 'Late orders', DAY)).toEqual([{ do: 'setField', file: 'agent-package.yaml', path: [], value: { format: 'nexgile.agents/v1', name: 'late-orders', version: '0.1.0', title: 'Late orders' } }])
  expect(headFor(tasks, 'Late orders', DAY)).toEqual([])
})

test('the connections to a system are found in a file that somebody still writes', () => {
  expect(connectionsOf(tasks, 'todoist')).toEqual([{ name: 'to-do', title: expect.any(String), access: 'itself' }])
  const written = (text: string): PackageFiles => new Map([['connections.yaml', new TextEncoder().encode(text)]])
  for (const text of ['', 'connections:', 'connections: 3', 'connections: { a: }', 'connections: { a: { kind: app } }', 'connections: [a]', ': :']) expect(connectionsOf(written(text), 'todoist')).toEqual([])
  expect(connectionsOf(written('connections: { a: { kind: app, app: todoist, title: 3 }, b: { kind: app, app: todoist, title: Mine, access: person } }'), 'todoist')).toEqual([
    { name: 'a', title: 'a', access: 'itself' }, { name: 'b', title: 'Mine', access: 'person' },
  ])
})

describe('what follows from a choice in a form', () => {
  const systems = { apps, all: [] }
  const [ADD, OPEN, FLOW] = [{ part: 'actions', file: 'ontology/actions/add-task.yaml' }, { part: 'reads', file: 'ontology/reads/open-tasks.yaml' }, { part: 'workflows', file: 'workflows/follow-up.yaml' }] as const
  test('the newest version of the action', () => {
    expect(followsOf(tasks, systems, ADD, ['call', 'action'], 'finish-task')).toEqual([{ path: ['call', 'version'], value: '1' }])
    for (const value of ['nothing', '', undefined, 3, 'constructor']) expect(followsOf(tasks, systems, ADD, ['call', 'action'], value)).toEqual([])
  })
  test('the way to call, and how the key is sent, from a ready connection', () => {
    const files = after(tasks, [{ do: 'addThing', part: 'actions', id: 'new-one', value: { title: 'New' } }, { do: 'addThing', part: 'connections', id: 'own', value: { kind: 'http', access: 'itself' } }])
    const one = { part: 'actions', file: 'ontology/actions/new-one.yaml' } as const
    expect(followsOf(files, systems, one, ['connection'], 'to-do')).toEqual([{ path: ['call'], value: { action: '' } }, { path: ['key_sent_as'], value: 'connection' }])
    expect(followsOf(files, systems, one, ['connection'], 'own')).toEqual([])
    // what the person has said stays
    expect(followsOf(files, systems, ADD, ['connection'], 'to-do')).toEqual([])
    expect(followsOf(files, systems, OPEN, ['connection'], 'to-do')).toEqual([])
  })
  test('the newest version of a start', () => {
    const { commands } = takeStart(tasks, todoist, { app: 'todoist', kind: 'start', id: 'task-finished', connection: 'to-do', isNew: false }, 'follow-up')!
    const files = after(tasks, commands)
    const at = (valueOf(files, FLOW.file).triggers as unknown[]).length - 1
    expect(followsOf(files, systems, FLOW, ['triggers', at, 'start'], 'task-finished')).toEqual([{ path: ['triggers', at, 'version'], value: '1' }])
    expect(followsOf(files, systems, FLOW, ['triggers', 0, 'start'], 'task-finished')).toEqual([])
  })
  test('what a question about tables gets and gives, which is the same in every package', () => {
    const read = { part: 'reads', file: 'ontology/reads/ask-sales.yaml' } as const
    const follows = followsOf(refund, undefined, read, ['call'], { question: ['order'], limit: 100 })
    expect(follows).toEqual([{ path: ['input'], value: QUESTION_INPUT }, { path: ['output'], value: QUESTION_OUTPUT }])
    for (const [one, path, value] of [[read, ['call'], { query: 'select 1' }], [read, ['call', 'question', 0], 'order'], [{ ...read, part: 'actions' }, ['call'], { question: ['order'] }]] as const) expect(followsOf(refund, undefined, one, [...path], value as never)).toEqual([])
  })
  test('nothing where the ready connections are switched off', () => expect(followsOf(tasks, undefined, ADD, ['call', 'action'], 'finish-task')).toEqual([]))
})

test.each(SUMMARIES.map((one) => [one.id, one] as const))('every action and start of %s can be taken in, and only decisions are missing', async (app, { actions, starts, signIn }) => {
  const known = await factsFor([app])
  // a system without a sign-in is asked by the area itself
  const isNew = signIn.includes('person') && !signIn.includes('area') ? 'person' : 'itself'
  for (const { id, changes } of actions) {
    const files = after(refund, takeAction(refund, known[app]!, { ...taken(id), app, connection: 'fresh', isNew, gives: undefined as never, takes: undefined as never, ...(known[app]!.actions[id]![0]!.isList && { limit: 100 }) }, DAY)!.commands)
    const left = checkPackage(files, { apps: known }).findings.filter(({ severity, path }) => severity === 'error' && !['approval', 'check', 'key', 'limit', 'object', 'effect', 'undo'].includes(String(path[0])))
    expect([app, id, left.map(({ message }) => message)]).toEqual([app, id, []])
    if (!changes) expect(checkPackage(files, { apps: known }).errors).toBe(0)
  }
  for (const { id } of starts) expect(takeStart(refund, known[app]!, { app, kind: 'start', id, connection: 'fresh', isNew: 'itself' }, 'refund')!.commands).toHaveLength(2)
})
