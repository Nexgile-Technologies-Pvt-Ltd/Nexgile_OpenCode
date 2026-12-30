/** A button that opens a few things to choose from. It closes when somebody goes on elsewhere, and with Escape. */
import { useEffect, useRef, type ReactNode } from 'react'

/** So far from the edge of the window a list stays. */
const EDGE = 8

/** Moves the list into the window, wherever its button stands in the row. */
function keepInside(list: HTMLElement): void {
  list.style.translate = ''
  const { left, right } = list.getBoundingClientRect()
  const most = document.documentElement.clientWidth - EDGE
  const by = right > most ? Math.max(most - right, EDGE - left) : Math.max(EDGE - left, 0)
  if (by !== 0) list.style.translate = `${by}px`
}

export function Menu({ label, hasArrow = false, className = '', children }: { label: string; /** It stands among fields and buttons of other kinds. */ hasArrow?: boolean; /** Of the list. */ className?: string; children(close: () => void): ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const close = (): void => box.current?.removeAttribute('open')
  useEffect(() => {
    const away = ({ target }: Event): void => {
      if (!box.current?.contains(target as Node)) close()
    }
    // a phone that is turned round, or a window that gets narrower, with the list open
    const again = (): void => {
      if (list.current && box.current?.open) keepInside(list.current)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    window.addEventListener('resize', again)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
      window.removeEventListener('resize', again)
    }
  }, [])
  return (
    <details
      ref={box}
      className="relative"
      onToggle={() => list.current && box.current?.open && keepInside(list.current)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !box.current?.open) return
        event.stopPropagation()
        close()
        box.current.querySelector('summary')?.focus()
      }}
    >
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-lg border border-subtle bg-paper px-3 py-1.5 text-label-sm font-semibold hover:bg-fill-hover pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        {label}
        {hasArrow && <span aria-hidden className="ms-1.5 text-[0.65em] text-secondary">▼</span>}
      </summary>
      <div ref={list} className={`absolute start-0 z-20 mt-1 flex w-60 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-lg border border-subtle bg-floating p-2 shadow-elev-3 sm:start-auto sm:end-0 ${className}`}>{children(close)}</div>
    </details>
  )
}
