/** What an action has worked on, and what an entry is about: the same words for the same thing, or the Runtime would not see that a workflow answers itself. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '../all/index.ts'
import { thingsDone, thingsOfEntry } from '../calls/index.ts'
import type { JsonObject } from '../json.ts'
import { AppDescriptionSchema } from '../schema/index.ts'

const done = (app: string, action: string, input: JsonObject, output?: JsonObject) => thingsDone(APPS[app]!, action, input, output)
const entry = (app: string, start: string, output: JsonObject) => thingsOfEntry(APPS[app]!, start, output)
const shared = (a: ReadonlyArray<{ name: string }>, b: ReadonlyArray<{ name: string }>) => a.filter(({ name }) => b.some((one) => one.name === name))

/** Starts about things that no action of the system names, so no work of a run can begin them in a way that is seen. */
const WITHOUT: Readonly<Record<string, string>> = {
  'hubspot/form-sent-in': 'only people send in a form',
  ...Object.fromEntries(['dynamics', 'hubspot', 'salesforce'].map((app) => [`${app}/records-merged`, 'only people make one record out of two'])),
  'sap-s4hana/purchase-order-changed': 'no action changes a purchase order',
}

test('each start of the catalogue says what it is about, or stands here with the reason', () => {
  const missing = Object.entries(APPS).flatMap(([id, { starts = {} }]) => Object.entries(starts).filter(([, { circle }]) => !circle).map(([start]) => `${id}/${start}`))
  expect(missing.sort()).toEqual(Object.keys(WITHOUT).sort())
})

describe('the same thing has one name', () => {
  test('of an answer to a mail and of the next mail in this conversation, in both office systems', () => {
    for (const app of ['google-workspace', 'microsoft-365']) {
      const ours = done(app, 'answer-mail', { mail: 'm-1', text: 'Hello' }, { mail: 'm-2', conversation: 'c-1' })
      expect(shared(ours, entry(app, 'mail-came', { mail: 'm-3', conversation: 'c-1' }))).toHaveLength(1)
      expect(shared(ours, entry(app, 'mail-came', { mail: 'm-3', conversation: 'c-2' }))).toEqual([])
      // whoever only puts a label on it or reads it has answered nothing
      expect(done(app, 'read-mail', { mail: 'm-1' }, { mail: 'm-1', conversation: 'c-1' })).toEqual([])
    }
    expect(done('google-workspace', 'add-labels', { mail: 'm-1', conversation: 'c-1', labels: ['Done'] }, {})).toEqual([])
  })

  test('of a task that an action has made, and of one that it has changed', () => {
    const [made] = done('todoist', 'make-task', { title: 'Call' }, { task: '7', title: 'Call' })
    const [changed] = done('todoist', 'finish-task', { task: '7' })
    expect([made, changed]).toEqual([{ name: made!.name, isMade: true }, { name: made!.name, isMade: false }])
    expect(entry('todoist', 'task-finished', { task: '7', title: 'Call' })).toEqual([{ name: made!.name, isItself: true }])
  })

  test('and only a thing that is the entry itself can have made it: no answer in a conversation, and no comment of an issue', () => {
    const itself = (app: string, start: string, output: JsonObject) => entry(app, start, output).map(({ isItself }) => isItself)
    expect(itself('jira', 'issue-made', { issue: 'PAY-1' })).toEqual([true])
    expect(itself('todoist', 'task-finished', { task: '7', finishedAt: '2027-01-01T10:00:00Z' })).toEqual([true])
    expect(itself('github', 'release-published', { repo: 'a/b', release: '1' })).toEqual([true])
    expect(itself('jira', 'comment-written', { comment: '1', issue: 'PAY-1' })).toEqual([false])
    expect(itself('google-workspace', 'mail-came', { mail: 'm-1', conversation: 'c-1' })).toEqual([false])
    expect(itself('instagram', 'message-came', { message: 'm-1', person: 'p-1' })).toEqual([false])
    expect(itself('instagram', 'comment-came', { comment: '2', answerTo: '1' })).toEqual([true, false])
    expect(itself('microsoft-365', 'row-added', { file: 'f', table: 't', entry: 'e' })).toEqual([false])
  })

  test('whether a number is written as one or as a text', () => {
    expect(shared(done('todoist', 'finish-task', { task: 7 }), entry('todoist', 'task-finished', { task: '7' }))).toHaveLength(1)
  })

  test('and the same number in another system is another thing', () => {
    expect(shared(done('todoist', 'finish-task', { task: '7' }), entry('asana', 'task-made', { task: '7' }))).toEqual([])
  })
})

test('an answer without the field, and no answer at all, name what the input names and nothing else', () => {
  expect(done('todoist', 'make-task', { title: 'Call' })).toEqual([])
  expect(done('todoist', 'make-task', { title: 'Call' }, { task: null })).toEqual([])
  expect(done('todoist', 'finish-task', { task: '7' }, undefined)).toHaveLength(1)
  expect(done('todoist', 'finish-task', { task: '' })).toEqual([])
  expect(done('todoist', 'finish-task', { task: ['7'] })).toEqual([])
  expect(entry('todoist', 'task-finished', { title: 'x' })).toEqual([])
  expect(entry('todoist', 'no-such-start', { task: '7' })).toEqual([])
  expect(entry('todoist', 'constructor', { task: '7' })).toEqual([])
})

describe('a description is refused', () => {
  const todoist = APPS.todoist!
  const withCircle = (circle: unknown) => {
    const { 'task-finished': start, ...others } = todoist.starts!
    const result = AppDescriptionSchema.safeParse({ ...todoist, starts: { ...others, 'task-finished': { ...start, circle } } })
    return result.success ? [] : result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  }
  test('whose start is about a field that it does not have, or that no action names', () => {
    expect(withCircle({ of: [{ task: 'task' }] })).toEqual([])
    expect(withCircle({ of: [{ task: 'nothing' }] }).join()).toContain('starts.task-finished.circle')
    expect(withCircle({ of: [{ nobody: 'task' }] }).join()).toContain('starts.task-finished.circle')
    expect(withCircle({ of: [{ task: 'task' }], by: ['no-such-action'] }).join()).toContain('starts.task-finished.circle')
    expect(withCircle({ of: [{ task: 'task' }], by: ['find-tasks'] }).join()).toContain('starts.task-finished.circle')
    expect(withCircle({ of: [] })).not.toEqual([])
  })
})
