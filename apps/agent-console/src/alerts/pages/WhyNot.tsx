/** Why an alert was not saved, or that nobody knows it yet. */
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Failure } from '../../ui/ReasonDialog.tsx'

/** `reason` of the answer (docs/agents/alerts.md). */
const REASONS: Readonly<Record<string, TextKey>> = {
  behind: 'changes.refused.behind',
  waits_already: 'changes.refused.waits',
  locked: 'changes.refused.locked',
  only_in_file: 'changes.refused.locked',
  unchanged: 'changes.refused.unchanged',
  wrong_secret: 'alerts.refused.secret',
}

export function WhyNot({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'changes.unsure')}</Notice>
  const words = REASONS[error.reason ?? '']
  if (!words && error.fields.length === 0) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(words ?? 'alerts.refused')}>
      {error.fields.length > 0 && (
        // the Runtime says what is wrong with a value, and it speaks English
        <ul lang="en" className="mt-1 list-disc space-y-1 ps-5">
          {error.fields.map(({ message }, index) => (
            <li key={index} className="wrap-anywhere">
              {asSentence(visible(message))}
            </li>
          ))}
        </ul>
      )}
    </Notice>
  )
}

/** The Runtime names what is wrong, "is missing", or says a whole sentence. */
export const asSentence = (message: string): string => `${/^[a-z]/.test(message) ? 'This ' : ''}${message}${/[.!?]$/.test(message) ? '' : '.'}`
