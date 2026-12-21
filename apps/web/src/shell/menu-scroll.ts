import { useEffect, useRef, useState } from 'react'

/** Capture scroll on nested containers too. A wheel at the page boundary may not emit scroll. */
function onOutsideScroll<T extends HTMLElement>(current: () => T | null, close: (menu: T) => void) {
  function dismiss(event: Event) {
    const menu = current()
    if (!menu || event.composedPath().includes(menu)) return
    close(menu)
  }
  const options = { capture: true, passive: true }
  document.addEventListener('wheel', dismiss, options)
  document.addEventListener('scroll', dismiss, options)
  return () => {
    document.removeEventListener('wheel', dismiss, true)
    document.removeEventListener('scroll', dismiss, true)
  }
}

export function useScrollableMenu() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const scrolled = useRef(false)

  useEffect(() => {
    if (!open) return
    scrolled.current = false
    return onOutsideScroll(() => panel.current, () => {
      scrolled.current = true
      setOpen(false)
    })
  }, [open])

  function onCloseAutoFocus(event: Event) {
    if (!scrolled.current) return
    // Radix's default focus restoration can scroll the trigger back into view.
    event.preventDefault()
    trigger.current?.focus({ preventScroll: true })
  }
  return {
    root: { open, onOpenChange: setOpen, modal: false },
    trigger,
    content: { ref: panel, onCloseAutoFocus },
  }
}

export function dismissSelectOnScroll() {
  if (!CSS.supports('selector(select:open)') || !CSS.supports('appearance: base-select')) return
  return onOutsideScroll(() => {
    const select = document.activeElement?.closest<HTMLSelectElement>('[data-shell-frame] select:open')
    return select && getComputedStyle(select).appearance === 'base-select' ? select : null
  }, select => {
    // The browser owns ::picker(select). Blur alone doesn't close it, and selects have
    // no hidePicker(). Reset its appearance for one layout without changing the value.
    select.setAttribute('data-dismiss-picker', '')
    void select.offsetHeight
    select.removeAttribute('data-dismiss-picker')
    select.focus({ preventScroll: true })
  })
}
