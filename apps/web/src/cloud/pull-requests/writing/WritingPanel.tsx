/** **Ask** and **Decide** (PRQ-5): a column beside the changes where the window has room for it, else a sheet over the page that its two buttons open. */
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { focusPlace } from '../../../settings/components/focus-place'
import { dropSecondClick } from '../../../settings/components/second-click'
import { showDialog } from '../../../settings/components/show-dialog'
import { CARD, FOCUS } from '../../looks'

export type PanelPart = 'ask' | 'decide'
/** The fields of the panel, so that a button or a key can put the focus there. */
export const PANEL = { ask: 'pull-request-ask', askTitle: 'pull-request-ask-title', decide: 'pull-request-review-text', decideTitle: 'pull-request-decide-title' } as const
export const focusPart = (part: PanelPart): void => {
  const field = document.getElementById(part === 'ask' ? PANEL.ask : PANEL.decide) ?? document.getElementById(part === 'ask' ? PANEL.askTitle : PANEL.decideTitle)
  field?.focus({ preventScroll: true })
  field?.scrollIntoView({ block: 'nearest' })
}

export function WritingPanel({ isBeside, open, onClose, children }: { isBeside: boolean; /** The part that somebody asked for; null: the sheet is closed. */ open: PanelPart | null; onClose(): void; children: ReactNode }) {
  const { t } = useTranslation()
  if (isBeside) return <aside aria-label={t('web.pullRequests.panel')} className={`${CARD} sticky top-3 flex max-h-[calc(100dvh-5.5rem)] flex-col gap-5 overflow-y-auto p-4`} data-panel="beside">{children}</aside>
  return open && <Sheet part={open} onClose={onClose}>{children}</Sheet>
}

/** The browser keeps the focus in it. Closed, the focus goes back to the button, unless something on the page takes it. */
function Sheet({ part, onClose, children }: { part: PanelPart; onClose(): void; children: ReactNode }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    const opener = focusPlace(isFocusLost() ? null : document.activeElement)
    showDialog(dialog)
    return () => {
      dialog?.close()
      dropSecondClick(window)
      opener.restore()
    }
  }, [])
  useLayoutEffect(() => focusPart(part), [part])
  return createPortal(
    <dialog
      ref={ref} aria-label={t('web.pullRequests.panel')} data-panel="sheet"
      className="ms-auto me-0 h-[var(--seen,100dvh)] max-h-none w-full max-w-md overflow-y-auto bg-background p-4 text-foreground backdrop:bg-scrim"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onClick={(event) => { if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose() }}
    >
      <div className="relative flex min-w-0 flex-col gap-5">
        <button type="button" onClick={onClose} aria-label={t('common.close')} title={t('common.close')} className={`absolute end-0 -top-1.5 inline-grid size-9 place-items-center rounded-md text-secondary hover:bg-fill-hover max-sm:-top-2.5 max-sm:size-11 ${FOCUS}`} data-close-panel=""><X aria-hidden="true" className="size-4" /></button>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
