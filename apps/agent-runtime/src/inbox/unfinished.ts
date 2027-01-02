import type { ApprovalRequest, UnfinishedText } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Something in a text of the input that nobody has finished: "Dear [Customer Name]", "you find the label attached" with nothing attached, a telephone number that nobody has named, "Herr Kim" where the case says "gender: female". */
export const Unfinished = z.object({
  /** The way to the field in `input`: `["lines", "1", "note"]`. */
  path: z.array(z.string()),
  /** A gap that nobody has filled in; an attachment that the text speaks of and that is not there; words of the model for whoever works with it, and not for whoever gets the text; a telephone number, an account, an address or a link that stands in nothing that the agent has read; or somebody addressed as Mr or Ms where nothing that it has read says so. */
  kind: z.enum(['gap', 'attachment', 'to_us', 'nowhere', 'salutation']) satisfies z.ZodType<UnfinishedText['kind']>,
  /** As it stands in the text. A long sentence is cut. */
  written: z.string(),
  /** For `salutation`: what the agent has read that says the other, such as "gender: female". Null: nothing says anything, and no person is asked because of it alone. */
  read: z.string().nullable(),
})

export const unfinishedView = ({ unfinished = [] }: Pick<ApprovalRequest, 'unfinished'>): z.input<typeof Unfinished>[] => unfinished.map(({ path, read = null, ...one }) => ({ ...one, read, path: path.split('/').slice(1) }))
