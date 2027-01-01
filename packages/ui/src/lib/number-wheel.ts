/**
 * A number field in which somebody has just written, and then the wheel of the mouse, or two fingers, to see more of the page.
 * While the pointer stands over the field, the browser does not move the page: it counts the number down or up, and nobody
 * sees that 5 became 2. Here the page moves, as it does over every other field, and the number stays. The field cannot be
 * written in for the moment in which the browser looks at the wheel, so it keeps the keyboard and nothing is told to the page.
 * The arrows of the field and of the keyboard count as before.
 */
export function installNumberWheel(): () => void {
  const turned = ({ target }: WheelEvent) => {
    if (!(target instanceof HTMLInputElement) || target.type !== 'number' || target.readOnly || target !== document.activeElement) return
    target.readOnly = true
    setTimeout(() => {
      target.readOnly = false
    })
  }
  document.addEventListener('wheel', turned, { capture: true, passive: true })
  return () => document.removeEventListener('wheel', turned, { capture: true })
}
