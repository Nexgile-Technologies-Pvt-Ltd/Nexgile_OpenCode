/** The order of the steps, with random lists: whatever is put in or taken out, the others still wait for each other as before. */
import { describe, expect, test } from 'bun:test'
import { randomFrom, type Random } from '../../files/__tests__/random.ts'
import { stepsBefore, walkSteps, type Step } from '../../schema/index.ts'
import { fixture, fixtureNames } from '../../schema/__tests__/fixtures.ts'
import { everyStep } from '../../schema/__tests__/examples.ts'
import { putIn, takeOut } from '../order.ts'
import { stepAround, stepsIn, type Fields } from '../raw.ts'

/** Steps that wait for the one above them, for others further up, or for none. */
function randomList(random: Random): Fields[] {
  return Array.from({ length: 1 + random(8) }, (_, index) => {
    const others = Array.from({ length: index }, (_, other) => `s${other}`).filter(() => random(3) === 0)
    return { id: `s${index}`, kind: random(6) === 0 ? 'end' : 'wait', ...(random(2) === 0 && { after: others }) }
  })
}
/** Who is finished before whom, through all steps between them. */
function finishedBefore(list: readonly Fields[]): Set<string> {
  const before = stepsBefore(list as unknown as Step[])
  const pairs = new Set<string>()
  for (const { id } of list) {
    const open = [...before.get(id as string)!]
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (pairs.has(`${next} ${String(id)}`)) continue
      pairs.add(`${next} ${String(id)}`)
      open.push(...before.get(next)!)
    }
  }
  return pairs
}
const without = (pairs: Set<string>, id: string) => [...pairs].filter((pair) => !pair.split(' ').includes(id)).sort()

describe('1,000 random lists', () => {
  test('taking a step out leaves the others as they were', () => {
    for (let seed = 0; seed < 1_000; seed++) {
      const random = randomFrom(seed)
      const list = randomList(random)
      const before = finishedBefore(list)
      const gone = list[random(list.length)]!
      takeOut(list, gone)
      expect([seed, [...finishedBefore(list)].sort()]).toEqual([seed, without(before, gone.id as string)])
    }
  })
  test('putting one in does too, and it stands between those that it should', () => {
    for (let seed = 0; seed < 1_000; seed++) {
      const random = randomFrom(seed)
      const list = randomList(random)
      const before = finishedBefore(list)
      const other = list[random(list.length)]!
      const where = ([{ after: other }, { before: other }, 'start', 'end'] as const)[seed % 4]!
      const step: Fields = { id: 'new', after: ['s0', 'nobody'] }
      putIn(list, step, where)
      const now = finishedBefore(list)
      const has = (pair: string) => now.has(pair)
      const id = String(other.id)
      // At the start, or between two, some that did not wait for each other may do so now. Nothing that waited waits no more.
      expect([seed, without(before, 'new').filter((pair) => !has(pair))]).toEqual([seed, []])
      if (where === 'start') expect([seed, list[0], list.slice(1).every((one) => has(`new ${String(one.id)}`))]).toEqual([seed, step, true])
      else if (where === 'end') {
        // What always ends the case has nothing after it, unless it is all there is
        const last = list.slice(0, -1).filter(({ id: one }) => ![...before].some((pair) => pair.startsWith(`${String(one)} `)))
        const goingOn = last.filter(({ kind }) => kind !== 'end')
        expect([seed, list.at(-1), (goingOn.length > 0 ? goingOn : last).filter((one) => !has(`${String(one.id)} new`))]).toEqual([seed, step, []])
      }
      else if ('after' in where) expect([seed, has(`${id} new`), [...before].filter((pair) => pair.startsWith(`${id} `)).every((pair) => has(`new ${pair.split(' ')[1]}`))]).toEqual([seed, true, true])
      else expect([seed, has(`new ${id}`), [...before].filter((pair) => pair.endsWith(` ${id}`)).every((pair) => has(`${pair.split(' ')[0]} new`))]).toEqual([seed, true, true])
    }
  })
  test('one after the other needs no "after"', () => {
    const list: Fields[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    putIn(list, { id: 'd' }, { after: list[0]! })
    putIn(list, { id: 'e' }, 'start')
    putIn(list, { id: 'f' }, 'end')
    takeOut(list, list[2]!)
    expect(list).toEqual([{ id: 'e' }, { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'f' }])
  })
})

test('at the end, a step comes after an "end" that only sometimes ends the case, and after none that always does', () => {
  const list = (when?: string): Fields[] => [{ id: 'a' }, { id: 'stop', kind: 'end', after: ['a'], ...(when && { when }) }, { id: 'b', after: ['a'] }]
  const [always, sometimes] = [list(), list('${steps.a.output.bad}')]
  putIn(always, { id: 'new' }, 'end')
  putIn(sometimes, { id: 'new' }, 'end')
  expect([always.at(-1), sometimes.at(-1)]).toEqual([{ id: 'new' }, { id: 'new', after: ['stop', 'b'] }])
})

test('a half-written step stands for itself', () => {
  const list: unknown[] = [{ title: 'No id' }, 'nonsense', null, { id: 'b' }, { id: 'c', after: 'b' }]
  putIn(list, { id: 'x' }, { before: list[3] as Fields })
  takeOut(list, list[0] as Fields)
  expect(list).toEqual(['nonsense', null, { id: 'x' }, { id: 'b' }, { id: 'c', after: 'b' }])
})

test('the steps of a file are those that the format finds in it, each with its place', () => {
  const all = [...fixtureNames.flatMap((name) => Object.values(fixture(name).workflows)), { steps: everyStep }]
  for (const workflow of all) {
    const known: unknown[] = []
    walkSteps(workflow, (step, path) => known.push([step.id, path]))
    expect(stepsIn(workflow as unknown as Fields).map(({ step, path }) => [step.id, path])).toEqual(known as [unknown, (string | number)[]][])
    for (const { path } of stepsIn(workflow as unknown as Fields)) {
      expect([stepAround(path), stepAround([...path, 'with', 'steps', 0])]).toEqual([path, path])
    }
  }
  expect([stepAround(['title']), stepAround(['output', 'steps']), stepAround(['on_failure'])]).toEqual([null, null, null])
})
