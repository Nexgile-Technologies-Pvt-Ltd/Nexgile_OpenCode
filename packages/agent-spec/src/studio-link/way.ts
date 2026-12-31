/** What a question to documents did, step by step, with the titles of the business map (docs/agents/questions.md). A page makes sentences out of it in the language of whoever looks. */
import { z } from 'zod'

const Text = z.string().max(4_000)
/** `table`: only where the question goes over several. */
const Field = z.object({ field: Text, table: Text.optional() })
/** A text of the question, or the sign that stands in its place where the area hides it. Or a number or a day. */
const Value = z.object({ text: Text, isText: z.boolean() })

export const NamedWayStep = z.discriminatedUnion('is', [
  /** It begins with the rows of a table, or puts those of another one beside each of them. `perhaps_beside`: also where there is none. */
  z.object({ is: z.enum(['rows', 'beside', 'perhaps_beside']), table: Text }),
  z.object({ is: z.literal('only'), of: Field, how: z.enum(['is', 'is_not', 'less', 'at_most', 'more', 'at_least', 'holds', 'begins', 'missing', 'there', 'yes', 'no']), value: Value.optional() }),
  z.object({ is: z.literal('one_of'), of: Field, values: z.array(Value).max(100) }),
  z.object({ is: z.literal('times'), of: Field, spans: z.array(z.object({ from: z.string().max(40), to: z.string().max(40) })).max(100) }),
  /** So many conditions that need more words than a comparison. */
  z.object({ is: z.literal('conditions'), count: z.int().min(0) }),
  /** One line for each value of these. None: one line about all rows. `part`: of a day, such as `month`. */
  z.object({ is: z.literal('lines'), by: z.array(z.union([z.object({ of: Field, part: z.string().max(40).optional() }), z.object({ is: z.enum(['choice', 'number']) })])).max(100) }),
  /** `column`: its place in the answer. */
  z.object({ is: z.literal('order'), column: z.int().min(0), isDescending: z.boolean() }),
  z.object({ is: z.literal('first'), count: z.int().min(0) }),
])
export type NamedWayStep = z.infer<typeof NamedWayStep>
