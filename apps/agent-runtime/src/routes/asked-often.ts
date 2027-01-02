/** What people of the area are asked to approve, and how often. Nothing here says who decided, or how long it took them. */
import { z } from 'zod'
import { route } from '../http/routes.ts'
import { AskedOften, askedOftenIn } from '../inbox/asked-often.ts'

export const askedOftenRoutes = [
  route({
    id: 'approvals.asked_often',
    method: 'GET',
    path: '/api/v1/areas/:area/asked-often',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'Which rules ask people for approvals, the one that asks most first: how often people said yes and no, and how many of them were up to an amount. Of the last 90 days, when no number is given. Without tests. It names no person and no case.',
    query: z.object({ days: z.coerce.number().int().min(1).max(366).default(90) }),
    answer: AskedOften,
    handle: ({ runtime, area, query }) => askedOftenIn(runtime, area, query.days),
  }),
]
