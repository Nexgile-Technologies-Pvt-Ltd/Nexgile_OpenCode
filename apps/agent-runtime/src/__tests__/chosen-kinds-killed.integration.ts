/**
 * 50 letters in which an area hides towns, jobs, organisations and links, and moves the days, while the program is killed again and again (GRD-7). Each
 * letter goes out once, with the true words and the true day: a case that was begun in one program and ends in another one has moved its days by as much
 * in both.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { valuesOfKinds } from './every-place-kinds.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { answers, DATE, DAY, goesOutFor, letterOf, MOVED_RULES, wordsOf, wroteOn } from './moved-letters.ts'
import { withFeatures } from './test-program.ts'

setDefaultTimeout(240_000)
const letters = new KilledLetters()
beforeAll(() => letters.open({ change: withFeatures('organization_rules'), area: MOVED_RULES, writes: answers }))
afterAll(() => letters.close())

test('50 letters, and the program is killed at random moments: each goes out once with the true words and the day that is right, and none of it stays anywhere', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2185))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { number, body } of letters.given) expect(body).toEqual(goesOutFor(Number(number.slice(2))))

  const secrets = Array.from({ length: LETTERS }, (_, i) => valuesOfKinds(i)).flatMap(({ town, organisation, link }) => [town, organisation, link])
  const holdsNone = (what: string, text: string) => expect([what, secrets.filter((secret) => text.includes(secret))]).toEqual([what, []])
  for (const one of letters.heard) holdsNone('the model', one)
  holdsNone('the log', JSON.stringify(program.lines))
  for await (const { table, text } of letters.rows()) holdsNone(table, text)
  // the days are moved, each case by its own number of days: the model has read none of them as it was
  const read = letters.heard.map((one) => JSON.stringify(JSON.parse(one)[1])).map((asked) => ({ i: Number(/L-(\d+)/.exec(asked)![1]), date: DATE.exec(asked)![1] }))
  expect(read.filter(({ i, date }) => date === wordsOf(wroteOn(i)))).toEqual([])
  expect(new Set(read.map(({ i }) => i)).size).toBe(LETTERS)
  expect(new Set(read.map(({ i, date }) => (Date.parse(`${date} UTC`) - wroteOn(i)) / DAY)).size).toBeGreaterThan(10)
  await letters.stop(program)
})
