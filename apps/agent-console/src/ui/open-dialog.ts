import type { Voice } from '../state/voice.ts'
import { wordsOf } from './words-of.ts'

/**
 * Opens a dialog over the page. What went wrong is read out when it comes to the page, in a box with `role="alert"`. A dialog takes the page behind it away from the screen
 * reader, and when it closes each such box is new to Chromium, which has it read out once more. So a box of the page that has words when the dialog opens is no alert any
 * more, until other words come into it. What stands in the dialog itself comes with it, and is read out.
 *
 * Words that come to the page behind the dialog, or in the moment in which it closes, are heard after it, such as what became of a press after a new sign-in. For Firefox the
 * whole page is new then, and it says nothing of an alert that comes back with the page. So the voice of the Console says those words, for every browser.
 *
 * A dialog whose heading can have the focus begins there. Chromium does so by itself. Firefox goes past it to the first button, which is the one that closes the dialog.
 */
export function openDialog(dialog: HTMLDialogElement | null, voice: Voice): void {
  for (const box of alertsBehind(dialog)) quiet(box)
  dialog?.showModal()
  const heading = dialog?.querySelector<HTMLElement>('h2[tabindex="-1"]')
  if (heading && document.activeElement && heading.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING) heading.focus({ preventScroll: true })
  dialog?.addEventListener('close', () => {
    if (document.querySelector('dialog:modal')) return
    const boxes = alertsBehind(dialog).map((box) => ({ box, words: wordsOf(box) }))
    // whoever presses again at once has something else there before the voice comes to it, and that is said by itself
    const isOutdated = () => boxes.every(({ box, words }) => !box.isConnected || wordsOf(box) !== words)
    if (boxes.length > 0) voice.say(boxes.map(({ words }) => words).join(' '), { isOutdated })
    for (const { box } of boxes) quiet(box)
  }, { once: true })
}

const alertsBehind = (dialog: HTMLDialogElement | null): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role=alert]')].filter((box) => box.textContent !== '' && !dialog?.contains(box))

function quiet(box: Element): void {
  box.removeAttribute('role')
  const change = new MutationObserver(() => {
    change.disconnect()
    box.setAttribute('role', 'alert')
  })
  change.observe(box, { childList: true, subtree: true, characterData: true })
}
