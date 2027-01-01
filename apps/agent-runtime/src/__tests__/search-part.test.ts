/** What the search does when an area turns a part on: only this area is asked what it needs, however many there are. */
import { expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { createSearch } from '../search-part.ts'

type Given = Parameters<typeof createSearch>[0]

test('a part that one area turns on asks the database about this area alone, and gets its model ready', async () => {
  const areas = Array.from({ length: 50 }, (_, index) => ({ id: `area-${index}`, features: ['knowledge'] }))
  const [asked, warmed]: [string[], string[]] = [[], []]
  let hear: (change: { areaId: string; names: string[] }) => void = () => {}
  const isAway = () => new Promise<never>((_, refuse) => setTimeout(() => refuse(new Error('away')), 5))
  const models = { of: (area: string) => ({ model: { labels: [], called: ['made-up'], warm: () => void warmed.push(area) } }), sorting: () => null, close: async () => {} }
  const parts = {
    settings: { areas, telemetry: {} }, areaSettings: { of: () => ({}), onChange: (listener: typeof hear) => { hear = listener; return () => {} } },
    store: { inArea: async (area: string, _: unknown, name: string) => { if (name !== 'search.sorts') return isAway(); asked.push(area); return [] } },
    clock: systemClock, machineClock: systemClock, stops: { covering: async () => null }, log: { info() {}, warn() {}, error() {} }, policyOf: () => null, labelsOf: async () => [],
  } as unknown as Given
  const { part } = createSearch(parts, { models } as never)
  await part.start!()
  await Bun.sleep(10)
  expect([asked.length, warmed.length]).toEqual([50, 50])
  hear({ areaId: 'area-7', names: ['parts.chat', 'parts.alerts'] })
  await Bun.sleep(10)
  expect([asked.slice(50), warmed.slice(50)]).toEqual([['area-7'], ['area-7']])
  // an area that searches nothing needs nothing
  areas[8]!.features = []
  hear({ areaId: 'area-8', names: ['parts.knowledge'] })
  // another setting is no part
  hear({ areaId: 'area-9', names: ['content'] })
  await Bun.sleep(10)
  expect([asked.length, warmed.length]).toEqual([51, 51])
  await part.stop!(new Date())
})
