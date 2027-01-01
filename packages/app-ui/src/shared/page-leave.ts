/**
 * The web app's own page loads (WEB-08): the workspace is gone, the session ended and the page goes to sign-in, or
 * the page loads again to check the workspace. A panel that asks before the tab closes (the terminal, while its
 * shell runs and it has the keyboard) asks only when the person leaves: for these it stays quiet, or the browser's
 * "Leave site?" would hold the page on a workspace that no longer answers.
 */

let leaving = false

/** Runs `go` (a `location.assign` or `reload`) as the app's own page load. */
export function leavePageOnPurpose(go: () => void): void {
  leaving = true
  go()
}

/** Whether the page is going away because the app sent it (read in a `beforeunload` handler). */
export function isLeavingOnPurpose(): boolean {
  return leaving
}

/** What the page may not go away from in the middle: a message that is being sent, a file that is being saved. */
const underWay = new Set<Promise<unknown>>()
/** What keeps the person's work when all of that is over, such as the words in the boxes. */
const keepers = new Set<() => Promise<unknown>>()
/** How long the app's own page load waits for both. */
export const KEEP_LIMIT_MS = 30_000

/** `leavePageKeeping` waits until this has ended, however it ends. */
export function holdPageFor<T>(work: Promise<T>): Promise<T> {
  underWay.add(work)
  const over = () => { underWay.delete(work) }
  work.then(over, over)
  return work
}

/** Called by `leavePageKeeping`, once nothing is under way any more and before the page goes. */
export function keepBeforeLeaving(keep: () => Promise<unknown>): () => void {
  const entry = () => keep()
  keepers.add(entry)
  return () => { keepers.delete(entry) }
}

/**
 * `leavePageOnPurpose` for a page load that the person did not ask for and that may come at any moment (somebody changed their role): first what is under
 * way ends and what was typed is kept. After `limitMs` the page goes all the same.
 */
export async function leavePageKeeping(go: () => void, limitMs = KEEP_LIMIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, limitMs) })
  const kept = async () => {
    while (underWay.size > 0) await Promise.allSettled(underWay)
    await Promise.allSettled([...keepers].map(async keep => keep()))
  }
  await Promise.race([kept(), limit])
  clearTimeout(timer)
  leavePageOnPurpose(go)
}

/** Tests only: forget an earlier page load. */
export function resetPageLeaveForTests(): void {
  leaving = false
  underWay.clear()
  keepers.clear()
}
