/**
 * Overlays for app artifacts (ART-69, #311): a modal dialog, a popover and a tooltip, written as plain
 * React over the classes of kit:ui.css. None uses a browser dialog (`alert`, `confirm` and `prompt` are
 * forbidden by the page contract). The modal is a `<dialog>` opened with `showModal()`, so the browser
 * keeps focus inside it and puts the rest of the page out of reach; focus goes back to where it was.
 */
import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { cx, focusableIn, ids } from './internal'

/** Content that may close the overlay it is in: a node, or a function given `close`. */
export type OverlayContent = ReactNode | ((close: () => void) => ReactNode)

const render = (content: OverlayContent | undefined, close: () => void) => (typeof content === 'function' ? content(close) : content)

/** An open state the app may keep (`open` + `onOpenChange`) or leave to the component (`defaultOpen`). */
function useOpenState(open: boolean | undefined, defaultOpen: boolean | undefined, onOpenChange: ((open: boolean) => void) | undefined) {
  const [own, setOwn] = useState(defaultOpen ?? false)
  const isOpen = open ?? own
  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setOwn(next)
      onOpenChange?.(next)
    },
    [open, onOpenChange],
  )
  return [isOpen, setOpen] as const
}

type TriggerProps = {
  onClick?: (event: ReactMouseEvent<HTMLElement>) => void
  'aria-haspopup'?: string
  'aria-expanded'?: boolean
  'aria-controls'?: string
  'aria-describedby'?: string
}

/** The trigger element with its click handler kept and the overlay's added after it. */
function withTrigger(trigger: ReactElement | undefined, props: TriggerProps): ReactNode {
  if (!trigger || !isValidElement<TriggerProps>(trigger)) return trigger ?? null
  const own = trigger.props.onClick
  return cloneElement(trigger, {
    ...props,
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      own?.(event)
      if (!event.defaultPrevented) props.onClick?.(event)
    },
  })
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

// ── Dialog ─────────────────────────────────────────────────────────────

export interface DialogProps {
  /** Open, when the app keeps the state; with `onOpenChange`. */
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** A button that opens the dialog. */
  trigger?: ReactElement
  title: ReactNode
  description?: ReactNode
  children?: OverlayContent
  /** Buttons at the foot, the main one last; a function is given `close`. */
  footer?: OverlayContent
  /** The words of the close button, read out; `Close` by default. */
  closeLabel?: string
  /** 420, 560 (default) or 720 px wide at most. */
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const DIALOG_WIDTHS = { sm: 420, md: 560, lg: 720 } as const

/**
 * A modal dialog: Escape, the close button and a click outside it close it, Tab stays inside it, and
 * focus returns to what opened it.
 */
export function Dialog({ open, defaultOpen, onOpenChange, trigger, title, description, children, footer, closeLabel = 'Close', size = 'md', className }: DialogProps) {
  const [isOpen, setOpen] = useOpenState(open, defaultOpen, onOpenChange)
  const dialog = useRef<HTMLDialogElement | null>(null)
  const body = useRef<HTMLDivElement | null>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const base = useId()
  const close = useCallback(() => setOpen(false), [setOpen])
  const isOpenRef = useRef(isOpen)
  isOpenRef.current = isOpen

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (isOpen && !element.open) {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      element.showModal()
      const first = body.current ? focusableIn(body.current)[0] : undefined
      ;(first ?? element.querySelector<HTMLElement>('[data-dialog-close]'))?.focus()
    } else if (!isOpen && element.open) {
      element.close()
    }
  }, [isOpen])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    // Escape: the app's state closes it, so a kept `open` stays the truth
    const onCancel = (event: Event) => {
      // A file field in the dialog says "cancel" too, when its chooser is closed
      if (event.target !== element) return
      event.preventDefault()
      close()
    }
    // Closed by any means (Escape the browser would not let us hold, a form with method="dialog")
    const onClose = () => {
      if (isOpenRef.current) close()
      const back = returnTo.current
      returnTo.current = null
      if (back && back.isConnected) back.focus()
    }
    element.addEventListener('cancel', onCancel)
    element.addEventListener('close', onClose)
    return () => {
      element.removeEventListener('cancel', onCancel)
      element.removeEventListener('close', onClose)
    }
  }, [close])

  // Taken away while open: the page gets its focus back
  useEffect(
    () => () => {
      const back = returnTo.current
      if (back && back.isConnected && dialog.current?.open) back.focus()
    },
    [],
  )

  const style: CSSProperties = { width: `min(${DIALOG_WIDTHS[size]}px, calc(100vw - 32px))` }
  return (
    <>
      {withTrigger(trigger, { 'aria-haspopup': 'dialog', 'aria-expanded': isOpen, onClick: () => setOpen(true) })}
      <dialog
        ref={dialog}
        className={cx('ui-modal', className)}
        style={style}
        aria-labelledby={`${base}-title`}
        aria-describedby={description !== undefined ? `${base}-description` : undefined}
        onClick={event => {
          // The backdrop is the dialog element itself; its content fills it
          if (event.target === event.currentTarget) close()
        }}
      >
        <div className="ui-modal-head">
          <h2 className="ui-modal-title" id={`${base}-title`}>
            {title}
          </h2>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" aria-label={closeLabel} data-dialog-close onClick={close} style={{ padding: 0, width: 36, minHeight: 36 }}>
            <CloseIcon />
          </button>
        </div>
        <div className="ui-modal-body" ref={body}>
          {description !== undefined ? (
            <p className="ui-muted" id={`${base}-description`}>
              {description}
            </p>
          ) : null}
          {isOpen ? render(children, close) : null}
        </div>
        {footer !== undefined ? <div className="ui-modal-foot">{render(footer, close)}</div> : null}
      </dialog>
    </>
  )
}

