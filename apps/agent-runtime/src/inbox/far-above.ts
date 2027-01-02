import type { ApprovalRow, FarAbove as Found } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Time } from '../http/fields.ts'

/** One thing of a request that is far above the ones before it: `before` of them got their yes since `since`. Of `currency`, `highest` names the ones that they were in, and `half` is null. */
export const FarAbove = z.object({
  what: z.enum(['amount', 'currency', 'people', 'records']) satisfies z.ZodType<Found['what']>,
  before: z.int(),
  highest: z.string(),
  /** The one in the middle: half of them were not above it. */
  half: z.string().nullable(),
  since: Time,
})

export const farAboveView = ({ farAbove = [] }: Pick<ApprovalRow, 'farAbove'>): z.input<typeof FarAbove>[] => farAbove.map((one) => ({ ...one, since: new Date(one.since) }))
