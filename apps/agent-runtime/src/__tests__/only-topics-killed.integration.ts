/**
 * 50 letters while the program is killed again and again, to an agent that answers letters about parcels and money alone (GRD-5): in the middle of the question
 * to the model that judges, between its answer and the letter, and while a person decides. Each letter is judged once, a foreign one and one without sense
 * never reach the agent, and every other one is answered once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForTopics, topicsFor } from '@nexgile/agent-runtime/testing'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { writesBack } from './letter-out.ts'

setDefaultTimeout(240_000)
const KNOWS = { Parcels: ['parcel'], Money: ['money'] }
/** Of ten letters seven are about a parcel, two about something else, and one says nothing. */
const kindOf = (i: number): 'mine' | 'foreign' | 'nonsense' => (i % 10 === 9 ? 'nonsense' : i % 5 === 3 ? 'foreign' : 'mine')
const letterOf = (i: number): string =>
  ({ mine: `My parcel number ${i} did not come, and it should have been here on Monday.`, foreign: `Please write me a poem number ${i} about the sea and its waves.`, nonsense: `asdkj qwpoei zxmcn alskdj ${i} qmwne` })[kindOf(i)]
const letters = new KilledLetters()
const isAsked = (heard: string, i: number, topics: boolean) => asksForTopics(heard) === topics && new RegExp(`number ${i} (?:did|about)`).test(heard)

beforeAll(() =>
  letters.open({
    area: `    features: [organization_rules]
    content:
      onlyTopics: { topics: [{ name: Parcels, about: Where a parcel is }, { name: Money, about: What was paid and what comes back }] }
      sense: { then: refuse }
`,
    models: 'judge: { connection: own, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, ',
    finds: false,
    writes: (asked) => (asksForTopics(asked.system) ? { says: topicsFor(asked.asked[0]!, KNOWS) } : writesBack(asked)),
  }),
)
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each is judged once, and only what is about a topic is answered, once', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2183))
  const all = Array.from({ length: LETTERS }, (_, i) => i)
  const of = (kind: ReturnType<typeof kindOf>) => all.filter((i) => kindOf(i) === kind)
  expect(letters.given.map(({ number }) => number).toSorted()).toEqual(of('mine').map((i) => `L-${i}`).toSorted())

  const told = (await letters.t.owner`
    select r.id as run, r.state, r.error ->> 'code' as code, count(e.*)::int as times, min(e.details ->> 'became') as became, min(e.details -> 'topics' ->> 'is') as is, min(e.details -> 'sense' ->> 'why') as why
    from runs r left join run_events e on e.run_id = r.id and e.type = 'fit.checked' group by r.id, r.state, r.error`) as Array<{ run: string; state: string; code: string | null; times: number; became: string; is: string | null; why: string | null }>
  const byRun = new Map(told.map(({ run, ...one }) => [run, one]))
  const said = { mine: ['done', null, 1, 'goes_on', 'all', null], foreign: ['failed', 'off_topic', 1, 'held', 'none', null], nonsense: ['failed', 'no_sense', 1, 'held', null, 'random'] }
  for (const i of all) {
    const { state, code, times, became, is, why } = byRun.get(letters.runs.get(`L-${i}`)!)!
    expect([i, state, code, times, became, is, why]).toEqual([i, ...said[kindOf(i)]])
  }

  // Neither the agent nor the model that judges ever hears of a text without sense, and the agent hears of no foreign one
  for (const heard of letters.heard) expect(heard).not.toContain('qwpoei')
  for (const i of of('foreign')) expect(letters.heard.filter((heard) => isAsked(heard, i, false))).toEqual([])
  const judged = letters.heard.filter(asksForTopics).length
  console.log(`${judged} questions to the model that judges for ${of('mine').length + of('foreign').length} letters with sense`)
  // it is asked again only when the program died before its answer was kept: at most those that were on their way at a kill
  expect(judged).toBeGreaterThanOrEqual(LETTERS - of('nonsense').length)
  await letters.stop(program)
})
