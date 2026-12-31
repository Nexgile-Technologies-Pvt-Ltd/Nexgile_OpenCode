/** What the page of better texts says about a press that did not work, and about a round that came to no end (TOL-3). */
import type { TFunction } from 'i18next'
import { STUDIO_TOOL_TEXTS_REFUSALS, type StudioToolTextsConflict, type StudioToolTextsRound } from '@nexgile/platform-client'
import { reasonOf } from '../../../shell/errors'
import { assistantProblem } from '../../assistant/words'
import { mapProblem } from '../map-words'
import type { StudioProblem } from '../../studio-errors'

const REFUSED: ReadonlySet<string> = new Set(STUDIO_TOOL_TEXTS_REFUSALS)
const isRefused = (reason: string | null | undefined): reason is StudioToolTextsConflict['reason'] => REFUSED.has(reason ?? '')

/** The model is that of Studio's assistant, so what keeps it from working is said in the same words. */
export function textsProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const reason = reasonOf(error)
  if (isRefused(reason)) return { text: t(`studio.map.texts.refused.${reason}`) }
  const ofMap = mapProblem(t, error)
  return 'text' in ofMap ? ofMap : assistantProblem(error)
}

/** Why the last answer came to no end, or null when it did. */
export function endedWords(t: TFunction, { error }: StudioToolTextsRound): string | null {
  return error === null ? null : t(`studio.map.texts.ended.${error}`)
}
