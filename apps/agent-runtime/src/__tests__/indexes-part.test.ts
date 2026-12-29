/** How the building of the long indexes is told to people and to the log, and what happens when the database is away (#2103). The building itself: store/__tests__/vector-indexes.integration.ts. */
import { expect, test } from 'bun:test'
import { type BuildOptions, type IndexesMade, StoreError } from '@nexgile/agent-runtime/store'
import { buildIndexes, indexesPart, moreMemory, sayBegin, sayProgress } from '../indexes-part.ts'

const GB = 1024 ** 3
const READY = { state: 'ready', created: '0.8.0', offered: '0.8.0' } as const
const made = (more: Partial<IndexesMade> = {}): IndexesMade => ({ support: READY, made: [], left: [], problem: null, ...more })
const NEAR = 'search_vectors_near_384'
/** Time that passes as soon as somebody waits for it. */
const fast = () => {
  let now = Date.parse('2026-12-29T10:00:00Z')
  const waited: number[] = []
  return {
    waited,
    clock: {
      now: () => new Date(now),
      async waitUntil(time: Date, signal?: AbortSignal) {
        await Bun.sleep(0)
        signal?.throwIfAborted()
        waited.push(time.getTime() - now)
        now = Math.max(now, time.getTime())
      },
    },
  }
}
const paper = () => {
  const out: string[] = []
  const err: string[] = []
  return { out, err, output: { out: (text: string) => void out.push(text), err: (text: string) => void err.push(text) } }
}
const never = new AbortController().signal

test('what a build takes is said in words, and what would make it faster', () => {
  expect(sayBegin({ index: NEAR, vectors: 1_000_000, memory: 4 * GB, wants: 2 * GB, helpers: 3 })).toBe(`${NEAR}: over about 1,000,000 vectors, with 4.0 GB of memory and 3 helpers. The programs work meanwhile.`)
  const small = sayBegin({ index: NEAR, vectors: 1_000_000, memory: GB / 16, wants: 2.1 * GB, helpers: 0 })
  expect(small).toContain('with 0.1 GB of memory and no helper.')
  expect(small).toContain('2.1 GB')
  expect(small).toContain('maintenance_work_mem')
  expect(moreMemory({ memory: 2 * GB, wants: 2 * GB })).toBeNull()
})

test('how far it is, whom it waits for, and that another program is at it', () => {
  const now = { index: NEAR, percent: 42, waits: false, byAnother: false, ms: 65_000 }
  expect(sayProgress(now)).toBe(`${NEAR}: 42 %, for 65 seconds.`)
  expect(sayProgress({ ...now, percent: null, ms: 600_000 })).toBe(`${NEAR}: nearly done or just begun, for 10 minutes.`)
  expect(sayProgress({ ...now, percent: null, waits: true })).toContain('it waits until work in the database has ended')
  expect(sayProgress({ ...now, byAnother: true })).toStartWith('Another program is at it.')
  expect(sayProgress({ index: null, percent: null, waits: false, byAnother: true, ms: 1000 })).toContain('Nothing is being built')
})

test('the command says how it went, and whether all are there', async () => {
  const cases: Array<[IndexesMade, boolean, 'out' | 'err', string]> = [
    [made(), true, 'out', 'Every index for the search by meaning is there.'],
    [made({ made: [NEAR] }), true, 'out', 'Now every index for the search by meaning is there.'],
    [made({ left: [NEAR] }), false, 'err', `Still missing: ${NEAR}. The database goes on with the one that it is at.`],
    [made({ left: [NEAR], problem: 'SQLSTATE 53100' }), false, 'err', `Still missing: ${NEAR}. The database refused it (SQLSTATE 53100). Run it again.`],
    [made({ left: [NEAR], problem: 'it did not go forward any more' }), false, 'err', 'It was ended, because it did not go forward any more. Run it again.'],
    [made({ support: { state: 'not_installed', created: null, offered: null } }), true, 'out', 'The database has no pgvector 0.8 or later, so there is no index to build'],
  ]
  for (const [answer, isDone, where, says] of cases) {
    const { output, ...said } = paper()
    expect(await buildIndexes('postgres://x', output, never, { build: async () => answer, ...fast() })).toBe(isDone)
    expect(said[where].join('\n')).toContain(says)
    expect(said[where === 'out' ? 'err' : 'out']).toEqual([])
  }
})

