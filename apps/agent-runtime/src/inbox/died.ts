import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { ASK_STATES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Day } from '../http/fields.ts'
import { othersDataOf, type Reader } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'

/** Who reads such letters where they stand. */
const READERS = ['operator', 'auditor'] as const

/** A letter behind it that says that somebody has died (docs/agents/somebody-has-died.md). */
export const DiedBehind = z.object({
  /** Its number in `person_asks.get`. */
  id: z.string(),
  /** The day on which it came. Null: it is not there any more. */
  came: Day.nullable(),
  /** Null: whoever reads this may not see what stands there, or it is not there any more. */
  sentence: z.string().nullable(),
  /** The number of the attached file in which the letter stands. Null: the mail or the form itself says it, or it is not there any more. */
  file: z.string().nullable(),
  /** `noted`: whoever has died stands in the list of those to whom no agent writes. `none`: there is nothing to do. Null: it is not there any more. */
  state: z.enum(ASK_STATES).nullable(),
  /** This person has a role that reads it where it stands (`person_asks.get`). */
  mayOpen: z.boolean(),
})

/** Empty for nearly every approval, and then nobody asks the database. */
export async function diedView(runtime: Runtime, area: string, { died = [] }: Pick<ApprovalRequest, 'died'>, reader: Reader, roles: readonly string[]): Promise<z.input<typeof DiedBehind>[]> {
  if (died.length === 0) return []
  const kept = new Map((await runtime.personAsks.of(area, died)).map((one) => [one.id, one]))
  return Promise.all(died.map(async (id) => {
    const one = kept.get(id)
    if (!one) return { id, came: null, sentence: null, file: null, state: null, mayOpen: false }
    // what somebody has said in their own conversation is for them, also when somebody decides about what comes of it
    const isTheirs = !one.said || (await othersDataOf(runtime, area, one.runId, reader)).isThere
    return { id, came: one.came, sentence: isTheirs ? null : one.said!.sentence, file: one.file?.id ?? null, state: one.state, mayOpen: READERS.some((role) => roles.includes(role)) }
  }))
}
