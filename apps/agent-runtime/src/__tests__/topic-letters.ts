/** Letters to an agent that answers those about parcels and money alone (GRD-5), in the real program: of ten letters seven are about a parcel, two about something else, and one says nothing. */
import { asksForTopics, topicsFor } from '@nexgile/agent-runtime/testing'
import type { KilledLetters } from './killed-letters.ts'
import { writesBack } from './letter-out.ts'

const KNOWS = { Parcels: ['parcel'], Money: ['money'] }
export const kindOf = (i: number): 'mine' | 'foreign' | 'nonsense' => (i % 10 === 9 ? 'nonsense' : i % 5 === 3 ? 'foreign' : 'mine')
export const letterOf = (i: number): string =>
  ({ mine: `My parcel number ${i} did not come, and it should have been here on Monday.`, foreign: `Please write me a poem number ${i} about the sea and its waves.`, nonsense: `asdkj qwpoei zxmcn alskdj ${i} qmwne` })[kindOf(i)]
/** Whether a model has heard of this letter: the one that judges, or the agent. */
export const isAsked = (heard: string, i: number, topics: boolean): boolean => asksForTopics(heard) === topics && new RegExp(`number ${i} (?:did|about)`).test(heard)

/** What a run of each kind looks like at the end: its state, its code, how often it was judged, and what was found. */
export const ENDED = {
  mine: { state: 'done', code: null, times: 1, became: 'goes_on', is: 'all', why: null },
  foreign: { state: 'failed', code: 'off_topic', times: 1, became: 'held', is: 'none', why: null },
  nonsense: { state: 'failed', code: 'no_sense', times: 1, became: 'held', is: null, why: 'random' },
}
/** The same of each run, as the record says it. */
export async function endedOf(letters: KilledLetters): Promise<Map<string, (typeof ENDED)[keyof typeof ENDED]>> {
  const rows = (await letters.t.owner`
    select r.id as run, r.state, r.error ->> 'code' as code, count(e.*)::int as times, min(e.details ->> 'became') as became, min(e.details -> 'topics' ->> 'is') as is, min(e.details -> 'sense' ->> 'why') as why
    from runs r left join run_events e on e.run_id = r.id and e.type = 'fit.checked' group by r.id, r.state, r.error`) as Array<(typeof ENDED)[keyof typeof ENDED] & { run: string }>
  return new Map(rows.map(({ run, ...one }) => [run, one]))
}

/** `onJudge`: before the model that judges answers. */
export const openTopicLetters = (letters: KilledLetters, onJudge?: () => Promise<void>): Promise<void> =>
  letters.open({
    area: `    features: [organization_rules]
    content:
      onlyTopics: { topics: [{ name: Parcels, about: Where a parcel is }, { name: Money, about: What was paid and what comes back }] }
      sense: { then: refuse }
`,
    models: 'judge: { connection: own, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, ',
    finds: false,
    writes: async (asked) => {
      if (!asksForTopics(asked.system)) return writesBack(asked)
      await onJudge?.()
      return { says: topicsFor(asked.asked[0]!, KNOWS) }
    },
  })
