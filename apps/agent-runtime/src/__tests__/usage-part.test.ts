import { expect, test } from 'bun:test'
import type { Store } from '@nexgile/agent-runtime/store'
import { ManualClock, until } from '@nexgile/agent-runtime/testing'
import { createUsage, type UsageBase } from '../usage-part.ts'

test('every area begins to count before the old record of the first one is counted, and one in which something goes wrong stops none of them', async () => {
  const asked: string[] = []
  const warned: string[] = []
  let isBroken = true
  let pieces = 3
  const store = {
    asAdministrator: async () => ['large', 'broken', 'small'].map((id) => ({ id })),
    inArea: async (area: string, _does: unknown, name: string) => {
      asked.push(`${name} ${area}`)
      if (area === 'broken' && isBroken) throw new Error('away')
      if (name === 'usage.count') return area === 'large' && pieces-- > 0
      return name === 'usage.leavers' ? [] : name === 'usage.month' ? '2027-01' : 0
    },
  } as unknown as Store
  const clock = new ManualClock('2027-01-02T08:00:00Z')
  const log = { info: () => {}, error: () => {}, warn: (event: string, { area }: { area: string }) => void warned.push(`${event} ${area}`) }
  const areaSettings = { of: () => ({ months: 24, byPerson: false, costCentres: [] }), onChange: () => () => {} }
  const settings = { areas: ['large', 'broken', 'small'].map((id) => ({ id, features: ['usage'] })) }
  const { part } = createUsage({ settings, areaSettings, store, clock, log } as unknown as UsageBase, { breathMs: 0 })
  await part.start()
  try {
    await until('every area was looked at', () => clock.open === 1)
    const firsts = asked.filter((one) => /ready|count/.test(one))
    expect(firsts).toEqual(['usage.ready large', 'usage.ready broken', 'usage.ready small', ...Array<string>(4).fill('usage.count large'), 'usage.count small'])
    expect(warned).toEqual(['usage_not_looked_at broken'])
    // the one is tried again soon, and not only an hour later
    isBroken = false
    asked.length = 0
    await clock.advance(30_000)
    await until('the one that went wrong is counted', () => asked.includes('usage.count broken'))
  } finally {
    await part.stop(new Date())
  }
})
