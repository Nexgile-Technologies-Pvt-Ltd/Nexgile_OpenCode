/**
 * What somebody typed and did not send before their sign-in ended by itself (`KeptTyping.tsx`): a card over the page that they come back to,
 * with the words of each field. **Put it back** writes them into the field of the page that has the same name and is empty. A dialog covers
 * the card, so what was typed in one stands in its fields again as soon as the dialog of that name is open. Whatever has no place any more
 * can be copied. It has the words of a form too that closed while somebody wrote in it (`closed-typing.ts`); those go into no dialog by themselves, because
 * the next one of that name is about another thing, except into a field that holds what was stored of them. The card stays until the words are back or somebody removes them. It lies over the top of the page, where the button of a dialog can be
 * (CTL-4: Add ranges), so it can be made small.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { fieldFor, putBack, type KeptField, type KeptTyping as Kept } from './kept-typing'
import { useShellPath } from './router'
import { ShellLink } from './ShellLink'
import { BUTTON, PRESSED, WordsToCopy } from './WordsToCopy'

/** A form that is opened while the card stands there has its fields a moment later. */
const LOOK_MS = 500

export default function KeptTypingCard({ kept, onTaken, onClose }: { kept: Kept; onTaken(field: KeptField): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isHere = useShellPath() === kept.page.replace(/\?.*$/, '')
  const [isSmall, setSmall] = useState(false)
  const Fold = isSmall ? ChevronDown : ChevronUp
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4" data-kept-typing="">
      <section aria-labelledby={`${id}-title`} className="pointer-events-auto flex max-h-[60vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-background px-4 py-3 shadow-elev-2">
        <div className="flex items-start justify-between gap-2">
          <div role="status" className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-title`} className="text-label font-semibold text-foreground">{t('web.keptTyping.title')}</h2>
            {!isSmall && <p className="text-label-sm text-foreground/80">{t(!kept.isClosed ? 'web.keptTyping.body' : kept.fields.every(({ saved }) => saved !== undefined) ? 'web.keptTyping.later' : 'web.keptTyping.closed')}</p>}
          </div>
          <button
            type="button" onClick={() => setSmall(!isSmall)} aria-expanded={!isSmall} aria-controls={`${id}-words`} title={t(isSmall ? 'web.keptTyping.show' : 'web.keptTyping.small')} data-kept-small=""
            className="-my-1 inline-grid size-8 shrink-0 place-items-center rounded-md text-secondary outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11"
          >
            <Fold aria-hidden="true" className="size-4" />
            <span className="sr-only">{t(isSmall ? 'web.keptTyping.show' : 'web.keptTyping.small')}</span>
          </button>
        </div>
        {/* the words go back into their fields also while the card is small */}
        <ul id={`${id}-words`} className={isSmall ? 'hidden' : 'flex flex-col gap-3'}>
          {kept.fields.map((field, at) => <KeptWords key={`${at}-${field.dialog}-${field.label}`} field={field} isClosed={kept.isClosed === true} isHere={isHere} onTaken={() => onTaken(field)} />)}
        </ul>
        <div className={isSmall ? 'hidden' : 'flex flex-wrap items-center justify-between gap-2'}>
          <button type="button" onClick={onClose} className={BUTTON} data-kept-close="">{t('web.keptTyping.close')}</button>
          {!isHere && <ShellLink href={kept.page} className="text-label-sm font-medium text-accent underline underline-offset-4" data-kept-page="">{t('web.keptTyping.page')}</ShellLink>}
        </div>
      </section>
    </div>
  )
}

function KeptWords({ field, isClosed, isHere, onTaken }: { field: KeptField; isClosed: boolean; isHere: boolean; onTaken(): void }) {
  const { t } = useTranslation()
  const [hasPlace, setHasPlace] = useState(false)
  const took = useRef(onTaken)
  useEffect(() => { took.current = onTaken })
  useEffect(() => {
    const look = () => {
      const place = fieldFor(field)
      // It holds the very words that were stored before they typed on: the same form, open again
      const isSame = isHere && place !== null && place.value !== ''
      if (!place || (!isSame && (field.dialog === '' || isClosed))) return setHasPlace(place !== null)
      clearInterval(timer)
      putBack(place, field.text)
      took.current()
    }
    const timer = setInterval(look, LOOK_MS)
    look()
    return () => clearInterval(timer)
  }, [field, isClosed, isHere])
  return (
    <WordsToCopy field={field} note={field.dialog !== '' && !isClosed && <p className="text-label-sm text-foreground/75" data-kept-dialog="">{t('web.keptTyping.inDialog', { name: field.dialog })}</p>}>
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
