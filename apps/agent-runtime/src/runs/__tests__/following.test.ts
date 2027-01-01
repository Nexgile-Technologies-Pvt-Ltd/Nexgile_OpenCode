import { expect, test } from 'bun:test'
import type { Runtime } from '../../runtime.ts'
import { followArea } from '../follow.ts'
import { whenEnough } from '../following.ts'

const PLACE = { area: 'finance', run: 'r1' }
const world = (closing = new AbortController().signal) => {
  let open = 0
  const runtime = { programs: { closing, news: { follow: () => (open++, { close: () => void open-- }) } } } as unknown as Pick<Runtime, 'programs'>
  return { runtime, open: () => open }
}
const LONG = { isEnough: () => false, longestMs: 60_000 }

for (const [who, closing, signal] of [
  ['whoever had gone before', undefined, AbortSignal.abort()],
  ['whoever comes while this program ends', AbortSignal.abort(), new AbortController().signal],
] as const) test(`${who} waits for nothing`, async () => {
  const { runtime, open } = world(closing)
  const began = Date.now()
  expect(await whenEnough(runtime, PLACE, { ...LONG, look: async () => 'as it is', signal })).toBe('as it is')
  expect(Date.now() - began).toBeLessThan(5_000)
  expect(open()).toBe(0)
})

test('whoever goes while they wait gets what was seen last', async () => {
  const { runtime, open } = world()
  const gone = new AbortController()
  let looks = 0
  setTimeout(() => gone.abort(), 20)
  expect(await whenEnough(runtime, PLACE, { ...LONG, look: async () => ++looks, signal: gone.signal })).toBe(1)
  expect(open()).toBe(0)
})

test('whoever begins to follow an area while this program ends is not kept', () => {
  let ends = 0
  const { runtime, open } = world(AbortSignal.abort())
  const all = Object.assign(runtime, { clock: { now: () => new Date() }, log: { error: () => {}, warn: () => {} } }) as unknown as Runtime
  const out = { at: () => {}, send: () => {}, end: () => void ends++ }
  const from = { state: { series: 's', last: 3 }, after: 3 } as unknown as Parameters<typeof followArea>[2]
  const line = followArea(all, { area: 'finance', filter: {}, names: null } as unknown as Parameters<typeof followArea>[1], from, { kind: 'access_key', id: 'k' } as never, out as never)
  expect(ends).toBe(1)
  line.close()
  expect(open()).toBe(0)
})
