/** What the pages for employees show around their content (CHT-4): whose they are, and what happens with what people write there. */
import { ROLES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { route } from '../http/routes.ts'

export const workRoutes = [
  route({
    id: 'work.get',
    method: 'GET',
    path: '/api/v1/areas/:area/work',
    who: { kind: 'any_role', people: true },
    feature: 'chat',
    summary: 'How the pages for employees look in the area: the name of the company, its colour and its sign, the text about the data, who may read conversations, and where these stand too.',
    answer: z.object({
      /** Null: nobody wrote one, and the name of the area stands there. */
      name: z.string().nullable(),
      /** `#00857a`. Null: the one of the Console. */
      colour: z.string().nullable(),
      /** One or two letters, or a picture as `data:image/png;base64,…`. Null: the first letter of the name. */
      sign: z.string().nullable(),
      /** Who runs this and what happens with the data, by language, with `any` for every other one. Null: the pages say what the settings mean. */
      about: z.record(z.string(), z.string()).nullable(),
      /** Whom people ask who find no agent. */
      contact: z.string().nullable(),
      /** The roles that may read what is said in the conversations of others. Each look stands in the record. */
      textsFor: z.array(z.enum(ROLES)),
      /** The service of another company in which the conversations of the area stand too, such as "Vertex AI Sessions". Null: none. */
      alsoAt: z.string().nullable(),
    }),
    example: { answer: { name: 'Acme agents', colour: '#00857a', sign: 'A', about: null, contact: 'it-help@acme.test', textsFor: [], alsoAt: null } },
    async handle({ runtime, area }) {
      // another copy of the Runtime may have changed them a moment ago
      await runtime.areaSettings.look()
      const { name = null, colour = null, sign = null, about = null, contact = null } = runtime.areaSettings.of(area, 'work')
      return { name, colour, sign, about, contact, textsFor: [...(runtime.settings.areas.find(({ id }) => id === area)?.conversations.textsFor ?? [])], alsoAt: await runtime.memoryServices.talks.serviceOf(area) }
    },
  }),
]
