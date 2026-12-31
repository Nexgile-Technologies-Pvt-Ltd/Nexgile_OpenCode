/** What an area says about the pages of its files that are pictures (BLD-4): how much is read there, who does it, and what that may cost. */
import { READING_LEVELS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { isAmount } from '../../ledger/amount.ts'
import { SENDS } from './sent.ts'

/** The small models on this machine. Every other name is that of a service (`services/kinds.ts`), or of a role in the models of the area. */
export const READS_HERE = 'here'

const AMOUNT = 'write an amount as text, such as "5.00"'
const money = z.string({ error: AMOUNT }).refine((text) => isAmount(text) && Number(text) > 0 && Number(text) < 1_000_000, 'write an amount between 0.000001 and 999999.99, such as "5.00"')

export const pageReadingSchema = z.strictObject({
  /** For a file whose field or knowledge base says nothing. `text`: only the words. `itself`: everything on those pages on which the words are not sure, or on which something else stands. */
  level: z.enum(READING_LEVELS, { error: `is one of ${READING_LEVELS.join(', ')}` }).default('text'),
  /** `here`, the role of a model that sees, such as `main`, or a service of the customer, as `pageServices` names it: `azure-document-intelligence`. */
  by: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is "here", the name of a role in "models", such as "main", or that of a service in "pageServices"').default(READS_HERE),
  /** Which pages go to a model or a service, where the area hides something from its models. `all`: also one with something on it that nobody could read, though a hidden value can be there. */
  sends: z.enum(SENDS, { error: `is one of ${SENDS.join(', ')}` }).default('checked'),
  /** For all pages of a day together, and for those of one file, in US dollars like the prices of the models. What is read on this machine costs nothing. */
  moneyOfDay: money.default('5.00'),
  moneyOfFile: money.default('2.00'),
  /** So many pages of one file are read with everything on them. */
  pagesOfFile: z.int().min(1).max(1_000).default(100),
  /** Pages that a model or a service reads at the same time. This machine reads one after the other. */
  atOnce: z.int().min(1).max(10).default(4),
})
export type PageReading = z.output<typeof pageReadingSchema>
export const USUAL_PAGE_READING: PageReading = pageReadingSchema.parse({})
