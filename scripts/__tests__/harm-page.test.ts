/**
 * Harmful content (SAF-4) in two places: the page of the Console has one choice for a subject, and the Runtime a rule for each level in each place. The
 * rules of the Runtime are asked themselves, so both mean the same. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import {
  AT_FIRST, changesOf, type Choice, CHOICES, contentWith, harmIn, type HarmSetting, isTooLoose, letsMoreThrough, type Levels, levelsOf, looksAtAll, placesOf, RULES, SUBJECTS, withLevels,
} from '../../apps/agent-console/src/pages/harm.ts'
import { DEFAULT_CONTENT_POLICY, DEFAULT_HARM_POLICY, joinPolicies, looserPlaces, parseContentPolicy, writeContentPolicy } from '../../packages/agent-runtime/src/content-checks/index.ts'

const NAMES = Object.keys(CHOICES) as Choice[]
const EACH: Levels[] = RULES.flatMap((low) => RULES.flatMap((medium) => RULES.map((high) => ({ low, medium, high })))).filter(({ low, medium, high }) => RULES.indexOf(low) <= RULES.indexOf(medium) && RULES.indexOf(medium) <= RULES.indexOf(high))
const policyOf = (setting: HarmSetting | null) => parseContentPolicy(setting === null ? {} : contentWith({}, setting))
/** As the Runtime sends it. */
const sent = (setting: HarmSetting) => writeContentPolicy(policyOf(setting))

describe('one choice for a subject', () => {
  test('every choice of every subject goes to the Runtime and comes back as the same', () => {
    for (const subject of SUBJECTS) {
      for (const levels of EACH) {
        const setting = withLevels(AT_FIRST, subject, levels)
        const back = harmIn(sent(setting))!
        expect(back).toEqual(setting)
        expect(levelsOf(back.places, subject)).toEqual(levels)
        expect(placesOf(back.places, subject)).toEqual([])
        for (const other of SUBJECTS) if (other !== subject) expect(back.places.input[other]).toEqual(AT_FIRST.places.input[other])
      }
    }
  })

  test('what holds at first is what the Runtime takes for an area that only says "look"', () => {
    expect(policyOf(AT_FIRST).harm).toEqual(DEFAULT_HARM_POLICY)
    expect(changesOf(null, AT_FIRST)).toEqual([{ subject: 'self_harm' }])
    expect(looksAtAll(AT_FIRST)).toBe(true)
    expect(looksAtAll(withLevels(AT_FIRST, 'self_harm', CHOICES.let_through))).toBe(false)
  })

  test('everything else in the setting stays as it is, and nothing gets lost of what the file has', () => {
    const content = writeContentPolicy({ ...DEFAULT_CONTENT_POLICY, readable: ['Acme'], shownToPeople: ['name'] })
    const { harm, ...others } = contentWith(content, AT_FIRST)
    expect(others).toEqual(content)
    expect(harm).toEqual({ places: AT_FIRST.places, away: 'wait', tell: ['operator'] })
  })
})

describe('what the settings file says', () => {
  test('a choice that would let more through cannot be made, and every other one the Runtime takes', () => {
    for (const subject of SUBJECTS) {
      for (const inFile of NAMES) {
        const file = withLevels(AT_FIRST, subject, CHOICES[inFile])
        for (const name of NAMES) {
          const next = withLevels(file, subject, CHOICES[name], file)
          expect([subject, inFile, name, looserPlaces(policyOf(file), policyOf(next)).length > 0]).toEqual([subject, inFile, name, isTooLoose(file, subject, CHOICES[name])])
          if (!isTooLoose(file, subject, CHOICES[name])) expect(joinPolicies(policyOf(file), policyOf(next)).harm!.places).toEqual(next.places)
        }
      }
    }
    expect(isTooLoose(null, 'hate', CHOICES.let_through)).toBe(false)
  })

  test('the page asks for a second administrator where the Runtime does', () => {
    const settings: HarmSetting[] = [
      AT_FIRST, { ...AT_FIRST, away: 'go_on' }, { ...AT_FIRST, tell: ['approver'] }, { ...AT_FIRST, tell: ['operator', 'approver'] }, { ...AT_FIRST, says: { refused: { en: 'Please call us, and we help you.' } } },
      ...SUBJECTS.flatMap((subject) => NAMES.map((name) => withLevels(AT_FIRST, subject, CHOICES[name]))),
    ]
    for (const was of [null, ...settings]) for (const is of settings) expect(letsMoreThrough(was, is)).toBe(looserPlaces(policyOf(was), policyOf(is)).length > 0)
  })
})
