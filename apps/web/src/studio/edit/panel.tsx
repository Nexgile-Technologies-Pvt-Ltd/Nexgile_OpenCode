/** The parts that the side pages of the canvas have in common. */
import { forwardRef, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, X } from 'lucide-react'
import { FOCUS } from '../changes/parts'

export const PANEL_LABEL = 'text-label-sm font-medium text-secondary'
export const PANEL_BUTTON = `inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg py-1 border border-border bg-background px-2.5 text-label-sm font-medium hover:bg-fill-hover disabled:opacity-50 ${FOCUS}`
const ICON = `grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover ${FOCUS}`

export interface PanelProps {
  /** What it is, above the title. */
  kind: ReactNode
  /** The page at the side then scrolls so that the heading covers nothing of what the keyboard is on (`Aside` in canvas/WorkflowCanvas.tsx). */
  stickyHeader?: boolean
  title: string
  onClose(): void
  /** Leads back to where the person came from. */
  back?: { title: string; go(): void } | null
  children: ReactNode
  [data: `data-${string}`]: string | undefined
}

/** The reference is the heading, which gets the focus when the page opens. */
export const Panel = forwardRef<HTMLHeadingElement, PanelProps>(function Panel({ kind, title, onClose, back, children, stickyHeader, ...rest }, heading) {
  const { t } = useTranslation()
  const id = useId()
  const page = useRef<HTMLElement>(null)
  // The page before it may have been scrolled down. The braces matter: newer browsers answer `scrollTo` with a promise.
  useLayoutEffect(() => {
    page.current?.closest('[data-canvas-aside]')?.scrollTo(0, 0)
  }, [])
  return (
    <section ref={page} aria-labelledby={id} className="flex min-w-0 flex-col gap-4 text-label data-[parts]:gap-3" data-sticky-heading={stickyHeader ? '' : undefined} {...rest}>
      <header className={`flex min-w-0 items-center gap-2 border-b border-border pb-3 ${stickyHeader ? 'min-[50rem]:sticky -top-4 z-10 -mt-4 bg-raised pt-4' : ''}`}>
        {back && <button type="button" onClick={back.go} aria-label={t('studio.edit.back', { title: back.title })} title={t('studio.edit.back', { title: back.title })} className={ICON} data-panel-back=""><ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" /></button>}
        <div className="min-w-0 flex-1">
          <p className={`flex items-center gap-1.5 [&>svg]:text-accent ${PANEL_LABEL}`}>{kind}</p>
          <h3 id={id} ref={heading} tabIndex={-1} dir="auto" className={`text-label-lg font-semibold outline-none wrap-anywhere ${stickyHeader ? 'min-[50rem]:line-clamp-2' : ''}`} title={title}>{title}</h3>
        </div>
        <button type="button" onClick={onClose} aria-label={t('studio.canvas.closeDetails', { title })} className={ICON} data-close-details=""><X aria-hidden="true" className="size-4" /></button>
      </header>
      {children}
    </section>
  )
})
