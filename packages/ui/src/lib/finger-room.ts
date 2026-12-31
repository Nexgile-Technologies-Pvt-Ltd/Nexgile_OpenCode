/**
 * While one of these is held, everything that a finger presses is 44 pixels high and wide, and a menu on a phone is a sheet
 * from below (../styles/finger-room.css). The attribute stands on the page, not on a part of it: menus and dialogs hang on
 * the body. The app holds it while it is shown, and the web app on its own pages, so it is counted: the one that leaves
 * first does not take it from the other. Returns its end.
 */
let held = 0

export function holdFingerRoom(root: HTMLElement = document.documentElement): () => void {
  held++
  root.toggleAttribute('data-finger-room', true)
  let isOver = false
  return () => {
    if (isOver) return
    isOver = true
    if (--held === 0) root.toggleAttribute('data-finger-room', false)
  }
}
