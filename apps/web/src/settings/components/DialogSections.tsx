import { useEffect, useRef, type ReactNode } from 'react'
import { keepNoticesInView } from './notices-in-view'

export const DIALOG_SURFACE = 'm-auto w-[calc(100vw-2rem)] rounded-lg border border-border bg-background p-0 text-foreground shadow-modal-small backdrop:bg-scrim'
export const DIALOG_SCROLL_LAYOUT = 'flex max-h-[calc(100dvh-3rem-2px)] min-w-0 flex-col'

/** Keep the first field or action as the browser's initial focus, and let Tab reach the scroll region afterwards. */
export function showDialog(dialog: HTMLDialogElement | null) {
  if (!dialog || dialog.open || typeof dialog.showModal !== 'function') return
  const body = dialog.querySelector<HTMLElement>('[data-dialog-body]')
  if (!body) {
    dialog.showModal()
    return
  }
  // Scroll containers can take native dialog focus even without a tabindex.
  body.removeAttribute('tabindex')
  body.style.overflow = 'clip'
  try {
    dialog.showModal()
  } finally {
    body.style.removeProperty('overflow')
    body.tabIndex = 0
  }
}

export function DialogSections({ titleId, title, children, actions }: { titleId: string; title: ReactNode; children: ReactNode; actions: ReactNode }) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => (body.current ? keepNoticesInView(body.current) : undefined), [])
  return (
    <>
      <h2 id={titleId} className="shrink-0 border-b border-border px-4 py-3.5 text-label-lg font-semibold wrap-anywhere sm:px-6 sm:py-4" data-dialog-header="">
        {title}
      </h2>
      <div
        ref={body}
        role="region"
        aria-labelledby={titleId}
        tabIndex={0}
        className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-6 sm:py-5"
        data-dialog-body=""
      >
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-sunken px-4 py-3 sm:px-6" data-dialog-footer="">
        {actions}
      </div>
    </>
  )
}
