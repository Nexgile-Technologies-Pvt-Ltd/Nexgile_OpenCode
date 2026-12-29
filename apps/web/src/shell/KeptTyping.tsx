/**
 * What somebody typed and did not send before their sign-in ended by itself (`kept-typing.ts`): a card over the page that they come back to,
 * with the words of each field. **Put it back** writes them into the field of the page that has the same name and is empty. A dialog covers
 * the card, so what was typed in one stands in its fields again as soon as the dialog of that name is open. Whatever has no place any more
 * can be copied. The card stays until the words are back or somebody removes them.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldFor, putBack, readKeptTyping, taken, watchTyping, writeKeptTyping, type KeptField, type KeptTyping as Kept } from './kept-typing'
import { useLeftTyping } from './left-typing'
import { useShellPath } from './router'
import { useKnownSession } from './session'
import { ShellLink } from './ShellLink'

/** A form that is opened while the card stands there has its fields a moment later. */
const LOOK_MS = 500
const PRESSED = 'min-h-8 rounded-md px-3 py-1 text-label-sm font-medium pointer-coarse:min-h-11'
const BUTTON = `${PRESSED} border border-border text-foreground hover:bg-foreground/5`

export function KeptTyping() {
  const { session, state } = useKnownSession()
  const userId = state === 'signed-in' ? session?.user.id : undefined
  const [kept, setKept] = useState<Kept | null>(null)
  useEffect(() => watchTyping(), [])
  useLeftTyping(userId ?? null)
  useEffect(() => setKept(userId ? readKeptTyping(userId) : null), [userId])
  if (!kept || !userId) return null
  const keep = (next: Kept | null) => {
    writeKeptTyping(userId, next)
    setKept(next)
  }
  // Read again: two fields of one dialog are taken in the same moment
  const take = (field: KeptField) => {
    const now = readKeptTyping(userId)
    keep(now && taken(now, field))
  }
  return <KeptTypingCard kept={kept} onTaken={take} onClose={() => keep(null)} />
}

export function KeptTypingCard({ kept, onTaken, onClose }: { kept: Kept; onTaken(field: KeptField): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isHere = useShellPath() === kept.page.replace(/\?.*$/, '')
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4" data-kept-typing="">
      <section aria-labelledby={`${id}-title`} className="pointer-events-auto flex max-h-[60vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-background px-4 py-3 shadow-elev-2">
        <div role="status" className="flex flex-col gap-1">
          <h2 id={`${id}-title`} className="text-label font-semibold text-foreground">{t('web.keptTyping.title')}</h2>
          <p className="text-label-sm text-foreground/80">{t('web.keptTyping.body')}</p>
        </div>
        <ul className="flex flex-col gap-3">
          {kept.fields.map((field, at) => <KeptWords key={`${at}-${field.dialog}-${field.label}`} field={field} onTaken={() => onTaken(field)} />)}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={onClose} className={BUTTON} data-kept-close="">{t('web.keptTyping.close')}</button>
          {!isHere && <ShellLink href={kept.page} className="text-label-sm font-medium text-accent underline underline-offset-4" data-kept-page="">{t('web.keptTyping.page')}</ShellLink>}
        </div>
      </section>
    </div>
  )
}

/** The words of one field, under its name, to read and to copy. `children`: what else can be done with them. */
export function WordsToCopy({ field, note, children }: { field: KeptField; note?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null)
  const name = [field.dialog, field.label || t('web.keptTyping.unnamed')].filter(Boolean).join(': ')
  return (
    <li className="flex min-w-0 flex-col gap-1.5" data-kept-field={field.label}>
      <p className="text-label-sm font-medium text-foreground">{name}</p>
      <p dir="auto" tabIndex={0} role="group" aria-label={name} className="max-h-32 overflow-y-auto rounded-md bg-foreground/5 px-2 py-1.5 text-label-sm whitespace-pre-wrap text-foreground wrap-anywhere" data-kept-words="">{field.text}</p>
      {note}
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <button type="button" className={BUTTON} onClick={() => navigator.clipboard.writeText(field.text).then(() => setCopied('done'), () => setCopied('failed'))} data-kept-copy="">{t('web.keptTyping.copy')}</button>
        <span role="status" className="text-label-sm text-foreground/75">{copied && t(copied === 'done' ? 'web.keptTyping.copied' : 'web.keptTyping.copyFailed')}</span>
      </div>
    </li>
  )
}

function KeptWords({ field, onTaken }: { field: KeptField; onTaken(): void }) {
  const { t } = useTranslation()
  const [hasPlace, setHasPlace] = useState(false)
  const took = useRef(onTaken)
  useEffect(() => { took.current = onTaken })
  useEffect(() => {
    const look = () => {
      const place = fieldFor(field)
      if (!place || field.dialog === '') return setHasPlace(place !== null)
      clearInterval(timer)
      putBack(place, field.text)
      took.current()
    }
    const timer = setInterval(look, LOOK_MS)
    look()
    return () => clearInterval(timer)
  }, [field])
  return (
    <WordsToCopy field={field} note={field.dialog !== '' && <p className="text-label-sm text-foreground/75" data-kept-dialog="">{t('web.keptTyping.inDialog', { name: field.dialog })}</p>}>
      {hasPlace && (
        <button
          type="button"
          className={`${PRESSED} bg-accent-solid text-on-accent`}
          onClick={() => {
            const place = fieldFor(field)
            if (!place) return setHasPlace(false)
            putBack(place, field.text)
            place.focus()
            onTaken()
          }}
          data-kept-put-back=""
        >
          {t('web.keptTyping.putBack')}
        </button>
      )}
    </WordsToCopy>
  )
}
