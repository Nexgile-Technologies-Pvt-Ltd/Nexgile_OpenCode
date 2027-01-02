/** The line that a question is typed in (USE-10). Enter asks, Shift and Enter begins a new line; dictation finds the field by itself. */
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Send } from 'lucide-react'
import { MAP_ASK_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'

export function AskLine({ label, placeholder, isBig = false, field, typed, onAsk }: {
  label: string
  placeholder: string
  isBig?: boolean
  field?: RefObject<HTMLTextAreaElement>
  /** Where the words wait while this line is not there. */
  typed: { in: Map<string, string>; of: string }
  onAsk(question: string): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const own = useRef<HTMLTextAreaElement>(null)
  const box = field ?? own
  const [text, setText] = useState(() => typed.in.get(typed.of) ?? '')
  const type = (words: string) => {
    setText(words)
    if (words === '') typed.in.delete(typed.of)
    else typed.in.set(typed.of, words)
  }
  useLayoutEffect(() => {
    // as high as its words, up to ten lines
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = `${area.scrollHeight}px`
  }, [text, box])
  // one button of a page is the strong one
  const Ask = isBig ? PrimaryButton : SecondaryButton
  const isFull = text.length >= MAP_ASK_LIMITS.questionChars
  const ask = (event?: FormEvent) => {
    event?.preventDefault()
    if (text.trim() === '') return box.current?.focus()
    onAsk(text)
    type('')
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    ask()
  }
  return (
    <form onSubmit={ask} className="flex min-w-0 flex-col gap-1.5" data-ask-line={isBig ? 'new' : 'after'} data-print-hide="">
      <div className={`flex min-w-0 flex-wrap items-end gap-2 rounded-xl border border-[color:var(--border-control)] bg-raised focus-within:ring-2 focus-within:ring-accent ${isBig ? 'p-3' : 'p-2'}`}>
        <label htmlFor={id} className="sr-only">{label}</label>
        <textarea
          ref={box} id={id} rows={1} value={text} maxLength={MAP_ASK_LIMITS.questionChars} dir="auto" placeholder={placeholder} aria-describedby={isFull ? `${id}-full` : undefined} enterKeyHint="send"
          onChange={({ target }) => type(target.value)} onKeyDown={onKeyDown}
          className={`max-h-60 min-w-0 flex-1 basis-48 resize-none self-center bg-transparent px-2 py-1.5 outline-none placeholder:truncate placeholder:text-secondary ${isBig ? 'min-h-10 text-label-lg' : 'min-h-9 text-label'}`}
        />
        <Ask type="submit" className={`ms-auto gap-2 pointer-coarse:min-h-11 ${isBig ? 'min-h-10' : 'min-h-9'}`} data-ask=""><Send aria-hidden="true" className="size-4 rtl:-scale-x-100" />{t('companyMap.ask.ask')}</Ask>
      </div>
      {isFull && <p id={`${id}-full`} role="status" className="text-label-sm text-secondary" data-question-full="">{t('companyMap.ask.full', { max: formatNumber(MAP_ASK_LIMITS.questionChars) })}</p>}
    </form>
  )
}
