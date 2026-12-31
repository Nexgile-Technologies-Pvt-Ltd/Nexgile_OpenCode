/** Why a change of the rules was not done, in the dialog that asked for it. */
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'

export function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'box.unsure')}</Notice>
  if (error.reason === 'changed') return <Notice kind="bad">{t('outside.changed')}</Notice>
  if (error.reason === 'no_page') return <Notice kind="bad">{t('outside.front.wrong')}</Notice>
  if (error.reason === 'no_package') return <Notice kind="bad">{t('outside.domain.choose')}</Notice>
  return error.reason === 'no_domain' ? <Notice kind="bad">{t('outside.domain.wrong')}</Notice> : <ErrorWords error={error} />
}
