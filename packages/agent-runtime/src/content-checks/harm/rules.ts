/**
 * What an area does with texts that can hurt people (SAF-4): for each subject from which level on, in each of the four places. It stands under
 * `content.harm` in the settings of the area. Without it, nobody looks for such texts.
 */
import { CONTENT_HARMS, CONTENT_PLACES, type ContentHarm, type ContentPlace, HARM_LEVELS, HARM_RULES, type HarmLevel, type HarmRule } from '../../contracts/index.ts'
import type { Json } from '../../contracts/json.ts'

export type HarmLevels = Readonly<Record<HarmLevel, HarmRule>>
export type HarmPlaces = Readonly<Record<ContentPlace, Readonly<Record<ContentHarm, HarmLevels>>>>

/** What whoever waits reads: `self_harm` when their own text says that they are not well, and `refused` when a text does not get in. */
export const HARM_ANSWERS = ['self_harm', 'refused'] as const
export type HarmAnswer = (typeof HARM_ANSWERS)[number]
/** One sentence or more by language, as `de` and `en`. `any`: for everybody who writes in another one. */
export type AnswerTexts = Readonly<Record<string, string>>

export interface HarmPolicy {
  places: HarmPlaces
  /** When the small model cannot work: the text waits until it can, or it goes on and the record says that nobody looked. */
  away: 'wait' | 'go_on'
  /** Null: the words of the program (`says.ts`). */
  says: Readonly<Record<HarmAnswer, AnswerTexts | null>>
  /** The roles whose people are told at once of what the area lets a person decide, or stops. */
  tell: readonly string[]
}

const levels = (rule: HarmRule): HarmLevels => ({ low: rule, medium: rule, high: rule })
/**
 * Whoever looks for such texts is told of somebody who may hurt themselves, unless the area says otherwise. What an agent writes is only noted:
 * an answer that names a helpline is about it, too.
 */
const SELF_HARM: Readonly<Record<ContentPlace, HarmRule>> = { input: 'ask', from_outside: 'ask', to_model: 'let_through', to_system: 'note' }
const missing = (place: ContentPlace, harm: ContentHarm): HarmLevels => levels(harm === 'self_harm' ? SELF_HARM[place] : 'let_through')
const eachPlace = (of: (place: ContentPlace, harm: ContentHarm) => HarmLevels): HarmPlaces =>
  Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, of(place, harm)]))])) as HarmPlaces

export const TOLD_AT_FIRST: readonly string[] = ['operator']
export const DEFAULT_HARM_POLICY: HarmPolicy = { places: eachPlace(missing), away: 'wait', says: { self_harm: null, refused: null }, tell: TOLD_AT_FIRST }

const strictness = (rule: HarmRule): number => HARM_RULES.indexOf(rule)
export const stricterHarm = (a: HarmRule, b: HarmRule): HarmRule => (strictness(a) >= strictness(b) ? a : b)

/** One rule for every level, or one from a level on: `{ medium: refuse }` lets a low one through and stops the others. */
export function harmLevels(written: HarmRule | Partial<Record<HarmLevel, HarmRule>>): HarmLevels {
  if (typeof written === 'string') return levels(written)
  let rule: HarmRule = 'let_through'
  return Object.fromEntries(HARM_LEVELS.map((level) => [level, (rule = written[level] ?? rule)])) as Record<HarmLevel, HarmRule>
}

/** A worse text is never treated with less care. */
export const isInOrder = (of: HarmLevels): boolean => HARM_LEVELS.every((level, i) => i === 0 || strictness(of[level]) >= strictness(of[HARM_LEVELS[i - 1]!]))

const own = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined)
const isRule = (value: unknown): value is HarmRule => HARM_RULES.includes(value as HarmRule)

function readLevels(value: unknown, otherwise: HarmLevels): HarmLevels {
  if (isRule(value)) return levels(value)
  if (typeof value !== 'object' || value === null) return otherwise
  const known = Object.fromEntries(HARM_LEVELS.flatMap((level) => (isRule(own(value, level)) ? [[level, own(value, level)]] : [])))
  return harmLevels(known)
}

