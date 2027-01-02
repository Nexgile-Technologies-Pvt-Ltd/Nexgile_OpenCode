/**
 * The files that this tab sends at this moment. They are in its hands only, so the browser asks before the tab goes, and a page load that
 * the app wants by itself waits for them (`leavePageKeeping`). A page that ends an upload when it is left asks for itself too (`holdPage`).
 */
import { holdPageFor, isLeavingOnPurpose } from '@nexgile/app-ui/shared/page-leave'

let sending = 0
const ask = (event: BeforeUnloadEvent): void => {
  if (!isLeavingOnPurpose()) event.preventDefault()
}

/** One more is on its way; what it answers is called when that is over, however it ends. */
export function sendsFile(): () => void {
  if (sending === 0 && typeof window !== 'undefined') window.addEventListener('beforeunload', ask)
  sending += 1
  let isOver = false
  const { promise, resolve } = Promise.withResolvers<void>()
  void holdPageFor(promise)
  return () => {
    if (isOver) return
    isOver = true
    resolve()
    sending -= 1
    if (sending === 0 && typeof window !== 'undefined') window.removeEventListener('beforeunload', ask)
  }
}
