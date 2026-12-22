/** Badges the findings' list and page share (IMP-10): how bad a finding is and where it stands, never by colour alone. */
import { useTranslation } from 'react-i18next'
import type { SecurityFindingSeverity, SecurityFindingState } from '@nexgile/platform-client'
import { SEVERITY_KEYS, STATE_KEYS } from './model'

const SEVERITY_TONES: Readonly<Record<SecurityFindingSeverity, string>> = {
  critical: 'border-destructive bg-destructive/15 font-semibold',
  high: 'border-destructive/50 bg-destructive/10',
  medium: 'border-warning/50 bg-warning/10',
  low: 'border-border bg-foreground/[0.04]',
}
const STATE_MARKS: Readonly<Record<SecurityFindingState, string>> = { open: '●', fixed: '✓', dismissed: '⊘' }

export function SeverityBadge({ severity }: { severity: SecurityFindingSeverity }) {
  const { t } = useTranslation()
  return <span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${SEVERITY_TONES[severity]}`} data-finding-severity={severity}>{t(SEVERITY_KEYS[severity])}</span>
}

export function StateBadge({ state }: { state: SecurityFindingState }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-label-sm" data-finding-state={state}>
      <span aria-hidden="true">{STATE_MARKS[state]}</span>
      {t(STATE_KEYS[state])}
    </span>
  )
}
