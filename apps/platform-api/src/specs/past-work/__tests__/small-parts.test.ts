/** PAS-1: which phase an item goes to, which merge a pull request brought in, what an agent is shown, and what the rest will cost. */
import { describe, expect, test } from 'bun:test'
import { PAST_WORK_LIMITS } from '@nexgile/platform-client'
import type { HostMergedRequest } from '../../repo-sync/git-host.ts'
import { CAREFUL_JOBS, estimateOf } from '../estimate.ts'
import { phaseTask, placed } from '../phasing.ts'
import { Features, worksToRead } from '../reading.ts'
import { requestsFound, type RequestSource } from '../requests.ts'
import type { ItemRow, PhaseRow, WaitingSource } from '../store.ts'

const day = (n: number) => new Date(Date.UTC(2022, 0, 1) + n * 86_400_000)
const item = (id: string, from: number): ItemRow => ({ id, phaseId: null, title: `Item ${id}`, featureId: null, featureName: null, from: day(from), to: day(from), gathered: false })
const phase = (id: string, from: number, to: number): PhaseRow => ({ id, name: `Phase ${id}`, from: day(from), to: day(to) })
const idsOf = (task: ReturnType<typeof phaseTask>) => task.sections.flatMap((s) => s.items.map((i) => i.id)).sort()

describe('which phase an item goes to', () => {
  test('without a phase all of them are asked about', () => {
    const task = phaseTask([item('a', 1), item('b', 2)], [], [])
    expect(task).toMatchObject({ direct: [], before: null, most: PAST_WORK_LIMITS.phases })
    expect(idsOf(task)).toEqual(['a', 'b'])
    expect(phaseTask([], [], []).sections).toEqual([])
  })

  test('what lies in a phase, or in the pause after it, goes there; what is newer may go on with the last one', () => {
    const phases = [phase('1', 10, 20), phase('2', 40, 50)]
    const news = Array.from({ length: 11 }, (_, i) => item(`new ${i + 10}`, 51 + i))
    const task = phaseTask([item('in', 10), item('pause', 30), item('end', 50), ...news], phases, [])
    expect(task.direct).toEqual([{ itemId: 'in', phaseId: '1' }, { itemId: 'pause', phaseId: '1' }, { itemId: 'end', phaseId: '2' }])
    expect(idsOf(task)).toEqual(news.map((i) => i.id))
    expect(task.before).toEqual(phases[1]!)
    // no more phases than the items can fill
    expect(task.most).toBe(3)
  })

  test('a few newer or older items are no phase: they go on with the one next to them, and nobody is asked', () => {
    const phases = [phase('1', 10, 20), phase('2', 40, 50)]
    const task = phaseTask([item('old', 1), ...[51, 52, 60, 90].map((at) => item(`new ${at}`, at))], phases, [])
    expect(task).toMatchObject({ sections: [], most: 0 })
    expect(task.direct).toEqual([{ itemId: 'old', phaseId: '1' }, ...[51, 52, 60, 90].map((at) => ({ itemId: `new ${at}`, phaseId: '2' }))])
  })

  test('what is older than the first phase comes first, and does not go on with one', () => {
    const olds = [1, 2, 3, 4, 5].map((at) => item(`old ${at}`, at))
    const task = phaseTask([...olds, item('new', 60)], [phase('1', 10, 20)], [])
    expect(idsOf(task)).toEqual(olds.map((i) => i.id))
    expect(task).toMatchObject({ before: null, most: 1 })
  })

  test('with ten phases nobody is asked: older items go to the first one and newer ones to the last', () => {
    const phases = Array.from({ length: PAST_WORK_LIMITS.phases }, (_, i) => phase(String(i), 10 + i * 10, 15 + i * 10))
    const task = phaseTask([item('old', 1), item('new', 900)], phases, [])
    expect(task).toMatchObject({ sections: [], most: 0 })
    expect(task.direct).toEqual([{ itemId: 'old', phaseId: '0' }, { itemId: 'new', phaseId: '9' }])
  })

  test('the first new phase goes on with the one before it when it has its name; no two have the same name', () => {
    const before = phase('1', 10, 20)
    const named = (name: string, ...items: string[]) => ({ name, items, from: day(30).getTime(), to: day(40).getTime() })
    const made = placed([named('phase 1', 'a'), named('Orders', 'b'), named('orders', 'c'), named('Orders', 'd'), named('Phase 1', 'e')], before, [before])
    expect(made.items[0]).toEqual({ itemId: 'a', phaseId: '1' })
    expect(made.phases.map((p) => p.name)).toEqual(['Orders', 'orders (2022)', 'Orders (2022, 2)', 'Phase 1 (2022)'])
    expect(made.items.slice(1).map((i) => i.phaseId)).toEqual(made.phases.map((p) => p.id))
    const long = 'x'.repeat(PAST_WORK_LIMITS.phaseNameChars)
    for (const p of placed([named(long, 'a'), named(long, 'b'), named(long, 'c')], null, []).phases) expect(p.name.length).toBeLessThanOrEqual(PAST_WORK_LIMITS.phaseNameChars)
  })
})

