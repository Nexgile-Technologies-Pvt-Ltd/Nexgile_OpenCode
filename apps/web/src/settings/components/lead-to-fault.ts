/**
 * After a press on the button of a dialog that refuses to go on: what has to be changed is mostly above that button, in a low window out of
 * sight. The keyboard goes to the first field that is marked as wrong, unless it stands in one already or the dialog led it somewhere itself:
 * `before` is where it stood at the press. A dialog knows more than the marks: a group of choices, or a file, carries none.
 */
export function leadToFault(form: HTMLFormElement, before: Element | null): void {
  if (document.activeElement !== before) return
  // the marks are there once the press is drawn
  requestAnimationFrame(() => {
    if (!form.isConnected || document.activeElement !== before || before?.matches('[aria-invalid="true"]')) return
    const fault = [...form.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find((one) => one.checkVisibility())
    fault?.focus()
  })
}
