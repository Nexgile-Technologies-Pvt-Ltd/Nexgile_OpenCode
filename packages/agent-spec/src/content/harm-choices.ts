/**
 * The rules for texts that can hurt people (SAF-4) as a page offers them: for each subject one choice, such as `Stop from "medium"`, where the setting
 * `content.harm` has a rule for each of three levels in each of four places. The Console and Studio show the same choices.
 */
import { CONTENT_HARMS, CONTENT_PLACES, type ContentHarm, type ContentPlace, HARM_LEVELS, HARM_RULES, type HarmAnswer, harmLevels, type HarmLevel, type HarmLevels, type HarmRule } from '../content-rules/words.ts'

export type HarmPlaces = Record<ContentPlace, Record<ContentHarm, HarmLevels>>
/** What can be changed. `says` has only the words that somebody has written: without them, those of the program hold. */
export interface HarmSetting {
  places: HarmPlaces
  away: 'wait' | 'go_on'
  says: Partial<Record<HarmAnswer, Record<string, string>>>
  tell: string[]
}

const strictness = (rule: HarmRule): number => HARM_RULES.indexOf(rule)
export const isSameHarm = (a: HarmLevels, b: HarmLevels): boolean => HARM_LEVELS.every((level) => a[level] === b[level])
const levels = (rule: HarmRule): HarmLevels => ({ low: rule, medium: rule, high: rule })
const eachPlace = <T>(of: (place: ContentPlace) => T) => Object.fromEntries(CONTENT_PLACES.map((place) => [place, of(place)])) as Record<ContentPlace, T>
const eachHarm = <T>(of: (harm: ContentHarm) => T) => Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, of(harm)])) as Record<ContentHarm, T>
const eachLevel = (of: (level: HarmLevel) => HarmRule) => Object.fromEntries(HARM_LEVELS.map((level) => [level, of(level)])) as Record<HarmLevel, HarmRule>

/** What a list offers. A level that is not named goes through. */
export const HARM_CHOICES = {
  let_through: levels('let_through'),
  note: levels('note'),
  ask: levels('ask'),
  ask_medium: { low: 'let_through', medium: 'ask', high: 'ask' },
  ask_high: { low: 'let_through', medium: 'let_through', high: 'ask' },
  refuse: levels('refuse'),
  refuse_medium: { low: 'let_through', medium: 'refuse', high: 'refuse' },
  refuse_high: { low: 'let_through', medium: 'let_through', high: 'refuse' },
} as const satisfies Record<string, HarmLevels>
export type HarmChoice = keyof typeof HARM_CHOICES
export const harmChoiceOf = (wanted: HarmLevels): HarmChoice | null => (Object.keys(HARM_CHOICES) as HarmChoice[]).find((choice) => isSameHarm(HARM_CHOICES[choice], wanted)) ?? null

/**
 * The places that one choice is for. What a model reads was looked at before, on its way in. What an agent writes about self-harm is only noted,
 * because an answer that names a helpline is about it, too. Whoever writes the setting by hand can say more for each of them.
 */
export const placesOfChoice = (harm: ContentHarm): readonly ContentPlace[] => (harm === 'self_harm' ? ['input', 'from_outside'] : ['input', 'from_outside', 'to_system'])
const noted = (of: HarmLevels): HarmLevels => eachLevel((level) => (of[level] === 'let_through' ? 'let_through' : 'note'))
const stricter = (a: HarmLevels, b: HarmLevels): HarmLevels => eachLevel((level) => (strictness(a[level]) >= strictness(b[level]) ? a[level] : b[level]))

/** The one choice for a subject. Null: its places have different ones. */
export function levelsOfHarm(places: HarmPlaces, harm: ContentHarm): HarmLevels | null {
  const first = places.input[harm]
  return placesOfChoice(harm).every((place) => isSameHarm(places[place][harm], first)) ? first : null
}

/** `least`: what stays the least, such as what the settings file of a Runtime says. */
export function withHarm(setting: HarmSetting, harm: ContentHarm, wanted: HarmLevels, least: HarmSetting | null = null): HarmSetting {
  const places = eachPlace((place) => ({ ...setting.places[place] }))
  for (const place of placesOfChoice(harm)) places[place][harm] = wanted
  if (harm === 'self_harm') places.to_system.self_harm = least === null ? noted(wanted) : stricter(noted(wanted), least.places.to_system.self_harm)
  return { ...setting, places }
}

