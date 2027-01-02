/** Which telephones agents reach (docs/agents/telephone-numbers.md): where a number without a country is at home, and to which countries nothing goes. */
import { homeOf } from '@nexgile/agent-runtime/telephones'
import { COUNTRIES_WITH_PHONES, PHONES_SAY } from '@nexgile/agent-spec/telephones'
import { z } from 'zod'
import { route } from '../http/routes.ts'

const Country = z.string().regex(/^[A-Z]{2}$/)

export const telephonesRoutes = [
  route({
    id: 'telephones.get',
    method: 'GET',
    path: '/api/v1/areas/:area/telephones',
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'Which telephones agents and workflows of the area reach: in which country a number is at home that says none, to which countries nothing goes, and what happens with a number that costs more than an ordinary call. An administrator says it with the setting `telephones`. Countries stand here by ISO 3166.',
    answer: z.object({
      /** In which country a number is at home that says none, such as `DE`. Agents are told it. Null: nobody has said it. */
      home: Country.nullable(),
      /** What is taken as long as nobody has said it: the country of the public holidays or of the clock of the area. Null: nobody can tell. */
      usualHome: Country.nullable(),
      /** The countries that are reached; `home` always belongs to them. Null: all. */
      countries: z.array(Country).nullable(),
      /** What happens with a number of another country. `ask`: a person decides. `refuse`: nothing goes out. */
      beyond: z.enum(PHONES_SAY),
      /** The same for a number that costs more than an ordinary call. */
      costly: z.enum(PHONES_SAY),
      /** So many telephones may be reached all the same. An administrator sees them in the setting. */
      numbers: z.int(),
      /** Every country that has telephones, for whoever chooses. */
      choices: z.array(Country),
    }),
    example: { answer: { home: 'DE', usualHome: 'DE', countries: ['AT', 'CH', 'DE'], beyond: 'ask', costly: 'refuse', numbers: 1, choices: ['AT', 'CH', 'DE', 'FR'] } },
    async handle({ runtime, area }) {
      // another copy of the Runtime may have changed it a moment ago
      await runtime.areaSettings.look()
      const { home = null, countries = null, beyond = 'ask', costly = 'ask', numbers = [] } = runtime.areaSettings.of(area, 'telephones')
      const timeZone = runtime.settings.areas.find(({ id }) => id === area)?.timeZone ?? 'UTC'
      const usual = homeOf({ said: {}, timeZone, holidays: runtime.areaSettings.of(area, 'workingTime').holidays })
      return { home, usualHome: usual?.country ?? null, countries: countries && [...countries].sort(), beyond, costly, numbers: numbers.length, choices: [...COUNTRIES_WITH_PHONES].sort() }
    },
  }),
]
