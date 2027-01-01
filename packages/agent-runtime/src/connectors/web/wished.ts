/** What a call of the web says beside its words: how old, from which country, in which language (APP-4, #2149). Each can come out of the input. */
import { WEB_SINCE } from '@nexgile/agent-spec/schema'
import type { ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { filledOf } from './operation.ts'
import { type Age, dayBeside } from './providers/provider.ts'

export interface Wished { age: Age | null; country?: string; language?: string }
type Written = Partial<Record<'since' | 'until' | 'country' | 'language', string>>

const DAYS = { day: 1, week: 7, month: 31, year: 365 } as const
const wrong = (message: string): CallFailure => new CallFailure('refused', 'bad_input', message)

function wordOf(what: string, template: string | undefined, values: Pick<ToolCall, 'input' | 'person'>): string | null {
  const value = template === undefined ? undefined : filledOf(what, template, values)
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw wrong(`${what} has to be a text.`)
  return value.trim() || null
}

/** "2027-02-30" is a day for the calendar of JavaScript, and for nobody else. */
const isDay = (word: string): boolean => /^\d{4}-\d\d-\d\d$/.test(word) && !Number.isNaN(Date.parse(`${word}T00:00:00Z`)) && dayBeside(word, 0) === word

function ageOf(since: string | null, until: string | null, today: string): Age | null {
  if (since === null) {
    if (until !== null) throw wrong('Say since when something counts too, with a day such as "2027-01-31", and not only until when.')
    return null
  }
  const word = WEB_SINCE.find((one) => one === since.toLowerCase()) ?? null
  if (word === null && !isDay(since)) throw wrong(`Since when something counts is ${WEB_SINCE.map((one) => `"${one}"`).join(', ')}, or a day such as "2027-01-31".`)
  if (until !== null && word !== null) throw wrong(`"${word}" goes back from today, so nothing can be said beside it about the last day. Write two days instead.`)
  if (until !== null && !isDay(until)) throw wrong('The last day that counts has to be a day such as "2027-03-31".')
  const age: Age = { word, since: word === null ? since : dayBeside(today, -DAYS[word]), until: until !== null && until < today ? until : today }
  if (age.since > age.until) throw wrong(until !== null && since > until ? 'The first day lies after the last one, so nothing can be between them.' : 'This day has not come yet, so nothing can be newer.')
  return age
}

/** What the call does not say comes from the settings of the connection. */
export function wishedOf({ since, until, country, language }: Written, settings: Pick<Wished, 'country' | 'language'>, values: Pick<ToolCall, 'input' | 'person'>, at: Date): Wished {
  const land = wordOf('The country', country, values)?.toUpperCase() ?? settings.country
  const tongue = wordOf('The language', language, values)?.toLowerCase() ?? settings.language
  if (land !== undefined && !/^[A-Z]{2}$/.test(land)) throw wrong('A country is its two letters, such as "DE".')
  if (tongue !== undefined && !/^[a-z]{2}$/.test(tongue)) throw wrong('A language is its two letters, such as "de".')
  return { age: ageOf(wordOf('Since when something counts', since, values), wordOf('The last day that counts', until, values), at.toISOString().slice(0, 10)), ...(land && { country: land }), ...(tongue && { language: tongue }) }
}
