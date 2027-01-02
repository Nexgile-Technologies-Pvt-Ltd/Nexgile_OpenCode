import { expect, test } from 'bun:test'
import { Silence } from '../own-machines/silence.ts'
import { MachinePlaces, PLACES_OF_ALL, PLACES_OF_ONE } from './machine-places.ts'

const at = (orgId: string, machineId = `${orgId}-1`) => ({ orgId, machineId })

test('one organisation has some of the places, also with several machines, and all together have no more than there are', async () => {
  const places = new MachinePlaces()
  const a = await Promise.all([1, 2, 1, 2, 1].map((n) => places.take(at('a', `a-${n}`), false, 0)))
  expect(a.map((leave) => leave !== null)).toEqual([...Array(PLACES_OF_ONE).fill(true), false])
  const others = await Promise.all(['b', 'c', 'd'].map((org) => places.take(at(org), false, 0)))
  expect(others.map((leave) => leave !== null)).toEqual([true, true, false])
  expect(places.size).toBe(PLACES_OF_ALL)
  for (const leave of [...a, ...others]) leave?.()
  expect(places.size).toBe(0)
})

test('whoever waits gets the place that is free, in turn, and a doubtful machine has one', async () => {
  const places = new MachinePlaces()
  const first = (await places.take(at('a'), true, 0))!
  expect(await places.take(at('a'), true, 20)).toBeNull()
  const came: string[] = []
  const waits = (name: string, of = at('a')) => places.take(of, true, 5_000).then((leave) => (came.push(name), leave!))
  const [second, third] = [waits('second'), waits('third')]
  // behind those of its organisation, and nobody else is behind them
  expect(await places.take(at('a', 'a-2'), false, 10)).toBeNull()
  ;(await places.take(at('b'), false, 0))!()
  first()
  ;(await second)()
  // to leave twice takes nobody's place away
  first()
  const last = await third
  expect([came, places.size]).toEqual([['second', 'third'], 1])
  last()
  expect(places.size).toBe(0)
})

test('a machine is silent from a question without an answer to the next answer, or until it connects again', () => {
  let now = 0
  const silence = new Silence(() => now)
  const seen = () => [silence.isSilent('m'), silence.isHeard('m', 100), silence.keptWaiting('m', 1_000)]
  expect(seen()).toEqual([false, false, false])
  silence.answered('m')
  now = 100
  expect(seen()).toEqual([false, true, false])
  silence.saidNothing('m')
  expect(seen()).toEqual([true, false, true])
  expect(silence.isSilent('other')).toBe(false)
  silence.begins('m')
  expect(seen()).toEqual([false, false, true])
  silence.saidNothing('m')
  silence.answered('m')
  expect(seen()).toEqual([false, true, true])
  now = 1_101
  expect(seen()).toEqual([false, false, false])
})
