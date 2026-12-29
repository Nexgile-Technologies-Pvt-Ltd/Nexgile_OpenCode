/**
 * Puts words on the clipboard. A page without HTTPS has no `navigator.clipboard`, and a browser or a company's settings
 * can refuse it; most of them still take the older way, which counts as the person's own copy because a press began it.
 * Rejects when neither works: the caller then says so, since nothing else tells that the clipboard holds something old.
 */
export async function copyText(words: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(words)
  } catch (refused) {
    if (!copyTheOldWay(words)) throw refused
  }
}

/** No field and no selection of its own: the focus stays where it is, also in a dialog, and so does what somebody marked. */
function copyTheOldWay(words: string): boolean {
  if (typeof document.execCommand !== 'function') return false
  let isTaken = false
  const give = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    // an editor that listens too would put its own selection there
    event.stopImmediatePropagation()
    event.preventDefault()
    event.clipboardData.setData('text/plain', words)
    isTaken = true
  }
  document.addEventListener('copy', give, true)
  try {
    return document.execCommand('copy') && isTaken
  } catch {
    return false
  } finally {
    document.removeEventListener('copy', give, true)
  }
}
