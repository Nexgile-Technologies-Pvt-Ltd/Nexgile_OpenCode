/**
 * The foot of a list: what is done with the rows that somebody ticked, and what came of it.
 *
 * Above the list nobody saw it: whoever ticks the hundredth row is far below the first. And it pushed the rows down when the first was ticked,
 * away from under the pointer. At the foot of the window it is in sight wherever somebody is in the list, and no row moves.
 */
import { ChevronDown, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { SecondaryButton } from '../../pages/page-parts'

/**
 * A child of the column that holds all rows of the list; it is drawn as its last one wherever it stands in it. Where it stands is where the
 * keyboard comes by: after a list that is one stop of Tab (a grid), and before a list with many, beside the box that ticks all of it.
 */
export function AtFoot({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none sticky bottom-3 z-20 order-last flex min-w-0 flex-col items-center gap-2 *:pointer-events-auto print:hidden" data-at-foot="">{children}</div>
}

/** For the box around the rows while the bar stands: a row that gets the focus is not left behind it. */
export const CLEAR_OF_FOOT = '**:scroll-mb-48'

/**
 * The bar for the ticked rows: `title` says how many, the rest is what can be done with them. It takes at most half of a low window, and
 * scrolls then. On a phone it would lie over the rows that somebody ticks, so it is one line there until they press **Change…**.
 */
export function ChosenBar({ label, title, className = '', children, ...rest }: { label: string; title?: ReactNode; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'title'>) {
  const { t } = useTranslation()
  const id = useId()
  const bar = useRef<HTMLElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  useEffect(() => showTickedRow(bar.current!), [])
  return (
    <section ref={bar} aria-label={label} className={`max-h-[50dvh] w-full min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-border bg-raised p-3 text-label-sm shadow-elev-2 ${className}`} {...rest}>
      {title && (
        <div className="flex basis-full items-center justify-between gap-3 md:contents">
          {title}
          <SecondaryButton className="h-9 shrink-0 gap-1.5 px-3 md:hidden pointer-coarse:h-11" aria-expanded={isOpen} aria-controls={id} onClick={() => setIsOpen(!isOpen)} data-bulk-open="">
            {t('specs.views.bulk.change')}
            <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${isOpen ? '' : 'rotate-180'}`} />
          </SecondaryButton>
        </div>
      )}
      <div id={id} className={`contents ${title && !isOpen ? 'max-md:hidden' : ''}`}>{children}</div>
    </section>
  )
}

/** The bar comes with the first tick. When it comes over that very row, the list moves up by as much as it takes to see the row. */
function showTickedRow(bar: HTMLElement): void {
  const list = bar.closest('[data-at-foot]')?.parentElement
  const boxes = [...(list?.querySelectorAll('input[type="checkbox"]:checked') ?? [])]
  // Other boxes of the page, such as the ones for its columns, stand in no row or in a menu that is closed
  const [row, ...others] = boxes.flatMap((box) => (bar.contains(box) || !box.checkVisibility() ? [] : (box.closest('li, tr, [role="row"]') ?? [])))
  if (!row || others.length > 0) return
  const under = row.getBoundingClientRect().bottom + 8 - bar.getBoundingClientRect().top
  if (under <= 0) return
  for (let el = bar.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return void (el.scrollTop += under)
  }
}

/** Lets all rows go again. The button leaves with the bar: the focus goes to `backTo`, a selector for a place in the list. */
export function LetGoButton({ onClear, backTo, disabled }: { onClear(): void; backTo: string; disabled?: boolean }) {
  const { t } = useTranslation()
  return (
    <SecondaryButton
      disabled={disabled}
      onClick={() => {
        onClear()
        focusSoon(() => (isFocusLost() ? document.querySelector<HTMLElement>(backTo) : null))
      }}
      data-bulk-clear=""
    >
      {t('specs.views.bulk.clearSelection')}
    </SecondaryButton>
  )
}

/**
 * What came of it, in the place where it was pressed. It stands there from the start, without words and out of sight: a screen reader does not
 * read a line that arrives with its words in it. `takesFocus`: the button that was pressed went with the bar, so the focus comes here;
 * `boxRef` for a list that moves it itself, after it has read its rows again. `actions`: Undo.
 */
export function SaidAtFoot({ children, actions, onDismiss, takesFocus = false, boxRef, ...rest }: { children: ReactNode; actions?: ReactNode; onDismiss(): void; takesFocus?: boolean; boxRef?: RefObject<HTMLDivElement> } & Omit<HTMLAttributes<HTMLElement>, 'children'>) {
  const own = useRef<HTMLDivElement>(null)
  const box = boxRef ?? own
  const isSaid = children !== null && children !== undefined && children !== false && children !== ''
  useEffect(() => {
    if (isSaid && takesFocus) focusSoon(() => (isFocusLost() ? box.current : null), { preventScroll: true })
  }, [isSaid, takesFocus, box])
  return (
    <div ref={box} tabIndex={-1} className={isSaid ? 'flex w-fit max-w-full items-center gap-3 rounded-lg border border-border bg-raised py-1.5 ps-3.5 pe-1.5 text-label-sm shadow-elev-2 outline-none focus-visible:ring-2 focus-visible:ring-accent' : 'sr-only'} {...rest}>
      <p role="status" className="min-w-0 wrap-anywhere">{children}</p>
      {isSaid && actions}
      {isSaid && <DismissButton onDismiss={onDismiss} />}
    </div>
  )
}

/** Why it was refused, in the same place. What only came to a toast shows nothing here. */
export function RefusedAtFoot({ children, onDismiss }: { children: ReactNode; onDismiss(): void }) {
  return (
    <div className="hidden max-w-full items-center gap-1 rounded-lg bg-background pe-1 shadow-elev-2 has-[div[role=alert]]:flex" data-refused-at-foot="">
      {children}
      <DismissButton onDismiss={onDismiss} />
    </div>
  )
}

function DismissButton({ onDismiss }: { onDismiss(): void }) {
  const { t } = useTranslation()
  return (
    <button type="button" className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover pointer-coarse:size-11" aria-label={t('specs.views.dismiss')} onClick={onDismiss} data-said-dismiss="">
      <X aria-hidden="true" className="size-4" />
    </button>
  )
}
