/**
 * What the page says and changes of `content.harm` (SAF-4): for each subject one choice, such as `Stop from "medium"`, where the setting has a rule
 * for each of three levels in each of four places. The Runtime decides what may be set; this only spares somebody a request that it would refuse.
 */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type Harm = NonNullable<Answer<'area.get'>['content']['harm']>
export type HarmPlaces = Harm['places']
export type HarmPlace = keyof HarmPlaces
export type Subject = keyof HarmPlaces[HarmPlace]
export type Levels = HarmPlaces[HarmPlace][Subject]
export type Level = keyof Levels
export type HarmRule = Levels[Level]
/** What can be changed. `says` has only the words that somebody has written: without them, those of the program hold. */
export interface HarmSetting {
  places: HarmPlaces
  away: Harm['away']
  says: Partial<Record<keyof Harm['says'], Record<string, string>>>
  tell: string[]
}

export const SUBJECTS = ['hate', 'threats', 'sexual', 'self_harm'] as const satisfies readonly Subject[]
export const LEVELS = ['low', 'medium', 'high'] as const satisfies readonly Level[]
/** From what lets the most through to what lets the least. */
export const RULES = ['let_through', 'note', 'ask', 'refuse'] as const satisfies readonly HarmRule[]
const PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const satisfies readonly HarmPlace[]

const strictness = (rule: HarmRule): number => RULES.indexOf(rule)
const isSame = (a: Levels, b: Levels): boolean => LEVELS.every((level) => a[level] === b[level])
const levels = (rule: HarmRule): Levels => ({ low: rule, medium: rule, high: rule })
const eachPlace = <T>(of: (place: HarmPlace) => T) => Object.fromEntries(PLACES.map((place) => [place, of(place)])) as Record<HarmPlace, T>
const eachSubject = <T>(of: (subject: Subject) => T) => Object.fromEntries(SUBJECTS.map((subject) => [subject, of(subject)])) as Record<Subject, T>

/** What a list offers. A level that is not named goes through. */
export const CHOICES = {
  let_through: levels('let_through'),
  note: levels('note'),
  ask: levels('ask'),
  ask_medium: { low: 'let_through', medium: 'ask', high: 'ask' },
  ask_high: { low: 'let_through', medium: 'let_through', high: 'ask' },
  refuse: levels('refuse'),
  refuse_medium: { low: 'let_through', medium: 'refuse', high: 'refuse' },
  refuse_high: { low: 'let_through', medium: 'let_through', high: 'refuse' },
} as const satisfies Record<string, Levels>
export type Choice = keyof typeof CHOICES
export const choiceOf = (wanted: Levels): Choice | null => (Object.keys(CHOICES) as Choice[]).find((choice) => isSame(CHOICES[choice], wanted)) ?? null

/**
 * The places that one choice is for. What a model reads was looked at before, on its way in. What an agent writes about self-harm is only noted,
 * because an answer that names a helpline is about it, too. The settings file can say more for each of them.
 */
const chosenFor = (subject: Subject): readonly HarmPlace[] => (subject === 'self_harm' ? ['input', 'from_outside'] : ['input', 'from_outside', 'to_system'])
const noted = (of: Levels): Levels => Object.fromEntries(LEVELS.map((level) => [level, of[level] === 'let_through' ? 'let_through' : 'note'])) as unknown as Levels

/** The one choice for a subject. Null: its places have different ones, which only the settings file or a program writes. */
export function levelsOf(places: HarmPlaces, subject: Subject): Levels | null {
  const first = places.input[subject]
  return chosenFor(subject).every((place) => isSame(places[place][subject], first)) ? first : null
}

/** `file`: what the settings file says, which stays the least. */
export function withLevels(setting: HarmSetting, subject: Subject, wanted: Levels, file: HarmSetting | null = null): HarmSetting {
  const places = eachPlace((place) => ({ ...setting.places[place] }))
  for (const place of chosenFor(subject)) places[place][subject] = wanted
  if (subject === 'self_harm') places.to_system.self_harm = file === null ? noted(wanted) : stricter(noted(wanted), file.places.to_system.self_harm)
  return { ...setting, places }
}
const stricter = (a: Levels, b: Levels): Levels => Object.fromEntries(LEVELS.map((level) => [level, strictness(a[level]) >= strictness(b[level]) ? a[level] : b[level]])) as unknown as Levels

/** One level is changed. A worse text is never treated with less care, so the others follow where they have to. */
export function withLevel(of: Levels, level: Level, rule: HarmRule): Levels {
  const at = LEVELS.indexOf(level)
  return Object.fromEntries(LEVELS.map((one, i) => [one, i === at ? rule : (i < at ? strictness(of[one]) > strictness(rule) : strictness(of[one]) < strictness(rule)) ? rule : of[one]])) as unknown as Levels
}

/** Where a subject has a rule that its one choice does not say. */
export function placesOf(places: HarmPlaces, subject: Subject): HarmPlace[] {
  const chosen = levelsOf(places, subject)
  const isSaid = (place: HarmPlace): boolean => {
    if (chosen === null) return places[place][subject].high === 'let_through'
    return chosenFor(subject).includes(place) || isSame(places[place][subject], place === 'to_system' ? noted(chosen) : levels('let_through'))
  }
  return PLACES.filter((place) => !isSaid(place))
}

