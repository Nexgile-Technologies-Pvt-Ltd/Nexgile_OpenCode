/** The services of clouds that check content (SAF-6): an administrator tries one before the area relies on it. */
import { COMPARED_LANGUAGES, ComparisonSchema } from '@nexgile/agent-spec/content-rules'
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
  route({
    id: 'checks.compare',
    method: 'POST',
    path: '/api/v1/areas/:area/checks/:check/compare',
    who: { kind: 'roles', roles: ['administrator'] },
    params: z.object({ area: z.string(), check: z.string().max(63) }),
    body: z.strictObject({ language: z.enum(COMPARED_LANGUAGES) }),
    summary: 'Sends a made-up text with one value of many kinds to a service that finds personal data, looks at it with the check of the Runtime too, and says for each value how sure each of the two is and what this area does with it. Nothing of a case is in the text, and nothing is changed.',
    answer: ComparisonSchema,
    async handle({ runtime, area, params: { check }, body: { language }, request }) {
      const { companyChecks, areaSettings, meanings } = runtime
      const compared = await companyChecks.compare(check, { areaId: area, language, policy: areaSettings.of(area, 'content'), meanings, signal: request.signal })
      if (!compared) throw new HttpError('not_found', 'The settings file names no service with this id that finds personal data.')
      return compared
    },
  }),
]
