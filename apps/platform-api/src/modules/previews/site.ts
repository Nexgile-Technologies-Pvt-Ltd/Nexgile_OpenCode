/** A file of its own, without the settings of the platform: the pack for an installation (`infra/single-customer`) reads it too. */
import { isIP } from 'node:net'

/** Second-level names under which countries give out domains, as far as one can tell without the whole public list: `co.uk`, `com.au`. */
const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gov', 'net', 'org', 'or', 'ne', 'go'])

/** The site of a host as a browser counts it for cookies, near enough to refuse a wrong setting. */
export function siteOf(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.$/, '').split('.')
  if (isIP(hostname) || parts.length < 2) return hostname.toLowerCase()
  const last = parts.at(-1)!
  const isSecondLevel = parts.length > 2 && last.length === 2 && SECOND_LEVEL.has(parts.at(-2)!)
  return parts.slice(isSecondLevel ? -3 : -2).join('.')
}