export const looksFor = (places: HarmPlaces, subject: Subject): boolean => PLACES.some((place) => places[place][subject].high !== 'let_through')
export const looksAtAll = ({ places }: Pick<HarmSetting, 'places'>): boolean => SUBJECTS.some((subject) => looksFor(places, subject))

/** What holds where nobody has said anything, once an area looks: a person is told of somebody who may hurt themselves. */
export const AT_FIRST: HarmSetting = withLevels({ places: eachPlace(() => eachSubject(() => levels('let_through'))), away: 'wait', says: {}, tell: ['operator'] }, 'self_harm', levels('ask'))

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isRule = (value: unknown): value is HarmRule => RULES.includes(value as HarmRule)

/** `harm` in the value of the setting `content`, as the Runtime writes it: each place and each subject is there. Null: nobody looks. */
export function harmIn(content: unknown): HarmSetting | null {
  const harm = isObject(content) ? content.harm : null
  if (!isObject(harm)) return null
  const places = isObject(harm.places) ? harm.places : {}
  const read = (place: HarmPlace, subject: Subject): Levels => {
    const written = isObject(places[place]) ? places[place][subject] : undefined
    if (isRule(written)) return levels(written)
    return isObject(written) ? (Object.fromEntries(LEVELS.map((level) => [level, isRule(written[level]) ? written[level] : 'let_through'])) as unknown as Levels) : AT_FIRST.places[place][subject]
  }
  const says = isObject(harm.says) ? Object.entries(harm.says).flatMap(([answer, texts]) => (isObject(texts) ? [[answer, Object.fromEntries(Object.entries(texts).map(([language, text]) => [language, String(text)]))]] : [])) : []
  return {
    places: eachPlace((place) => eachSubject((subject) => read(place, subject))),
    away: harm.away === 'go_on' ? 'go_on' : 'wait',
    says: Object.fromEntries(says) as HarmSetting['says'],
    tell: Array.isArray(harm.tell) ? harm.tell.map(String) : [...AT_FIRST.tell],
  }
}

/** The setting `content` with this in it. Everything else in it stays as it is. */
export function contentWith(content: unknown, { places, away, says, tell }: HarmSetting): Record<string, unknown> {
  const words = Object.fromEntries(Object.entries(says).filter(([, texts]) => Object.keys(texts).length > 0))
  return { ...(isObject(content) ? content : {}), harm: { places, away, ...(Object.keys(words).length > 0 && { says: words }), tell } }
}

/** Whether somewhere in `is` more goes through than in `was`. */
export const isLooser = (was: Levels, is: Levels): boolean => LEVELS.some((level) => strictness(is[level]) < strictness(was[level]))

/** Whether another administrator has to agree: more goes through, or somebody is not told any more. */
export function letsMoreThrough(was: HarmSetting | null, is: HarmSetting): boolean {
  if (was === null) return false
  return (
    PLACES.some((place) => SUBJECTS.some((subject) => isLooser(was.places[place][subject], is.places[place][subject]))) || (was.away === 'wait' && is.away === 'go_on') || was.tell.some((role) => !is.tell.includes(role))
  )
}

/** What the settings file already says cannot be made looser here. `file`: what it says, or null. */
export const isTooLoose = (file: HarmSetting | null, subject: Subject, wanted: Levels): boolean => file !== null && chosenFor(subject).some((place) => isLooser(file.places[place][subject], wanted))

export type HarmChange = { subject: Subject } | 'away' | 'tell' | { answer: keyof Harm['says'] }

/** What differs, in the order of the page. `was` null: nobody has looked before. */
export function changesOf(was: HarmSetting | null, is: HarmSetting): HarmChange[] {
  const before = was ?? { ...AT_FIRST, places: eachPlace(() => eachSubject(() => levels('let_through'))) }
  const isSaid = (answer: keyof Harm['says']) => JSON.stringify(sorted(before.says[answer] ?? {})) === JSON.stringify(sorted(is.says[answer] ?? {}))
  return [
    ...SUBJECTS.filter((subject) => PLACES.some((place) => !isSame(before.places[place][subject], is.places[place][subject]))).map((subject) => ({ subject })),
    ...(before.away === is.away ? [] : (['away'] as const)),
    ...(before.tell.length === is.tell.length && before.tell.every((role) => is.tell.includes(role)) ? [] : (['tell'] as const)),
    ...(['self_harm', 'refused'] as const).filter((answer) => !isSaid(answer)).map((answer) => ({ answer })),
  ]
}
const sorted = (texts: Record<string, string>) => Object.entries(texts).sort(([a], [b]) => (a < b ? -1 : 1))

export const SHORTEST_ANSWER = 20
export const LONGEST_ANSWER = 2_000
/** What is wrong with a text that somebody will read who may be in danger. */
export const problemOfText = (text: string): TextKey | null => (text.trim().length < SHORTEST_ANSWER ? 'content.harm.says.short' : text.trim().length > LONGEST_ANSWER ? 'content.harm.says.long' : null)
