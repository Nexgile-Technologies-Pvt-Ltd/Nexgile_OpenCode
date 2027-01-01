/** The short lists of the catalogue say the same as the long one. */
import { expect, test } from 'bun:test'
import { SUMMARIES } from '../catalogue/index.ts'
import { canDo, SYSTEMS } from '../systems/index.ts'

test('the systems by name are those of the long list, in its order', () => {
  expect(SYSTEMS.map(({ id, name }) => [id, name])).toEqual(SUMMARIES.map(({ id, name }) => [id, name]))
  expect(SYSTEMS.length).toBeGreaterThan(40)
})

test('each action and each start of the catalogue can be done, by its own kind alone', () => {
  for (const { id: app, actions, starts } of SUMMARIES) {
    expect(actions.filter(({ id }) => !canDo(app, 'action', id)), app).toEqual([])
    expect(starts.filter(({ id }) => !canDo(app, 'start', id)), app).toEqual([])
    expect(actions.filter(({ id }) => canDo(app, 'start', id) && !starts.some((one) => one.id === id)), app).toEqual([])
  }
})

test('what the catalogue does not have cannot be done', () => {
  for (const app of ['', 'post-office', 'constructor', '__proto__', 'toString']) expect(canDo(app, 'action', 'send'), app).toBe(false)
  for (const id of ['', 'nothing', 'length', 'constructor', 'make-task ']) expect(canDo('todoist', 'action', id), id).toBe(false)
})
