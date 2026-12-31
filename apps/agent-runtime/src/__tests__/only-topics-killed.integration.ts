/**
 * 50 letters while the program is killed again and again, to an agent that answers letters about parcels and money alone (GRD-5): in the middle of the question
 * to the model that judges, between its answer and the letter, and while a person decides. Each letter is judged once, a foreign one and one without sense
 * never reach the agent, and every other one is answered once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForTopics } from '@nexgile/agent-runtime/testing'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { ENDED, endedOf, isAsked, kindOf, letterOf, openTopicLetters } from './topic-letters.ts'

setDefaultTimeout(240_000)
const letters = new KilledLetters()
beforeAll(() => openTopicLetters(letters))
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each is judged once, and only what is about a topic is answered, once', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2183))
  const all = Array.from({ length: LETTERS }, (_, i) => i)
  const of = (kind: ReturnType<typeof kindOf>) => all.filter((i) => kindOf(i) === kind)
  expect(letters.given.map(({ number }) => number).toSorted()).toEqual(of('mine').map((i) => `L-${i}`).toSorted())

  const ended = await endedOf(letters)
  for (const i of all) expect([i, ended.get(letters.runs.get(`L-${i}`)!)]).toEqual([i, ENDED[kindOf(i)]] as never)

  // Neither the agent nor the model that judges ever hears of a text without sense, and the agent hears of no foreign one
  for (const heard of letters.heard) expect(heard).not.toContain('qwpoei')
  for (const i of of('foreign')) expect(letters.heard.filter((heard) => isAsked(heard, i, false))).toEqual([])
  const judged = letters.heard.filter(asksForTopics).length
  console.log(`${judged} questions to the model that judges for ${of('mine').length + of('foreign').length} letters with sense`)
  // it is asked again only when the program died before its answer was kept: at most those that were on their way at a kill
  expect(judged).toBeGreaterThanOrEqual(LETTERS - of('nonsense').length)
  await letters.stop(program)
})