/** One level is changed. A worse text is never treated with less care, so the others follow where they have to. */
export function withHarmLevel(of: HarmLevels, level: HarmLevel, rule: HarmRule): HarmLevels {
  const at = HARM_LEVELS.indexOf(level)
  const isWrong = (one: HarmLevel): boolean => (HARM_LEVELS.indexOf(one) < at ? strictness(of[one]) > strictness(rule) : strictness(of[one]) < strictness(rule))
  return eachLevel((one) => (one === level || isWrong(one) ? rule : of[one]))
}

/** Where a subject has a rule that its one choice does not say. */
export function placesBeside(places: HarmPlaces, harm: ContentHarm): ContentPlace[] {
  const chosen = levelsOfHarm(places, harm)
  const isSaid = (place: ContentPlace): boolean => {
    if (chosen === null) return places[place][harm].high === 'let_through'
    return placesOfChoice(harm).includes(place) || isSameHarm(places[place][harm], place === 'to_system' ? noted(chosen) : levels('let_through'))
  }
  return CONTENT_PLACES.filter((place) => !isSaid(place))
}

export const looksForHarmIn = (places: HarmPlaces, harm: ContentHarm): boolean => CONTENT_PLACES.some((place) => places[place][harm].high !== 'let_through')
export const looksForAnyHarm = ({ places }: Pick<HarmSetting, 'places'>): boolean => CONTENT_HARMS.some((harm) => looksForHarmIn(places, harm))

export const NO_HARM_PLACES: HarmPlaces = eachPlace(() => eachHarm(() => levels('let_through')))
/** What holds where nobody has said anything, once somebody looks: a person is told of somebody who may hurt themselves. */
export const HARM_AT_FIRST: HarmSetting = withHarm({ places: NO_HARM_PLACES, away: 'wait', says: {}, tell: ['operator'] }, 'self_harm', levels('ask'))

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isRule = (value: unknown): value is HarmRule => HARM_RULES.includes(value as HarmRule)

/** `harm` in what somebody has written as `content`, with the usual values for what is not said there. Null: nobody looks. */
export function harmIn(content: unknown): HarmSetting | null {
  const harm = isObject(content) ? content.harm : null
  if (!isObject(harm)) return null
  const places = isObject(harm.places) ? harm.places : {}
  const read = (place: ContentPlace, one: ContentHarm): HarmLevels => {
    const written = isObject(places[place]) ? places[place][one] : undefined
    if (isRule(written)) return levels(written)
    return isObject(written) ? harmLevels(Object.fromEntries(HARM_LEVELS.flatMap((level) => (isRule(written[level]) ? [[level, written[level]]] : [])))) : HARM_AT_FIRST.places[place][one]
  }
  const says = isObject(harm.says) ? Object.entries(harm.says).flatMap(([answer, texts]) => (typeof texts === 'string' ? [[answer, { any: texts }]] : isObject(texts) ? [[answer, Object.fromEntries(Object.entries(texts).map(([language, text]) => [language, String(text)]))]] : [])) : []
  return {
    places: eachPlace((place) => eachHarm((one) => read(place, one))),
    away: harm.away === 'go_on' ? 'go_on' : 'wait',
    says: Object.fromEntries(says) as HarmSetting['says'],
    tell: Array.isArray(harm.tell) ? harm.tell.map(String) : [...HARM_AT_FIRST.tell],
  }
}

/** The words that somebody has written, without an answer that has none. */
export const writtenSays = ({ says }: Pick<HarmSetting, 'says'>): HarmSetting['says'] => Object.fromEntries(Object.entries(says).filter(([, texts]) => Object.keys(texts).length > 0))

/** Whether somewhere in `is` more goes through than in `was`. */
export const isLooserHarm = (was: HarmLevels, is: HarmLevels): boolean => HARM_LEVELS.some((level) => strictness(is[level]) < strictness(was[level]))

export const SHORTEST_HARM_ANSWER = 20
export const LONGEST_HARM_ANSWER = 2_000
/** What is wrong with a text that somebody will read who may be in danger. */
export const harmAnswerProblem = (text: string): 'short' | 'long' | null => (text.trim().length < SHORTEST_HARM_ANSWER ? 'short' : text.trim().length > LONGEST_HARM_ANSWER ? 'long' : null)
