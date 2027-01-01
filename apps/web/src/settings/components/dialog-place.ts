/**
 * A dialog stands in the middle of the window, so one that grows by 60 px goes up by 30 and its buttons go down by 30, while somebody reads the title
 * and is about to press. It grows when an answer comes, and when a choice shows more fields. Once somebody can have seen where it stands its upper edge stays there,
 * as long as the window has room below it; then it goes up by what is missing, and no more. Another size of the window puts it in the middle again.
 */

/** Shorter than that nobody has read where it stands: what comes at once still finds its place in the middle. */
const SEEN_MS = 400
/** What stays free between it and the lower edge of the window. */
const FREE = 24

/** Until what is returned is called. */
export function keepsItsPlace(dialog: HTMLDialogElement): () => void {
  let isSeen = false
  let top = 0
  const stays = (): void => { dialog.style.marginBlock = `${top}px auto` }
  const inTheMiddle = (): void => {
    dialog.style.removeProperty('margin-block')
    top = dialog.getBoundingClientRect().top
    stays()
  }
  const seen = (): void => {
    if (isSeen) return
    isSeen = true
    inTheMiddle()
  }
  // called before the picture is drawn: nobody sees it reach out of the window
  const watcher = new ResizeObserver(() => {
    const { height } = dialog.getBoundingClientRect()
    if (!isSeen || height === 0) return
    // one that is as high as the window allows stands in the middle of it
    const highest = Math.min(FREE, (window.innerHeight - height) / 2)
    const next = Math.max(Math.min(top, window.innerHeight - FREE - height), highest)
    if (next === top) return
    top = next
    stays()
  })
  const resized = (): void => { if (isSeen) inTheMiddle() }
  const clock = setTimeout(seen, SEEN_MS)
  watcher.observe(dialog, { box: 'border-box' })
  dialog.addEventListener('pointerdown', seen, true)
  window.addEventListener('resize', resized)
  return () => {
    clearTimeout(clock)
    watcher.disconnect()
    dialog.removeEventListener('pointerdown', seen, true)
    window.removeEventListener('resize', resized)
  }
}
