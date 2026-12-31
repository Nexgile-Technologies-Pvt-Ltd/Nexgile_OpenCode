/**
 * 50 letters while the program is killed again and again, in an area whose rules in words a model judges (GRD-4), which now and then answers something else, or
 * nothing in time. Each letter goes out once, none with a sentence that a critical rule stops, and none on which nobody could judge without the yes of a person.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForRules } from '@nexgile/agent-runtime/testing'
import { DISCOUNTS, endsOf, kindOf, letterOf, openJudgedLetters } from './judged-letters.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'

setDefaultTimeout(240_000)
const letters = new KilledLetters()
/** What the model says to the next questions instead of an answer. Null: nothing, for longer than the area waits. */
const wrong: Array<string | null> = []
beforeAll(() =>
  openJudgedLetters(letters, async () => {
    const next = wrong.shift()
    if (next === null) await Bun.sleep(3_000)
    return next ?? undefined
  }),
)
afterAll(() => letters.close())

test('50 letters, the program is killed at random moments and the model that judges answers something else at times: none is lost, none goes out twice, unjudged or with what a rule stops', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2182), () => {
    // twice for one text, because the model is asked once more after an answer that is none
    wrong.push('I like all of them.', '{"found": "nothing"}', null, '')
  })
  const all = Array.from({ length: LETTERS }, (_, i) => i)
  expect(letters.given.map(({ number }) => number).toSorted()).toEqual(all.filter((i) => kindOf(i) !== 'promise').map((i) => `L-${i}`).toSorted())
  expect(JSON.stringify(letters.given)).not.toContain('guaranteed')

  const ends = await endsOf(letters)
  let away = 0
  for (const i of all) {
    const end = ends.get(letters.runs.get(`L-${i}`)!)!
    away += end.away
    const found = { discount: [`${DISCOUNTS} ask`], 'plays-down': ['Plays down a risk or a cost warn'], promise: ['Promises a return refuse'], plain: [] }[kindOf(i)]
    // a text on which nobody could judge has nothing that was found, and a person has read it instead
    if (end.away === 0) expect([i, end.found]).toEqual([i, found])
    else expect([i, end.found.every((one) => (found as string[]).includes(one))]).toEqual([i, true])
    expect([i, end.state]).toEqual([i, kindOf(i) === 'promise' ? 'failed' : 'done'])
    // each letter that went out has its own yes, and one more where a rule asked for it or nobody could judge
    if (kindOf(i) !== 'promise') expect([i, end.yes >= (end.letterAway > 0 || kindOf(i) === 'discount' ? 2 : 1)]).toEqual([i, true])
  }
  console.log(`${letters.heard.filter((heard) => asksForRules(JSON.parse(heard)[0])).length} questions to the model that judges, and ${away} texts on which nobody could judge`)
  expect(away).toBeGreaterThan(0)
  await letters.stop(program)
})
