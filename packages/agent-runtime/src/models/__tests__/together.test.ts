/** Sums that are written together (#2215): nobody waits for them, and none is lost while the database is away. */
import { expect, test } from 'bun:test'
import { StoreError } from '../../store/index.ts'
import { Together } from '../together.ts'

function made() {
  const written: Array<[string, number[]]> = []
  const lost: Array<[string, number[]]> = []
  const world = { fails: null as unknown, gate: Promise.resolve() }
  const sums = new Together<number>({
    join: (before, more) => before + more,
    async write(areaId, lines) {
      await world.gate
      if (world.fails) throw world.fails
      written.push([areaId, [...lines]])
    },
    onLost: (_err, areaId, lines) => void lost.push([areaId, [...lines]]),
    againAfterMs: 20,
  })
  return { sums, written, lost, world }
}

test('what comes while one is written goes together with the next one', async () => {
  const { sums, written, world } = made()
  const open = Promise.withResolvers<void>()
  world.gate = open.promise
  sums.add('finance', 'a', 1)
  await Bun.sleep(1)
  for (let i = 0; i < 100; i++) sums.add('finance', i % 2 ? 'a' : 'b', 1)
  sums.add('sales', 'a', 5)
  open.resolve()
  await sums.settled()
  expect(written).toEqual([['finance', [1]], ['finance', [50, 50]], ['sales', [5]]])
})

test('while the database is away it tries again by itself, with everything that came since', async () => {
  const { sums, written, lost, world } = made()
  world.fails = new StoreError('unreachable', 'made up')
  sums.add('finance', 'a', 1)
  await Bun.sleep(50)
  sums.add('finance', 'a', 2)
  expect(written).toEqual([])
  world.fails = null
  const end = Date.now() + 5_000
  while (written.length === 0 && Date.now() < end) await Bun.sleep(5)
  expect(written).toEqual([['finance', [3]]])
  expect(lost).toEqual([])
})

test('what the database does not take is lost for one area alone, and the next one goes on', async () => {
  const { sums, written, lost, world } = made()
  world.fails = new Error('a mistake')
  sums.add('finance', 'a', 1)
  await sums.settled()
  expect(lost).toEqual([['finance', [1]]])
  world.fails = null
  sums.add('finance', 'a', 2)
  await sums.settled()
  expect(written).toEqual([['finance', [2]]])
  await sums.settled()
  expect(written).toHaveLength(1)
})
