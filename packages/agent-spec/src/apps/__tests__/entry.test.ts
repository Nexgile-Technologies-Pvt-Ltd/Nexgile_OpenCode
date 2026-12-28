/** What of the catalogue becomes a read, an action or a start of a package, and that only the decisions are missing then. */
import { describe, expect, test } from 'bun:test'
import { EXAMPLE_APPS } from '../../check/examples/index.ts'
import { good } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import { edit, type Command } from '../../edit/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { entryFromApp, givenFields, startFromApp, takesBack, type NewFromApp } from '../index.ts'

const TODOIST = EXAMPLE_APPS.todoist!
const WISH: NewFromApp = { connection: 'to-do', title: 'Of the catalogue', owner: 'role:purchasing-lead', day: '2027-01-01' }
const from = (action: string, more: Partial<NewFromApp> = {}) => entryFromApp(TODOIST, 'todoist', action, { ...WISH, ...more })!
const tasks = good('tasks')
function after(...commands: Command[]): PackageFiles {
  return commands.reduce((files, command) => {
    const done = edit(files, command)
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }, tasks)
}
/** What the check misses in it: `file path`, each once. */
const missing = (files: PackageFiles) => [...new Set(checkPackage(files, { apps: EXAMPLE_APPS }).findings.filter(({ severity }) => severity === 'error').map(({ file, path }) => `${file} ${path.join('.')}`))].sort()

describe('a read', () => {
  test('is complete, and the check takes it', () => {
    const { part, value } = from('find-tasks', { limit: 20, takes: [], gives: ['task', 'title', 'due'] })
    expect(part).toBe('reads')
    expect(value).toEqual({
      title: 'Of the catalogue', connection: 'to-do', call: { action: 'find-tasks', version: '1', limit: 20 },
      input: { type: 'object', properties: { filter: { type: 'string', title: 'Filter', maxLength: 1024 } }, required: ['filter'] },
      output: { type: 'array', maxItems: 20, items: { type: 'object', properties: { task: { type: 'string', title: 'Number of the task' }, title: { type: 'string', title: 'Title' }, due: { type: 'string', title: 'Due', nullable: true } }, required: ['task', 'title'] } },
      state: 'draft', source: { kind: 'service', ref: 'todoist', place: 'find-tasks' }, owner: 'role:purchasing-lead', valid: { from: '2027-01-01', until: null },
    })
    expect(missing(after({ do: 'addThing', part, id: 'found', value }))).toEqual([])
  })
  test('has everything when nobody chose, and every read of the system passes the check', () => {
    for (const id of ['find-tasks', 'read-task']) {
      const { part, value } = from(id, { limit: 100 })
      expect(missing(after({ do: 'addThing', part, id: 'found', value }))).toEqual([])
    }
    expect(givenFields(TODOIST.actions['find-tasks']![0]!)).toContain('labels')
    expect(givenFields(TODOIST.actions['read-task']![0]!)).toContain('labels')
  })
})

describe('an action', () => {
  const DECISIONS = ['approval', 'check', 'key', 'limit', 'object'].map((field) => `ontology/actions/made.yaml ${field}`)
  test('has all that the catalogue knows, and only the decisions are missing', () => {
    const { part, value } = from('make-task', { takes: ['due'], undo: 'remove-task' })
    expect(part).toBe('actions')
    expect(value).toMatchObject({ call: { action: 'make-task', version: '1' }, key_sent_as: 'connection', effect: 'reversible', undo: 'remove-task', state: 'draft' })
    expect(Object.keys((value as { input: { properties: object } }).input.properties)).toEqual(['title', 'due'])
    expect(missing(after({ do: 'addThing', part, id: 'made', value }))).toEqual(DECISIONS)
  })
  test('that nothing takes back is final, and one that something could take back says nothing until somebody decides', () => {
    expect(from('delete-task').value).toMatchObject({ effect: 'final', undo: null })
    const open = from('finish-task').value
    expect(open).not.toHaveProperty('effect')
    expect(missing(after({ do: 'addThing', part: 'actions', id: 'made', value: open }))).toEqual([...DECISIONS, 'ontology/actions/made.yaml effect', 'ontology/actions/made.yaml undo'].sort())
  })
  test('that gives nothing back has no output', () => {
    expect(from('finish-task').value).not.toHaveProperty('output')
    expect(from('make-task', { gives: [] }).value).not.toHaveProperty('output')
    expect(from('make-task', { gives: ['link'] }).value).toMatchObject({ output: { properties: { link: { format: 'uri' } }, required: [] } })
  })
  test('is found when it takes another one back', () => {
    const actions = { a: { connection: 'to-do', call: { action: 'delete-task' } }, b: undefined, c: { connection: 'other', call: { action: 'reopen-task' } }, d: { connection: 'to-do' } }
    expect(takesBack(actions, 'to-do', 'delete-task')).toBe('a')
    expect(takesBack(actions, 'to-do', 'reopen-task')).toBeUndefined()
  })
})

test('a start names what happens, in its newest version, and the check takes it', () => {
  const value = startFromApp(TODOIST, 'task-finished', { id: 'finished', connection: 'to-do' })!
  expect(value).toEqual({ id: 'finished', kind: 'app', connection: 'to-do', start: 'task-finished', version: '1' })
  // the workflow needs a number of an order, and no task has one: this is the only thing left to say
  expect(missing(after({ do: 'setField', file: 'workflows/follow-up.yaml', path: ['triggers', 2], value }))).toEqual(['workflows/follow-up.yaml triggers.2'])
})

test('what the system does not have gives nothing, also with a name that every object has', () => {
  expect(entryFromApp(TODOIST, 'todoist', 'launch', WISH)).toBeNull()
  expect(entryFromApp(TODOIST, 'todoist', 'constructor', WISH)).toBeNull()
  expect(startFromApp(TODOIST, 'constructor', { id: 'x', connection: 'to-do' })).toBeNull()
})

test('the catalogue stays as it is when somebody changes what came out of it', () => {
  const before = structuredClone(TODOIST)
  const { input } = from('make-task').value as unknown as { input: { properties: Record<string, unknown> } }
  input.properties.title = 'changed'
  expect(TODOIST).toEqual(before)
})