test('a database that is started again in the middle is waited for, and one that stays away is not waited for without an end', async () => {
  const away = new StoreError('unreachable', 'The database does not answer.')
  let tries = 0
  const { output, err, out } = paper()
  const time = fast()
  expect(await buildIndexes('postgres://x', output, never, { build: async () => { if (++tries < 4) throw away; return made({ made: [NEAR] }) }, clock: time.clock })).toBe(true)
  expect({ tries, waited: time.waited }).toEqual({ tries: 4, waited: [5000, 5000, 5000] })
  expect(err).toEqual(Array(3).fill('The database does not answer. It is tried again, and what is not finished begins anew.'))
  expect(out).toEqual(['Now every index for the search by meaning is there.'])

  await expect(buildIndexes('postgres://x', output, never, { build: async () => { throw away }, ...fast(), awayMs: 60_000 })).rejects.toBe(away)
  // what is no matter of the connection is not tried again
  let asked = 0
  await expect(buildIndexes('postgres://x', output, never, { build: async () => { asked++; throw new StoreError('login_refused', 'The login is wrong.') }, ...fast() })).rejects.toThrow('The login is wrong.')
  expect(asked).toBe(1)
})

test('whoever ends the command while it waits for the database ends it at once', async () => {
  const stop = new AbortController()
  const answer = buildIndexes('postgres://x', paper().output, stop.signal, { build: async () => { throw new StoreError('unreachable', 'The database does not answer.') } })
  await Bun.sleep(20)
  stop.abort()
  const begun = performance.now()
  await answer.catch(() => {})
  expect(performance.now() - begun).toBeLessThan(500)
})

test('beside a Runtime it looks again and again, sooner after a failure, says how far it is once a minute, and ends with it', async () => {
  const lines: Array<[string, Record<string, unknown>]> = []
  const log = { info: (event: string, details = {}) => void lines.push([event, details]), warn: (event: string, details = {}) => void lines.push([event, details]) }
  const time = fast()
  let round = 0
  const all = Promise.withResolvers<void>()
  const build = async (_url: string, { onBegin, onProgress, onMade, signal }: BuildOptions): Promise<IndexesMade> => {
    round++
    if (round === 1) throw new StoreError('unreachable', 'The database does not answer.')
    if (round === 2) return made({ left: [NEAR], problem: 'SQLSTATE 53100' })
    if (round === 3) {
      onBegin!({ index: NEAR, vectors: 1000, memory: GB, wants: 2 * GB, helpers: 1 })
      for (let ms = 10_000; ms <= 180_000; ms += 10_000) onProgress!({ index: NEAR, percent: Math.floor(ms / 2000), waits: false, byAnother: false, ms })
      onMade!(NEAR, 181_000)
      return made({ made: [NEAR] })
    }
    if (round === 4) return made()
    all.resolve()
    await new Promise<void>((resolve) => signal!.addEventListener('abort', () => resolve(), { once: true }))
    return made({ left: [NEAR] })
  }
  const part = indexesPart({ ownerUrl: 'postgres://x', log: log as never, clock: time.clock, build })
  await part.start()
  await all.promise
  await part.stop(new Date())
  expect(time.waited).toEqual([60_000, 60_000, 600_000, 600_000])
  expect(lines.map(([event]) => event)).toEqual(['search_index_not_made', 'search_index_not_made', 'search_index_begun', 'search_index_goes_on', 'search_index_goes_on', 'search_index_goes_on', 'search_index_made'])
  expect(lines[0]![1]).toEqual({ why: 'unreachable', again_in_ms: 60_000 })
  expect(lines[1]![1]).toEqual({ indexes: NEAR, why: 'SQLSTATE 53100', again_in_ms: 60_000 })
  expect(lines[2]![1]).toMatchObject({ slow_because: expect.stringContaining('2.0 GB') })
  expect(lines.slice(3, 6).map(([, { percent }]) => percent)).toEqual([30, 60, 90])
  expect(lines[6]![1]).toEqual({ index: NEAR, seconds: 181 })
})
