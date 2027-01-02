import type { ApprovalRequest, OnlyClaimed as Found } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** It follows from something of which only whoever writes says that it is so, such as "I have sent the lamp back" (docs/agents/their-word.md). */
export const OnlyClaimed = z.object({
  /** One for each kind. */
  all: z.array(z.object({
    /** They have paid, have paid twice, have sent something back, never got it, or have cancelled before. */
    kind: z.enum(['paid', 'paid_twice', 'sent_back', 'not_arrived', 'ended']) satisfies z.ZodType<Found['all'][number]['kind']>,
    /** The sentences as they were written, at most three. A long one is cut. */
    sentences: z.array(z.string()),
    /** So many more that are not in `sentences`. */
    more: z.int(),
    /** One was read with the access of a person, so it stands in `sentences` for nobody. */
    isTheirs: z.boolean(),
    /** What a system says of the same. Null: nothing that was read says anything of it. */
    says: z.object({
      /** `no`: that it is not so. `underway`: what they have sent back is on its way, and not here yet. */
      says: z.enum(['no', 'underway']),
      /** The field as its system calls it, and what stands there. Null: it was read with the access of a person. */
      field: z.string().nullable(),
      /** Null: nothing stands there. */
      value: z.string().nullable(),
    }).nullable(),
  })),
  /** The sentences of its text that say that it is so, at most three. Empty: the action itself follows from it, such as money that goes back. */
  writes: z.array(z.string()),
})

export const onlyClaimedView = ({ onlyClaimed }: Pick<ApprovalRequest, 'onlyClaimed'>): z.input<typeof OnlyClaimed> | null => onlyClaimed ?? null
