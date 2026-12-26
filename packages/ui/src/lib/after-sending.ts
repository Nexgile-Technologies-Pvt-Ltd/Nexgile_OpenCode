import { flushSync } from 'react-dom'

/** What was written behind `sent` in the meantime. A text that was changed before its end is left as it is: nothing that somebody wrote is thrown away. */
export const writtenSince = (sent: string, now: string): string => (now.startsWith(sent) ? now.slice(sent.length) : now)

/**
 * Empties a box after the server took what stood in it, and draws it at once: a key that is pressed between the answer
 * and the next drawing writes behind the text that was sent, and brings all of it back.
 */
export const emptyAtOnce = (empty: () => void): void => flushSync(empty)
