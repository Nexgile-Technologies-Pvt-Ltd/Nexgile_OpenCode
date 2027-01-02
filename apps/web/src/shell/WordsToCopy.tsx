/** Words that somebody typed and did not send, under the name of their field: on the card of `KeptTypingCard.tsx`, and on a page that says why the page they were typed on is gone. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KeptField } from './kept-typing'

export const PRESSED = 'min-h-8 rounded-md px-3 py-1 text-label-sm font-medium pointer-coarse:min-h-11'
export const BUTTON = `${PRESSED} border border-border text-foreground hover:bg-foreground/5`

/** What was typed on something that is gone: `why` it cannot be sent any more. */
export function TypedOnIt({ typed, why }: { typed: readonly KeptField[]; why: string }) {
  const { t } = useTranslation()
  if (typed.length === 0) return null
  return (
    <section aria-labelledby="typed-on-it" className="flex w-full max-w-lg flex-col gap-3 rounded-lg border border-border bg-background px-4 py-3 text-start" data-typed-on-it="">
      <h2 id="typed-on-it" className="text-label font-semibold">{t('web.keptTyping.title')}</h2>
      <p className="text-label-sm text-foreground/80">{why}</p>
      <ul className="flex flex-col gap-3">{typed.map((field, at) => <WordsToCopy key={`${at}-${field.dialog}-${field.label}`} field={field} />)}</ul>
    </section>
  )
}

/** The words of one field, under its name, to read and to copy. `children`: what else can be done with them. */
export function WordsToCopy({ field, note, children }: { field: KeptField; note?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null)
  const name = [field.dialog, field.label || t('web.keptTyping.unnamed')].filter(Boolean).join(': ')
  return (
    <li className="flex min-w-0 flex-col gap-1.5" data-kept-field={field.label}>
      <p id={id} className="text-label-sm font-medium text-foreground">{name}</p>
      <p dir="auto" tabIndex={0} role="group" aria-label={name} className="max-h-32 overflow-y-auto rounded-md bg-foreground/5 px-2 py-1.5 text-label-sm whitespace-pre-wrap text-foreground wrap-anywhere" data-kept-words="">{field.text}</p>
      {note}
      <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-2">
        {children}
        <button type="button" className={BUTTON} onClick={() => navigator.clipboard.writeText(field.text).then(() => setCopied('done'), () => setCopied('failed'))} data-kept-copy="">{t('web.keptTyping.copy')}</button>
        <span role="status" className="text-label-sm text-foreground/75">{copied && t(copied === 'done' ? 'web.keptTyping.copied' : 'web.keptTyping.copyFailed')}</span>
      </div>
    </li>
  )
}
