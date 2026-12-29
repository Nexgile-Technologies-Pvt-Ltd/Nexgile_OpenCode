/** Why a schedule was not started, paused or let go on, or that nobody knows it yet. */
import type { TextKey } from '../../i18n/index.ts'
import { toldSentence } from '../../runs/budget.ts'
import { refusalText } from '../../starts/refusal.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'

/** `unsure`: what stands there after no answer came. */
export function NotDone({ failure: { error, isHeard }, unsure }: { failure: Failure; unsure: TextKey }) {
  const texts = useTexts()
  const { t, language } = texts
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : unsure)}</Notice>
  // the page has the fields of the release that is active, so nobody has to load it again
  const words = error.reason === 'input_wrong' ? 'schedules.wrong.start' : refusalText(error, false)
  if (words === null) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(words)}>
      {/* what a check of the area says is in the words of the area */}
      {error.reason === 'content_refused' && <p className="wrap-anywhere">{visible(error.message)}</p>}
      {error.say !== null && <p className="mt-1 wrap-anywhere whitespace-pre-line">{visible(error.say)}</p>}
      {error.budget && <p className="wrap-anywhere">{toldSentence(texts, error.budget, { does: 'refused', isTheirs: false, moment: (at) => momentIn(language, Date.parse(at)) })}</p>}
    </Notice>
  )
}
