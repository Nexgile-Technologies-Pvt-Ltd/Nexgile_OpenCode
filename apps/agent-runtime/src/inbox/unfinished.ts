import type { ApprovalRequest, UnfinishedText } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Something in a text of the input that nobody has finished: "Dear [Customer Name]", "you find the label attached" with nothing attached, a telephone number that nobody has named. */
export const Unfinished = z.object({
  /** The way to the field in `input`: `["lines", "1", "note"]`. */
  path: z.array(z.string()),
  /** A gap that nobody has filled in; an attachment that the text speaks of and that is not there; words of the model for whoever works with it, and not for whoever gets the text; or a telephone number, an account, an address or a link that stands in nothing that the agent has read. */
  kind: z.enum(['gap', 'attachment', 'to_us', 'nowhere']) satisfies z.ZodType<UnfinishedText['kind']>,
  /** As it stands in the text. A long sentence is cut. */
  written: z.string(),
})

export const unfinishedView = ({ unfinished = [] }: Pick<ApprovalRequest, 'unfinished'>): z.input<typeof Unfinished>[] => unfinished.map(({ path, ...one }) => ({ ...one, path: path.split('/').slice(1) }))
