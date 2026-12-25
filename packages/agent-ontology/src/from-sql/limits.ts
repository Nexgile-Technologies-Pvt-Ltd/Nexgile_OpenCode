/** How much a question about values looks at, the same for each database. */

/** Rows, and different values of them that are compared. */
export const ROWS = 50_000
export const VALUES = 1_000
/** Values that are looked for in many tables at once. */
export const SEARCHED = 20
/** A table with more rows than this gives a sample of its pages, and not its oldest rows. */
export const LARGE = 200_000
/**
 * A value is telling when it cannot be in two tables by accident, as `WH-01` and `kim@example.test`: letters and digits together, or an
 * address. A few of them are enough to propose a link, where ten plain words or numbers are needed.
 */
export const TELLING = 3
