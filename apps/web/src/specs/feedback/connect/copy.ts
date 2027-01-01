/** Copying words that are still on their way: the first press of Copy makes the key that stands in them. */
import { outOfItsPlace } from '@nexgile/ui/from-right'

/**
 * A browser takes a copy only while a press counts, so it gets the promise of the words, not the words after a wait. One
 * without that (`ClipboardItem`) gets them when they are there, which is soon enough for all but a slow answer. Rejects when
 * nothing was copied: the page then selects the text and says which keys copy it.
 */
export function copyWhenThere(words: Promise<string>): Promise<void> {
  const clipboard = navigator.clipboard as Clipboard | undefined
  if (clipboard && typeof clipboard.write === 'function' && typeof ClipboardItem === 'function') {
    const text = words.then((said) => new Blob([outOfItsPlace(said)], { type: 'text/plain' }))
    // a clipboard that refuses at once does not wait for the words, so nobody else hears of their failure
    text.catch(() => {})
    try {
      return clipboard.write([new ClipboardItem({ 'text/plain': text })])
    } catch {
      // it takes no promise
    }
  }
  return words.then((said) => (clipboard ? clipboard.writeText(outOfItsPlace(said)) : Promise.reject(new Error('no clipboard'))))
}

/** Selects all of an element's text, for the browser's own keys to copy. */
export function selectAll(element: Element | null): void {
  const selection = window.getSelection()
  if (!element || !selection) return
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.removeAllRanges()
  selection.addRange(range)
}
