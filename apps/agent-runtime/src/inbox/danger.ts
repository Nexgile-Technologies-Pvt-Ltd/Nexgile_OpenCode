import { DANGERS } from '@nexgile/agent-spec/danger'
import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { todayIn } from '@nexgile/agent-runtime/person-requests'
import { DANGER_STATES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Day } from '../http/fields.ts'
import { othersDataOf, type Reader } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'

/** Who reads these letters where they stand. An administrator sees which packages are left out, and that there are letters, and nothing of what stands in them. */
export const DANGER_READERS = ['operator', 'auditor', 'administrator'] as const

/** A letter behind it that may say that somebody was hurt, or can be (docs/agents/danger-in-a-letter.md). */
export const DangerBehind = z.object({
  /** Its number in `danger_reports.get`. */
  id: z.string(),
  /** What it may say, the worst in front. */
  says: z.array(z.enum(DANGERS)),
  /** The day on which it came. Null: it is not there any more. */
  came: Day.nullable(),
  /** Null: whoever reads this may not see what stands there, or it is not there any more. */
  sentences: z.array(z.string()).nullable(),
  /** The number of the attached file in which the letter stands. Null: the mail or the form itself says it, or it is not there any more. */
  file: z.string().nullable(),
  /** As it stands now. Null: it is not there any more. */
  state: z.enum(DANGER_STATES).nullable(),
  /** This person has a role that reads it where it stands (`danger_reports.get`). */
  mayOpen: z.boolean(),
})

/** Empty for nearly every approval, and then nobody asks the database. */
export async function dangerView(runtime: Runtime, area: string, { danger = [] }: Pick<ApprovalRequest, 'danger'>, reader: Reader, roles: readonly string[]): Promise<z.input<typeof DangerBehind>[]> {
  if (danger.length === 0) return []
  const zone = runtime.settings.areas.find(({ id }) => id === area)!.timeZone
  const kept = new Map((await runtime.dangers.of(area, danger.map(({ id }) => id))).map((one) => [one.id, one]))
  return Promise.all(danger.map(async ({ id, what }) => {
    const one = kept.get(id)
    const mayOpen = one !== undefined && DANGER_READERS.some((role) => roles.includes(role))
    if (!one) return { id, says: what, came: null, sentences: null, file: null, state: null, mayOpen }
    // what somebody has said in their own conversation is for them, also when somebody decides about what comes of it
    const isTheirs = !one.said || (await othersDataOf(runtime, area, one.runId, reader)).isThere
    return { id, says: what, came: todayIn(zone, one.cameAt), sentences: isTheirs ? null : one.said!.sentences, file: one.file?.id ?? null, state: one.state, mayOpen }
  }))
}
