/** Rounds of judging (EVA-4): what is said before anybody pays, the address that says which runs are meant, and how a round stands in words. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { textsOf } from '../../../i18n/all.ts'
import { filterOf } from '../../../runs/filter.ts'
import { MOST_JUDGES } from '../../form.ts'
import { askedOf, judgePath, MOST_RUNS, MOST_TICKED, roundPath } from '../address.ts'
import { whichWords, workInWords } from '../which.ts'
import { aboutText, averageText, doneOf, enoughFor, expectedOf, groupOf, improvePath, isMuchLower, isOnAtFirst, leftOutOf, moreText, stateText } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const plain = (text: string): string => text.replaceAll(/[\u00a0\u202f]/g, ' ')
const askedIn = (path: string) => askedOf(new URL(path, 'http://x').searchParams)

describe('the address of the page to choose judges', () => {
  test('carries the filter, the agents and how many, and leaves out what is usual', () => {
    const filter = filterOf(new URLSearchParams('last=24h&state=failed'))
    const path = judgePath('finance', { filter, agents: [{ package: 'letters', agent: 'writer' }], judges: ['judge:letters/polite', 'ready:tone@1.0.0'], most: 200 })
    expect(path).toStartWith('areas/finance/quality/judge-runs?')
    expect(askedIn(path)).toEqual({ runs: null, filter, agents: [{ package: 'letters', agent: 'writer' }], judges: ['judge:letters/polite', 'ready:tone@1.0.0'], most: 200 })
    expect(askedIn(judgePath('finance', { filter, most: MOST_RUNS }))).toEqual({ runs: null, filter, agents: null, judges: null, most: MOST_RUNS })
    expect(judgePath('finance', { filter, most: MOST_RUNS })).not.toContain('most')
  })
  test('carries ticked runs, each once, and then no filter', () => {
    const runs = Array.from({ length: MOST_TICKED }, () => crypto.randomUUID())
    const path = judgePath('finance', { filter: filterOf(new URLSearchParams('state=failed')), runs })
    expect(path.length).toBeLessThan(8_000)
    expect(path).not.toContain('failed')
    expect(askedIn(path).runs).toEqual(runs)
    expect(askedIn('/x?runs=a,b,a, ,').runs).toEqual(['a', 'b'])
    expect(askedIn('/x?runs=,').runs).toBeNull()
  })
  test('what somebody typed wrong is as if it were not there', () => {
    for (const most of ['0', '501', '1000', '-1', '1.5', 'x', '']) expect([most, askedIn(`/x?most=${most}`).most]).toEqual([most, MOST_RUNS])
    for (const agents of ['letters', 'letters/', '/writer', 'a/b/c', '']) expect([agents, askedIn(`/x?agents=${agents}`).agents]).toEqual([agents, null])
    expect(askedIn('/x?runs=' + Array.from({ length: 600 }, (_, n) => n).join()).runs).toHaveLength(MOST_RUNS)
  })
  test('the page asks for as many runs as the Runtime takes', () => {
    const { paths } = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../../docs/agents/runtime-openapi.json'), 'utf8'))
    const { most, runs, judges } = paths['/api/v1/areas/{area}/quality/rounds'].post.requestBody.content['application/json'].schema.properties
    expect([most.maximum, runs.maxItems, judges.maxItems]).toEqual([MOST_RUNS, MOST_RUNS, MOST_JUDGES])
  })
  test('the address of a round has more in it only when there is more', () => {
    expect(roundPath('finance', 'one')).toBe('areas/finance/quality/rounds/one')
    expect(roundPath('finance', 'one', { judge: 'ready:tone@2' })).toBe('areas/finance/quality/rounds/one?judge=ready%3Atone%402')
  })
  test('the way to Studio names the Runtime and the package, however its address ends', () => {
    for (const address of ['https://studio.acme.test', 'https://studio.acme.test/']) expect(improvePath({ address, runtime: 'r-1' }, 'help desk')).toBe('https://studio.acme.test/improve-agent?runtime=r-1&package=help+desk')
  })
})

describe('before anybody pays', () => {
  const judge = (over = {}) => ({ costUsd: 0.02, tookMs: 30_000, model: 'one', role: 'judge' as const, ...over })
  test('the cost and the time of all judges together, each model once', () => {
    expect(expectedOf([judge(), judge({ model: 'two', costUsd: 0.01 }), judge({ costUsd: 0, tookMs: 5, model: null, role: null }), judge()] as never)).toEqual({ usd: expect.closeTo(0.05, 9), ms: 90_005, models: ['one', 'two'], hasProgram: true })
    expect(expectedOf([])).toEqual({ usd: 0, ms: 0, models: [], hasProgram: false })
  })
  test('one price that nobody knows makes the whole one unknown', () => {
    expect(expectedOf([judge(), judge({ costUsd: null })] as never).usd).toBeNull()
  })
  test('for how many runs the money is enough, and nothing when it is enough for all', () => {
    expect(enoughFor({ usd: 1 }, '1', 100)).toBeNull()
    expect(enoughFor({ usd: 1 }, '0.5', 100)).toBe(50)
    expect(enoughFor({ usd: 1 }, '0', 100)).toBe(0)
    expect(enoughFor({ usd: 1 }, '-0.2', 100)).toBe(0)
    // a hair too little is not enough for all of them
    expect(enoughFor({ usd: 1 }, '0.99999999', 100)).toBe(99)
    expect(enoughFor({ usd: 0.004 }, '0.003', 1)).toBe(0)
    expect(enoughFor({ usd: null }, '0', 100)).toBeNull()
    expect(enoughFor({ usd: 0 }, '0', 100)).toBeNull()
  })
  test('on at first is what judges here every day, if it can be asked, and each judge stands in its group', () => {
    const all = [{ id: 'a', isOfArea: true, problem: null }, { id: 'b', isOfArea: true, problem: 'no_judge' as const }, { id: 'c', isOfArea: false, problem: null }]
    expect(all.map((one) => isOnAtFirst(one, null))).toEqual([true, false, false])
    // a round that somebody wants again has its own judges and none of the others
    expect(all.map((one) => isOnAtFirst(one, ['c', 'b', 'gone']))).toEqual([false, false, true])
    expect(groupOf({ isOfArea: true, fits: 'offered', judge: { ready: 'tone', version: 1 } } as never)).toBe('sample')
    expect(groupOf({ isOfArea: false, fits: 'possible', judge: { package: 'letters', judge: 'polite' } } as never)).toBe('own')
    expect(groupOf({ isOfArea: false, fits: 'offered', judge: { ready: 'tone', version: 1 } } as never)).toBe('fitting')
    expect(groupOf({ isOfArea: false, fits: 'possible', judge: { ready: 'tone', version: 1 } } as never)).toBe('others')
  })
  test('times in words that promise no second', () => {
    expect([0, 1_400, 89_000, 90_000, 6 * 60_000, 89 * 60_000, 90 * 60_000, 3 * 3_600_000].map((ms) => aboutText('en', ms))).toEqual(['1 second', '1 second', '89 seconds', '2 minutes', '6 minutes', '89 minutes', '1.5 hours', '3 hours'])
    expect([0, 54_999, 55_000, 120_000, 91 * 60_000].map((ms) => moreText(en, ms))).toEqual(['less than a minute more', 'less than a minute more', '1 minute more', '2 minutes more', '2 hours more'])
    expect(moreText(de, 120_000)).toBe('noch 2 Minuten')
  })
})

describe('what came of it', () => {
  test('an average on five levels, of yes and no, and of a share', () => {
    expect(averageText('en', { least: 1, most: 5 }, 3.44)).toBe('3.4')
    expect(averageText('de', { least: 1, most: 5 }, 3.44)).toBe('3,4')
    expect(averageText('en', { least: 0, most: 1 }, 1)).toBe('0%')
    expect(averageText('en', { least: 0, most: 100 }, 3.84)).toBe('71%')
    expect(plain(averageText('de', { least: 0, most: 1 }, 5))).toBe('100 %')
  })
  test('much lower is what somebody should look at', () => {
    expect([[3.4, 4.5], [4.4, 4.4], [4.2, 4.5], [4.3, 4.5], [5, 4], [null, 4], [4, null]].map(([a, b]) => isMuchLower(a!, b!))).toEqual([true, false, true, false, false, false, false])
  })
  const round = (over = {}) => ({ state: 'working', isEnding: false, problem: null, leftMs: 120_000, pieces: 200, waits: 58, leftOver: 0, gone: 0, ...over }) as Parameters<typeof stateText>[1]
  test('how a round stands', () => {
    expect(doneOf(round())).toEqual({ done: 142, all: 200 })
    expect(stateText(en, round())).toBe('142 of 200, 2 minutes more')
    expect(stateText(de, round())).toBe('142 von 200, noch 2 Minuten')
    expect(stateText(en, round({ leftMs: null }))).toBe('142 of 200')
    expect(stateText(en, round({ isEnding: true }))).toBe('142 of 200, it stops')
    expect(stateText(en, round({ problem: 'money' }))).toBe('142 of 200, waits')
    expect(stateText(en, round({ state: 'done', waits: 0 }))).toBe('All 200 judged')
    expect(stateText(en, round({ state: 'done', waits: 0, gone: 3 }))).toBe('197 of 200 judged')
    expect(stateText(en, round({ state: 'done', waits: 0, pieces: 1 }))).toBe('1 judged')
    expect(stateText(en, round({ state: 'stopped', waits: 0, leftOver: 60 }))).toBe('Stopped after 140 of 200')
  })
  test('why runs are left out, the most frequent reason first', () => {
    expect(leftOutOf({ deleted: 2, at_work: 5 })).toEqual([{ why: 'at_work', count: 5 }, { why: 'deleted', count: 2 }])
    expect(leftOutOf({})).toEqual([])
  })
})

describe('which runs', () => {
  const which = (over = {}) => ({ filter: filterOf(new URLSearchParams('last=7d')), searched: false, found: 310, able: 310, runs: 200, ...over })
  test('in the words of the filter, with the lot when there are more', () => {
    expect(whichWords(en, which(), undefined, 'UTC')).toBe('Out of the filter “Last 7 days”: 310 runs, 200 of them by lot.')
    expect(whichWords(de, which({ found: 200, able: 200 }), undefined, 'UTC')).toBe('Aus dem Filter „Letzte 7 Tage“: 200 Läufe.')
    // some of them cannot be judged: that is no lot
    expect(whichWords(en, which({ able: 200 }), undefined, 'UTC')).toBe('Out of the filter “Last 7 days”: 310 runs.')
    expect(whichWords(en, which({ filter: null, found: 3, able: 3, runs: 3 }), undefined, 'UTC')).toBe('3 runs that somebody has ticked.')
  })
  test('what was searched for is said while somebody chooses, and afterwards only that there was something', () => {
    expect(whichWords(en, which({ filter: filterOf(new URLSearchParams('last=7d&search=INV-7')) }), undefined, 'UTC')).toContain('“INV-7”')
    expect(whichWords(en, which({ searched: true }), undefined, 'UTC')).toContain('a search whose words nobody keeps')
  })
  test('conversations without a name are told apart by their time', () => {
    const run = { subject: null, caseKey: '01a2', endedAt: '2026-12-30T20:25:00.000Z' }
    expect(workInWords(en, run, true, 'Europe/Berlin')).toBe('Conversation, 30 December 2026 at 21:25')
    expect(workInWords(en, run, false, 'UTC')).toBe('01a2')
    expect(workInWords(en, { ...run, subject: 'Refund' }, true, 'UTC')).toBe('Refund')
  })
})
