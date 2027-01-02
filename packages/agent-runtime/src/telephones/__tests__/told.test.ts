import { expect, test } from 'bun:test'
import { howToGoOn, toldOdd } from '../told.ts'

const phone = (is: 'nowhere' | 'added' | 'other_country' | 'dropped' | 'landline', country: string | null, read?: string, near: string[] = []) => ({ path: '/to', address: '+441712345678', near, phone: { is, country, ...(read !== undefined && { read }) } })

test('an agent hears what it has read, which country it has taken, and what is meant most likely', () => {
  expect(toldOdd(phone('added', 'GB', '0171 2345678', ['+491712345678']))).toBe('You have read "0171 2345678" without a country, and nothing says that it is the one of "+441712345678" (United Kingdom, +44). Most likely "+491712345678" is meant.')
  expect(toldOdd(phone('added', null, '0171 2345678'))).toBe('You have read "0171 2345678" without a country, and nothing says that it is the one of "+441712345678" (nobody can tell which).')
  expect(toldOdd(phone('other_country', 'GB', '+49 171 2345678'))).toBe('"+441712345678" belongs to another country (United Kingdom) than what you have read: "+49 171 2345678".')
  expect(toldOdd(phone('dropped', 'GB', '0171 2345678', ['+431712345678', '+491712345678']))).toEndWith(' says no country, and by what you have read it is not one of here. Most likely "+431712345678" or "+491712345678" is meant.')
  expect(toldOdd(phone('landline', 'GB'))).toContain('nobody reads a text message there. Take the mobile number of the same person')
  expect(toldOdd(phone('nowhere', 'GB', undefined, ['+441712354678']))).toBe('Nothing that you have read says "+441712345678". You have read "+441712354678".')
})

test('how it goes on is said once, for addresses, for telephones and for both', () => {
  const address = { path: '/cc', address: 'mara@hil.test', near: [] }
  expect(howToGoOn([address])).toStartWith('Take each address from where you have read it')
  expect(howToGoOn([phone('added', 'GB'), phone('nowhere', 'GB')])).toBe('Take each telephone number from where you have read it, digit by digit. When nothing says its country, look for it or ask for it, and never guess one.')
  expect(howToGoOn([address, phone('added', 'GB')])).toContain('and never work one out from a name. Take each telephone number')
  // what to do about a landline stands in its own sentence
  expect(howToGoOn([phone('landline', 'GB')])).toBe('')
})
