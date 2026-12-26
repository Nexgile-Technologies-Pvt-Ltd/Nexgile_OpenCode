/**
 * Opens a dialog over the page. What went wrong is read out when it comes to the page, in a box with `role="alert"`. A dialog takes the page behind it away from the screen
 * reader, and when it closes each such box is new to Chromium, which has it read out once more. So a box of the page that has words when the dialog opens is no alert any
 * more, until other words come into it. What stands in the dialog itself comes with it, and is read out.
 */
export function openDialog(dialog: HTMLDialogElement | null): void {
  for (const box of document.querySelectorAll('[role=alert]')) if (box.textContent !== '' && !dialog?.contains(box)) quiet(box)
  dialog?.showModal()
}

function quiet(box: Element): void {
  box.removeAttribute('role')
  const change = new MutationObserver(() => {
    change.disconnect()
    box.setAttribute('role', 'alert')
  })
  change.observe(box, { childList: true, subtree: true, characterData: true })
}
