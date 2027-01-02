/** Who belongs together: everybody at one company, and each address at a provider of free mail by itself. */
import { isPublicEmailDomain } from './public.ts'

/** What stands before the country where a country has such: `acme.co.uk`, `acme.com.br`. */
const SECOND = new Set(['ac', 'co', 'com', 'edu', 'firm', 'gob', 'gov', 'gouv', 'gv', 'ltd', 'me', 'ne', 'net', 'or', 'org', 'plc'])

const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1).toLowerCase()

/** The domain under which a company has its names, roughly: `mail.eu.acme.co.uk` is `acme.co.uk`. */
export function companyOf(domain: string): string {
  const labels = domain.toLowerCase().split('.')
  const isLonger = labels.length > 2 && labels.at(-1)!.length === 2 && SECOND.has(labels.at(-2)!)
  return labels.slice(isLonger ? -3 : -2).join('.')
}

/** The company of an address, or the address itself when its domain gives addresses to everybody. */
export function partyOf(address: string): string {
  const domain = domainOf(address)
  return isPublicEmailDomain(domain) ? address.toLowerCase() : companyOf(domain)
}

/** Whether an address belongs to one of these parties. */
export const isOneOf = (address: string, parties: ReadonlySet<string>): boolean => parties.has(partyOf(address))
