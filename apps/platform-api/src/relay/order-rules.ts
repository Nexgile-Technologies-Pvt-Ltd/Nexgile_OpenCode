/** SRC-10, RPO-9: what holds for every order of a relay, whoever asks (service.ts for documents, git.ts for Git servers). */

/** A relay that says nothing of an order it took for this long does not work on it any more. */
export const LEASE_MS = 90_000
/** One that ended the relay that took it, again and again, is not given to it for ever. */
export const TRIES = 3
/** Whoever waits is gone by then. */
export const ORDER_LIVES_MS = 15 * 60_000

/** What the two texts are encrypted for, with the order's id. */
export const ORDER_LABEL = 'relay-order'
export const ANSWER_LABEL = 'relay-answer'
