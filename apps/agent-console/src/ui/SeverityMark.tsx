/** How bad a finding of a judge is (EVA-2): a word that says it, and never the colour alone. */
import type { Severity } from '@nexgile/agent-spec/severity'
import { useTexts } from '../state/console.tsx'

const LOOKS: Readonly<Record<Severity, string>> = {
  critical: 'border-transparent bg-destructive-tint text-destructive', high: 'border-destructive/60 text-destructive', medium: 'border-transparent bg-info-tint text-info', low: 'border-transparent bg-fill-selected text-secondary',
}

/** `text`: more than the word, such as `2 critical`. */
export function SeverityMark({ severity, text }: { severity: Severity; text?: string }) {
  const { t } = useTexts()
  return (
    <span data-severity={severity} className={`inline-block rounded-full border px-2 text-label font-medium whitespace-nowrap ${LOOKS[severity]}`}>
      {text ?? t(`severity.${severity}`)}
    </span>
  )
}
