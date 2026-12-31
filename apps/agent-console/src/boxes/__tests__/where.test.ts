/** What stands beside each place: for every state of the own service and every state of the place outside, each line says one thing, and never two that cannot both be. */
import { describe, expect, test } from 'bun:test'
import { type Does, inUse, type Own, ownDoes, type Place, placeDoes, TONES } from '../where.ts'

const place = (now: null | { uses: 'first' | 'steps_in'; works?: boolean }, forbiddenBy: string | null = null) =>
  ({ id: 'e2b', now: now && { uses: now.uses, state: now.works === undefined ? null : { works: now.works } }, forbiddenBy }) as unknown as Place
const own = (is: Own['is']): Own => ({ is, why: null }) as Own

/** The own service, the place, and what stands at each of the two. */
const CASES: Array<[Own['is'], Place, Does, Does]> = [
  ['works', place(null), 'used', 'off'],
  ['works', place({ uses: 'first' }), 'stepsIn', 'first'],
  ['works', place({ uses: 'steps_in' }), 'first', 'stepsIn'],
  ['works', place({ uses: 'first', works: true }), 'stepsIn', 'first'],
  ['works', place({ uses: 'first', works: false }), 'stepsIn', 'broken'],
  ['works', place({ uses: 'first' }, 'the organisation'), 'used', 'forbidden'],
  ['works', place(null, 'the organisation'), 'used', 'forbidden'],
  ['off', place({ uses: 'steps_in' }), 'broken', 'stepsIn'],
  ['off', place(null), 'broken', 'off'],
  ['silent', place({ uses: 'steps_in' }), 'silent', 'stepsIn'],
  ['none', place({ uses: 'first' }), 'none', 'used'],
  ['none', place({ uses: 'steps_in' }), 'none', 'used'],
  ['none', place({ uses: 'steps_in', works: false }), 'none', 'broken'],
  ['none', place(null), 'none', 'off'],
  ['none', place({ uses: 'first' }, 'the organisation'), 'none', 'forbidden'],
]
describe('what each line says', () => {
  for (const [is, there, ofOwn, ofPlace] of CASES) {
    test(`own ${is}, outside ${JSON.stringify(there.now)}${there.forbiddenBy ? ' forbidden' : ''}: ${ofOwn} and ${ofPlace}`, () => {
      expect([ownDoes(own(is), [there]), placeDoes(there, own(is))]).toEqual([ofOwn, ofPlace])
    })
  }
  test('a card without an own service has the place as the one that is used', () => {
    expect(placeDoes(place({ uses: 'steps_in' }), null)).toBe('used')
  })
  test('nothing that is off, forbidden or away has the colour of what works', () => {
    expect(Object.entries(TONES).filter(([, tone]) => tone === 'good').map(([does]) => does)).toEqual(['used', 'first'])
  })
  test('one that is forbidden since is not in use, whatever its setting says', () => {
    expect(inUse([place({ uses: 'first' }, 'the organisation')])).toBeNull()
    expect(inUse([place(null), place({ uses: 'first' })])).toMatchObject({ now: { uses: 'first' } })
  })
})
