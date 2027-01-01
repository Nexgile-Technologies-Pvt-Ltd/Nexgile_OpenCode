/**
 * Shows on a frame that the focus is in it (`style.css`). To the styles a frame never has the focus, in it or on it, so whoever works with the
 * keyboard alone would not see where they are.
 */
export function showFocusInFrames(): void {
  let isByKey = false
  document.addEventListener('keydown', ({ key }) => void (isByKey = key === 'Tab'), true)
  document.addEventListener('pointerdown', () => void (isByKey = false), true)
  addEventListener('blur', () => {
    const frame = document.activeElement
    if (!isByKey || !(frame instanceof HTMLIFrameElement)) return
    frame.dataset.focus = ''
    addEventListener('focus', () => delete frame.dataset.focus, { once: true })
  })
}
