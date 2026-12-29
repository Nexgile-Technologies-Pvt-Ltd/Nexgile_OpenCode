/** The words for projects that go to other organisations (LIB-4): each thing that the service can say has a sentence of its own. */
import { describe, expect, test } from 'bun:test'
import { FEWEST_TESTS, LICENCES_FOR_OTHERS, NOTES_FOR_OTHERS, STOPS_FOR_OTHERS } from '@nexgile/agent-spec/for-others'
import { INDUSTRIES } from '@nexgile/agent-spec/app-store'
import { STUDIO_GIVEN_LICENCES, STUDIO_GIVEN_NOTES, STUDIO_GIVEN_REPORTS, STUDIO_GIVEN_STOPS, STUDIO_INDUSTRIES } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { givenProblem, givenRefusalOf, LICENCE_WORDS, NOTE_WORDS, REPORT_WORDS, STOP_WORDS } from '../given-words'

const STRINGS_EN = en as Readonly<Record<string, string>>
const refused = (status: number, code: string, details: object) => Object.assign(new Error('English words of the service'), { status, code, details })

describe('the words', () => {
  test('the page, the service and the program know the same things', () => {
    expect(Object.keys(STOP_WORDS).sort()).toEqual([...STUDIO_GIVEN_STOPS].sort())
    expect(Object.keys(NOTE_WORDS).sort()).toEqual([...STUDIO_GIVEN_NOTES].sort())
    for (const code of STOPS_FOR_OTHERS) expect(STUDIO_GIVEN_STOPS).toContain(code)
    for (const code of NOTES_FOR_OTHERS) expect(STUDIO_GIVEN_NOTES).toContain(code)
    expect(Object.keys(LICENCE_WORDS).sort()).toEqual([...LICENCES_FOR_OTHERS].sort())
    expect([...STUDIO_GIVEN_LICENCES].sort()).toEqual([...LICENCES_FOR_OTHERS].sort())
    expect([...STUDIO_INDUSTRIES].sort()).toEqual([...INDUSTRIES].sort())
    expect(Object.keys(REPORT_WORDS).sort()).toEqual([...STUDIO_GIVEN_REPORTS].sort())
  })
  test('no place with a secret repeats it', () => {
    expect(STRINGS_EN[STOP_WORDS.secret]).not.toContain('{{text}}')
    expect(STRINGS_EN[STOP_WORDS.unseen]).not.toContain('{{text}}')
  })
  test('how many tests others need is the number that the program counts to', () => {
    expect(STRINGS_EN[STOP_WORDS.few_tests]).toContain(`at least ${FEWEST_TESTS}`)
  })
})

describe('why something was refused', () => {
  const REASONS = ['not_allowed', 'withdrawn', 'not_approved', 'waiting', 'nothing_new', 'personal_space', 'own_work', 'taken_back', 'answered', 'decided']
  test('each reason has a sentence, and no two have the same', () => {
    const keys = REASONS.map((reason) => givenProblem(null, refused(409, 'conflict', { reason, number: 3 })))
    for (const { key, isRefusal } of keys) {
      expect(isRefusal).toBe(true)
      expect(STRINGS_EN[key], key).toBeString()
      expect(key).toStartWith('studio.gift.')
    }
    expect(new Set(keys.map(({ key }) => key)).size).toBe(REASONS.length)
  })
  test('a limit names its number', () => {
    for (const limit of ['studio_given_projects', 'studio_given_bytes', 'studio_given_check', 'studio_given_reports']) expect(givenProblem(null, refused(409, 'limit_reached', { limit, max: 50 }))).toMatchObject({ isRefusal: true, values: { max: '50' } })
  })
  test('the places come with it, and something else is no such refusal', () => {
    const places = [{ code: 'person', file: 'documents/letter.md', line: 3, text: 'somebody@company.com' }]
    const error = refused(400, 'validation_failed', { reason: 'not_for_others', places, total: 1 })
    expect(givenRefusalOf(error)).toEqual({ reason: 'not_for_others', places: places as never, total: 1 })
    expect(givenProblem(null, error)).toMatchObject({ key: 'studio.gift.refused.found', values: { count: 1, number: '1' } })
    expect(givenRefusalOf(refused(400, 'validation_failed', { issues: [] }))).toBeNull()
    expect(givenRefusalOf(refused(409, 'conflict', { reason: 'not_for_others', places, total: 1 }))).toBeNull()
  })
  test('what the store itself says goes on being said', () => {
    expect(givenProblem(null, refused(404, 'not_found', {})).key).toBe('studio.store.refused.gone')
  })
})
