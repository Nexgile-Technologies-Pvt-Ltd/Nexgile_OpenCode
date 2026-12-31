/** Small pieces of the page that proposes a model (BLD-2). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { BADGE } from '../judges/parts'
import { pickProblem } from './words'

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = pickProblem(t, error)
  if (problem.isRefusal) return <Notice><p className="wrap-anywhere" data-pick-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

const LOOKS = { good: 'bg-success-tint text-[color:var(--success-text)]', bad: 'bg-destructive-tint text-destructive', info: 'bg-info-tint text-info' } as const
export function Chip({ look, name, children }: { look: keyof typeof LOOKS; name: string; children: ReactNode }) {
  return <span className={`${BADGE} max-w-full whitespace-normal ${LOOKS[look]}`} data-chip={name}>{children}</span>
}
