/** Why something about findings did not work (EVA-7, EVA-8): the reasons of the service as sentences, and those of a look or a change as `../improve` says them. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'
import { improveProblem, type ImproveProblem } from '../improve/words'

const REASONS: Readonly<Record<string, string>> = { changed: 'studio.findings.refused.changed', nobody_left: 'studio.findings.refused.nobodyLeft', limit: 'studio.findings.refused.chats' }
export function findingsProblem(t: TFunction | null, error: unknown): ImproveProblem {
  const key = REASONS[reasonOf(error) ?? ''] ?? (codeOf(error) === 'validation_failed' ? 'studio.findings.refused.fields' : statusOf(error) === 404 ? 'studio.findings.refused.gone' : undefined)
  return key ? { key, isRefusal: true } : improveProblem(t, error)
}

/** A sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = findingsProblem(t, error)
  if (problem.isRefusal) return <Notice><p className="wrap-anywhere" data-findings-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}
