/**
 * After a press on the button of a dialog that refuses to go on: what has to be changed is mostly above that button, in a low window out of
 * sight. The keyboard goes to the first field that is marked as wrong, unless it stands in one already or the dialog led it somewhere itself.
 */
export function leadToFault(form: HTMLFormElement): void {
  const before = document.activeElement
  // the marks are there once the press is drawn
  requestAnimationFrame(() => {
    if (!form.isConnected || document.activeElement !== before || before?.matches('[aria-invalid="true"]')) return
    const fault = [...form.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find((one) => one.checkVisibility())
    fault?.focus()
  })
}