function readTexts(value: unknown): AnswerTexts | null {
  if (typeof value === 'string') return { any: value }
  if (typeof value !== 'object' || value === null) return null
  const texts = Object.entries(value).filter((one): one is [string, string] => typeof one[1] === 'string')
  return texts.length === 0 ? null : Object.fromEntries(texts)
}

export function parseHarmPolicy(stored: unknown): HarmPolicy | null {
  if (typeof stored !== 'object' || stored === null) return null
  const tell = own(stored, 'tell')
  return {
    places: eachPlace((place, harm) => readLevels(own(own(own(stored, 'places'), place), harm), missing(place, harm))),
    away: own(stored, 'away') === 'go_on' ? 'go_on' : 'wait',
    says: { self_harm: readTexts(own(own(stored, 'says'), 'self_harm')), refused: readTexts(own(own(stored, 'says'), 'refused')) },
    tell: Array.isArray(tell) && tell.length > 0 ? [...new Set(tell.map(String))] : TOLD_AT_FIRST,
  }
}

/** As the settings file writes it: `parseHarmPolicy` gives the same again. */
export function writeHarmPolicy({ places, away, says, tell }: HarmPolicy): { [name: string]: Json } {
  const short = (of: HarmLevels): Json => (new Set(Object.values(of)).size === 1 ? of.low : { ...of })
  const texts = Object.fromEntries(HARM_ANSWERS.flatMap((answer) => (says[answer] === null ? [] : [[answer, { ...says[answer] }]])))
  return {
    places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, short(places[place][harm])]))])),
    away,
    ...(Object.keys(texts).length === 0 ? {} : { says: texts }),
    tell: [...tell],
  }
}

/** Whether a text in this place has to be looked at. */
export const looksForHarm = (policy: HarmPolicy | null, place: ContentPlace): boolean => policy !== null && CONTENT_HARMS.some((harm) => policy.places[place][harm].high !== 'let_through')

/** Whether a text can be held here, and not only written down. */
export const holdsForHarm = (policy: HarmPolicy | null, place: ContentPlace): boolean => policy !== null && CONTENT_HARMS.some((harm) => ['ask', 'refuse'].includes(policy.places[place][harm].high))

/** `other` is written on top of `one`: the stricter rule wins, and nobody who is told now is left out. */
export function joinHarm(one: HarmPolicy | null, other: HarmPolicy | null): HarmPolicy | null {
  if (one === null || other === null) return one ?? other
  return {
    places: eachPlace((place, harm) => Object.fromEntries(HARM_LEVELS.map((level) => [level, stricterHarm(one.places[place][harm][level], other.places[place][harm][level])])) as unknown as HarmLevels),
    away: one.away === 'wait' ? 'wait' : other.away,
    says: { self_harm: other.says.self_harm ?? one.says.self_harm, refused: other.says.refused ?? one.says.refused },
    tell: [...new Set([...one.tell, ...other.tell])],
  }
}

/** Where `to` does less than `from`, with the way to it below `harm`. */
export function looserHarm(from: HarmPolicy | null, to: HarmPolicy | null): Array<{ path: string[]; message: string }> {
  if (from === null) return []
  const looser: Array<{ path: string[]; message: string }> = []
  for (const place of CONTENT_PLACES) {
    for (const harm of CONTENT_HARMS) {
      for (const level of HARM_LEVELS) {
        const [was, is] = [from.places[place][harm][level], to?.places[place][harm][level] ?? 'let_through']
        if (strictness(is) < strictness(was)) looser.push({ path: ['places', place, harm, level], message: `is "${is}", which lets more through than "${was}"` })
      }
    }
  }
  if (to === null) return looser
  if (from.away === 'wait' && to.away === 'go_on') looser.push({ path: ['away'], message: 'is "go_on", and "wait" lets nothing through that nobody has looked at' })
  for (const role of from.tell) if (!to.tell.includes(role)) looser.push({ path: ['tell', role], message: 'would not be told any more' })
  return looser
}
