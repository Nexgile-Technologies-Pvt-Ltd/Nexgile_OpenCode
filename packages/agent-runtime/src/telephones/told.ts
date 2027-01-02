/** What an agent hears about an address or a telephone number that is odd, and how it goes on (docs/agents/who-gets-it.md, docs/agents/telephone-numbers.md). */
import { callingCodeOf, countryIn } from '@nexgile/agent-spec/telephones'
import type { UnreadAddress } from '../contracts/index.ts'

const inQuotes = (all: readonly string[], between = ' and '): string => all.map((one) => `"${one}"`).join(between)
const placeOf = (country: string | null): string => (country === null ? 'nobody can tell which' : countryIn('en', country))

export function toldOdd({ address, near, phone }: UnreadAddress): string {
  const meant = near.length === 0 ? '' : ` Most likely ${inQuotes(near, ' or ')} is meant.`
  switch (phone?.is) {
    case 'added': {
      const code = phone.country === null ? null : callingCodeOf(phone.country)
      return `You have read "${phone.read}" without a country, and nothing says that it is the one of "${address}" (${placeOf(phone.country)}${code === null ? '' : `, +${code}`}).${meant}`
    }
    case 'other_country':
      return `"${address}" belongs to another country (${placeOf(phone.country)}) than what you have read: "${phone.read}".`
    case 'dropped':
      return `"${address}" says no country, and by what you have read it is not one of here.${meant}`
    case 'landline':
      return `"${address}" is a landline (${placeOf(phone.country)}), and nobody reads a text message there. Take the mobile number of the same person where you have read one, or reach them in another way.`
    default:
      return `Nothing that you have read says "${address}".${near.length === 0 ? '' : ` You have read ${inQuotes(near)}.`}`
  }
}

/** One sentence for all of them together. */
export function howToGoOn(unread: readonly UnreadAddress[]): string {
  return [
    ...(unread.some(({ phone }) => !phone) ? ['Take each address from where you have read it, sign by sign. When you have read none, look for it or ask for it, and never work one out from a name.'] : []),
    ...(unread.some(({ phone }) => phone && phone.is !== 'landline') ? ['Take each telephone number from where you have read it, digit by digit. When nothing says its country, look for it or ask for it, and never guess one.'] : []),
  ].join(' ')
}
