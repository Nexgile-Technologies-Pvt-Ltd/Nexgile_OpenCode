/** What was decided and can still be taken back: how many lines stand there, and what becomes of them. */
import { expect, test } from 'bun:test'
import { type HeldAnswer, HeldAnswers } from '../held.ts'

const answer = (name: string): HeldAnswer => ({ area: 'finance', approvals: [name], deed: name, said: `You said yes to “${name}”.`, until: 5000, longMs: 5000, now: async () => undefined })

test('the newest three stand there, and who listens hears each change once', () => {
  const held = new HeldAnswers()
  let times = 0
  const off = held.subscribe(() => times++)
  for (const name of ['a', 'b', 'c', 'd']) held.add(answer(name))
  expect(held.all.map(({ deed, state }) => [deed, state.kind])).toEqual([['b', 'waits'], ['c', 'waits'], ['d', 'waits']])
  expect(times).toBe(4)
  held.drop(held.all[1]!.id)
  expect(held.all.map(({ deed }) => deed)).toEqual(['b', 'd'])
  off()
  held.drop(held.all[0]!.id)
  expect(times).toBe(5)
})

test('what became of the ones before goes when the next is decided, and what went wrong stays', () => {
  const held = new HeldAnswers()
  for (const name of ['a', 'b', 'c']) held.add(answer(name))
  const [a, b, c] = held.all.map(({ id }) => id) as [number, number, number]
  held.become(a, { kind: 'back', late: 0 })
  held.become(b, { kind: 'error', isBack: true, error: null })
  held.become(c, { kind: 'late' })
  held.add(answer('d'))
  expect(held.all.map(({ deed, state }) => [deed, state.kind])).toEqual([['b', 'error'], ['d', 'waits']])
  // somebody closed the line while the answer was on its way
  held.become(a, { kind: 'back', late: 0 })
  expect(held.all).toHaveLength(2)
})

test('a word that was taken back on its page, or said otherwise there, is in no line any more', () => {
  const held = new HeldAnswers()
  held.add({ ...answer('a'), approvals: ['a', 'b', 'c'], deed: null })
  held.add(answer('d'))
  held.over(['d', 'x'])
  expect(held.all.map(({ approvals }) => approvals)).toEqual([['a', 'b', 'c']])
  held.over(['b'])
  expect(held.all.map(({ approvals }) => approvals)).toEqual([['a', 'c']])
  // a no after the yes: the line of the yes could only mislead
  held.add({ ...answer('c'), said: 'You said no.' })
  expect(held.all.map(({ approvals, said }) => [approvals, said])).toEqual([[['a'], 'You said yes to “a”.'], [['c'], 'You said no.']])
  let times = 0
  held.subscribe(() => times++)
  held.over(['nobody'])
  expect(times).toBe(0)
})
