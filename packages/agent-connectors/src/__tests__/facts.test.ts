/** What the check of a package gets to know about a system, and that a page loads only the systems that it asks for. */
import { describe, expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { checkPackage } from '@nexgile/agent-spec/check'
import { EXAMPLE_APPS } from '@nexgile/agent-spec/check/examples'
import { ALL_FACTS, APPS } from '../all/index.ts'
import { APP_IDS, factsFor, factsOf, loadApp } from '../index.ts'

const FIXTURE = resolve(import.meta.dir, '../../../agent-spec/fixtures/v1/tasks')
const files = new Map([...new Bun.Glob('**/*').scanSync(FIXTURE)].sort().map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FIXTURE, path)))]))

test('the small catalogue in the examples of the checks says what the real one says', () => {
  for (const [id, { name, access, actions, starts }] of Object.entries(EXAMPLE_APPS)) {
    const real = ALL_FACTS[id]!
    expect({ name, access }).toEqual({ name: real.name, access: real.access })
    for (const [action, versions] of Object.entries(actions)) expect({ action, versions }).toEqual({ action, versions: [...real.actions[action]!] })
    for (const [start, versions] of Object.entries(starts)) expect({ start, versions }).toEqual({ start, versions: [...real.starts[start]!] })
  }
})

test('the package of the examples has nothing wrong with the real catalogue, and is refused without one', () => {
  expect(checkPackage(files, { apps: ALL_FACTS }).findings).toEqual([])
  expect(checkPackage(files).ok).toBe(false)
})

test('where nobody can list the kinds of records, the fields of an action are chosen by the name that a person writes', () => {
  const own = ALL_FACTS['microsoft-365']!.actions['make-list-item']!.at(-1)!.own
  expect(own).toEqual({ of: { field: 'list' }, input: 'more', output: 'more', isNew: true, byName: true })
  expect(ALL_FACTS['salesforce']!.actions['read-record']!.at(-1)!.own).not.toHaveProperty('byName')
})

test('a bot writes to no place that an administrator has not listed: without a list, no message goes', () => {
  const open = ['slack', 'discord', 'telegram'].flatMap((app) =>
    Object.entries(APPS[app]!.actions).flatMap(([id, { changes, bounds = {} }]) => (changes && !Object.values(bounds).some(({ of, needed }) => of === 'values' && needed === true) ? [`${app}/${id}`] : [])),
  )
  expect(open).toEqual([])
})

describe('what is loaded', () => {
  test('all of them for a program', () => {
    expect(Object.keys(APPS).sort()).toEqual([...APP_IDS].sort())
    expect(Object.keys(ALL_FACTS).sort()).toEqual([...APP_IDS].sort())
  })
  test('only those that are named for a page, and none for a name that nobody knows', async () => {
    expect(await factsFor([])).toEqual({})
    expect(await factsFor(['todoist', 'todoist', 'nobody', 'constructor', '__proto__'])).toEqual({ todoist: factsOf((await loadApp('todoist'))!) })
  })
})
