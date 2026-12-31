/** Small pieces of the page Security: how bad a finding is and how it stands, each with a sign and a word, never the colour alone. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronsUp, ChevronUp, CircleCheck, CircleDot, CircleSlash, Clock, Equal, ShieldAlert, Wrench, type LucideIcon } from 'lucide-react'
import type { CodeFindingRow, CodeFindingSeverity, CodeFindingState } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { type SecurityProblem, securityProblem } from './problems'
import { severityWord, stateWords } from './words'

export { CARD, FIELD, FOCUS, LABEL, LINK } from '../looks'
const MARK = 'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium'

const SEVERITY: Readonly<Record<CodeFindingSeverity, { icon: LucideIcon; look: string }>> = {
  critical: { icon: ChevronsUp, look: 'bg-destructive-tint text-destructive' }, high: { icon: ChevronUp, look: 'bg-destructive-tint text-destructive' },
  medium: { icon: Equal, look: 'bg-info-tint text-info' }, low: { icon: ChevronDown, look: 'bg-sunken text-secondary' },
}
export function SeverityMark({ severity }: { severity: CodeFindingSeverity }) {
  const { t } = useTranslation()
  const { icon: Icon, look } = SEVERITY[severity]
  return <span className={`${MARK} ${look}`} data-severity={severity}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{severityWord(t, severity)}</span>
}

const STATE: Readonly<Record<CodeFindingState, { icon: LucideIcon; look: string }>> = {
  new: { icon: CircleDot, look: 'bg-accent-tint text-accent' }, confirmed: { icon: ShieldAlert, look: 'bg-info-tint text-info' }, in_repair: { icon: Wrench, look: 'bg-accent-tint text-accent' },
  repaired: { icon: CircleCheck, look: 'bg-success-tint text-success' }, not_a_problem: { icon: CircleSlash, look: 'bg-sunken text-secondary' }, accepted: { icon: Clock, look: 'bg-sunken text-secondary' },
}
export function StateMark({ finding }: { finding: Pick<CodeFindingRow, 'state' | 'acceptedUntil' | 'pullRequest'> }) {
  const { t } = useTranslation()
  const { icon: Icon, look } = STATE[finding.state]
  return <span className={`${MARK} ${look}`} data-state={finding.state}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{stateWords(t, finding)}</span>
}

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = securityProblem(error)
  if (silent) return null
  return (
    <Notice>
      <span className="flex flex-wrap items-center justify-between gap-2" data-not-read="">
        <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
        <SecondaryButton onClick={onRetry} disabled={reading} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
      </span>
    </Notice>
  )
}

/** Why something that somebody pressed did not happen. */
export const Refused = ({ error, problem }: { error: unknown; problem?: SecurityProblem }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={problem ?? securityProblem(error)} /></div>)
