/** What an area allows of a ready system, as its page writes it into the settings. The whole form is held beside the real schema in `scripts/__tests__/connection-forms-page.test.ts`. */
import { expect, test } from 'bun:test'
import { loadApp } from '@nexgile/agent-connectors/catalogue'
import type { Draft } from '../../http-services/form.ts'
import { boundsOf, listOf, rulesIn, withList, withRules, wordsOfApp } from '../app-form.ts'

const todoist = (await loadApp('todoist'))!
const draft = (more: Draft['more'] = {}): Draft => ({ way: 'key', values: {}, pairs: {}, test: false, more: { app: 'todoist', ...more } })
const set = (...names: string[]) => new Set(names)

test('without lists everything of the catalogue is allowed, and beside a list of actions nothing may start work', () => {
  expect(rulesIn(draft())).toEqual({ actions: null, starts: null })
  expect(rulesIn(draft({ actions: ['find-tasks'] }))).toEqual({ actions: set('find-tasks'), starts: set() })
  expect(rulesIn(draft({ starts: ['task-finished'] }))).toEqual({ actions: null, starts: set('task-finished') })
})

test('the lists stand in the settings in the order of the alphabet, and "everything" has none', () => {
  const some = withRules(draft(), { actions: set('find-tasks', 'add-task'), starts: set() })
  expect(some.more).toEqual({ app: 'todoist', actions: ['add-task', 'find-tasks'], starts: [] })
  expect(withRules(some, { actions: null, starts: null }).more).toEqual({ app: 'todoist' })
})

test('a field that can be held to a list stands there while its action is allowed, and loses the list with it', () => {
  const [adds] = boundsOf(todoist, { actions: null, starts: set() }).filter(({ field }) => field === 'project')
  expect(adds).toMatchObject({ field: 'project', isNeeded: false, isMailDomain: false })
  const held = withList(draft(), adds!, ['7', '9'])
  expect([listOf(held, adds!), held.more]).toEqual([['7', '9'], { app: 'todoist', only: { [adds!.id]: { project: ['7', '9'] } } }])
  expect(boundsOf(todoist, { actions: set('find-tasks'), starts: set() }).map(({ id }) => id)).not.toContain(adds!.id)
  expect(withRules(held, { actions: set('find-tasks'), starts: set() }).more).toEqual({ app: 'todoist', actions: ['find-tasks'], starts: [] })
  // an empty list is none: it would allow nothing
  expect(withList(held, adds!, []).more).toEqual({ app: 'todoist' })
  // and the one of another field stays
  const both = withList(held, { id: 'task-finished', field: 'project' }, ['7'])
  expect(withList(both, adds!, []).more?.only).toEqual({ 'task-finished': { project: ['7'] } })
})

test('the words of the system come in the language of the person', () => {
  for (const language of ['en', 'de'] as const) expect(wordsOfApp(todoist, language).part({ name: 'token', isLong: false }).said?.label).toBe(todoist.sign_in.key!.title[language])
  expect(wordsOfApp(todoist, 'en').part({ name: 'secret', isLong: false }).label).toBe('connect.part.secret')
  expect([wordsOfApp(todoist, 'en').way('constructor').label, wordsOfApp(todoist, 'en').field('fields.later').label]).toEqual([null, null])
})
