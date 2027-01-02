/** Below the form of a question of which no answer is a no: whoever cannot answer it says so, with a reason, and the others are asked still (STP-3). */
import { useId, useRef, useState, type FormEvent } from 'react'
import { SendingNotice } from '../../inbox/pages/SendingNotice.tsx'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { refusedText } from '../../inbox/words.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { YesOrNoProps } from './YesOrNo.tsx'

export interface DeclineProps extends Pick<YesOrNoProps, 'at' | 'refresh' | 'onTaken'> {
  /** What stood on the link of the email. */
  words: string | null
  isOpen: boolean
  send(reason: string): ReturnType<YesOrNoProps['send']>
}

export function Decline({ words, isOpen, at, refresh, onTaken, send: ask }: DeclineProps) {
  const texts = useTexts()
  const { t } = texts
  const { state, send } = useSend(refresh)
  const id = useId()
  const reason = useRef<HTMLTextAreaElement>(null)
  const [isMissing, setMissing] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const isOff = isBlocked(state, at)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const why = reason.current!.value.trim()
    setMissing(why === '')
    setSaid(null)
    if (why === '') return reason.current?.focus()
    await send(
      () => ask(why),
      async ({ outcome, problem }) => {
        if (outcome === 'taken') onTaken()
        else setSaid(outcome === 'late' ? t('inbox.late') : refusedText(texts, problem))
        await refresh()
      },
    )
  }
  return (
    <details open={isOpen} className="rounded-lg border bg-paper px-4 py-3">
      <summary className="min-h-6 cursor-pointer font-medium break-words pointer-coarse:min-h-11">{words === null ? t('answer.decline') : visible(words)}</summary>
      <form onSubmit={(event) => void submit(event)} noValidate className="mt-3 space-y-3">
        <p className="text-label">{t('answer.decline.more')}</p>
        <div>
          <label htmlFor={`${id}-why`} className="mb-1 block text-label font-medium">
            {t('inbox.no.reason')}
          </label>
          <textarea ref={reason} id={`${id}-why`} name="why" rows={3} maxLength={2000} readOnly={isOff} aria-invalid={isMissing} aria-describedby={isMissing ? `${id}-missing` : undefined} className={`${FIELD} py-1`} />
          {isMissing && (
            <p id={`${id}-missing`} className="mt-1 text-label font-medium text-destructive">
              {t('inbox.problem.reason_missing')}
            </p>
          )}
        </div>
        <Button type="submit" disabled={isOff}>
          {t('answer.decline.send')}
        </Button>
        <div role="alert" className="empty:hidden">
          {said && <Notice kind="bad">{said}</Notice>}
        </div>
        <SendingNotice state={state} at={at} became="nothing" />
      </form>
    </details>
  )
}
