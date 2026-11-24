/**
 * Toasts for app artifacts (ART-69, #311): a short message about what just happened (saved, sent,
 * could not save), in a polite live region at the foot of the window, never a browser dialog.
 *
 * `toast("Saved", { tone: "good" })` from anywhere: a `<Toaster />` the app renders shows it, or one
 * is added to the page the first time a toast is asked for. Nothing runs when the module loads.
 */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { cx } from './internal'
import type { Tone } from './content'

export interface ToastOptions {
  tone?: Tone
  /** A bold line before the message. */
  title?: ReactNode
  /** How long it stays, in ms; 6000 by default, and until closed for `bad` (an error must be read). 0 keeps it. */
  duration?: number
}

interface ToastItem {
  id: number
  message: ReactNode
  title?: ReactNode
  tone?: Tone
}

let items: ToastItem[] = []
let nextId = 1
let toasters = 0
let autoMounted = false
const listeners = new Set<() => void>()
const timers = new Map<number, ReturnType<typeof setTimeout>>()

const emit = () => {
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Closes a toast. */
export function dismissToast(id: number): void {
  const timer = timers.get(id)
  if (timer !== undefined) clearTimeout(timer)
  timers.delete(id)
  if (!items.some(item => item.id === id)) return
  items = items.filter(item => item.id !== id)
  emit()
}

/** Shows a toast; returns its id, for `dismissToast`. */
export function toast(message: ReactNode, options: ToastOptions = {}): number {
  const id = nextId++
  const item: ToastItem = { id, message, title: options.title, tone: options.tone }
  const duration = options.duration ?? (options.tone === 'bad' ? 0 : 6000)
  const show = () => {
    items = [...items, item].slice(-5)
    emit()
    if (duration > 0) timers.set(id, setTimeout(() => dismissToast(id), duration))
  }
  if (toasters === 0 && !autoMounted && typeof document !== 'undefined' && document.body) {
    // No <Toaster /> in the app: add one. The live region is in the page before the toast arrives,
    // so a screen reader reads it out.
    autoMounted = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    createRoot(host).render(<Toaster />)
    setTimeout(show, 50)
  } else {
    show()
  }
  return id
}

/** `toast` and `dismissToast`, for components that prefer a hook. */
export function useToast(): { toast: typeof toast; dismiss: typeof dismissToast } {
  return { toast, dismiss: dismissToast }
}

export interface ToasterProps {
  /** In the page's flow (a panel's foot) instead of fixed at the foot of the window. */
  inline?: boolean
  /** The words of each toast's close button, read out; `Dismiss` by default. */
  closeLabel?: string
  className?: string
}

/** Where toasts show. Render one, near the root of the app; without it, one is added when needed. */
export function Toaster({ inline, closeLabel = 'Dismiss', className }: ToasterProps) {
  const shown = useSyncExternalStore(
    subscribe,
    () => items,
    () => items,
  )
  useEffect(() => {
    toasters += 1
    return () => {
      toasters -= 1
    }
  }, [])
  return (
    <div className={cx('ui-toasts', inline && 'ui-toasts--inline', className)} role="status" aria-live="polite">
      {shown.map(item => (
        <div key={item.id} className="ui-toast" data-tone={item.tone && item.tone !== 'accent' && item.tone !== 'neutral' ? item.tone : undefined}>
          <div className="ui-notice-body">
            {item.title !== undefined ? <strong style={{ display: 'block' }}>{item.title}</strong> : null}
            {item.message}
          </div>
          <button type="button" className="ui-notice-close" aria-label={closeLabel} onClick={() => dismissToast(item.id)}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
      ))}
    </div>
  )
}
