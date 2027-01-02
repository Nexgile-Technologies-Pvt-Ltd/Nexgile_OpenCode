import { expect, test } from 'bun:test'
import { KeptReleases } from '../index.ts'

const MB = 1024 * 1024
const MINUTE = 60_000
let at = Date.parse('2027-01-01T08:00:00Z')
const clock = { now: () => new Date(at) }
const filled = async (kept: KeptReleases<number>, names: readonly string[], bytes: number) => {
  for (const name of names) await kept.set(name, Promise.resolve(bytes))
}
const here = (kept: KeptReleases<number>, names: readonly string[]) => names.filter((name) => kept.get(name) !== undefined)
const numbered = (most: number, name = 'night') => Array.from({ length: most }, (_, index) => `${name}-${index}`)

test('of large ones that nobody asks for any more, only as many stay as fit into 64 MB', async () => {
  const kept = new KeptReleases<number>({ weigh: (bytes) => bytes, clock })
  for (const name of numbered(30)) {
    await filled(kept, [name], 10 * MB)
    at += 24 * 60 * MINUTE
  }
  expect(here(kept, numbered(30))).toEqual(numbered(30).slice(-6))
})

test('what somebody has asked for in the last ten minutes stays, however large it is', async () => {
  const kept = new KeptReleases<number>({ weigh: (bytes) => bytes, clock })
  await filled(kept, numbered(8), 20 * MB)
  at += 9 * MINUTE
  expect(here(kept, ['night-2'])).toEqual(['night-2'])
  at += 2 * MINUTE
  await filled(kept, ['new'], 20 * MB)
  // 64 MB have room for three: the new one, the one that was asked for, and the newest of the others
  expect(here(kept, [...numbered(8), 'new'])).toEqual(['night-2', 'night-7', 'new'])
})

test('of small ones a hundred stay, those that were used last', async () => {
  const kept = new KeptReleases<number>({ weigh: (bytes) => bytes, clock })
  await filled(kept, numbered(100), 1_000)
  void kept.get('night-0')
  await filled(kept, ['new'], 1_000)
  expect(here(kept, ['night-0', 'night-1', 'night-2', 'new'])).toEqual(['night-0', 'night-2', 'new'])
})

test('one that is still being read counts as soon as it is there, and one that cannot be read does no harm', async () => {
  const kept = new KeptReleases<number>({ weigh: (bytes) => bytes, clock })
  const reads = numbered(5).map(() => Promise.withResolvers<number>())
  reads.forEach(({ promise }, index) => void kept.set(`night-${index}`, promise))
  kept.set('broken', Promise.reject(new Error('lost'))).catch(() => undefined)
  at += 11 * MINUTE
  for (const { resolve } of reads) resolve(20 * MB)
  await Promise.all(reads.map(({ promise }) => promise))
  expect(here(kept, [...numbered(5), 'broken'])).toEqual(['night-2', 'night-3', 'night-4', 'broken'])
  kept.delete('broken')
  expect(kept.get('broken')).toBeUndefined()
})

test('what goes is told, once, also one that was not read yet when it went', async () => {
  const gone: number[] = []
  const kept = new KeptReleases<number>({ weigh: () => 0, clock, most: 2, gone: (value) => gone.push(value) })
  const late = Promise.withResolvers<number>()
  void kept.set('late', late.promise)
  await filled(kept, ['one'], 1)
  await filled(kept, ['two'], 2)
  await Bun.sleep(0)
  expect(gone).toEqual([])
  late.resolve(0)
  await Bun.sleep(0)
  await filled(kept, ['three'], 3)
  await Bun.sleep(0)
  expect(gone).toEqual([0, 1])
})
