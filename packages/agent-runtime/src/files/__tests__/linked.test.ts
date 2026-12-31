/** A file that stays in its system, read place by place (STP-7): of a system that does not say by itself that the file is another one by now. */
import { expect, test } from 'bun:test'
import { LinkedRefused, type LinkedSystems } from '../../contracts/index.ts'
import { type LinkedBytes, linkedBytes, TooMuchToGet } from '../linked.ts'

const MB = 1024 * 1024
const FILE = { id: 'file-1', size: 40 * MB, givenBy: { kind: 'person' as const, id: 'mia' }, link: { place: 'plans', title: 'Plans', path: 'hall.csv', connection: 'store', key: { key: 'plans/hall.csv' }, version: 'first', stays: true, looksItself: false } }

/** What came over the line stands in `came`; `change` lays another file there. */
function store(): { systems: LinkedSystems; came: Array<[number, number]>; change(): void } {
  const came: Array<[number, number]> = []
  let version = 'first'
  return {
    came,
    change: () => void (version = 'second'),
    systems: {
      find: () => Promise.reject(new Error('nobody looks for it')),
      look: async (_, asked) => { if (asked.version !== version) throw new LinkedRefused('changed', 'It is another one by now.') },
      read: async (_, __, from, to) => { came.push([from, to]); return new Uint8Array(to - from).fill(version === 'first' ? 1 : 2) },
    } as LinkedSystems,
  }
}
const whyOf = (work: Promise<unknown>): Promise<string> => work.then(() => 'nothing', (error: LinkedRefused) => error.why)
const opened = (systems: LinkedSystems, most?: number): LinkedBytes => linkedBytes(systems, 'tests', FILE, { pause: null, ...(most && { most }) })

test('somebody changes it between two places: whoever has read both hears at the end that they do not belong together', async () => {
  const { systems, change } = store()
  const bytes = opened(systems)
  expect((await bytes.read(0, 10))[0]).toBe(1)
  expect(await whyOf(bytes.settled())).toBe('nothing')
  change()
  expect((await bytes.read(30 * MB, 30 * MB + 10))[0]).toBe(2)
  expect(await whyOf(bytes.settled())).toBe('changed')
})

test('changed before the first place: nothing of it comes', async () => {
  const { systems, came, change } = store()
  change()
  expect(await whyOf(opened(systems).read(0, 10))).toBe('changed')
  expect(came).toEqual([])
})

test('one reading has an end, however often it goes back to places that it no longer has', async () => {
  const { systems, came } = store()
  const bytes = opened(systems, 20 * MB)
  const read = async (): Promise<void> => { for (let again = 0; again < 5; again++) for (let at = 0; at < FILE.size; at += 8 * MB) await bytes.read(at, at + 8 * MB) }
  const error = await read().catch((failed: unknown) => failed)
  expect(error).toBeInstanceOf(TooMuchToGet)
  expect((error as Error).message).toBe('More than 20 MB of this file would have to come from its system for one reading.')
  expect(came.reduce((sum, [from, to]) => sum + to - from, 0)).toBeLessThanOrEqual(20 * MB)
})
