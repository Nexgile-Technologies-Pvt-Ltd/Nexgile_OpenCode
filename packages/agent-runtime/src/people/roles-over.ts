/** A role that was given until a day ends by itself, soon after that day in the time zone of the area. Whoever asks what somebody may do in between leaves it out too. */
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type EndedRole, endRolesOver, type Store } from '../store/index.ts'

/** Who gave a role that has ended, for the record: a role that has gone stands nowhere else. */
export const endedRole = ({ role, source, through, since, givenBy, reason }: EndedRole) => ({ role, source, since: since.toISOString(), ...(through !== null && { through }), ...(givenBy !== null && { givenBy }), ...(reason !== null && { givenReason: reason }) })

/** Takes them in one area, each with its event. How many there were. */
export async function takeRolesOver({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string): Promise<number> {
  return await store.inArea(areaId, async (tx) => {
    const ended = await endRolesOver(tx, clock.now())
    for (const { personId, untilDay, ...role } of ended) {
      await addAreaEvent(tx, clock, { type: 'role.taken', v: 1, actor: { kind: 'system' }, details: { person: personId, ...endedRole(role), untilDay, isOver: true } })
    }
    return ended.length
  }, 'people.roles_over')
}
