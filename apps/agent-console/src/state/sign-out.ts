/**
 * The end of a sign-in, in every tab of this browser. Whoever signs out leaves the computer to somebody else, and nothing that the Console has shown
 * may be there then: not in another tab, and not behind the button Back. There the browser shows a page again as it was left, without asking anybody.
 */
const nameFor = (base: string): string => `nexgile-console signed-out ${base}`

/** To the first page of the Console. What stands here now is not shown again: it is hidden while the browser keeps it, and asked for anew. */
function leave(base: string): void {
  window.addEventListener('pagehide', ({ persisted }) => {
    document.documentElement.hidden = persisted
  })
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted) location.reload()
  })
  location.assign(base)
}

/** The person has signed out here. */
export function leaveEverywhere(base: string): void {
  try {
    const others = new BroadcastChannel(nameFor(base))
    others.postMessage('out')
    others.close()
  } catch {
    // a browser without it: another tab finds out with its next question to the Runtime
  }
  leave(base)
}

/** The person has signed out in another tab. Where something is written that was not sent, the browser asks first. */
export function leaveWithOthers(base: string): (() => void) | undefined {
  try {
    const others = new BroadcastChannel(nameFor(base))
    others.onmessage = () => leave(base)
    return () => others.close()
  } catch {
    return undefined
  }
}
