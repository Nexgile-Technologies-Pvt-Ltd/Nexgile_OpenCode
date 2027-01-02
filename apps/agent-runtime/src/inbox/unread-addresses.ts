import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** An address of the input that the agent has read nowhere: it stands in no document, no mail and nothing that a person or a system said in this run. */
export const UnreadAddress = z.object({
  /** The way to the field in `input`: `["to", "0"]`. */
  path: z.array(z.string()),
  address: z.string(),
  /** Addresses that it did read and that differ from it in a letter or two, or only in the company behind the @. Empty: none is like it. */
  near: z.array(z.string()),
})

export const unreadView = ({ unread = [] }: Pick<ApprovalRequest, 'unread'>): z.input<typeof UnreadAddress>[] => unread.map(({ path, ...one }) => ({ ...one, path: path.split('/').slice(1) }))
