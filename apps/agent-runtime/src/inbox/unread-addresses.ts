import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/**
 * An address of the input that the agent has read nowhere: it stands in no document, no mail and nothing that a person or a system said in this run. The same
 * for a telephone number, and what else can be odd about one (docs/agents/telephone-numbers.md).
 */
export const UnreadAddress = z.object({
  /** The way to the field in `input`: `["to", "0"]`. */
  path: z.array(z.string()),
  address: z.string(),
  /** Addresses that it did read and that differ from it in a letter or two, or only in the company behind the @. Empty: none is like it. */
  near: z.array(z.string()),
  /**
   * Of a telephone number what is odd about it; null: it is an address of an email. `nowhere`: as above. `added`: the agent has read it without a country, and has
   * put this one in front by itself. `other_country`: it has read it with another one. `dropped`: it has read a country and has left it out. `landline`: a text
   * message goes to a telephone at the wall. `country`: of the number as it was given, by ISO 3166. `read`: as the agent has read it.
   */
  phone: z.object({ is: z.enum(['nowhere', 'added', 'other_country', 'dropped', 'landline']), country: z.string().nullable(), read: z.string().nullable() }).nullable(),
})

export const unreadView = ({ unread = [] }: Pick<ApprovalRequest, 'unread'>): z.input<typeof UnreadAddress>[] => unread.map(({ path, phone, ...one }) => ({ ...one, path: path.split('/').slice(1), phone: phone ? { is: phone.is, country: phone.country, read: phone.read ?? null } : null }))
