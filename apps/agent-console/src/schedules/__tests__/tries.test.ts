/** "When it fails, try again" in the form of a schedule: what is saved of it, what is left to the package, what is missing, and the same in words (STP-5, #2173). */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { beginsOf, CLOCKS, mayBegin, PAUSES, readTries, SPANS, type TriesDraft, triesDraft, triesWords, type TryAgain, wholeTries } from '../tries.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const draft = (part: Partial<TriesDraft> = {}): TriesDraft => ({ ...triesDraft(null), times: 3, ...part })
const problems = (one: TriesDraft) => Object.fromEntries(readTries(one, null, null).problems)

describe('what is saved', () => {
  test('whoever switches it on has what the page has drawn', () => {
    expect(readTries(draft(), null, null)).toEqual({ value: { times: 3, pause: '30m', longer: true }, problems: new Map() })
    expect(readTries(draft({ notAfter: '06:00', isAny: true, tellEach: true, longer: false }), null, null).value).toEqual({ times: 3, pause: '30m', notAfter: '06:00', errors: ['any'], tellEach: true })
    expect(readTries(draft({ failures: ['time_up'] }), null, null).value).toEqual({ times: 3, pause: '30m', longer: true, errors: ['time_up'] })
  })

  test('a schedule for which nobody wants it keeps nothing, and one of a package says that it is never', () => {
    expect(readTries(triesDraft(null), null, null).value).toBeUndefined()
    expect(readTries(triesDraft(null), null, { times: 0 }).value).toBeUndefined()
    expect(readTries(triesDraft(null), 'from_start', { times: 3 }).value).toEqual({ times: 0 })
  })

  test('what the package says already is not written once more, in whichever way it says it', () => {
    const ofPackage: TryAgain = { times: 3, longer: false, errors: ['time_up', 'system_away'] }
    expect(readTries(triesDraft(ofPackage), null, ofPackage).value).toBeUndefined()
    expect(readTries(triesDraft({ times: 3, pause: '30m', begins: 'from_start' }), 'from_start', ofPackage).value).toBeUndefined()
    expect(readTries({ ...triesDraft(ofPackage), begins: 'unchanged' }, 'from_start', ofPackage).value).toEqual({ times: 3, pause: '30m', begins: 'unchanged' })
  })

  // that the Runtime takes them is a test in the browser (`e2e/tries.e2e.ts`)
  test('comes back the same, whatever is chosen', () => {
    for (const pause of PAUSES) for (const longer of [true, false]) for (const notAfter of ['', ...SPANS, ...CLOCKS, '05:45', '3d']) {
      const { value } = readTries(draft({ pause, longer, notAfter }), null, null)
      expect(wholeTries(triesDraft(value!))).toEqual(wholeTries(draft({ pause, longer, notAfter })))
    }
  })

  test('how a try begins is the word of the package, and an area says no more than it', () => {
    expect([null, 'from_start', 'from_failed_step'].map((safe) => beginsOf({ begins: null }, safe as null))).toEqual(['unchanged', 'from_start', 'from_failed_step'])
    // the package has said more once, and a newer one says less
    expect(beginsOf({ begins: 'from_start' }, null)).toBe('unchanged')
    expect(beginsOf({ begins: 'unchanged' }, 'from_start')).toBe('unchanged')
    expect(mayBegin('from_failed_step', 'from_start')).toBe(false)
    expect(readTries(draft({ begins: 'from_start' }), null, null).value).not.toHaveProperty('begins')
  })
})

test('what is missing stands at its place', () => {
  expect(problems(draft({ failures: [] }))).toEqual({ 'tryAgain.errors': 'schedules.tries.errors.missing' })
  for (const notAfter of ['', '6', '24:00', '06:60']) expect([notAfter, problems(draft({ isOwnClock: true, notAfter }))]).toEqual([notAfter, { 'tryAgain.notAfter': 'schedules.tries.clock.missing' }])
  expect(problems(draft({ isOwnClock: true, notAfter: '05:45' }))).toEqual({})
  // nothing of it counts while it is off
  expect(problems(draft({ times: 0, failures: [], isOwnClock: true }))).toEqual({})
})

test('whether something is changed: the way in which it was chosen does not count', () => {
  expect(wholeTries(draft({ notAfter: '06:00', isOwnClock: true }))).toEqual(wholeTries(draft({ notAfter: '06:00' })))
  expect(wholeTries(draft({ failures: ['time_up', 'system_away'] }))).toEqual(wholeTries(draft()))
  expect(wholeTries(draft({ isAny: true }))).not.toEqual(wholeTries(draft()))
  expect(wholeTries(draft({ times: 0, pause: '1h' }))).toEqual(wholeTries(triesDraft(null)))
  expect(wholeTries(draft({ longer: false }))).not.toEqual(wholeTries(draft()))
})

test('the same in one line, in both languages', () => {
  const say = (value: TryAgain | null, safe?: null | 'from_failed_step') => [en, de].map((texts) => triesWords(texts, value, safe))
  expect(say(null)).toEqual([null, null])
  expect(say({ times: 0, pause: '1h' })).toEqual(['not tried again when it fails', 'bei einem Fehler nicht noch einmal versucht'])
  expect(say({ times: 3, longer: true, notAfter: '06:00' }, null)).toEqual([
    'tried again up to 3 times when it fails, first after 30 minutes, then later each time, not after 06:00, when a system was away or the time was up, only when nothing was changed outside',
    'bei einem Fehler bis zu 3-mal noch einmal versucht, zuerst nach 30 Minuten, dann jedes Mal später, nicht nach 06:00, wenn ein System nicht erreichbar oder die Zeit um war, nur wenn außerhalb noch nichts geändert wurde',
  ])
  // one more try is never "later each time"
  expect(say({ times: 1, longer: true, pause: '24h', notAfter: '4h', errors: ['time_up'] }, 'from_failed_step')[0]).toBe('tried again once when it fails, 24 hours later, at most 4 hours after its time, when the time was up, from the step that failed')
  expect(say({ times: 2, pause: '90s', errors: ['system_away'] })[1]).toBe('bei einem Fehler bis zu 2-mal noch einmal versucht, 90 Sekunden später, wenn ein System nicht erreichbar war')
})
