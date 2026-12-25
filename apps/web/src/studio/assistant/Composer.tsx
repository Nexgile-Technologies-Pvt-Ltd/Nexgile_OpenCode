/** The box in which a person writes to the assistant. */
import { useEffect, useId, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, Square } from 'lucide-react'
import { STUDIO_ASSISTANT_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { PersonalDataHint } from '../../specs/personal-data/PersonalDataHint'
import { FOCUS } from '../changes/parts'

const EXAMPLES = ['studio.assistant.examples.refund', 'studio.assistant.examples.invoice', 'studio.assistant.examples.mail'] as const

export interface ComposerProps {
  text: string
  onText(text: string): void
  /** The first message of a chat: the label asks for what the agent shall do, and there are examples. */
  isFirst: boolean
  /** An answer is being written: it can be stopped, and the next message waits in the box. */
  isWriting: boolean
  isSending: boolean
  isStopping: boolean
  box: RefObject<HTMLTextAreaElement>
  onSend(): void
  onStop(): void
}

export function Composer({ text, onText, isFirst, isWriting, isSending, isStopping, box, onSend, onStop }: ComposerProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isAsked, setAsked] = useState(false)
  const count = [...text].length
  const max = STUDIO_ASSISTANT_LIMITS.messageChars
  const isTooLong = count > max
  const isEmpty = text.trim() === ''
  useEffect(() => setAsked(false), [text])
  const send = (event: { preventDefault(): void }) => {
    event.preventDefault()
    if (isWriting || isSending) return
    if (isEmpty || isTooLong) {
      setAsked(true)
      box.current?.focus()
      return
    }
    onSend()
  }
  const mistake = isTooLong ? t('studio.assistant.write.tooLong', { count: formatNumber(count), max: formatNumber(max) }) : isAsked && isEmpty ? t('studio.assistant.write.empty') : null
  return (
    <form onSubmit={(event: FormEvent) => send(event)} className="flex min-w-0 flex-col gap-2" data-assistant-form="">
      <label htmlFor={id} className={isFirst ? 'text-label font-semibold' : 'text-label-sm font-medium'}>{t(isFirst ? 'studio.assistant.write.first' : 'studio.assistant.write.next')}</label>
      <textarea
        ref={box}
        id={id}
        dir="auto"
        rows={isFirst ? 6 : 3}
        value={text}
        // What is on its way is not changed any more
        readOnly={isSending}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) send(event)
        }}
        aria-invalid={mistake !== null || undefined}
        aria-describedby={`${id}-hint`}
        className={`max-h-[50dvh] min-h-16 min-w-0 rounded-md border bg-background px-2 py-1.5 text-label ${FOCUS} ${mistake ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        data-assistant-text=""
      />
      <PersonalDataHint text={text} onHide={onText} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {isWriting
          ? <SecondaryButton onClick={onStop} disabled={isStopping} className="gap-1.5" data-assistant-stop=""><Square aria-hidden="true" className="size-3.5 fill-current" />{isStopping ? t('studio.assistant.write.stopping') : t('studio.assistant.write.stop')}</SecondaryButton>
          : <PrimaryButton type="submit" disabled={isSending} className="gap-1.5" data-assistant-send=""><ArrowUp aria-hidden="true" className="size-4" />{isSending ? t('studio.assistant.write.sending') : t('studio.assistant.write.send')}</PrimaryButton>}
        <p id={`${id}-hint`} className={`min-w-0 flex-1 basis-40 text-label-sm ${mistake ? 'text-destructive' : 'text-secondary'}`} {...(mistake && { role: 'alert' })}>{mistake ?? t('studio.assistant.write.hint')}</p>
      </div>
      {isFirst && isEmpty && (
        <section aria-labelledby={`${id}-examples`} className="mt-1 flex min-w-0 flex-col gap-1.5" data-assistant-examples="">
          <h3 id={`${id}-examples`} className="text-label-sm text-secondary">{t('studio.assistant.examples.title')}</h3>
          <ul role="list" className="flex min-w-0 flex-col gap-1.5">
            {EXAMPLES.map((key) => (
              <li key={key} className="min-w-0">
                <button type="button" onClick={() => { onText(t(key)); box.current?.focus() }} className={`w-full rounded-md border border-border bg-raised px-3 py-2 text-start text-label-sm wrap-anywhere hover:bg-fill-hover ${FOCUS}`} data-assistant-example="">{t(key)}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>
  )
}
