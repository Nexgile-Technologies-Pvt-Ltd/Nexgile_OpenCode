/** How bad a find is, as a word with a colour (GRD-4). */
import { useTranslation } from 'react-i18next'
import type { Severity } from '@nexgile/agent-spec/content-rules'
import { severityWord } from './severity-words'

/** The worse, the more it stands out. A severity that only a newer Runtime knows is quiet. */
const SEVERITY_LOOKS: Readonly<Record<Severity, string>> = {
  low: 'bg-fill-selected text-secondary', medium: 'bg-accent-tint text-accent', high: 'bg-info-tint text-info', critical: 'bg-destructive-tint text-destructive',
}

export const SeverityMark = ({ severity }: { severity: Severity }) => {
  const { t } = useTranslation()
  return <span className={`inline-block shrink-0 rounded-full px-2.5 py-0.5 text-label-sm font-medium ${SEVERITY_LOOKS[severity] ?? SEVERITY_LOOKS.low}`} data-severity={severity}>{severityWord(t, severity)}</span>
}
