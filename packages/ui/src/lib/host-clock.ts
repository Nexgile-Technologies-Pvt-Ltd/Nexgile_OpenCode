/**
 * The clock of the computer that the work runs on. The times of a chat, a goal, a source or an artifact are written
 * there; how long ago that was must be counted with the same clock. The desktop app and its work share one computer. In
 * the browser the work is in the cloud, and a computer that is twelve minutes fast showed "12m" for a chat that had
 * just ended: the web app sets the server's clock here (`setHostClock(serverNow)`).
 */
let clock: () => number = () => Date.now()

/** Now, by the clock of the computer that the work runs on. */
export const hostNow = (): number => clock()

export function setHostClock(now: () => number): void {
  clock = now
}
