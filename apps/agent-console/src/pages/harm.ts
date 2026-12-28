/**
 * What the page says and changes of `content.harm` (SAF-4). The choices are those of Studio's page too, so they stand in `@nexgile/agent-spec/content`. Here is
 * what only an area has: a settings file below which nothing goes, and a second administrator. The Runtime decides what may be set; this only spares
 * somebody a request that it would refuse.
 */
import {
  CONTENT_HARMS as SUBJECTS, CONTENT_PLACES, HARM_AT_FIRST as AT_FIRST, harmAnswerProblem, type HarmLevels as Levels, type HarmSetting, isLooserHarm as isLooser, isSameHarm, NO_HARM_PLACES, placesOfChoice, type ContentHarm as Subject,
  writtenSays,
} from '@nexgile/agent-spec/content'
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export {
  CONTENT_HARMS as SUBJECTS, type ContentHarm as Subject, HARM_AT_FIRST as AT_FIRST, HARM_CHOICES as CHOICES, HARM_LEVELS as LEVELS, HARM_RULES as RULES, type HarmChoice as Choice, harmChoiceOf as choiceOf, harmIn,
  type HarmLevels as Levels, type HarmPlaces, type HarmRule, type HarmSetting, isLooserHarm as isLooser, levelsOfHarm as levelsOf, looksForAnyHarm as looksAtAll, looksForHarmIn as looksFor, placesBeside as placesOf,
  withHarm as withLevels, withHarmLevel as withLevel,
} from '@nexgile/agent-spec/content'

export type Harm = NonNullable<Answer<'area.get'>['content']['harm']>

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The setting `content` with this in it. Everything else in it stays as it is. */
export function contentWith(content: unknown, { places, away, says, tell }: HarmSetting): Record<string, unknown> {
  const words = writtenSays({ says })
  return { ...(isObject(content) ? content : {}), harm: { places, away, ...(Object.keys(words).length > 0 && { says: words }), tell } }
}

/** Whether another administrator has to agree: more goes through, or somebody is not told any more. */
export function letsMoreThrough(was: HarmSetting | null, is: HarmSetting): boolean {
  if (was === null) return false
  return (
    CONTENT_PLACES.some((place) => SUBJECTS.some((subject) => isLooser(was.places[place][subject], is.places[place][subject]))) || (was.away === 'wait' && is.away === 'go_on') || was.tell.some((role) => !is.tell.includes(role))
  )
}

/** What the settings file already says cannot be made looser here. `file`: what it says, or null. */
export const isTooLoose = (file: HarmSetting | null, subject: Subject, wanted: Levels): boolean => file !== null && placesOfChoice(subject).some((place) => isLooser(file.places[place][subject], wanted))

export type HarmChange = { subject: Subject } | 'away' | 'tell' | { answer: keyof Harm['says'] }

/** What differs, in the order of the page. `was` null: nobody has looked before. */
export function changesOf(was: HarmSetting | null, is: HarmSetting): HarmChange[] {
  const before = was ?? { ...AT_FIRST, places: NO_HARM_PLACES }
  const isSaid = (answer: keyof Harm['says']) => JSON.stringify(sorted(before.says[answer] ?? {})) === JSON.stringify(sorted(is.says[answer] ?? {}))
  return [
    ...SUBJECTS.filter((subject) => CONTENT_PLACES.some((place) => !isSameHarm(before.places[place][subject], is.places[place][subject]))).map((subject) => ({ subject })),
    ...(before.away === is.away ? [] : (['away'] as const)),
    ...(before.tell.length === is.tell.length && before.tell.every((role) => is.tell.includes(role)) ? [] : (['tell'] as const)),
    ...(['self_harm', 'refused'] as const).filter((answer) => !isSaid(answer)).map((answer) => ({ answer })),
  ]
}
const sorted = (texts: Record<string, string>) => Object.entries(texts).sort(([a], [b]) => (a < b ? -1 : 1))

/** What is wrong with a text that somebody will read who may be in danger. */
export function problemOfText(text: string): TextKey | null {
  const problem = harmAnswerProblem(text)
  return problem === null ? null : problem === 'short' ? 'content.harm.says.short' : 'content.harm.says.long'
}
