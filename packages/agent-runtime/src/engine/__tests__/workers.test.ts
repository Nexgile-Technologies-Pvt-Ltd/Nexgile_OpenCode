import { expect, test } from 'bun:test'
import type { EngineTables } from '../tables.ts'
import { Workers } from '../workers.ts'

const EVERY = { beatMs: 5, deadMs: 40 }

/** The table of the workers, with one beside this one whose beat stands still. */
function made(options: { takeOver?: () => Promise<void>; lookAfter?: () => Promise<void> } = {}) {
  const seen = { beats: 0, looks: 0, taken: [] as string[], forgotten: [] as string[], errors: 0, isAway: false }
  const there = new Map<string, string | null>([['gone', '7']])
  const tables = {
    beat: async () => {
      if (seen.isAway) throw new Error('away')
      seen.beats++
    },
    workers: async () => {
      seen.looks++
      return [...there].map(([id, beat]) => ({ id, beat }))
    },
    forgetWorker: async (id: string) => {
      seen.forgotten.push(id)
      there.delete(id)
    },
  } as unknown as EngineTables
  const workers = new Workers(
    tables,
    { id: 'me', codeVersion: '1', keys: [], programs: () => [] },
    EVERY,
    async (id) => {
      seen.taken.push(id)
      await options.takeOver?.()
    },
    options.lookAfter ?? (async () => {}),
    () => void seen.errors++,
  )
  return { workers, seen }
}

test('while it takes the runs of another one, for longer than others wait, it goes on to say that it lives, and takes them once', async () => {
  const end = Promise.withResolvers<void>()
  const { workers, seen } = made({ takeOver: () => end.promise })
  await workers.start()
  while (seen.taken.length === 0) await Bun.sleep(1)
  const [beats, looks] = [seen.beats, seen.looks]
  await Bun.sleep(3 * EVERY.deadMs)
  expect(workers.lives).toBe(true)
  expect(seen.beats).toBeGreaterThan(beats + 5)
  // one look at a time
  expect([seen.taken, seen.looks, seen.forgotten]).toEqual([['gone'], looks, []])
  end.resolve()
  while (seen.looks === looks) await Bun.sleep(1)
  expect([seen.taken, seen.forgotten, seen.errors]).toEqual([['gone'], ['gone'], 0])
  await workers.stop()
})

test('whoever stops it waits for the look that is at work, and afterwards nothing happens any more', async () => {
  const end = Promise.withResolvers<void>()
  const { workers, seen } = made({ takeOver: () => end.promise })
  await workers.start()
  while (seen.taken.length === 0) await Bun.sleep(1)
  let isStopped = false
  const stopped = workers.stop().then(() => (isStopped = true))
  await Bun.sleep(4 * EVERY.beatMs)
  expect(isStopped).toBe(false)
  end.resolve()
  await stopped
  const { beats, looks } = seen
  await Bun.sleep(4 * EVERY.beatMs)
  expect([seen.beats, seen.looks, seen.forgotten]).toEqual([beats, looks, ['gone']])
})

test('while the database is away nobody is dead, and the time of the others counts anew afterwards', async () => {
  const { workers, seen } = made()
  await workers.start()
  await Bun.sleep(EVERY.deadMs / 2)
  seen.isAway = true
  await Bun.sleep(2 * EVERY.deadMs)
  expect([seen.taken, seen.errors > 3, workers.lives]).toEqual([[], true, false])
  seen.isAway = false
  const looks = seen.looks
  while (seen.looks === looks) await Bun.sleep(1)
  expect([seen.taken, workers.lives]).toEqual([[], true])
  while (seen.taken.length === 0) await Bun.sleep(1)
  await workers.stop()
})

test('a look that fails is told, and the next one comes', async () => {
  let failures = 0
  const { workers, seen } = made({
    takeOver: async () => {
      if (failures++ === 0) throw new Error('not now')
    },
  })
  await workers.start()
  while (seen.forgotten.length === 0) await Bun.sleep(1)
  await workers.stop()
  expect([seen.taken, seen.errors]).toEqual([['gone', 'gone'], 1])
})
