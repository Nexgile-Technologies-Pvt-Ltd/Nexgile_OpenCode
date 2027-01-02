import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import type { ReadTwoWays } from '@nexgile/agent-spec/claims'
import { z } from 'zod'

/** A day or a number of the input that the agent took out of a text where it can be read two ways: "03/04/2027", "1.234", or "tomorrow" in a letter of last Friday. */
export const TwoWays = z.object({
  /** The way to the field in `input`: `["parts", "1", "on"]`. */
  path: z.array(z.string()),
  kind: z.enum(['day', 'number']) satisfies z.ZodType<ReadTwoWays['kind']>,
  /** As it stands in the text. */
  written: z.string(),
  /** What the request says: `2027-04-03`, `1234`. */
  took: z.string(),
  /** What it can be as well: `2027-03-04`, `1.234`. */
  other: z.string(),
  /** What says that the other one is meant: the same text, with `by`; what the settings of the area say about how people write; the language of the text, in `by`; or nothing. */
  tells: z.enum(['text', 'area', 'language', 'nothing']) satisfies z.ZodType<ReadTwoWays['tells']>,
  /** What of the text says it: "28/03/2027", "Saturday 03/04/2027". With `language` its code, such as "fr": the day comes first in it. */
  by: z.string().nullable(),
  /** `written` is a word such as "tomorrow", and its text is from this day: `other` is counted from there, and `took` from a later day. Null: the day or the number stands there by itself. */
  writtenOn: z.string().nullable(),
})

export const twoWaysView = ({ twoWays = [] }: Pick<ApprovalRequest, 'twoWays'>): z.input<typeof TwoWays>[] => twoWays.map(({ path, by, writtenOn, ...one }) => ({ ...one, path: path.split('/').slice(1), by: by ?? null, writtenOn: writtenOn ?? null }))
