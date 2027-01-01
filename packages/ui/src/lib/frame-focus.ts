/**
 * Shows on a frame that the focus is in it, with `data-focus` for the styles. To them a frame never has the focus, neither on it nor in it, so
 * whoever works with the keyboard alone would not see where they are.
 */
export function installFrameFocus(): () => void {
  const over = new AbortController()
  const { signal } = over
  let isByKey = false
  document.addEventListener('keydown', ({ key }) => void (isByKey = key === 'Tab'), { capture: true, signal })
  document.addEventListener('pointerdown', () => void (isByKey = false), { capture: true, signal })
  window.addEventListener('blur', () => {
    const frame = document.activeElement
    if (!isByKey || !(frame instanceof HTMLIFrameElement)) return
    frame.dataset.focus = ''
    window.addEventListener('focus', () => delete frame.dataset.focus, { once: true })
  }, { signal })
  return () => over.abort()
}
