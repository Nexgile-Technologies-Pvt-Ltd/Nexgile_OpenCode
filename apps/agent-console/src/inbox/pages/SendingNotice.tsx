/** What became of an answer, or of something else that somebody sent, beside the button that sends it. */
import { useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { Sending } from '../use-send.ts'

export interface SendingNoticeProps {
  state: Sending
  /** When the page heard last what holds. */
  at: number | null
  /** What was sent: an answer with what the person wrote, or something else, such as a question. */
  sent?: 'answer' | 'other'
  /** What the page knows now of something whose answer got lost: it is there, it is too late for it (with the sentence that says so), or neither. */
  became: 'arrived' | { late: string } | 'nothing'
  /** What to say when it is there, instead of "Your answer arrived." Null: the page says it already. */
  arrived?: string | null
}

/**
 * What became of something that the person sent, when the Runtime did not say it: an error, or a connection that broke. It is always there, and reads out what comes into
 * it: a mistake at once, and that it arrived when the keyboard has come to its place.
 */
export function SendingNotice({ state, at, sent = 'answer', became, arrived }: SendingNoticeProps) {
  const { t } = useTexts()
  const isLost = state.kind === 'unsure'
  const isKnown = isLost && isHeard(at, state.since)
  return (
    <>
      {/* the page is another one when the answer has closed it, and this comes there anew */}
      <Said isAnswer className="empty:hidden">
        {isKnown && became === 'arrived' && arrived !== null && <Notice kind="good">{arrived ?? t('inbox.arrived')}</Notice>}
      </Said>
      <div role="alert" className="empty:hidden">
        {state.kind === 'error' && <ErrorWords error={state.error} />}
        {isLost && !isKnown && <Notice kind="bad">{t(sent === 'answer' ? 'inbox.lost.unsure' : 'inbox.lost.unsure.other')}</Notice>}
        {isKnown && became === 'nothing' && <Notice kind="bad">{t(sent === 'answer' ? 'inbox.lost.notArrived' : 'inbox.lost.notArrived.other')}</Notice>}
        {isKnown && typeof became === 'object' && <Notice kind="bad">{became.late}</Notice>}
      </div>
    </>
  )
}
