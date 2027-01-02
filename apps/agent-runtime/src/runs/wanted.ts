/** The day by which somebody outside wants something in the matter of a run, for whoever decides or answers in it (#2215, docs/agents/promises.md). No word of their letter. */
import { WANTED_KINDS } from '@nexgile/agent-spec/set-days'
import { todayIn } from '@nexgile/agent-runtime/person-requests'
import { listWantedOfRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Day } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'

export const WantedDay = z.object({
  /** `answer`, `money`, `send`: something is sent to them, `do`: something else is done. `offer`: until then we can take what they offer. */
  what: z.enum(WANTED_KINDS),
  /** Where the area is. */
  day: Day,
  isOver: z.boolean(),
  /** It was said in the conversation to which the run belongs, and stands in no letter. Whoever has said it themselves does not get it here. */
  inTalk: z.boolean(),
  /** They say what happens otherwise. */
  isLast: z.boolean(),
})
export type WantedDay = z.input<typeof WantedDay>

/** For whoever decides or answers. */
export const WantedInCase = WantedDay.extend({ /** The number of the attached file in which the letter stands. Null: the mail, the form or the conversation itself says it. */ file: z.string().nullable() })
export type WantedInCase = z.input<typeof WantedInCase>

export const timeZoneOf = (runtime: Runtime, area: string): string => runtime.settings.areas.find(({ id }) => id === area)!.timeZone

export const wantedView = (runtime: Runtime, area: string, { what, dueOn, inTalk, isLast }: { what: WantedDay['what']; dueOn: string; inTalk: boolean; isLast: boolean }): WantedDay =>
  ({ what, day: dueOn, isOver: dueOn < todayIn(timeZoneOf(runtime, area), runtime.clock.now()), inTalk, isLast })

/** Null: nobody has set one, this person has said it themselves, or what they want was done since. */
export async function wantedFor(runtime: Runtime, area: string, runId: string, personId: string): Promise<WantedInCase | null> {
  const [one] = await runtime.store.inArea(area, (tx) => listWantedOfRuns(tx, [runId], personId), 'inbox.wanted')
  return one ? { ...wantedView(runtime, area, one), file: one.inFile } : null
}
