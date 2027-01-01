/**
 * For the `ref` of a panel that a button opens: the panel has the focus as soon as it is there, so that Tab goes on inside it and a screen
 * reader says its name. The panel itself takes it (`tabIndex={-1}`), and no field of it: on a phone that would open the keyboard.
 */
export function takeFocus(panel: HTMLElement | null): void {
  panel?.focus({ preventScroll: true })
}
