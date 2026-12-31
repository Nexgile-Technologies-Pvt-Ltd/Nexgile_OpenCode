/** Which cases of test sets run with a release (#2412): the locked ones always, the open ones when somebody said so, and as many as there is room for. */
import { describe, expect, test } from 'bun:test'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { StudioSetTests } from '@nexgile/platform-client'
import { casesWithRelease, type SetOfRelease } from '../release-cases.ts'

const asTest = ({ kind, id: tested }: StudioSetTests, one: { id: string; input: Record<string, unknown> }): PackageTest | null =>
  one.input.gone ? null : ({ id: `${tested}-${one.id}`, title: one.id, [kind]: tested, input: one.input, expect: {} } as unknown as PackageTest)

/** `ids`: "a1" is an open case, "a2!" a locked one, and "a3?" one that the package cannot run. */
const set = (id: string, kind: StudioSetTests['kind'], all: boolean, ids: string[]): SetOfRelease => ({
  id, all, tests: { kind, id: 'refund' }, cases: ids.map((one) => ({ id: one.replace(/[!?]$/, ''), locked: one.endsWith('!'), input: { gone: one.endsWith('?') }, start: null, day: null, right: {} })),
})
const ranIn = (sets: SetOfRelease[], room?: { cases: number; bytes: number }) => {
  const { runs, noRoom } = casesWithRelease(sets, asTest, room)
  return { runs: runs.map(({ setId, caseId, isOpen }) => `${setId}.${caseId}${isOpen ? '' : '!'}`), noRoom }
}
const many = (letter: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${letter}${String(index).padStart(5, '0')}`)

describe('which cases run with a release', () => {
  test('without a word of anybody: the locked ones of every set, and all of a set of real runs', () => {
    expect(ranIn([set('rules', 'rule', false, ['a', 'b!']), set('agents', 'agent', false, ['c', 'd!']), set('flows', 'workflow', false, ['e']), set('real', 'runs', false, ['f', 'g!'])]))
      .toEqual({ runs: ['rules.b!', 'agents.d!', 'real.f', 'real.g!'], noRoom: {} })
  })

  test('with it: the open ones of that set too, and of no other', () => {
    expect(ranIn([set('agents', 'agent', true, ['c', 'd!']), set('flows', 'workflow', false, ['e', 'h!'])])).toEqual({ runs: ['agents.c', 'agents.d!', 'flows.h!'], noRoom: {} })
  })

  test('what the newest version does not have takes no room, and is not among those without room', () => {
    expect(ranIn([set('agents', 'agent', true, ['a?', 'b?', 'c', 'd'])], { cases: 2, bytes: 1e6 })).toEqual({ runs: ['agents.c', 'agents.d'], noRoom: {} })
  })

  test('a large set leaves room for a small one, and what does not fit is counted for its set', () => {
    const { runs, noRoom } = ranIn([set('large', 'agent', true, many('a', 5_000)), set('small', 'workflow', true, many('b', 30))])
    expect(runs).toHaveLength(2_000)
    expect(runs.filter((one) => one.startsWith('small.'))).toHaveLength(30)
    expect(noRoom).toEqual({ large: 5_000 - 1_970 })
  })

  test('the locked cases and the real runs take their room first, and always run', () => {
    expect(ranIn([set('agents', 'agent', true, ['a', 'b', 'c!']), set('real', 'runs', false, ['d', 'e'])], { cases: 4, bytes: 1e6 })).toEqual({ runs: ['agents.a', 'agents.c!', 'real.d', 'real.e'], noRoom: { agents: 1 } })
    expect(ranIn([set('agents', 'agent', true, ['a', 'b', 'c!']), set('real', 'runs', false, ['d', 'e'])], { cases: 1, bytes: 10 })).toEqual({ runs: ['agents.c!', 'real.d', 'real.e'], noRoom: { agents: 2 } })
  })

  test('a case that is too large for what is left does not keep a smaller one out', () => {
    const one = set('agents', 'agent', true, ['a', 'b', 'c'])
    const large = { ...one, cases: one.cases.map((each, index) => (index === 1 ? { ...each, input: { words: 'ä'.repeat(400) } } : each)) }
    // 800 bytes and 400 characters: the room is counted in bytes
    expect(ranIn([large], { cases: 10, bytes: 700 })).toEqual({ runs: ['agents.a', 'agents.c'], noRoom: { agents: 1 } })
    expect(ranIn([large], { cases: 10, bytes: 1_400 })).toEqual({ runs: ['agents.a', 'agents.b', 'agents.c'], noRoom: {} })
  })

  test('the same cases give the same ones each time, whatever else is asked', () => {
    const sets = [set('one', 'agent', true, many('a', 40)), set('two', 'agent', true, many('b', 7))]
    expect(ranIn(sets, { cases: 20, bytes: 1e6 })).toEqual(ranIn(sets.map((each) => ({ ...each, cases: [...each.cases] })), { cases: 20, bytes: 1e6 }))
  })
})
