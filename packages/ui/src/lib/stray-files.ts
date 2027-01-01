/**
 * A file that is let go beside the box that takes it. Nothing on the page wants it, so the browser opens it: Firefox and
 * Safari leave the page for it, with what somebody was writing there, and Chrome covers the page with a new tab. Here
 * such a file does nothing, and the pointer says so while it is over the page. What takes files itself (a box, an editor)
 * is left alone, since it says so to the browser first, and so is a file field, which the browser fills. What listens at the
 * window, because files may fall anywhere on its page, comes after this and says `dropEffect = 'copy'`.
 */
export function installStrayFiles(): () => void {
  const refuse = (event: DragEvent) => {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'none'
  }
  window.addEventListener('dragover', refuse)
  window.addEventListener('drop', refuse)
  return () => {
    window.removeEventListener('dragover', refuse)
    window.removeEventListener('drop', refuse)
  }
}
