/**
 * Somebody is away for some days (docs/agents/approvals.md#when-somebody-is-away). They say it themselves, for every area, or an administrator says it of them, such
 * as for somebody who is ill. Nobody is asked why, and nothing of it stays once it is over.
 */
import { dayAfter } from '@nexgile/agent-runtime/ledger'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { endAbsence, endAbsenceEverywhere, getPersonInArea, MOST_DAYS_AWAY, rolesInAreas, sayAway, sayAwayEverywhere } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Day, Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

const Days = z.strictObject({ /** From today on without it. */ firstDay: Day.optional(), /** The last day on which they are away. */ lastDay: Day })

/** What is wrong with these days wherever it is. An area can be a day behind or ahead. */
function checkDays({ firstDay, lastDay }: z.output<typeof Days>, now: Date): void {
  if (firstDay !== undefined && lastDay < firstDay) throw new HttpError('bad_request', 'The last day comes before the first one.', { reason: 'days_reversed' })
  if (lastDay > dayAfter(now.toISOString().slice(0, 10), MOST_DAYS_AWAY)) throw new HttpError('bad_request', `The last day is at most ${MOST_DAYS_AWAY} days from now.`, { reason: 'too_far' })
}
const dayOver = (): HttpError => new HttpError('bad_request', 'The last day is over already.', { reason: 'day_over' })

const example = { body: { firstDay: '2027-08-02', lastDay: '2027-08-13' } }

export const absenceRoutes = [
  route({
    id: 'me.set_absence',
    method: 'PUT',
    path: '/api/v1/me/absence',
    who: { kind: 'signed_in', people: true },
    summary: 'You are away for some days, in every area in which you have a role: what waits goes to those who are here, and you hear of it when you are back. It takes the place of what was said before. Nobody is asked why.',
    body: Days,
    example: { ...example, answer: { areas: ['finance'] } },
    errors: ['not_found'],
    /** Where it holds. In an area in which that day is over already, it does not. */
    answer: z.object({ areas: z.array(Id) }),
    async handle({ runtime: { store, clock }, caller, body: { firstDay = null, lastDay } }) {
      const { id } = personOf(caller)
      const at = clock.now()
      checkDays({ lastDay, ...(firstDay !== null && { firstDay }) }, at)
      return await store.asAdministrator(async (tx) => {
        const areas = await sayAwayEverywhere(tx, { personId: id, firstDay, lastDay, by: id, at })
        if (areas.length > 0) return { areas }
        throw (await rolesInAreas(tx, id, at)).length > 0 ? dayOver() : new HttpError('not_found', 'You have no role in any area, so nothing here waits for you.')
      }, 'absences.mine')
    },
  }),
  route({
    id: 'me.end_absence',
    method: 'DELETE',
    path: '/api/v1/me/absence',
    who: { kind: 'signed_in', people: true },
    summary: 'You are back, in every area, also when an administrator said that you are away. What still waits for you comes now.',
    answer: null,
    async handle({ runtime: { store, clock }, caller }) {
      await store.asAdministrator((tx) => endAbsenceEverywhere(tx, personOf(caller).id, clock.now()), 'absences.back')
    },
  }),
  route({
    id: 'people.set_absence',
    method: 'PUT',
    path: '/api/v1/areas/:area/people/:person/absence',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Somebody is away for some days, such as somebody who is ill and cannot say it: what waits goes to those who are here. It gives nobody a right. They can end it themselves.',
    params: z.object({ area: z.string(), person: Id }),
    body: Days,
    example,
    answer: null,
    async handle({ runtime: { store, clock }, area, caller, params: { person }, body: { firstDay = null, lastDay } }) {
      const actor = personOf(caller)
      const at = clock.now()
      checkDays({ lastDay, ...(firstDay !== null && { firstDay }) }, at)
      await store.inArea(area, async (tx) => {
        const found = await getPersonInArea(tx, person)
        if (!found?.active || found.roles.length === 0) throw new HttpError('not_found', 'This person has no role in the area.')
        if (!(await sayAway(tx, { personId: person, firstDay, lastDay, by: actor.id, at }))) throw dayOver()
        // it can bring a decision to the stand-in, so the record says who did it. Without the days: they say something about the health or the life of somebody
        await addAreaEvent(tx, clock, { type: 'person.away', v: 1, actor, details: { person } })
      }, 'people.set_absence')
    },
  }),
  route({
    id: 'people.end_absence',
    method: 'DELETE',
    path: '/api/v1/areas/:area/people/:person/absence',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Somebody is here again in this area, or will not be away after all.',
    params: z.object({ area: z.string(), person: Id }),
    answer: null,
    async handle({ runtime: { store, clock }, area, caller, params: { person } }) {
      const actor = personOf(caller)
      await store.inArea(area, async (tx) => {
        if (!(await endAbsence(tx, person, clock.now()))) throw new HttpError('not_found', 'Nobody has said of this person that they are away, or it is over already.')
        await addAreaEvent(tx, clock, { type: 'person.here_again', v: 1, actor, details: { person } })
      }, 'people.end_absence')
    },
  }),
]
