/** Which sites one call may reach: those that the area allows and the package too, without those that the area never opens. */
import { EVERY_SITE, isOfSites, sitesOfBoth } from '@nexgile/agent-spec/schema'
import type { WebSettings } from './settings.ts'

export interface AllowedSites {
  /** Null: every site of the internet but `never`. */
  sites: readonly string[] | null
  never: readonly string[]
  has(host: string): boolean
}

/** `ofPackage`: null when the package names none, so everything counts that the area allows. */
export function allowedSites({ sites, never = [] }: Pick<WebSettings, 'sites' | 'never'>, ofPackage: readonly string[] | null): AllowedSites {
  const both = ofPackage === null ? sites : sitesOfBoth(sites, ofPackage)
  return { sites: both.includes(EVERY_SITE) ? null : both, never, has: (host) => isOfSites(host, both) && !isOfSites(host, never) }
}

/** For a service that knows no `*.` and takes what lies below a name along with it. What it finds is held against the list once more. */
export function plainNames(sites: readonly string[]): string[] {
  const names = [...new Set(sites.map((site) => site.replace(/^\*\./, '')))]
  return names.filter((name) => !names.some((other) => other !== name && name.endsWith(`.${other}`)))
}

/** The host of an address with "https:", or null. */
export function hostOf(address: string): string | null {
  const at = URL.parse(address)
  return at?.protocol === 'https:' && at.username === '' && at.password === '' ? at.hostname.replace(/\.$/, '') : null
}
