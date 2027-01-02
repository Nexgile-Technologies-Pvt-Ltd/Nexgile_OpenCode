/** The cases that wait at a stop (docs/agents/stops.md#cases-that-wait): what the page says about each of them, and the limits of the Runtime. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { textsOf } from '../../i18n/all.ts'
import { stoppedPath } from '../paths.ts'
import { todayWords } from '../VersionWays.tsx'
import { type CaseAtStop, endsSoon, MOST_TICKED, saidWords } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const { paths } = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/runtime-openapi.json'), 'utf8'))
const bodyOf = (path: string) => paths[`/api/v1/areas/{area}/stops/{stop}/cases/${path}`].post.requestBody.content['application/json'].schema.properties
const said = (over: Partial<NonNullable<CaseAtStop['said']>> = {}): Pick<CaseAtStop, 'said'> => ({
  said: { release: 'today', passes: true, by: { id: 'p', name: 'Olga' }, at: '2027-02-03T09:00:00Z', why: 'It is right.', state: 'on_its_way', again: '2027-02-03T09:00:00Z', problem: null, step: null, ...over },
})
const at = (): string => '3 Feb, 10:10'

test('the page has an address for each of its lists, and names only what is not usual', () => {
  expect([stoppedPath('a b', 's1'), stoppedPath('finance', 's1', { list: 'waiting' }), stoppedPath('finance', 's1', { list: 'late', after: 'x y' })]).toEqual(['areas/a%20b/runs/stopped/s1', 'areas/finance/runs/stopped/s1', 'areas/finance/runs/stopped/s1?list=late&after=x+y'])
})

test('nobody ticks more than the Runtime takes at once', () => {
  expect([bodyOf('go').runs.maxItems, bodyOf('by-hand').runs.maxItems]).toEqual([MOST_TICKED, MOST_TICKED])
})

test('a case ends soon when it does not reach the next morning', () => {
  const now = Date.parse('2027-02-03T09:00:00Z')
  const soon = (deadline: string | null): boolean => endsSoon({ deadline }, now)
  expect([soon(null), soon('2027-02-03T08:59:00Z'), soon('2027-02-04T09:00:00Z'), soon('2027-02-04T09:00:01Z')]).toEqual([false, true, true, false])
})

test('the version of today stands alone, or with its package where there are several', () => {
  expect(todayWords({ today: [{ package: 'letters', version: '1.3.0' }] })).toBe('1.3.0')
  expect(todayWords({ today: [{ package: 'letters', version: '1.3.0' }, { package: 'returns', version: '2.0.1' }] })).toBe('1.3.0 (letters), 2.0.1 (returns)')
})

describe('what was decided about a case', () => {
  test('is not said when nobody has said anything, or when it is done', () => {
    expect([saidWords(en, { said: null }, at), saidWords(en, said({ state: 'done', again: null }), at)]).toEqual([null, null])
  })
  test('is on its way, or is tried again at a time that is said', () => {
    expect(saidWords(en, said(), at)).toEqual({ text: 'Goes on in a moment.', asks: false })
    expect(saidWords(en, said({ problem: 'runtime_full' }), at)).toEqual({ text: 'Tried again on 3 Feb, 10:10. The storage of this Runtime is full, so nothing new begins. An administrator can make room.', asks: false })
    expect(saidWords(en, said({ problem: 'budget_over' }), at)!.text).toBe('Tried again on 3 Feb, 10:10. A budget is used up, so nothing new begins.')
    // a word of a newer Runtime, or no word at all
    expect(saidWords(en, said({ problem: 'failed' }), at)!.text).toBe('Tried again on 3 Feb, 10:10. Something went wrong on the way.')
  })
  test('asks for a person where it cannot be done, and names the step as its package calls it', () => {
    expect(saidWords(en, said({ state: 'not_possible', again: null, problem: 'steps_differ', step: 'fi\u202Erst' }), at)).toEqual({
      text: 'It cannot go on with the version of today, so it waits for your decision. It does something else at “fi[U+202E]rst”, so what the run before has found there does not hold for it.', asks: true,
    })
    expect(saidWords(de, said({ state: 'not_possible', again: null, problem: 'in_their_name' }), at)).toMatchObject({ asks: true, text: expect.stringContaining('im Namen') })
  })
})
