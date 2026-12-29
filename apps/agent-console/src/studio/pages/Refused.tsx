import type { ApiError } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { refusedText } from '../words.ts'

/** Why the Runtime said no, in the words of this page. It stands in a box that is read out. */
export function RefusedWords({ error }: { error: ApiError }) {
  const { t } = useTexts()
  const text = refusedText(error.reason)
  return text ? <Notice kind="bad">{t(text)}</Notice> : <ErrorWords error={error} />
}

export function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  return error ? <RefusedWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'studio.unsure')}</Notice>
}
