/** Why something was not done with an address, in the dialog that asked for it. */
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'

const REASONS = ['address_wrong', 'host_wrong', 'host_inside', 'host_never', 'secret_wrong', 'there_already', 'too_many', 'changed', 'not_again', 'no_event', 'no_workflow', 'no_reference'] as const

export function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'box.unsure')}</Notice>
  const known = REASONS.find((one) => one === error.reason)
  return known ? <Notice kind="bad">{t(`programs.refused.${known}` satisfies TextKey)}</Notice> : <ErrorWords error={error} />
}
