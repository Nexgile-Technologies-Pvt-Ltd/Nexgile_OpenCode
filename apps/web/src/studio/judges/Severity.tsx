/** How bad a finding of a judge is (EVA-2, docs/agents/judges.md): a word that says it, and never the colour alone. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioSeverity } from '@nexgile/platform-client'
import { BADGE } from './parts'

const LOOKS: Readonly<Record<StudioSeverity, string>> = {
  critical: 'border-transparent bg-destructive-tint text-destructive', high: 'border-destructive/60 text-destructive',
  medium: 'border-transparent bg-info-tint text-info', low: 'border-transparent bg-sunken text-secondary',
}
const WORDS: Readonly<Record<StudioSeverity, string>> = {
  critical: 'studio.judges.severity.critical', high: 'studio.judges.severity.high', medium: 'studio.judges.severity.medium', low: 'studio.judges.severity.low',
}
export const severityWord = (t: TFunction, severity: StudioSeverity): string => t(WORDS[severity])

export function SeverityMark({ severity }: { severity: StudioSeverity }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} border ${LOOKS[severity]}`} data-severity={severity}>{severityWord(t, severity)}</span>
}
