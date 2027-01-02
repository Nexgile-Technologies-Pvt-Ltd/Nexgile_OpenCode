import { DANGERS } from '@nexgile/agent-spec/danger'
import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { todayIn } from '@nexgile/agent-runtime/person-requests'
import { DANGER_STATES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Day } from '../http/fields.ts'
import { othersDataOf, type Reader } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'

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
  /** As it stands now. Null: it is not there any more. */
  state: z.enum(DANGER_STATES).nullable(),
})

/** Empty for nearly every approval, and then nobody asks the database. */
export async function dangerView(runtime: Runtime, area: string, { danger = [] }: Pick<ApprovalRequest, 'danger'>, reader: Reader): Promise<z.input<typeof DangerBehind>[]> {
  if (danger.length === 0) return []
  const zone = runtime.settings.areas.find(({ id }) => id === area)!.timeZone
  const kept = new Map((await runtime.dangers.of(area, danger.map(({ id }) => id))).map((one) => [one.id, one]))
  return Promise.all(danger.map(async ({ id, what }) => {
    const one = kept.get(id)
    if (!one) return { id, says: what, came: null, sentences: null, state: null }
    // what somebody has said in their own conversation is for them, also when somebody decides about what comes of it
    const isTheirs = !one.said || (await othersDataOf(runtime, area, one.runId, reader)).isThere
    return { id, says: what, came: todayIn(zone, one.cameAt), sentences: isTheirs ? null : one.said!.sentences, state: one.state }
  }))
}
