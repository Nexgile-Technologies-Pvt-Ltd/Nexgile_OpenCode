/** What works in the background for all areas asks once where something waits, and not in each of them (END-5, #2215). */
import { describe, expect, test } from 'bun:test'
import { WhereWaits } from '../index.ts'

const MINUTE = 60_000
function world(waiting: string[] = []) {
  let now = Date.parse('2027-01-01T10:00:00Z')
  const asked: string[][] = []
  const w = { waiting, asked, isAway: false, forward: (ms: number) => void (now += ms) }
  const where = new WhereWaits({
    clock: { now: () => new Date(now) },
    async ask(areas) {
      asked.push([...areas])
      if (w.isAway) throw new Error('the database is away')
      await Bun.sleep(1)
      return areas.filter((id) => w.waiting.includes(id))
    },
  })
  return Object.assign(w, { where, take: () => asked.splice(0) })
}
const many = (count: number): string[] => Array.from({ length: count }, (_, at) => `area-${at}`)

describe('one loop over all areas', () => {
  test('looks at each of them once, and from then on only where something waits', async () => {
    const w = world(['sales'])
    expect(await w.where.among(['finance', 'sales', 'legal'])).toEqual(['finance', 'sales', 'legal'])
    expect(w.take()).toEqual([])
    expect(await w.where.among(['finance', 'sales', 'legal'])).toEqual(['sales'])
    expect(w.take()).toEqual([['finance', 'sales', 'legal']])
    w.waiting = []
    expect(await w.where.among(['finance', 'sales', 'legal'])).toEqual([])
  })

  test('each area has its turn without a question, and never all of them at the same moment', async () => {
    const w = world()
    const areas = many(300)
    await w.where.among(areas)
    const turns = new Map<string, number>()
    let most = 0
    // five seconds after five seconds, for an hour
    for (let at = 0; at < 720; at++) {
      w.forward(5_000)
      const now = await w.where.among(areas)
      most = Math.max(most, now.length)
      for (const id of now) turns.set(id, (turns.get(id) ?? 0) + 1)
    }
    expect(turns.size).toBe(300)
    expect(Math.min(...turns.values())).toBeGreaterThanOrEqual(11)
    expect(Math.max(...turns.values())).toBeLessThanOrEqual(12)
    expect(most).toBeLessThanOrEqual(6)
  })

  test('one area alone has its turn every minute', async () => {
    const w = world()
    await w.where.among(['finance'])
    w.forward(MINUTE - 1)
    expect(await w.where.among(['finance'])).toEqual([])
    w.forward(1)
    expect(await w.where.among(['finance'])).toEqual(['finance'])
    expect(await w.where.among(['finance'])).toEqual([])
  })

  test('an area in which something has changed has its turn at once, and one that was away for a while', async () => {
    const w = world()
    await w.where.among(['finance', 'sales'])
    w.where.lookAgain('sales')
    expect(await w.where.among(['finance', 'sales'])).toEqual(['sales'])
    w.where.lookAgain()
    expect(await w.where.among(['finance', 'sales'])).toEqual(['finance', 'sales'])
    expect(await w.where.among(['finance'])).toEqual([])
    expect(await w.where.among(['finance', 'sales'])).toEqual(['sales'])
  })

  test('whoever knows that there is something to do does not ask, and a clock that was put back holds up nobody', async () => {
    const w = world()
    await w.where.among(['finance', 'sales'])
    expect(await w.where.among(['finance', 'sales'], (id) => id === 'finance')).toEqual(['finance'])
    expect(w.take()).toEqual([['sales']])
    w.forward(-3 * 86_400_000)
    expect(await w.where.among(['finance', 'sales'])).toEqual(['finance', 'sales'])
  })

  test('when the question fails, it is looked everywhere', async () => {
    const w = world()
    await w.where.among(['finance', 'sales'])
    w.isAway = true
    expect(await w.where.among(['finance', 'sales'])).toEqual(['finance', 'sales'])
  })
})

describe('a loop for each area', () => {
  test('those that wake at the same moment are answered with one question', async () => {
    const w = world(['area-7'])
    const areas = many(100)
    expect(new Set(await Promise.all(areas.map((id) => w.where.isIn(id))))).toEqual(new Set([true]))
    expect(w.take()).toEqual([])
    const found = await Promise.all(areas.map(async (id) => ((await w.where.isIn(id)) ? [id] : [])))
    expect(found.flat()).toEqual(['area-7'])
    expect(w.take()).toEqual([areas])
  })

  test('whoever asks while a question is on its way gets the answer of the next one: it sees what was written in between', async () => {
    const w = world()
    await Promise.all([w.where.isIn('finance'), w.where.isIn('sales')])
    const first = w.where.isIn('finance')
    while (w.asked.length === 0) await Bun.sleep(0)
    w.waiting = ['finance', 'sales']
    const [second, third] = [w.where.isIn('sales'), w.where.isIn('finance')]
    await first
    expect(await Promise.all([second, third])).toEqual([true, true])
    expect(w.asked).toEqual([['finance'], ['sales', 'finance']])
  })

  test('when the question fails, each of them looks for itself', async () => {
    const w = world()
    await Promise.all([w.where.isIn('finance'), w.where.isIn('sales')])
    w.isAway = true
    expect(await Promise.all([w.where.isIn('finance'), w.where.isIn('sales')])).toEqual([true, true])
    w.isAway = false
    expect(await w.where.isIn('finance')).toBe(false)
  })
})
