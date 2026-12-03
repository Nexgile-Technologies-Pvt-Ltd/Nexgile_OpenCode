/**
 * The settings pages' dialog (WEB-07): a native `<dialog>` opened with `showModal()`, as WEB-04's delete dialog. The
 * browser keeps the focus inside and the page behind inert; when it closes the focus goes back to the button that
 * opened it. Escape closes it unless an action is running (`busy`).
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
  /** While true, Escape does nothing. */
  busy?: boolean
  onSubmit?(event: FormEvent<HTMLFormElement>): void
  /** `data-settings-dialog` value, for the tests. */
  name?: string
  /** `true`: 32rem; `'xl'`: 64rem, for a table with many columns (a workspace's Secrets tab). */
  wide?: boolean | 'xl'
}

export function SettingsDialog({ title, description, children, actions, onClose, busy = false, onSubmit, name, wide = false }: SettingsDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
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
      className={`m-auto w-[calc(100vw-2rem)] ${wide === 'xl' ? 'max-w-5xl' : wide ? 'max-w-lg' : 'max-w-md'} rounded-lg border border-border bg-background p-0 text-foreground shadow-modal-small backdrop:bg-scrim`}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onSubmit?.(event)
        }}
        className="flex flex-col gap-4 p-5"
      >
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{title}</h2>
        {description && <div id={`${id}-description`} className="flex flex-col gap-2 text-label-sm">{description}</div>}
        {children}
        <div className="flex flex-wrap justify-end gap-2">{actions}</div>
      </form>
    </dialog>,
    document.body,
  )
}