describe('which merge a pull request brought in', () => {
  const source = (id: string, message: string, requestNumber: number | null, sha = id.repeat(40)): RequestSource => ({ id, sha, requestNumber, name: null, raw: { message, subjects: [], isMerge: false, joins: 0, commits: 1, fileCount: 1, request: null } })
  const request = (number: number, title: string, more: Partial<HostMergedRequest> = {}): HostMergedRequest => ({ number, name: `#${number}`, title, body: '', url: `https://github.test/a/b/pull/${number}`, people: [], mergedAt: day(1), commit: null, ...more }) as HostMergedRequest
  const found = (sources: RequestSource[], requests: HostMergedRequest[]) => requestsFound(sources, requests).map((f) => [f.id, f.requestNumber])

  test('by its commit, also by the first 12 characters of it, whatever the number says', () => {
    expect(found([source('a', 'Basket', null)], [request(7, 'Another title', { commit: 'A'.repeat(40) })])).toEqual([['a', 7]])
    expect(found([source('a', 'Basket', null)], [request(7, 'Another title', { commit: 'a'.repeat(12) })])).toEqual([['a', 7]])
    expect(found([source('a', 'Basket', null)], [request(7, 'Another title', { commit: `${'a'.repeat(12)}${'b'.repeat(28)}` })])).toEqual([])
  })

  test('by its number where the host wrote the line or the titles are the same, and not where the number may be an issue', () => {
    expect(found([source('a', 'Merge pull request #7 from acme/x', 7)], [request(7, 'Basket')])).toEqual([['a', 7]])
    expect(found([source('a', 'Basket with a sum (#7)', 7)], [request(7, 'Basket with a sum')])).toEqual([['a', 7]])
    expect(found([source('a', 'Repair the crash of issue (#7)', 7)], [request(7, 'Basket with a sum')])).toEqual([])
    expect(found([source('a', 'Something (#7)', 7)], [request(7, '')])).toEqual([])
    expect(found([source('a', 'Basket (#7)', 7), source('b', 'Basket (#7)', 7)], [request(7, 'Basket')])).toEqual([['a', 7]])
  })

  test('people are out of its texts, and an address that is none is not kept', () => {
    const [one] = requestsFound([source('a', 'Merge pull request #7 from acme/x', 7)], [request(7, 'Basket, as Rita Reviewer wants it', { people: ['Rita Reviewer'], body: 'Ask rita@acme.test', url: 'javascript:alert(1)' })])
    expect(JSON.stringify(one)).not.toMatch(/Rita|acme\.test|javascript/)
    expect(one!.raw.request!.title).toContain('Basket')
  })
})

