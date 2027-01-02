/**
 * A press with the mouse gives a button, a tick box and a link the focus, in Safari on a Mac too. Every other browser does so by itself;
 * Safari leaves out what has no `tabindex` of its own (`isMouseFocusable` in WebKit). A menu that closes when the focus leaves it would then
 * close before the press on its own button counts, and a dialog would not know what to give the focus back to.
 *
 * What is pressed has a `tabindex` for the moment in which the browser moves the focus: so it does it itself, without the ring that the
 * keyboard gets. Returns its removal.
 */
const PRESSED = 'button, a[href], input:is([type="button"], [type="submit"], [type="reset"], [type="checkbox"], [type="radio"], [type="file"], [type="range"], [type="color"])'

/** Text fields match :focus-visible even after a click. Keep typing from changing the
 * weight of the field edge and restore the stronger indicator for keyboard navigation. */
export function installFieldFocus(root = document.documentElement): () => void {
  const pointer = () => root.toggleAttribute('data-pointer-focus', true)
  const keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Tab' || event.key === 'Enter' || event.key === 'Escape' || event.ctrlKey || event.metaKey || event.altKey) {
      root.removeAttribute('data-pointer-focus')
    }
  }
  window.addEventListener('pointerdown', pointer, true)
  window.addEventListener('keydown', keyboard, true)
  return () => {
    window.removeEventListener('pointerdown', pointer, true)
    window.removeEventListener('keydown', keyboard, true)
    root.removeAttribute('data-pointer-focus')
  }
}

export function installPressFocus(isSafari = navigator.vendor.startsWith('Apple')): () => void {
  if (!isSafari) return () => {}
  let isMouse = false
  // A finger on an iPhone stays as it is: a focus that moves there would take the keyboard off the screen
  const onPointer = (event: PointerEvent) => { isMouse = event.pointerType === 'mouse' }
  const takesIt = (pressed: Element | null | undefined) => {
    if (!isMouse || !pressed?.matches(PRESSED) || pressed.hasAttribute('tabindex')) return
    // In a text that is being written the text keeps the focus. Its editor would also draw a link anew that gets an attribute, and the
    // click on the one that is gone never comes
    if ((pressed as HTMLElement).isContentEditable) return
    pressed.setAttribute('tabindex', '0')
    setTimeout(() => pressed.removeAttribute('tabindex'))
  }
  const onMouseDown = ({ target }: MouseEvent) => takesIt(target instanceof Element ? target.closest(PRESSED) : null)
  // The words beside a tick box give it the focus with the click
  const onClick = ({ target }: MouseEvent) => takesIt(target instanceof Element ? target.closest('label')?.control : null)
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('click', onClick, true)
  return () => {
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('click', onClick, true)
  }
}
