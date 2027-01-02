import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** The answer goes to `noreply@shop.test`, and nobody ever reads it (docs/agents/nobody-reads-it.md). */
export const NobodyReads = z.object({
  /** The way to the field. Null: it answers a record of a system, and that system writes to this address. */
  path: z.array(z.string()).nullable(),
  address: z.string(),
  /** `name`: the address says that nobody opens this mailbox. `says`: the email from there does. `form`: a website has passed on what somebody has typed. `colleague`: a colleague has passed on a letter, and what greets its writer goes to them. */
  why: z.enum(['name', 'says', 'form', 'colleague']),
  /** With `says`: the sentence. Null: the email was read with the access of a person. */
  written: z.string().nullable(),
  /** Who has really written, the most likely first, at most three. */
  near: z.array(z.string()),
  /** The email names somebody, and only the person with whose access it was read may see who. */
  isHidden: z.boolean(),
})

export const nobodyReadsView = ({ nobodyReads = [] }: Pick<ApprovalRequest, 'nobodyReads'>): Array<z.input<typeof NobodyReads>> =>
  nobodyReads.map(({ path, ...one }) => ({ ...one, path: path === null ? null : path.split('/').slice(1) }))
