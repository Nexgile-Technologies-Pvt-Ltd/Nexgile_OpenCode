import { outOfItsPlace } from './from-right'

/**
 * Puts words on the clipboard. A page without HTTPS has no `navigator.clipboard`, and a browser or a company's settings
 * can refuse it; most of them still take the older way, which counts as the person's own copy because a press began it.
 * Rejects when neither works: the caller then says so, since nothing else tells that the clipboard holds something old.
 */
export async function copyWords(said: string): Promise<void> {
  // a name in Arabic is held in its place for the eyes only (from-right.ts)
  const words = outOfItsPlace(said)
  try {
    await navigator.clipboard.writeText(words)
  } catch (refused) {
    if (!copyTheOldWay(words)) throw refused
  }
}

/**
 * A part of a page, such as a table or an answer: its `text`, and its `html`, which a spreadsheet, a letter or a mail takes before it. The older way comes
 * first here, because the browser cleans HTML that it gets the new way, and takes out what says to a spreadsheet that a cell is a text.
 */
export async function copyPage({ text, html }: { text: string; html: string }): Promise<void> {
  const words = outOfItsPlace(text)
  if (copyTheOldWay(words, outOfItsPlace(html))) return
  if (typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function') {
    const written = navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([words], { type: 'text/plain' }), 'text/html': new Blob([outOfItsPlace(html)], { type: 'text/html' }) })])
    if (await written.then(() => true, () => false)) return
  }
  await navigator.clipboard.writeText(words)
}

/** No field and no selection of its own: the focus stays where it is, also in a dialog, and so does what somebody marked. */
function copyTheOldWay(words: string, html?: string): boolean {
  if (typeof document.execCommand !== 'function') return false
  let isTaken = false
  const give = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    // an editor that listens too would put its own selection there
    event.stopImmediatePropagation()
    event.preventDefault()
    event.clipboardData.setData('text/plain', words)
    if (html !== undefined) event.clipboardData.setData('text/html', html)
    isTaken = true
  }
  document.addEventListener('copy', give, true)
  try {
    // its answer says little: Safari's engine says no where nothing is marked, with the words on the clipboard. A browser that refuses asks nobody for them
    document.execCommand('copy')
  } catch {
    // no copying in this browser
  } finally {
    document.removeEventListener('copy', give, true)
  }
  return isTaken
}
