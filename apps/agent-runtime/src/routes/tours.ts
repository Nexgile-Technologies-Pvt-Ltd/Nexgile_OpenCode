/** The short tours of the Console (LIB-5, docs/agents/tours.md): which ones a person was offered, and where they left one. It is kept with the person, for all areas and every browser. */
import { keepTour, toursOf } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

/** What each one is stands in `apps/agent-console/src/tours`. */
const Tour = z.enum(['budgets', 'chat', 'knowledge', 'quality'])
const left = {
  /** The step at which they left it. Null: they were offered it, or it is over. */
  step: z.string().regex(/^[a-z_]{1,40}$/).nullable(),
  /** The page of the Console on which that step stood, such as `areas/finance/cost`. It is no address of another place. */
  address: z.string().max(500).regex(/^[a-z][\w.~%-]*(\/[\w.~%-]+)*$/).nullable(),
}

export const toursRoutes = [
  route({
    id: 'my_tours.list',
    method: 'GET',
    path: '/api/v1/areas/:area/my-tours',
    who: { kind: 'any_role', people: true },
    feature: 'tours',
    summary: 'The short tours of the Console that were offered to you in any area, and the step at which you left each one.',
    answer: z.object({ tours: z.array(z.object({ tour: z.string(), ...left })), /** No tour comes by itself any more. */ quiet: z.boolean() }),
    example: { answer: { tours: [{ tour: 'chat', step: 'files', address: 'work/finance/chat' }], quiet: false } },
    handle: ({ runtime, caller }) => runtime.store.asAdministrator((tx) => toursOf(tx, personOf(caller).id), 'tours.mine'),
  }),
  route({
    id: 'my_tours.keep',
    method: 'PUT',
    path: '/api/v1/areas/:area/my-tours/:tour',
    who: { kind: 'any_role', people: true },
    feature: 'tours',
    summary: 'Keeps that you were offered a tour, and where you are in it. It is not offered again. With `quiet`, no tour comes by itself from now on.',
    params: z.object({ area: z.string(), tour: Tour }),
    body: z.object({ ...left, quiet: z.boolean().default(false) }).refine(({ step, address }) => step !== null || address === null, 'A tour that is over has no page'),
    example: { body: { step: 'files', address: 'work/finance/chat' } },
    answer: null,
    async handle({ runtime, caller, params: { tour }, body }) {
      await runtime.store.asAdministrator((tx) => keepTour(tx, { personId: personOf(caller).id, tour, ...body, at: runtime.clock.now() }), 'tours.keep')
    },
  }),
]
