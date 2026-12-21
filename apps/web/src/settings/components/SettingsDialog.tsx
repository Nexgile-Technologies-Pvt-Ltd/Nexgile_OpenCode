/**
 * The settings pages' dialog (WEB-07): a native `<dialog>` opened with `showModal()`, as WEB-04's delete dialog. The
 * browser keeps the focus inside and the page behind inert; when it closes the focus goes back to the button that
 * opened it. Escape and clicks on the backdrop cancel it unless an action is running (`busy`).
 *
 * The dialog is rendered at the end of `<body>`, so one dialog can open another (a workspace's Secrets tab opens Add
 * secret) without a form inside a form; its submit and Escape stop there and never reach the dialog under it.
 */
import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface SettingsDialogProps {
  title: ReactNode
  /** Read out with the title (`aria-describedby`). */
  description?: ReactNode
  children?: ReactNode
  /** The buttons, at the bottom right. */
  actions: ReactNode
  onClose(): void
  /** While true, Escape and backdrop clicks do nothing. */
  busy?: boolean
  onSubmit?(event: FormEvent<HTMLFormElement>): void
  /** `data-settings-dialog` value, for the tests. */
  name?: string
  /** `true`: 32rem; `'lg'`: 42rem; `'xl'`: 64rem for wide tables. */
  wide?: boolean | 'lg' | 'xl'
  /** Keep the heading and actions in view while long content scrolls. */
  scrollBody?: boolean
}

export function SettingsDialog({ title, description, children, actions, onClose, busy = false, onSubmit, name, wide = false, scrollBody }: SettingsDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const content = (
    <>
      {description && <div id={`${id}-description`} className="flex flex-col gap-2 text-label-sm">{description}</div>}
      {children}
    </>
  )
  // A layout effect: its cleanup runs while the dialog is still in the page, so closing it there gives the focus back
  // to the element that had it before (the browser's own restore needs a connected dialog), which is also done by
  // hand for a browser that does not
  useLayoutEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      dialog?.close()
      if (opener?.isConnected && document.activeElement !== opener) opener.focus()
    }
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-description` : undefined}
      data-settings-dialog={name}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) onClose()
      }}
      className={`m-auto w-[calc(100vw-2rem)] ${wide === 'xl' ? 'max-w-5xl' : wide === 'lg' ? 'max-w-2xl' : wide ? 'max-w-lg' : 'max-w-md'} rounded-lg border border-border bg-background p-0 text-foreground shadow-modal-small backdrop:bg-scrim`}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onSubmit?.(event)
        }}
        className={scrollBody ? 'flex max-h-[calc(100dvh-3rem)] flex-col' : 'flex flex-col gap-4 p-5'}
      >
        <h2 id={`${id}-title`} className={`text-label-lg font-semibold ${scrollBody ? 'shrink-0 border-b border-border p-4 [overflow-wrap:anywhere] sm:px-6 sm:py-5' : ''}`}>{title}</h2>
        {scrollBody ? (
          <div
            role="region"
            aria-labelledby={`${id}-title`}
            tabIndex={0}
            className="overflow-y-auto overscroll-contain p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-6 sm:py-5"
          >
            <div className="flex min-w-0 flex-col gap-4">{content}</div>
          </div>
        ) : content}
        <div className={`flex flex-wrap justify-end gap-2 ${scrollBody ? 'shrink-0 border-t border-border bg-sunken px-4 py-3 sm:px-6' : ''}`}>{actions}</div>
      </form>
    </dialog>,
    document.body,
  )
}
