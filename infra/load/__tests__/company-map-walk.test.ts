/** The parts of the walk over the company map (PRV-4) that need no program: sizes, troubles, the numbers of chance, and the page. */
import { expect, test } from 'bun:test'
import { endOf } from '../company-map/ask.ts'
import { numbersFrom } from '../company-map/load.ts'
import { linesOf, pageOf } from '../company-map/page.ts'
import { ORDER, TROUBLES } from '../company-map/troubles.ts'
import type { MapRun } from '../company-map/walk.ts'
import { FULL, sizeAt } from '../company-map/world.ts'
import { breaksOf, sizeOf, troublesOf } from '../scenarios/M1-company-map.ts'
import { timesOf } from '../specs/measure.ts'

test('the full size is the one of the issue, and a small one has something of each part', () => {
  expect(sizeAt(1)).toEqual(FULL)
  expect(FULL).toEqual({ people: 50, schedules: 200, drafts: 5, programs: 10, company: 'small' })
  expect(sizeAt(1, 'full')).toEqual({ ...FULL, company: 'full' })
  // each of the three kinds of rights is there more than once
  expect(sizeAt(0.01)).toEqual({ people: 6, schedules: 12, drafts: 1, programs: 2, company: 'small' })
})

test('each trouble comes alone, and then two at a time', () => {
  expect(ORDER.filter((ids) => ids.length === 1).map(([id]) => id!).sort()).toEqual(Object.keys(TROUBLES).sort() as never)
  expect(ORDER.filter((ids) => ids.length === 2).length).toBeGreaterThan(4)
  expect([troublesOf(undefined), troublesOf('none'), troublesOf('away;slow,database')]).toEqual([ORDER, [], [['away'], ['slow', 'database']]])
  expect(() => troublesOf('databse')).toThrow('COMPANY_MAP_TROUBLES names databse')
  expect([breaksOf(undefined), breaksOf(''), breaksOf('0'), breaksOf('20')]).toEqual([300, 300, 0, 20])
  expect([sizeOf(undefined), sizeOf(''), sizeOf('small'), sizeOf('full')]).toEqual(['small', 'small', 'small', 'full'])
  expect(() => sizeOf('ful')).toThrow('COMPANY_MAP_SIZE says ful')
  for (const wrong of ['many', '-1', '1.5', '1e3']) expect(() => breaksOf(wrong)).toThrow('COMPANY_MAP_BREAKS says')
})

test('the same numbers of chance come in each run', () => {
  const [one, same, other] = [numbersFrom(1), numbersFrom(1), numbersFrom(2)]
  const some = Array.from({ length: 50 }, () => one())
  expect(Array.from({ length: 50 }, () => same())).toEqual(some)
  expect(other()).not.toBe(some[0])
  expect(some.every((n) => n >= 0 && n < 1) && new Set(some).size > 45).toBe(true)
})

const times = (ms: number) => timesOf([ms])
const good: MapRun = {
  size: FULL, learned: { questions: 90, left: [] },
  quiet: {
    minutes: 30, asked: 4_000, without: [], wrong: [], one: times(400), two: times(2_900), three: times(3_100), twoOver: times(1_200), twoBetween: times(1_100), numbers: times(90), clock: times(41_000), drafts: { ended: 12, failed: 0, seconds: times(90) },
    memoryMb: { 'api-1': 600, worker: 400, closed: 900 }, grew: { 'api-1': 0.02, worker: null }, processors: { 'api-1': 0.6, worker: 0.3 }, closed: 9, connections: { sources: 70, platform: 50 },
  },
  troubles: [{ ids: ['away'], what: 'The ERP does not answer', comparison: { worksAfterMs: 900, afterMs: 2_000, differences: [] }, asked: 80, without: 9, wrong: [], sentences: [{ said: 'no: "ERP" gave <no> answer.', count: 9 }] }],
  broken: { breaks: 300, by: [{ what: 'a source is away', breaks: 300, answers: 500, sentences: 400 }], wrong: [] }, leaks: [], planted: [], left: [], restored: { tables: 20, rows: 9_000, seconds: 20, wrong: [] },
}
const bad = (run: MapRun) => linesOf(run).filter(({ isOk }) => !isOk).map(({ what }) => what)

test('what a person may not see is closed, and a table that a system closed to the account of its connection is no answer of that system', () => {
  const end = (message: string) => endOf({ result: 'none', card: null, no: { why: 'closed', message }, reasons: [] } as never).end
  expect(end('You may not ask one of the sources of this question any more, so there is no answer.')).toBe('closed')
  expect(end('"ERP" gave no answer, so there is none to the whole question. The account of the connection may not read this table or one of its columns.')).toBe('no')
})

test('a run is good only when nothing of it is bad, and each thing that is bad has its line', () => {
  expect(bad(good)).toEqual([])
  const { quiet, troubles: [away] } = good
  const withQuiet = (more: Partial<MapRun['quiet']>) => bad({ ...good, quiet: { ...quiet, ...more } })
  const withAway = (more: Partial<MapRun['troubles'][number]>) => bad({ ...good, troubles: [{ ...away!, ...more }] })
  expect(withQuiet({ twoOver: times(3_001) })).toEqual(['50 people at once'])
  expect(withQuiet({ twoOver: timesOf([]), two: timesOf([]) })).toEqual(['50 people at once'])
  expect(withQuiet({ without: ['x'] })).toEqual(['Questions without an answer, with nothing broken'])
  expect(withQuiet({ wrong: ['x'] })).toEqual(['Answers that are not the known one'])
  expect(withQuiet({ clock: timesOf([]) })).toEqual(['200 kept answers at the full hour'])
  expect(withQuiet({ drafts: { ...quiet.drafts, failed: 1 } })).toEqual(['5 drafts at once'])
  expect(withQuiet({ grew: { 'api-1': 0.11 } })).toEqual(['Memory after 30 minutes'])
  for (const comparison of [{ worksAfterMs: null, afterMs: 1, differences: [] }, { worksAfterMs: 31_000, afterMs: 31_000, differences: [] }, { worksAfterMs: 1, afterMs: null, differences: [{ what: 'a statement', count: 2, example: 'x' }] }]) {
    expect(withAway({ comparison })).toEqual(['The ERP does not answer'])
  }
  expect(withAway({ wrong: ['another answer'] })).toEqual(['The ERP does not answer'])
  expect(bad({ ...good, broken: { ...good.broken!, wrong: ['half'] }, leaks: ['x'], planted: ['x'], left: [{ what: 'a process', count: 1, example: 'x' }], restored: { ...good.restored, wrong: ['x'] } })).toEqual([
    'Broken in the middle', 'Answers to somebody of another organisation', 'Rows of a source that were kept', 'Left behind when nobody asks any more', 'Made anew out of its backup',
  ])
})

test('the page says it in words, and what somebody wrote is no part of it', () => {
  const page = pageOf(good, new Date('2027-01-04T08:00:00Z'))
  expect(page).toContain('p95 2.9 s over two sources, 1.2 s of it not in a source')
  expect(page).toContain('answers again after 900 ms')
  expect(page).toContain('0 half answers in 300 breaks')
  expect(page).toContain('&lt;no&gt;')
  expect(page).not.toContain('<no>')
  expect(page).not.toContain('What is wrong')
  expect(pageOf({ ...good, leaks: ['viewer: 1,204'] }, new Date())).toContain('viewer: 1,204')
})
