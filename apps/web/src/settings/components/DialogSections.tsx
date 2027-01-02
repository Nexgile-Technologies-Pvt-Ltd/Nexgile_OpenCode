import { useEffect, useRef, type ReactNode } from 'react'
import { keepNoticesInView } from './notices-in-view'

export { showDialog } from './show-dialog'

export const DIALOG_SURFACE = 'm-auto w-[calc(100vw-2rem)] rounded-lg border border-border bg-background p-0 text-foreground shadow-modal-small backdrop:bg-scrim'
export const DIALOG_SCROLL_LAYOUT = 'flex max-h-[calc(var(--seen,100dvh)-3rem-2px)] min-w-0 flex-col'

/** `beside`: a small button after the title, which is not part of the dialog's name. */
export function DialogSections({ titleId, title, beside, children, actions }: { titleId: string; title: ReactNode; beside?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => (body.current ? keepNoticesInView(body.current) : undefined), [])
  return (
    <>
      <DialogTitle id={titleId} beside={beside} className="shrink-0 border-b border-border px-4 py-3.5 sm:px-6 sm:py-4">{title}</DialogTitle>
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
      {actions !== undefined && (
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-sunken px-4 py-3 sm:px-6 [&>button]:max-sm:min-h-11 [&>button]:pointer-coarse:min-h-11" data-dialog-footer="">
          {actions}
        </div>
      )}
    </>
  )
}

function DialogTitle({ id, beside, className, children }: { id: string; beside?: ReactNode; className: string; children: ReactNode }) {
  const words = 'text-label-lg font-semibold wrap-anywhere'
  if (!beside) return <h2 id={id} className={`${className} ${words}`} data-dialog-header="">{children}</h2>
  return (
    <div className={`${className} flex min-w-0 items-center gap-1`} data-dialog-header="">
      <h2 id={id} className={`min-w-0 ${words}`}>{children}</h2>
      {/* no higher than the line of the title */}
      <span className="-my-2 flex shrink-0">{beside}</span>
    </div>
  )
}
