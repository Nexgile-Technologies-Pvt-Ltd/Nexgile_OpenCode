/**
 * What an answer does when rows find no partner in another source (#2461). A claim whose customer stands in no other system is not in the turnover of customers with a claim, and a number without
 * it looks as right as every other one. So the share of such rows decides: below the first border it is said under the answer, above it beside the number, and above the second one there is none.
 */
import { z } from 'zod'
import { RUNS_ALWAYS } from './problems.ts'

/** In percent of the rows that look for a partner. Whole ones, as no entry of the company map holds a number with a point. */
export const MISSING = { beside: 2, no_number: 20 } as const

const share = () => z.int({ error: 'Write the percent as a whole number, such as 2.' }).min(0, 'A share is at least 0 percent.').max(100, 'A share is at most 100 percent.').optional()
export const MissingSchema = z
  .strictObject({
    beside: share().describe('From more than so many percent on it stands beside the number, and not only below the answer.'),
    no_number: share().describe('From more than so many percent on there is no number. 100: there is always one.'),
  })
  .superRefine((value: unknown, ctx) => {
    const { beside, no_number: none } = (value ?? {}) as { beside?: unknown; no_number?: unknown }
    if (typeof beside === 'number' && typeof none === 'number' && beside > none) ctx.addIssue({ code: 'custom', message: `There is no number any more from ${none} percent on, so nothing can stand beside it from ${beside} percent on. Write the smaller one under "beside".`, path: ['beside'] })
  }, RUNS_ALWAYS)
  .describe('What an answer does when rows here have no partner in the other source, in percent of these rows. Without it: beside the number above 2, and no number above 20.')
export type Missing = z.infer<typeof MissingSchema>
/** Both borders, with the usual one where an entry says none. */
export const bordersOf = (missing?: Missing): Required<Missing> => ({ beside: missing?.beside ?? Math.min(MISSING.beside, missing?.no_number ?? 100), no_number: missing?.no_number ?? Math.max(MISSING.no_number, missing?.beside ?? 0) })
