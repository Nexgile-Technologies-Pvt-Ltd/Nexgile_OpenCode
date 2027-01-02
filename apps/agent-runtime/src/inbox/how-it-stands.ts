import type { ApprovalRequest, StandsOtherwise as Found } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Its text says how something stands, such as "your lamp is on its way", and a record says otherwise (docs/agents/how-it-stands.md). */
export const StandsOtherwise = z.object({
  /** One for each such sentence of its text, at most five. */
  all: z.array(z.object({
    /** What the sentence says: that an order is on its way, was sent, was delivered or was not sent yet; that an invoice is paid or open; that money was paid back; that a return is here or not; that a contract has ended or runs; that somebody has approved, refused or not yet decided; that it is in stock or sold out. */
    kind: z.enum(['on_its_way', 'sent', 'delivered', 'not_sent', 'paid', 'unpaid', 'refunded', 'came_back', 'not_back', 'ended', 'running', 'approved', 'refused', 'in_review', 'in_stock', 'sold_out']) satisfies z.ZodType<Found['all'][number]['kind']>,
    /** The sentence as it stands in the text. A long one is cut. */
    written: z.string(),
    /** The field of the record as its system calls it. Null: it was read with the access of a person. */
    field: z.string().nullable(),
    /** What stands there. Null or empty: nothing stands there, or `field` is null. */
    value: z.string().nullable(),
    /** When the record was read. Null: the work began with it. */
    readAt: z.iso.datetime().nullable(),
  })),
  /** So many more that are not in `all`. */
  more: z.int(),
})

export const standsOtherwiseView = ({ standsOtherwise }: Pick<ApprovalRequest, 'standsOtherwise'>): z.input<typeof StandsOtherwise> | null => standsOtherwise ?? null
