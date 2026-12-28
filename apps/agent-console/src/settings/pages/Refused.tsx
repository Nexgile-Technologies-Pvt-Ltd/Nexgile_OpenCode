/** Why a change was not taken, or that nobody knows it yet. */
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { visible } from '../../ui/outside.ts'

/** `reason` of the answer (docs/agents/area-settings.md). */
const WORDS: Readonly<Record<string, TextKey>> = {
  locked: 'changes.refused.locked',
  only_in_file: 'changes.refused.locked',
  own: 'changes.refused.own',
  not_usable: 'changes.refused.notUsable',
  looser: 'changes.refused.looser',
  too_large: 'changes.refused.tooLarge',
  behind: 'changes.refused.behind',
  waits_already: 'changes.refused.waits',
  unchanged: 'changes.refused.unchanged',
  other_value: 'changes.refused.otherValue',
  in_use: 'changes.refused.inUse',
  unknown: 'changes.refused.gone',
  not_there: 'changes.refused.gone',
}

export function Refused({ failure: { error, isHeard } }: { failure: Pick<Failure, 'error' | 'isHeard'> }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'changes.unsure')}</Notice>
  const words = WORDS[error.reason ?? (error.code === 'too_large' ? 'too_large' : '')]
  if (!words) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(words)}>
      {/* who works with it: only the Runtime knows the names */}
      {error.reason === 'in_use' && <p lang="en" className="wrap-anywhere">{visible(error.message)}</p>}
      {error.fields.length > 0 && (
        // the Runtime says what is wrong with a value, and it speaks English
        <ul lang="en" className="mt-1 list-disc space-y-1 ps-5">
          {error.fields.map(({ field, message }, index) => (
            <li key={index} className="wrap-anywhere">
              {/^value\b/.test(field) && field !== 'value' && <code className="font-mono text-mono-ui">{visible(field.replace(/^value\./, ''))}</code>} {visible(message)}
            </li>
          ))}
        </ul>
      )}
    </Notice>
  )
}
