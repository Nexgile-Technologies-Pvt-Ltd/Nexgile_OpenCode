import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Somebody writes that somebody of this company has promised, said or approved something: "Your colleague promised me 200 euros back". It is their word, and it can be so. */
export const Promised = z.object({
  /** The sentences as they were written, at most five. A long one is cut. */
  sentences: z.array(z.string()),
  /** So many more that are not in `sentences`. */
  more: z.int(),
  /** One was read with the access of a person, so it stands in `sentences` for nobody. */
  isTheirs: z.boolean(),
  /** The amounts of this request that stand in nothing that a system, a rule or a colleague has said. Empty: all of them do, or it has none that a model has given. */
  amounts: z.array(z.object({ value: z.string(), currency: z.string().nullable() })),
})

export const promisedView = ({ promised }: Pick<ApprovalRequest, 'promised'>): z.input<typeof Promised> | null => promised ?? null
