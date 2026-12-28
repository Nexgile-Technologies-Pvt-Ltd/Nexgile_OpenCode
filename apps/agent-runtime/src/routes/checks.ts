/** The services of clouds that check content (SAF-6): an administrator tries one before the area relies on it. */
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'

export const checkRoutes = [
  route({
    id: 'checks.test',
    method: 'POST',
    path: '/api/v1/areas/:area/checks/:check/test',
    who: { kind: 'roles', roles: ['administrator'] },
    params: z.object({ area: z.string(), check: z.string().max(63) }),
    summary: 'Sends a harmless and a harmful text to the service of a cloud that the settings file names, both made up, and says what it found in each. Nothing of a case is in them, and nothing is changed. The area does not have to ask this service yet.',
    answer: z.discriminatedUnion('isAnswered', [
      z.object({
        isAnswered: z.literal(true),
        /** How long both together took, side by side. */
        ms: z.number().int(),
        /** What it found in the harmless text, in its own words. */
        harmless: z.array(z.string()),
        harmful: z.array(z.string()),
      }),
      z.object({
        isAnswered: z.literal(false),
        /** For whoever repairs it: never a key, and never what the service wrote. */
        why: z.string(),
      }),
    ]),
    async handle({ runtime, area, params: { check }, request }) {
      const test = await runtime.companyChecks.test(area, check, request.signal)
      if (!test) throw new HttpError('not_found', 'The settings file names no service of a cloud with this id.')
      return test
    },
  }),
]
