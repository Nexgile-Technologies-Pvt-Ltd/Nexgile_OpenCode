import type { ApprovalRequest, SpeaksFor as Found } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Whoever writes speaks for a customer, such as "I am writing for my mother", and nothing that was read says that they may. */
export const SpeaksFor = z.object({
  /** The sentences as they were written, at most three. A long one is cut. */
  sentences: z.array(z.string()),
  /** So many more that are not in `sentences`. */
  more: z.int(),
  /** One was read with the access of a person, so it stands in `sentences` for nobody. */
  isTheirs: z.boolean(),
  /** `said`: they write that they may, and nobody has looked at that. `paper`: something that reads like a power of attorney came with the letter. Null: neither. */
  proof: z.enum(['said', 'paper']).nullable() satisfies z.ZodType<Found['proof']>,
  /** `tells`: the action tells them something that stands in the records about the customer. `changes`: it changes something for the customer. Null: neither, as far as anybody knows. */
  does: z.enum(['tells', 'changes']).nullable() satisfies z.ZodType<Found['does']>,
  /** What of the customer's records stands in its text, as it stands there. */
  gives: z.array(z.string()),
  /** What people call this customer, such as "Rosa Lamont (K-1002)". Null: nobody knows, or it was read with the access of a person. */
  whose: z.string().nullable(),
})

export const speaksForView = ({ speaksFor }: Pick<ApprovalRequest, 'speaksFor'>): z.input<typeof SpeaksFor> | null => speaksFor ?? null
