/**
 * Which telephones the agents of an area reach (`telephones`, docs/agents/telephone-numbers.md): where a number is at home that says no country, to which
 * countries nothing goes, and what happens with a number that costs whoever calls it. Pure: nothing is read here, and nothing is kept.
 */
import { COUNTRIES_WITH_PHONES, PHONES_SAY, type PhonesSay } from '@nexgile/agent-spec/telephones'
import { z } from 'zod'
import { formsOf } from '../said-no/marks.ts'
import { countryOfZone } from './zones.ts'

const MOST_NUMBERS = 200
const Country = z
  .string()
  .refine((country) => COUNTRIES_WITH_PHONES.has(country), 'is no country with telephones: two capital letters, such as "DE"')

export const telephonesSchema = z
  .strictObject({
    home: Country.describe('The country of a number that says none: with "DE", 0171 2345678 is +49 171 2345678. Agents are told it. Without it, the country of the clock of the area is taken to judge a number, and no agent is told anything.').optional(),
    countries: z
      .array(Country)
      .min(1, 'names no country. Leave `countries` out, and every country is reached')
      .refine((all) => new Set(all).size === all.length, 'names a country twice')
      .describe('The countries that agents and workflows of the area reach by telephone. The one of `home` always belongs to them. Without it: all.')
      .optional(),
    beyond: z.enum(PHONES_SAY).describe('What happens with a number of another country. "ask", the usual: a person decides. "refuse": nothing goes out.').optional(),
    costly: z.enum(PHONES_SAY).describe('What happens with a number that costs whoever calls it more than an ordinary call, such as 0900 in Germany. "ask", the usual: a person decides. "refuse": nothing goes out.').optional(),
    numbers: z
      .array(z.string().refine((number) => Array.isArray(formsOf({ kind: 'phone', is: number })), 'is no telephone number with its country, such as "+49 180 1234567"'))
      .max(MOST_NUMBERS)
      .describe('Telephones that may be reached all the same, such as the hotline of a supplier.')
      .optional(),
  })
  .refine(({ countries, beyond }) => beyond === undefined || countries !== undefined, { path: ['beyond'], message: 'says what happens beyond `countries`, and no country is named' })

/** Nothing in it: every country is reached, and about a number that costs more a person decides. */
export interface TelephonesRule {
  home?: string
  countries?: string[]
  beyond?: PhonesSay
  costly?: PhonesSay
  numbers?: string[]
}
export const NO_TELEPHONES: TelephonesRule = {}

/** What holds in the area now. */
export interface TelephonesOfArea {
  said: TelephonesRule
  timeZone: string
  /** The place whose public holidays are free for its own people: `de-be`. */
  holidays?: string | undefined
}

/** In which country a number is at home that says none. `isSaid`: somebody has said so. Otherwise it is the country whose clock or whose holidays the area has. Null: nobody can tell. */
export function homeOf({ said, timeZone, holidays }: TelephonesOfArea): { country: string; isSaid: boolean } | null {
  if (said.home !== undefined) return { country: said.home, isSaid: true }
  const ofHolidays = holidays?.slice(0, 2).toUpperCase()
  if (ofHolidays !== undefined && COUNTRIES_WITH_PHONES.has(ofHolidays)) return { country: ofHolidays, isSaid: false }
  const country = countryOfZone(timeZone)
  return country === null ? null : { country, isSaid: false }
}
