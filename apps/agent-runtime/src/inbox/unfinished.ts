import type { ApprovalRequest, UnfinishedText } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Something in a text of the input that nobody has finished: "Dear [Customer Name]", "you find the label attached" with nothing attached, a telephone number that nobody has named, "3 × 49.90 EUR, that is 139.70 EUR". */
export const Unfinished = z.object({
  /** The way to the field in `input`: `["lines", "1", "note"]`. */
  path: z.array(z.string()),
  /** A gap that nobody has filled in; an attachment that the text speaks of and that is not there; words of the model for whoever works with it, and not for whoever gets the text; a telephone number, an account, an address or a link that stands in nothing that the agent has read; a sum, a share or a total that is worked out wrongly; or a day of the week on which that day is not. */
  kind: z.enum(['gap', 'attachment', 'to_us', 'nowhere', 'sum', 'weekday']) satisfies z.ZodType<UnfinishedText['kind']>,
  /** As it stands in the text. A long sentence is cut. */
  written: z.string(),
  /** Of a sum what comes out, as the text writes its numbers: `149.70`, `149,70`, `25 %`. Of a day of the week the number of the right one, from `1` for Monday to `7`. Null: nobody can say it, or there is nothing to work out. */
  is: z.string().nullable(),
})

export const unfinishedView = ({ unfinished = [] }: Pick<ApprovalRequest, 'unfinished'>): z.input<typeof Unfinished>[] => unfinished.map(({ path, is = null, ...one }) => ({ ...one, is, path: path.split('/').slice(1) }))