// ── Popover ────────────────────────────────────────────────────────────

export interface PopoverProps {
  /** The button that opens and closes it. */
  trigger: ReactElement
  children: OverlayContent
  /** Names the popover for screen readers. */
  label?: string
  /** Which edge of the trigger it lines up with; `start` by default. */
  align?: 'start' | 'end'
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** Its width (px); it fits its content otherwise, up to 320 px. */
  width?: number
  className?: string
}

/**
 * A small panel beside a button: filters, a date, a few settings. Focus moves into it when it opens;
 * Escape closes it and returns focus to the button, as does a click outside or Tab past its end. It
 * is drawn over the page (in `document.body`), so a box that clips or scrolls never cuts it.
 */
export function Popover({ trigger, children, label, align = 'start', open, defaultOpen, onOpenChange, width, className }: PopoverProps) {
  const [isOpen, setOpen] = useOpenState(open, defaultOpen, onOpenChange)
  const anchor = useRef<HTMLSpanElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const id = useId()
  const close = useCallback(
    (focusTrigger: boolean) => {
      setOpen(false)
      if (focusTrigger) anchor.current?.querySelector<HTMLElement>('button, a[href], [tabindex]')?.focus()
    },
    [setOpen],
  )

  // Placed under the trigger (over it when there is no room below), kept inside the window
  const measure = useCallback(() => {
    const from = anchor.current?.getBoundingClientRect()
    const box = panel.current
    if (!from || !box) return
    const w = box.offsetWidth
    const h = box.offsetHeight
    const gap = 6
    let left = align === 'end' ? from.right - w : from.left
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8))
    let top = from.bottom + gap
    if (top + h > window.innerHeight - 8 && from.top - gap - h >= 8) top = from.top - gap - h
    // Set on the element, not in state: it must be visible (so focusable) before the effect below ends
    box.style.top = `${Math.round(top)}px`
    box.style.left = `${Math.round(left)}px`
    box.style.visibility = 'visible'
  }, [align])

  useLayoutEffect(() => {
    if (!isOpen) return
    measure()
    const first = panel.current ? focusableIn(panel.current)[0] : undefined
    ;(first ?? panel.current)?.focus()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [isOpen, measure])

  useEffect(() => {
    if (!isOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && (panel.current?.contains(target) || anchor.current?.contains(target))) return
      close(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [isOpen, close])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close(true)
      return
    }
    // Tab past the last part (or Shift+Tab before the first) goes back to the trigger and closes it
    if (event.key === 'Tab' && panel.current) {
      const parts = focusableIn(panel.current)
      const first = parts[0]
      const last = parts[parts.length - 1]
      if ((!event.shiftKey && (parts.length === 0 || document.activeElement === last)) || (event.shiftKey && (parts.length === 0 || document.activeElement === first || document.activeElement === panel.current))) {
        event.preventDefault()
        close(true)
      }
    }
  }

  // Hidden until placed (the first layout effect places it)
  const style: CSSProperties = { position: 'fixed', top: 0, left: 0, visibility: 'hidden', ...(width ? { width } : {}) }
  return (
    <>
      <span ref={anchor} style={{ display: 'inline-flex', maxWidth: '100%' }}>
        {withTrigger(trigger, { 'aria-haspopup': 'dialog', 'aria-expanded': isOpen, 'aria-controls': isOpen ? id : undefined, onClick: () => (isOpen ? close(false) : setOpen(true)) })}
      </span>
      {isOpen && typeof document !== 'undefined'
        ? createPortal(
            <div ref={panel} id={id} role="dialog" aria-label={label} tabIndex={-1} className={cx('ui-popover', className)} style={style} onKeyDown={onKeyDown}>
              {render(children, () => close(true))}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

// ── Tooltip ────────────────────────────────────────────────────────────

export interface TooltipProps {
  /** A few words that explain the trigger. */
  content: ReactNode
  /** One focusable element: a button, a link. */
  children: ReactElement
  /** Where the tip lines up: centred over the trigger, or from its `start` or `end` edge. */
  align?: 'center' | 'start' | 'end'
  className?: string
}

/** A short explanation shown on hover and on keyboard focus; Escape hides it. Never the only way to learn something. */
export function Tooltip({ content, children, align = 'center', className }: TooltipProps) {
  const id = useId()
  const [dismissed, setDismissed] = useState(false)
  const described = isValidElement<TriggerProps>(children) ? ids(children.props['aria-describedby'], id) : id
  return (
    <span
      className={cx('ui-tooltip', align !== 'center' && `ui-tooltip--${align}`, className)}
      data-dismissed={dismissed || undefined}
      onKeyDown={event => {
        if (event.key === 'Escape' && !dismissed) {
          event.stopPropagation()
          setDismissed(true)
        }
      }}
      onMouseLeave={() => setDismissed(false)}
      onBlur={() => setDismissed(false)}
    >
      {isValidElement<TriggerProps>(children) ? cloneElement(children, { 'aria-describedby': described }) : children}
      <span role="tooltip" id={id} className="ui-tooltip-text">
        {content}
      </span>
    </span>
  )
}
