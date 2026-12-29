/** Why the Runtime did not do something with files, or that nobody knows it yet. */
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'

export function Refused({ failure: { error, isHeard }, gone }: { failure: Failure; /** What a 404 says: somebody else was faster. */ gone: TextKey }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'areaFiles.unsure')}</Notice>
  return error.code === 'not_found' ? <Notice kind="bad" title={t(gone)} /> : <ErrorWords error={error} />
}
