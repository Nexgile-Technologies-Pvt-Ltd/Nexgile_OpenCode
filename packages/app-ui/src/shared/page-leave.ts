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

/** Tests only: forget an earlier page load. */
export function resetPageLeaveForTests(): void {
  leaving = false
}
