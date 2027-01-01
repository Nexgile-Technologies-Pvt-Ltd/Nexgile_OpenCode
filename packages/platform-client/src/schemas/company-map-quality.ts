/**
 * PRV-2 (#2477): what somebody knows to be right, so that an answer of the company map can be held against it (docs/agents/company-map-measured.md). A known answer is a value of a source that a
 * person wrote down: it is for the people who may ask that source, and in no log and no audit row.
 */
import { z } from 'zod'

const L = {
  /** Numbers that are right too, when a question can be meant in several ways. */
  also: 3,
  rows: 100,
  labelChars: 200,
} as const

/** As a database writes a number, with a point and without signs for thousands: `42483535.19`. */
export const KnownNumber = z.string().max(60).regex(/^-?(?:0|[1-9]\d{0,39})(?:\.\d{1,12})?$/, 'must be a number such as 1234.5')

/**
 * What somebody knows to be right. It is counted up to as many digits as it has: with 4.1 known, 4.0973 is right. `none`: the sources cannot say it, and a number would be wrong.
 */
export const MapKnownAnswer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('number'), is: KnownNumber, also: z.array(KnownNumber).max(L.also).default([]) }),
  z.strictObject({
    kind: z.literal('rows'),
    rows: z.array(z.strictObject({ label: z.string().trim().max(L.labelChars), is: KnownNumber })).min(1).max(L.rows),
    /** Their order belongs to the answer, as in "the five largest". */
    ranked: z.boolean().default(false),
  }),
  z.strictObject({ kind: z.literal('none') }),
])
export type MapKnownAnswer = z.output<typeof MapKnownAnswer>
