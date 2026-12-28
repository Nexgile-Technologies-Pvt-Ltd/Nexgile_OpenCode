/** One choice for a subject beside a setting with a rule for each level in each place, there and back. `scripts/__tests__/harm-page.test.ts` compares the page with the Runtime. */
import { describe, expect, test } from 'bun:test'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import {
  AT_FIRST, changesOf, type Choice, choiceOf, CHOICES, contentWith, harmIn, type HarmPlaces, type HarmRule, type HarmSetting, type Levels, LEVELS, levelsOf, placesOf, problemOfText, RULES, type Subject, SUBJECTS, withLevel,
  withLevels,
} from '../harm.ts'

const NAMES = Object.keys(CHOICES) as Choice[]
const EACH: Levels[] = RULES.flatMap((low) => RULES.flatMap((medium) => RULES.map((high) => ({ low, medium, high })))).filter(({ low, medium, high }) => RULES.indexOf(low) <= RULES.indexOf(medium) && RULES.indexOf(medium) <= RULES.indexOf(high))

describe('one choice for a subject', () => {
  test('each choice of the list is one, and only it', () => {
    for (const name of NAMES) expect(choiceOf(CHOICES[name])).toBe(name)
    expect(EACH.filter((levels) => choiceOf(levels) === null)).toHaveLength(EACH.length - NAMES.length)
  })

  test('what an agent writes about self-harm is noted, and never less than the settings file says', () => {
    expect(withLevels(AT_FIRST, 'self_harm', CHOICES.refuse_medium).places.to_system.self_harm).toEqual({ low: 'let_through', medium: 'note', high: 'note' })
    const file = { ...AT_FIRST, places: { ...AT_FIRST.places, to_system: { ...AT_FIRST.places.to_system, self_harm: CHOICES.ask_high } } } as HarmSetting
    const chosen = withLevels(file, 'self_harm', CHOICES.ask, file)
    expect(chosen.places.to_system.self_harm).toEqual({ low: 'note', medium: 'note', high: 'ask' })
    expect(placesOf(chosen.places, 'self_harm')).toEqual(['to_system'])
    expect(levelsOf(chosen.places, 'self_harm')).toEqual(CHOICES.ask)
  })

  test('a subject that is not the same everywhere has no one choice, and says where it has which', () => {
    const places: HarmPlaces = { ...AT_FIRST.places, to_system: { ...AT_FIRST.places.to_system, hate: CHOICES.refuse } }
    expect(levelsOf(places, 'hate')).toBeNull()
    expect(placesOf(places, 'hate')).toEqual(['to_system'])
    const model: HarmPlaces = { ...AT_FIRST.places, to_model: { ...AT_FIRST.places.to_model, hate: CHOICES.ask } }
    expect(levelsOf(model, 'hate')).toEqual(CHOICES.let_through)
    expect(placesOf(model, 'hate')).toEqual(['to_model'])
  })
})

test('a worse text is never treated with less care, whichever level somebody changes', () => {
  for (const levels of EACH) {
    for (const level of LEVELS) {
      for (const rule of RULES) {
        const next = withLevel(levels, level, rule)
        expect(next[level]).toBe(rule)
        expect(EACH).toContainEqual(next)
        if (levels[level] === rule) expect(next).toEqual(levels)
      }
    }
  }
})

describe('what is sent', () => {
  test('words of the area: only what somebody has written goes there', () => {
    const says = { self_harm: { de: 'Bitte rufen Sie uns gleich an: 0800.', en: 'Please call us at once: 0800.' }, refused: {} }
    const { harm } = contentWith({}, { ...AT_FIRST, says }) as { harm: { says: object } }
    expect(harm.says).toEqual({ self_harm: says.self_harm })
    expect(harmIn(contentWith({}, { ...AT_FIRST, says }))!.says).toEqual({ self_harm: says.self_harm })
  })

  test('a setting that says nothing of it, or something that this page does not know, is read without an error', () => {
    for (const nothing of [null, undefined, 'x', [], {}, { harm: null }, { harm: [] }]) expect(harmIn(nothing)).toBeNull()
    expect(harmIn({ harm: {} })).toEqual(AT_FIRST)
    expect(harmIn({ harm: { places: { input: { hate: 'burn', threats: { high: 'ask', other: 1 } } }, says: { refused: 3 }, tell: 'operator', away: 'x' } })).toEqual({
      ...AT_FIRST, places: { ...AT_FIRST.places, input: { ...AT_FIRST.places.input, threats: { low: 'let_through', medium: 'let_through', high: 'ask' } } },
    })
  })
})

test('what differs is named in the order of the page', () => {
  const next: HarmSetting = { ...withLevels(withLevels(AT_FIRST, 'threats', CHOICES.refuse), 'hate', CHOICES.note), away: 'go_on', tell: ['approver'], says: { refused: { en: 'x' } } }
  expect(changesOf(AT_FIRST, next)).toEqual([{ subject: 'hate' }, { subject: 'threats' }, 'away', 'tell', { answer: 'refused' }])
  expect(changesOf(AT_FIRST, { ...AT_FIRST, tell: [...AT_FIRST.tell] })).toEqual([])
  expect(changesOf({ ...AT_FIRST, says: { refused: { en: 'x', de: 'y' } } }, { ...AT_FIRST, says: { refused: { de: 'y', en: 'x' } } })).toEqual([])
})

test('a text that somebody reads who may be in danger is neither empty nor endless', () => {
  expect([' '.repeat(40), 'Call us.', 'x'.repeat(2_001)].map(problemOfText)).toEqual(['content.harm.says.short', 'content.harm.says.short', 'content.harm.says.long'])
  expect([`  ${'x'.repeat(20)}`, `${'x'.repeat(2_000)}  `].map(problemOfText)).toEqual([null, null])
})

test('each level of each subject, and each choice, has its words in both languages, and no two are the same', () => {
  for (const language of LANGUAGES) {
    const { t } = textsOf(language)
    const choices = NAMES.map((name) => t(`content.harm.choice.${name}`))
    expect(new Set(choices).size).toBe(NAMES.length)
    const levels = SUBJECTS.flatMap((subject: Subject) => LEVELS.map((level) => t(`content.harm.${subject}.${level}`)))
    expect(new Set(levels).size).toBe(12)
    expect(new Set(RULES.map((rule: HarmRule) => t(`content.harm.rule.${rule}`))).size).toBe(4)
  }
})
