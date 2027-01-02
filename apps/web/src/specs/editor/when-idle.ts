/**
 * What is read out of a long text for the page around it waits until the text is open: it takes as long as the text, and nobody could press or
 * type in that time. A short text is read at once, so that nothing on the page changes after the first look.
 */

/** A text of more blocks than this opens first, and what is read out of it comes once the page has nothing else to do. */
export const LONG_BLOCKS = 1_000

export { whenIdle } from '../../shell/when-idle'
