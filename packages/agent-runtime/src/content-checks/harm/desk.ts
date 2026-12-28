/** What the rest of the Runtime asks about a text that can hurt people: whom to tell, whom to ask, and what whoever waits reads. */
import type { HarmFinding } from '../../contracts/index.ts'
import type { ContentPolicy } from '../policy.ts'
import { DEFAULT_HARM_POLICY, type HarmPolicy, TOLD_AT_FIRST } from './rules.ts'
import { answerFor } from './says.ts'

export interface HarmDesk {
  /** The roles whose people hear of it at once. The first one decides whether a case that began with such a text goes on. */
  tells(areaId: string): readonly string[]
  /** For whoever wrote `text`, in German or English: where help is, or that a person looks at it. */
  answer(areaId: string, harms: readonly HarmFinding[], text: string): string
}

export function harmDesk(policyOf: (areaId: string) => Pick<ContentPolicy, 'harm'> = () => ({ harm: null })): HarmDesk {
  const of = (areaId: string): HarmPolicy => policyOf(areaId).harm ?? DEFAULT_HARM_POLICY
  return {
    tells: (areaId) => (of(areaId).tell.length > 0 ? of(areaId).tell : TOLD_AT_FIRST),
    answer: (areaId, harms, text) => answerFor(of(areaId), harms.some(({ harm }) => harm === 'self_harm') ? 'self_harm' : 'refused', text),
  }
}
