/**
 * The settings pages' dialog (WEB-07): a native `<dialog>` opened with `showModal()`, as WEB-04's delete dialog. The
 * browser keeps the focus inside and the page behind inert; when it closes the focus goes back to the button that
 * opened it, or near it when its row is gone (`focusPlace`). Escape and clicks on the backdrop cancel it unless an action is running (`busy`). A double click on its last
 * button presses nothing on the page behind it. A link in it to a page of the app closes it. A press that is refused leads to the first field
 * that has to be changed. While the answers of what stands in it come, its upper edge stays (`dialog-place.ts`), and what stands below a part that waits
 * is not seen yet (`@nexgile/ui/from-above`): the button at its foot is not somewhere else when it is pressed, nor there before the warning above it.
 *
 * The dialog is rendered at the end of `<body>`, so one dialog can open another (a workspace's Secrets tab opens Add
 * secret) without a form inside a form; its submit and Escape stop there and never reach the dialog under it.
 */
import { createContext, useContext, useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { fillsFromAbove } from '@nexgile/ui/from-above'
import { DIALOG_SCROLL_LAYOUT, DIALOG_SURFACE, DialogSections, showDialog } from './DialogSections'
import { noteClosed } from '../../shell/left-typing'
import { keepsItsPlace } from './dialog-place'
import { focusPlace } from './focus-place'
import { leadToFault } from './lead-to-fault'
import { dropSecondClick } from './second-click'

/** Pages with several dialogs can use the same scroll layout for all of them, including confirmations. */
export const ScrollDialogBodyContext = createContext(false)

export interface SettingsDialogProps {
  title: ReactNode
  /** A small button after the title, which is not part of the dialog's name. */
  besideTitle?: ReactNode
  /** Read out with the title (`aria-describedby`). */
  description?: ReactNode
  children?: ReactNode
  /** The buttons, at the bottom right. Left out: what stands in it is a form of its own, with its own buttons. */
  actions?: ReactNode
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
  /** With `scrollBody`: as high as this from the start, whatever stands in it. For one that shows one thing after the other, or more after a moment: nothing moves away from under a press. */
  steady?: boolean
}

export function SettingsDialog({ title, besideTitle, description, children, actions, onClose, busy = false, onSubmit, name, wide = false, scrollBody, steady = false }: SettingsDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const faultSaid = useRef<HTMLParagraphElement>(null)
  const id = useId()
  const scrollByDefault = useContext(ScrollDialogBodyContext)
  const scroll = scrollBody ?? scrollByDefault
  const layout = scroll ? `${DIALOG_SCROLL_LAYOUT} ${steady ? 'h-144 [&>[data-dialog-body]]:flex-1' : ''}` : 'flex flex-col gap-4 p-5'
  const content = (
    <>
      {description && <div id={`${id}-description`} className="flex flex-col gap-2 text-label-sm">{description}</div>}
      {children}
    </>
  )
  const inside = scroll ? (
    <DialogSections titleId={`${id}-title`} title={title} beside={besideTitle} actions={actions}>{content}</DialogSections>
  ) : (
    <>
      {besideTitle ? <div className="flex min-w-0 items-center gap-1"><h2 id={`${id}-title`} className="min-w-0 text-label-lg font-semibold">{title}</h2>{besideTitle}</div> : <h2 id={`${id}-title`} className="text-label-lg font-semibold">{title}</h2>}
      {content}
      {actions !== undefined && <div className="flex flex-wrap justify-end gap-2 [&>button]:max-sm:min-h-11 [&>button]:pointer-coarse:min-h-11">{actions}</div>}
    </>
  )
  // A layout effect: its cleanup runs while the dialog is still in the page, so closing it there gives the focus back
  // to the element that had it before (the browser's own restore needs a connected dialog), which is also done by
  // hand for a browser that does not
  useLayoutEffect(() => {
    const dialog = ref.current
    const opener = focusPlace(document.activeElement === document.body ? null : document.activeElement)
    showDialog(dialog)
    // the buttons of a steady one stay where they are, whatever comes above them
    const body = steady ? dialog?.querySelector<HTMLElement>('[data-dialog-body]') : null
    const ends = dialog?.open ? [keepsItsPlace(dialog), fillsFromAbove(body ?? dialog)] : []
    return () => {
      for (const end of ends) end()
      dialog?.close()
      dropSecondClick(window)
      opener.restore()
    }
    // once: what it is when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-description` : undefined}
      data-settings-dialog={name}
      onCancel={(event) => {
        // A file field says "cancel" too, when its chooser is closed or the same file is picked again: that is not Escape
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        event.stopPropagation()
        if (busy) return
        noteClosed(event.currentTarget)
        onClose()
      }}
      onClick={(event) => {
        // The app is at the link's page now. Mostly the dialog went with the page before; one tab of a page leaves it to the next
        if (busy || !event.defaultPrevented || (event.target as Element).closest<HTMLAnchorElement>('a[href]')?.href !== window.location.href) return
        setTimeout(() => { if (ref.current) onClose() })
      }}
      className={`${DIALOG_SURFACE} ${wide === 'xl' ? 'max-w-5xl' : wide === 'lg' ? 'max-w-2xl' : wide ? 'max-w-lg' : 'max-w-md'} ${scroll ? 'overflow-hidden' : ''}`}
    >
      {actions === undefined ? <div className={layout}>{inside}</div> : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            const before = document.activeElement
            onSubmit?.(event)
            leadToFault(event.currentTarget, before, faultSaid.current)
          }}
          className={layout}
        >
          {inside}
        </form>
      )}
      <p ref={faultSaid} aria-live="polite" className="sr-only" data-fault-said="" />
    </dialog>,
    document.body,
  )
}
