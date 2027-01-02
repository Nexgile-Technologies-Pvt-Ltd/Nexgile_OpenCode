/** Writes down what came back from the calls that schedules make by themselves (STP-6, #2174), for the history on their page. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { GatewayParts } from '../gateway/parts.ts'
import { TRIES_ASK, TRIES_OVER } from '../series/index.ts'
import { addScheduleCall, deleteTrouble, type Store } from '../store/index.ts'

/** As the table holds it. What the area hides can be longer than what stood there. */
const LONGEST = 1_000

export const callsOfSchedules = (store: Store): NonNullable<GatewayParts['calls']> => ({
  async write({ areaId, runId }, { at, status, tookMs, code, begins, isCut }) {
    const id = Bun.randomUUIDv7()
    await store.inArea(areaId, async (tx) => {
      const trigger = await addScheduleCall(tx, { id, runId, at, tookMs, status, problem: code, begins: begins === '' || begins === null ? null : startOf(begins, LONGEST), isCut: isCut || (begins?.length ?? 0) > LONGEST })
      // it works again, and what stood on the page Problems is over
      if (trigger !== null && code === null) for (const over of [TRIES_ASK, TRIES_OVER]) await deleteTrouble(tx, { code: over, about: { trigger } })
    }, 'schedules.heard')
  },
})
