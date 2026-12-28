/** Simulated users in TypeScript (./packages/talks.ts) say the same as those in YAML (packages/agent-spec/fixtures/v1/talks). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, role, simulatedUser, wish, type SimulatedUserSpec, type WishSpec } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { bookRefund, HELPDESK, refunds } from './packages/helpdesk.ts'
import talks from './packages/talks.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/talks')

test('every simulated user, every wish and a test with several messages are the same in TypeScript and in YAML', () => {
  const built = build(talks)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  for (const part of ['personas', 'wishes', 'tests'] as const) expect(mine.package.model[part]).toEqual(theirs.package.model[part])
})

describe('what is wrong is said with the name of the user or the wish', () => {
  const messages = (...contents: ReturnType<typeof wish>[] | ReturnType<typeof simulatedUser>[]) => {
    const built = build(agentPackage({ ...HELPDESK, name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), contents: [refunds, ...contents] }))
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  test('a simulated user', () => {
    const user = (spec: object) => messages(simulatedUser('one', spec as SimulatedUserSpec))
    expect(user({ who: 'A.', writes: 'B.' })).toEqual([])
    expect(user({ who: 'A.' })).toEqual(['The simulated user "one": "writes" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(user({ who: 'A.', writes: 'B.', never_says: ['x'] })).toEqual(['The simulated user "one": A simulated user has no field "never_says". Write "neverSays".'])
  })
  test('a wish', () => {
    const one = (spec: object) => messages(wish('one', { wants: 'A.', with: { agent: refunds }, ...spec } as WishSpec))
    expect(one({ mustNot: { do: [bookRefund] } })).toEqual([])
    expect(one({ with: {} })).toEqual(['The wish "one": "with" has either "agent" or "workflow", and here are both or none.'])
    expect(one({ with: 'refunds' })[0]).toStartWith('The wish "one": "with" says with whom the person talks:')
    expect(one({ mustNot: { do: [refunds] } })).toEqual(['The wish "one": "mustNot.do[0]" needs an action, and "refunds" is an agent.'])
    expect(one({ with: { agent: refunds, letter: 'letter' } })).toHaveLength(1)
    expect(one({ mustNot: { write: ['x'] } })[0]).toStartWith('The wish "one": "mustNot" has no field "write".')
  })
})
