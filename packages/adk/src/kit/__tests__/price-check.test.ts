/** Many people outside and how many of them have to say yes, in TypeScript (./packages/price-check.ts): the same as in YAML (packages/agent-spec/fixtures/v1/price-check). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, role, workflow } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import priceCheck from './packages/price-check.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/price-check')

test('how many have to say yes, the lines, the button and the design are the same in TypeScript and in YAML', () => {
  const built = build(priceCheck)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.actions['release-drawing']!.approval).toMatchObject({ mail: { design: 'customers' }, outside: { enough: 'each_group', remind: '2d', end: '5d' } })
})

test('a rule of another shape is refused with what belongs there', () => {
  const messages = (outside: Record<string, unknown>, words: Record<string, unknown> = {}) => {
    const flow = workflow('ask', { timeZone: 'UTC', case: { key: 'one', keep: '1d' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: {}, deadline: '2d' }, (w) => {
      const asked = { to: role('a'), question: 'Q?', form: [{ id: 'sure', label: 'Sure?', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }], required: true }], deadline: '1h' }
      w.ask('ask', { ...asked, mail: { texts: { en: { subject: 'S', text: 'T', ...words } } }, outside: { people: [{ email: 'a@partner.test' }, { email: 'b@partner.test' }], ...outside } } as never)
    })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), contents: [flow] }))
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  const yes = { field: 'sure', is: 'yes' }
  expect(messages({ enough: 2, yes }, { facts: [{ label: 'Price', value: '12' }], button: 'Yes', no: 'No' })).toEqual([])
  expect(messages({ enough: 2, yes: { field: 'sure', value: 'yes' } })[0]).toContain('"outside.yes" has no field "value".')
  expect(messages({ enough: 3, yes }).join()).toContain('2')
  expect(messages({ enough: 'each_group', yes }).join()).toContain('group')
  expect(messages({ enough: 'most', yes })).not.toEqual([])
  expect(messages({ people: [{ email: 'a@partner.test', team: 'x' }] })[0]).toContain('has no field "team".')
  expect(messages({}, { facts: [{ label: 'Price', text: '12' }] })[0]).toContain('has no field "text".')
})
