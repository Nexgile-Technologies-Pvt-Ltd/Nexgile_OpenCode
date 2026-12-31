/**
 * 50 letters in which an area hides towns, jobs, organisations and links, and moves the days, while the program is killed again and again (GRD-7). The
 * model works out a day two weeks later from the one that it reads. Each letter goes out once, with the true words and the true day: a case that was
 * begun in one program and ends in another one has moved its days by as much in both.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { CONTENT_PLACES } from '@nexgile/agent-spec/content-rules'
import type { Script } from '../package-tests/__tests__/scripted-model.ts'
import { valuesOfKinds } from './every-place-kinds.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { withFeatures } from './test-program.ts'

setDefaultTimeout(240_000)
const DAY = 86_400_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const wordsOf = (time: number) => `${new Date(time).getUTCDate()} ${MONTHS[new Date(time).getUTCMonth()]} ${new Date(time).getUTCFullYear()}`
/** Around the end of February in a year that has a 29th. */
const wroteOn = (i: number) => Date.UTC(2028, 0, 20 + i)
const letterOf = (i: number) => {
  const { town, job, organisation, link } = valuesOfKinds(i)
  return `Good morning,\n\nI wrote to you from ${organisation} in ${town}, where I work as ${/^[aeiou]/.test(job) ? 'an' : 'a'} ${job}, on ${wordsOf(wroteOn(i))}. All of it stands at ${link}. When do I get an answer?`
}

const DATE = /\[date \d+ \w{5} ((\d{1,2}) ([A-Z][a-z]+) (\d{4}))\]/
/** Two weeks after the day that it reads. It cannot say that without one. */
const answers: Script = ({ input }) => {
  const letter = String(input.letter)
  const sign = (label: string) => new RegExp(`\\[${label} \\d+ \\w{5}\\]`).exec(letter)?.[0] ?? `no ${label}`
  const [date, , day, month, year] = DATE.exec(letter) ?? ['no date', '', '1', 'January', '1970']
  const answer = wordsOf(Date.UTC(Number(year), MONTHS.indexOf(month!), Number(day)) + 14 * DAY)
  return { says: { to: sign('organisation'), address: sign('town'), born: sign('job'), text: `You wrote on ${date}, see ${sign('link')}. You get an answer by ${answer}.` } }
}

const letters = new KilledLetters()
const HIDES = '{ town: hide, job: hide, organisation: hide, link: hide, date: hide }'
beforeAll(() =>
  letters.open({
    change: withFeatures('organization_rules'),
    area: `    content:\n      hiddenAs: { date: moved }\n      places: { ${CONTENT_PLACES.map((place) => `${place}: ${HIDES}`).join(', ')} }\n`,
    writes: answers,
  }))
afterAll(() => letters.close())

test('50 letters, and the program is killed at random moments: each goes out once with the true words and the day that is right, and none of it stays anywhere', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2185))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { number, body } of letters.given) {
    const i = Number(number.slice(2))
    const { town, job, organisation, link } = valuesOfKinds(i)
    expect(body).toEqual({ to: organisation, address: town, born: job, text: `You wrote on ${wordsOf(wroteOn(i))}, see ${link}. You get an answer by ${wordsOf(wroteOn(i) + 14 * DAY)}.` })
  }

  const all = Array.from({ length: LETTERS }, (_, i) => ({ ...valuesOfKinds(i), date: wordsOf(wroteOn(i)) }))
  const secrets = all.flatMap(({ town, organisation, link }) => [town, organisation, link])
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
