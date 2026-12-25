/** Every small change of two packages that use every field: nothing is overlooked, and every key of the list can really come. */
import { expect, test } from 'bun:test'
import type { AgentPackage, PackageTest, Rule, Step, Workflow } from '../../schema/index.ts'
import { CHANGE_KEYS, describeChanges, type Version } from '../index.ts'
import { everyChange, models, versionOf } from './every-change.ts'

const whole = models[1]!.model

/** What the examples cannot become by one small change. */
function* larger(): Generator<{ what: string; before: Version; after: Version }> {
  const step = (one: object): Version => versionOf({ workflows: { w: { id: 'w', title: 'W', steps: [{ id: 's', title: 'S', ...one }], triggers: [] } as unknown as Workflow } })
  const pair = (what: string, before: Version, after: Version) => ({ what, before, after })
  const branches = (...list: [string, string][]) => step({ kind: 'choose', branches: list.map(([id, title]) => ({ id, title, when: 'true', steps: [{ id: `end-${title}`, title, kind: 'end', result: 'x' }] })) })
  yield pair('a new branch', branches(['a', 'one']), branches(['a', 'one'], ['b', 'two']))
  yield pair('branches in another order', branches(['a', 'one'], ['b', 'two']), branches(['b', 'two'], ['a', 'one']))
  const wait = (one: object) => step({ kind: 'wait', ...one })
  yield pair('it waits for an event', wait({ for: '2d' }), wait({ event: 'paid', key: '${input.a}', deadline: '9d' }))
  yield pair('it waits for a day', wait({ for: '2d' }), wait({ until: '${input.a}' }))
  yield pair('another kind of step', wait({ for: '2d' }), step({ kind: 'end', result: 'x' }))
  yield pair('another kind of field', step({ kind: 'ask', deadline: '1d', form: [{ id: 'a', label: 'A', kind: 'text' }] }), step({ kind: 'ask', deadline: '1d', form: [{ id: 'a', label: 'A', kind: 'date' }] }))
  const action = (call: object) => versionOf({ actions: { a: { ...whole.actions['open-order'], call } } as unknown as AgentPackage['actions'] })
  yield pair('another way to call', action({ method: 'POST', path: '/a' }), action({ function: 'a', version: '1' }))
  yield pair('it changes a record', action({ table: 't', change: 'create', values: {} }), action({ table: 't', change: 'update', record: '${input.id}', values: {} }))
  const rule = (way: Partial<Rule>) => versionOf({ rules: { r: { ...whole.rules['may-close'], table: undefined, ...way } as Rule } })
  yield pair('a rule for one more field', rule({ expressions: { a: 'true' } }), rule({ expressions: { a: 'true', b: 'true' } }))
  yield pair('a person decides no more', rule({ decided_by: 'role:a' }), rule({ expressions: { a: 'true' } }))
  const tested = (one: Partial<PackageTest>) => versionOf({ tests: { t: { ...whole.tests['one-agent'], workflow: undefined, agent: undefined, ...one } as PackageTest } })
  yield pair('a test of an agent', tested({ workflow: 'w' }), tested({ agent: 'a' }))
  const field = (more: object) => versionOf({ agents: { a: { ...whole.agents.helper, output: { type: 'object', properties: { x: { type: 'string', format: 'decimal', ...more } } } } } as unknown as AgentPackage['agents'] })
  yield pair('another field names the currency', field({ currency_field: 'a' }), field({ currency_field: 'b' }))
  const manifest = (name: string) => versionOf({ manifest: { ...whole.manifest, name } })
  yield pair('another name of the package', manifest('a'), manifest('b'))
  yield pair('another reserve', versionOf({ models: { models: { a: { reserve: 'b' } } } }), versionOf({ models: { models: { a: { reserve: 'c' } } } }))
  const zone = (time_zone: string) => versionOf({ workflows: { w: { id: 'w', title: 'W', triggers: [{ id: 't', kind: 'schedule', cron: '0 6 * * *', time_zone }], steps: [] as Step[] } as unknown as Workflow } })
  yield pair('another time zone', zone('UTC'), zone('Europe/Berlin'))
  const policy = (id: string, text: string) => versionOf({ policies: { [id]: text } })
  yield pair('another statement', policy('p', 'permit (principal, action, resource);'), policy('p', 'forbid (principal, action, resource);'))
  yield pair('one more statement', policy('p', 'permit (principal, action, resource);'), policy('p', 'permit (principal, action, resource); forbid (principal, action, resource) when { true };'))
  yield pair('a policy that is none', policy('p', 'permit (principal, action, resource);'), policy('p', 'permit everybody'))
  yield pair('another name of a policy', policy('p', 'permit (principal, action, resource);'), policy('q', 'permit (principal, action, resource);'))
  yield pair('no policy', policy('p', 'permit (principal, action, resource);'), versionOf({}))
}

test('every field has its key: nothing changes without a word, and every key comes', () => {
  const met = new Set<string>()
  const silent = new Set<string>()
  let count = 0
  for (const { what, before, after } of [...everyChange(), ...larger()]) {
    count++
    const { changes } = describeChanges(before, after)
    if (changes.length === 0) silent.add(what.replace(/^.*: /, '').replace(/^.*?([a-z_]+)(\.\d+)? /, '$1 '))
    for (const change of [...changes, ...describeChanges(after, before).changes]) met.add(`${change.key} ${change.kind}`)
  }
  expect(count).toBeGreaterThan(5_000)
  // written out or left out, both mean the same; and lists without an order
  expect([...silent].sort()).toEqual([
    'after gone', 'depends_on turned', 'enum turned', 'fits gone', 'ignore_changes gone', 'keep gone', 'knows turned', 'limit turned', 'nullable gone', 'on_failure gone', 'personal gone',
    'required gone', 'required turned', 'rows turned', 'state gone', 'steps with after', 'steps with retry', 'timeout gone', 'tools turned', 'triggers turned', 'types turned', 'when_missed gone', 'where turned',
  ])
  expect([...met].sort()).toEqual(CHANGE_KEYS.flatMap(({ key, kinds }) => kinds.map((kind) => `${key} ${kind}`)).sort())
}, 60_000)
