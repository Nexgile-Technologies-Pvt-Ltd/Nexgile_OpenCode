import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** The cancellation came on 30 November, and it is booked for 2 December (docs/agents/came-in.md). */
export const CameIn = z.object({
  /** Where the request says another day, at most five: the way to the field, and the sentence in it. `written` is null when the field holds the day and nothing else. */
  says: z.array(z.object({ path: z.array(z.string()), written: z.string().nullable(), day: z.iso.date() })),
  /** What its texts say about somebody who was too late, without the day on which that came in. */
  late: z.array(z.string()),
  /** The last three days on which something of this case came in, by the clock of the workflow. Empty: that was read with the access of a person. */
  came: z.array(z.iso.date()),
})

export const cameInView = ({ cameIn }: Pick<ApprovalRequest, 'cameIn'>): z.input<typeof CameIn> | null =>
  cameIn ? { ...cameIn, says: cameIn.says.map(({ path, ...one }) => ({ ...one, path: path.split('/').slice(1) })) } : null
