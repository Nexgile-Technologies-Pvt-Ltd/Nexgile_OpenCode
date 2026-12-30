/** What the editor offers in the lines about a ready connection, when the page knows the systems. */
import { describe, expect, test } from 'bun:test'
import type { KnownSystems } from '../../apps/index.ts'
import { EXAMPLE_APPS } from '../../check/examples/index.ts'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import { aboutAt, hintsAt } from '../index.ts'

const SYSTEMS: KnownSystems = { apps: EXAMPLE_APPS, all: [{ name: 'todoist', title: 'Todoist' }] }
const tasks = good('tasks')

/** A file with `from` replaced by `to`, which holds the cursor as "§". */
function ask(path: string, from: string | RegExp, to: string, systems: KnownSystems | null = SYSTEMS) {
  const written = text(tasks.get(path)).replace(from, () => to)
  const offset = written.indexOf('§')
  if (offset < 0) throw new Error(`"${from}" is not in ${path}.`)
  const now = written.replace('§', '')
  const found = hintsAt(tasks, path, now, offset, { systems: systems ?? undefined })
  const take = (label: string) => {
    const hint = found!.hints.find((one) => one.label === label)!
    return now.slice(0, found!.from) + (hint.insert ?? label) + now.slice(found!.to)
  }
  return { hints: found?.hints ?? [], labels: found?.hints.map(({ label }) => label) ?? [], checks: (label: string) => checkPackage(new Map(tasks).set(path, bytes(take(label))), { apps: EXAMPLE_APPS }).findings.map(({ message }) => message) }
}
const ADD = 'ontology/actions/add-task.yaml'

describe('the editor', () => {
  test('offers the systems', () => {
    const asked = ask('connections.yaml', 'app: todoist', 'app: §')
    expect(asked.hints).toMatchObject([{ label: 'todoist', title: 'Todoist' }])
    expect(asked.checks('todoist')).toEqual([])
  })
  test('offers what the system can do, with what people call it, and its version in quotes', () => {
    const action = ask(ADD, 'action: make-task', 'action: §')
    expect(action.hints.find(({ label }) => label === 'make-task')).toMatchObject({ kind: 'name', title: 'Make a task' })
    expect(action.labels).not.toContain('find-tasks')
    expect(action.checks('make-task')).toEqual([])
    const version = ask(ADD, 'version: "1"', 'version: §')
    expect(version.labels).toEqual(['1'])
    expect(version.checks('1')).toEqual([])
  })
  test('offers the fields that the action takes, and the words that one of them can be', () => {
    const fields = ask(ADD, 'values: { priority: high }', 'values: { § }')
    expect(fields.labels).toEqual(expect.arrayContaining(['text', 'priority', 'labels', 'project']))
    expect(fields.labels).not.toContain('title')
  })
  test('says what a name stands for', () => {
    const written = text(tasks.get(ADD))
    expect(aboutAt(tasks, ADD, written, written.indexOf('make-task') + 2, SYSTEMS)).toMatchObject({ title: 'Make a task' })
    expect(aboutAt(tasks, ADD, written, written.indexOf('make-task') + 2)).toBeNull()
  })
  test('offers nothing of a system to who may not use them', () => {
    for (const systems of [null, { apps: {} }]) {
      expect(ask(ADD, 'action: make-task', 'action: §', systems).labels).toEqual([])
      expect(ask('connections.yaml', 'app: todoist', 'app: §', systems).labels).toEqual([])
    }
  })
})
