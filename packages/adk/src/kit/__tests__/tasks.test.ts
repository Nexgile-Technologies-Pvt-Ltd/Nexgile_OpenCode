/** A ready connection in TypeScript (./packages/tasks.ts) says the same as in YAML (packages/agent-spec/fixtures/v1/tasks). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { action, agentPackage, build, object, read, role, text, type Contents } from '@nexgile/adk'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import tasks from './packages/tasks.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/tasks')
const LIVE = { state: 'approved', source: { kind: 'person', ref: 'Mia' }, owner: role('head'), valid: { from: '2027-01-01', until: null } } as const

test('the connection, its reads and its actions are the same in TypeScript and in YAML', () => {
  const built = build(tasks)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files, { apps: ALL_FACTS }).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model).toEqual(theirs.package.model)
})

describe('what is wrong is said by the kit or by the check', () => {
  const packed = (contents: Contents, app: string | undefined = 'todoist') =>
    build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { list: { kind: 'app', access: 'itself', ...(app !== undefined && { app }) } }, contents }))
  const messages = (contents: Contents, app?: string) => {
    const built = packed(contents, app)
    return built.ok ? checkPackage(built.files, { apps: ALL_FACTS }).findings.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`) : built.problems.map(({ message }) => message)
  }
  const one = (call: object) => read('one', { connection: 'list', call: call as { action: string; version: string }, input: { task: text({ minLength: 1, maxLength: 40 }) }, output: { title: 'text' }, ...LIVE })

  test('a good one says nothing', () => expect(messages([one({ action: 'read-task', version: '1' })])).toEqual([]))
  test('a field that the call does not have', () => {
    expect(messages([one({ action: 'read-task', version: '1', value: {} })])).toEqual(['The read "one": A call with "action" has no field "value". Did you mean "values"? Its fields are: action, version, values, limit.'])
  })
  test('a system without its name, and one that nobody knows', () => {
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { list: { kind: 'app', access: 'itself' } }, contents: [one({ action: 'read-task', version: '1' })] }))
    expect(built.ok ? [] : built.problems).toMatchObject([{ file: 'connections.yaml', path: ['connections', 'list', 'app'], message: 'Say which system of the catalogue it is: "app: todoist".' }])
    expect(messages([one({ action: 'read-task', version: '1' })], 'todoits')).toEqual(['connections.yaml connections.list.app: The catalogue here has no system "todoits". Did you mean "todoist"?'])
  })
  test('an action that nobody knows, and one that changes something in a read', () => {
    expect(messages([one({ action: 'read-tasks', version: '1' })])).toEqual(['ontology/reads/one.yaml call.action: Todoist has no action "read-tasks" in the catalogue here. Did you mean "read-task"?'])
    expect(messages([one({ action: 'finish-task', version: '1' })])).toEqual(['ontology/reads/one.yaml call.action: "finish-task" of Todoist changes something, and this is a read.'])
  })
  test('the types ask for the way of the key that a ready connection has', () => {
    const task = object('task', { key: ['task'], fields: { task: 'text' }, ...LIVE })
    const look = one({ action: 'read-task', version: '1' })
    const finish = (keySentAs: 'connection' | 'none') =>
      action('finish', {
        object: task, connection: 'list', call: { action: 'delete-task', version: '1' }, input: { task: text({ minLength: 1, maxLength: 40 }) }, effect: 'final', key: ({ input }) => [input.task], keySentAs,
        check: { read: look, expect: ({ output }) => output.title.is('Done') }, limit: { countOf: 'actions', max: 1, per: 'day', for: 'area' }, approval: { when: 'never', reason: 'A test.' }, ...LIVE,
      })
    const said = (keySentAs: 'connection' | 'none') => messages([finish(keySentAs)]).filter((line) => line.includes('key_sent_as'))
    expect(said('connection')).toEqual([])
    expect(said('none')).toEqual(['ontology/actions/finish.yaml key_sent_as: A ready connection knows by itself how its system gets the key. Write "key_sent_as: connection".'])
  })
})