describe('what an agent is shown', () => {
  const features = new Features(
    [{ id: 'f1', title: 'Basket', above: null }, { id: 'f2', title: 'Vouchers', above: 'Basket' }],
    [{ documentId: 'f1', connectionId: 'shop', path: '/src/basket/' }, { documentId: 'f2', connectionId: null, path: 'src/basket/voucher.ts' }],
  )
  const source = (id: string, more: Partial<WaitingSource> = {}): WaitingSource => ({ id, bundle: id, kind: 'commit', at: day(1), title: `Work ${id}`, note: '', files: [], connectionId: 'shop', ...more })

  test('features have a key, the one above them, and the folders of their code', () => {
    expect(features.list).toEqual([
      { id: 'f1', key: 'F1', name: 'Basket', title: 'Basket', places: ['src/basket'] },
      { id: 'f2', key: 'F2', name: 'Vouchers', title: 'Vouchers (part of Basket)', places: ['src/basket'] },
    ])
  })

  test('the nearest place says whose code a file is, and a place in another repository does not', () => {
    expect(features.near([{ connectionId: 'shop', path: 'src/basket/voucher.ts' }])).toEqual(['F2'])
    expect(features.near([{ connectionId: 'shop', path: 'src/basket/deep/sum.ts' }])).toEqual(['F1'])
    expect(features.near([{ connectionId: 'api', path: 'src/basket/sum.ts' }])).toEqual([])
    expect(features.near([{ connectionId: 'shop', path: 'src/basketball.ts' }])).toEqual([])
    expect(features.near([])).toEqual([])
  })

  test('the oldest first, each bundle once, with the titles of its tickets beside it', () => {
    const { works, bundles } = worksToRead([source('b', { at: day(9) }), source('a', { files: ['src/basket/a.ts'], note: 'More of it' }), source('t', { bundle: 'a', kind: 'ticket', connectionId: null, title: 'Keep the basket' }), source('z', { kind: 'ticket', connectionId: null, at: day(3), title: 'Train the clerks' })], features)
    expect(works.map((w) => [w.key, w.day, w.titles, w.tickets, w.near])).toEqual([
      ['W1', '2022-01-02', ['Work a'], ['Keep the basket'], ['F1']],
      ['W2', '2022-01-04', ['Train the clerks'], [], []],
      ['W3', '2022-01-10', ['Work b'], [], []],
    ])
    expect(works[0]!.note).toBe('More of it')
    expect([...bundles]).toEqual([['W1', 'a'], ['W2', 'z'], ['W3', 'b']])
  })

  test('what was taken back and made again is told as what is there today, and not by the "wip" beside it', () => {
    const parts = [
      source('a', { title: 'Pay the deposit by card' }),
      source('b', { bundle: 'a', at: day(2), title: 'Revert "Pay the deposit by card (#10)"', note: 'This reverts commit 1f2e3d4.' }),
      source('c', { bundle: 'a', at: day(3), title: 'wip' }),
      source('d', { bundle: 'a', at: day(5), title: 'Pay the deposit by card', note: 'With the new provider' }),
    ]
    expect(worksToRead(parts, features).works).toMatchObject([{ titles: ['Pay the deposit by card'], note: 'With the new provider' }])
    // where nothing else is known, that is what happened
    expect(worksToRead([source('b', { title: 'Revert "Points for guests"' })], features).works[0]!.titles).toEqual(['Revert "Points for guests"'])
    expect(worksToRead([source('b', { title: 'wip' })], features).works[0]!.titles).toEqual(['wip'])
  })

  test('many files are told as their folders', () => {
    const files = Array.from({ length: 40 }, (_, i) => `src/${i % 2 === 0 ? 'orders' : 'mail'}/${i}.ts`)
    expect([...worksToRead([source('a', { files })], features).works[0]!.places].sort()).toEqual(['src/mail', 'src/orders'])
  })
})

describe('what the rest will cost', () => {
  const guess = (works: number, carefulJobs = CAREFUL_JOBS) => estimateOf(works, [], carefulJobs, null)!
  test('nothing for nothing, more for more, and never upside down', () => {
    expect(estimateOf(0, [], CAREFUL_JOBS, 1e-6)).toBeNull()
    let before = 0
    for (const works of [1, 50, 5_000, 20_000]) {
      const { lowUsd, highUsd } = guess(works)
      expect(lowUsd).toBeGreaterThan(0)
      expect(highUsd).toBeGreaterThanOrEqual(lowUsd)
      expect(highUsd).toBeGreaterThanOrEqual(before)
      before = highUsd
    }
  })

  const job = { works: 100, costUsd: 0.1, careful: true }
  test('three jobs that ended say it, two do not', () => {
    expect(estimateOf(1_000, [job, job, job], CAREFUL_JOBS, 1e-6)).toEqual({ lowUsd: 0.77, highUsd: 1.43 })
    expect(estimateOf(1_000, [job, job], CAREFUL_JOBS, 1e-6)).toEqual(estimateOf(1_000, [], CAREFUL_JOBS, 1e-6))
  })

  test('what is settled at once costs less, also before the first of these ended', () => {
    const [careful, quick] = [guess(5_000, 100), guess(5_000, 0)]
    expect(quick.highUsd).toBeLessThan(careful.highUsd / 3)
    expect(guess(5_000, 20).highUsd).toBeWithin(quick.highUsd, careful.highUsd)
    // 1,200 of them may still be thought about, and the other 8,800 not
    const [some, none] = [estimateOf(10_000, [job, job, job], 10, null)!, estimateOf(10_000, [job, job, job], 0, null)!]
    expect(some.lowUsd - none.lowUsd).toBeCloseTo(1_200 * 0.001 * 0.7 * 0.95 * 1.1, 1)
    const fast = { works: 100, costUsd: 0.004, careful: false }
    expect(estimateOf(10_000, [job, job, job, fast, fast, fast], 0, null)).toEqual({ lowUsd: 0.31, highUsd: 0.58 })
  })
})
