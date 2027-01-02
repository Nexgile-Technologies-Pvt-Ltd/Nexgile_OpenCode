import type { ApprovalRequest, NotAttached as Found } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** A letter of the case says that something is attached, such as "The receipt is attached", and no file came with it. What it would show, nobody here has seen. */
export const NotAttached = z.object({
  /** The sentences as they were written, at most three. A long one is cut. */
  sentences: z.array(z.string()),
  /** So many more that are not in `sentences`. */
  more: z.int(),
  /** One was read with the access of a person, so it stands in `sentences` for nobody. */
  isTheirs: z.boolean(),
  /** `none`: no file came with the letter. `unknown`: whatever brought the letter says nothing of files, so its system may have one. `link`: only the address of a file stands in it, and nobody here has opened it. */
  why: z.enum(['none', 'unknown', 'link']) satisfies z.ZodType<Found['why']>,
})

export const notAttachedView = ({ notAttached }: Pick<ApprovalRequest, 'notAttached'>): z.input<typeof NotAttached> | null => notAttached ?? null
