/**
 * Of a question over several sources (docs/agents/questions-across.md): what one of them was asked and what it had to do with the answer. It is in the answer about a try, and in the one of the
 * Runtime about a tool. Nothing here is a row of a source, or a key with which one source was asked for what belongs to another.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'

const Id = z.string().max(100).regex(ID_PATTERN)
const Count = z.int().min(0)

export const AskedSource = z.object({
  /** `p0`, `p1`, … in the order in which the question names them. */
  part: z.string().max(20),
  /** The connection of the package, and what it is called there. */
  connection: z.object({ id: Id, title: z.string().max(1_000) }),
  /** What it was asked about, in the words of the map: `Order line and Order`. */
  title: z.string().max(1_000),
  /** What a package calls the kind of database. This and the next two are null for one that was not asked at all, because nothing of the part before belongs to anything in it. */
  system: z.string().max(40).nullable(),
  /** What ran there, with a sign such as `$1` in the place of each value. */
  sql: z.string().max(120_000).nullable(),
  values: z.array(z.string().max(120_000)).max(10_000).nullable(),
  /** How many rows came from it, and how large they were. This and the next five are null while nobody knows it yet. */
  rows: Count.nullable(),
  bytes: Count.nullable(),
  /** What it read for them, as it says itself. Null also for a system that does not say it. */
  readBytes: Count.nullable(),
  /** How often it was asked: many keys go to it in several questions. */
  times: Count.nullable(),
  /** Only for what belongs to so many keys of another part. Null also for one that was asked for all of its rows. */
  keys: z.object({ count: Count, from: z.string().max(20) }).nullable(),
  /** From the first question to the last row. */
  ms: Count.nullable(),
})
export type AskedSource = z.infer<typeof AskedSource>

/** The step that puts the rows together on the machine of the Runtime, and forgets them. Null where there is no answer. */
export const PutTogetherStep = z.object({ ms: Count, memoryBytes: Count })
