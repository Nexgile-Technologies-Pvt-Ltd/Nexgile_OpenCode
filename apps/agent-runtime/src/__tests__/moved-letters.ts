/**
 * Letters in which an area hides towns, jobs, organisations and links, and moves the days (GRD-7), for the tests of what happens around them. The model
 * works out a day two weeks later from the one that it reads, and the letter that goes out has the true words and the true day.
 */
import { CONTENT_PLACES } from '@nexgile/agent-spec/content-rules'
import type { Script } from '../package-tests/__tests__/scripted-model.ts'
import { valuesOfKinds } from './every-place-kinds.ts'

export const DAY = 86_400_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const wordsOf = (time: number) => `${new Date(time).getUTCDate()} ${MONTHS[new Date(time).getUTCMonth()]} ${new Date(time).getUTCFullYear()}`
/** Around the end of February in a year that has a 29th. */
export const wroteOn = (i: number) => Date.UTC(2028, 0, 20 + i)
/** For 50 letters: no two with the same words. */
export const letterOf = (i: number) => {
  const { town, job, organisation, link } = valuesOfKinds(i)
  return `Good morning,\n\nI wrote to you from ${organisation} in ${town}, where I work as ${/^[aeiou]/.test(job) ? 'an' : 'a'} ${job}, on ${wordsOf(wroteOn(i))}. All of it stands at ${link}. When do I get an answer?`
}
/** What the post office gets for it. */
export const goesOutFor = (i: number) => {
  const { town, job, organisation, link } = valuesOfKinds(i)
  return { to: organisation, address: town, born: job, text: `You wrote on ${wordsOf(wroteOn(i))}, see ${link}. You get an answer by ${wordsOf(wroteOn(i) + 14 * DAY)}.` }
}

/** A day as a model reads it. */
export const DATE = /\[date \d+ \w{5} ((\d{1,2}) ([A-Z][a-z]+) (\d{4}))\]/
/** Two weeks after the day that it reads. It cannot say that without one. */
export const answers: Script = ({ input }) => {
  const letter = String(input.letter)
  const sign = (label: string) => new RegExp(`\\[${label} \\d+ \\w{5}\\]`).exec(letter)?.[0] ?? `no ${label}`
  const [date, , day, month, year] = DATE.exec(letter) ?? ['no date', '', '1', 'January', '1970']
  const answer = wordsOf(Date.UTC(Number(year), MONTHS.indexOf(month!), Number(day)) + 14 * DAY)
  return { says: { to: sign('organisation'), address: sign('town'), born: sign('job'), text: `You wrote on ${date}, see ${sign('link')}. You get an answer by ${answer}.` } }
}

const HIDES = '{ town: hide, job: hide, organisation: hide, link: hide, date: hide }'
/** What stands in the settings of the area, which needs the part `organization_rules` for it. */
export const MOVED_RULES = `    content:\n      hiddenAs: { date: moved }\n      places: { ${CONTENT_PLACES.map((place) => `${place}: ${HIDES}`).join(', ')} }\n`
