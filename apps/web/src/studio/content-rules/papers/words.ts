/** What the page of the papers says about a step that was refused (GRD-3). */
import type { TFunction } from 'i18next'
import { STUDIO_RULE_PAPERS_LIMITS, StudioRulePapersConflict } from '@nexgile/platform-client'
import { formatBytes } from '../../../format'
import { codeOf, detailsOf } from '../../../shell/errors'
import { type StudioProblem, studioProblem } from '../../studio-errors'

export function papersProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  if (codeOf(error) === 'conflict') {
    const { data } = StudioRulePapersConflict.safeParse(detailsOf(error))
    if (data?.state !== undefined) return { text: t('studio.contentRules.papers.changed.state', { state: t(`studio.contentRules.papers.state.${data.state?.state ?? 'not_assessed'}`) }) }
    if (data) return { text: t(data.file ? 'studio.contentRules.papers.changed.file' : 'studio.contentRules.papers.changed.gone') }
  }
  if (codeOf(error) === 'not_found') return { text: t('studio.contentRules.papers.changed.gone') }
  if (codeOf(error) === 'payload_too_large') return { text: t('studio.contentRules.papers.tooLarge', { name: t('studio.contentRules.papers.thisFile'), size: formatBytes(STUDIO_RULE_PAPERS_LIMITS.fileBytes) }) }
  return studioProblem(error)
}
