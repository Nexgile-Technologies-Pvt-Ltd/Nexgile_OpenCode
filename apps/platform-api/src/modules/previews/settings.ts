/**
 * The settings of the preview addresses (SHW-1, docs/cloud/previews.md): `PLATFORM_PREVIEWS_*`.
 *
 * Without PLATFORM_PREVIEWS_ADDRESS there are none, whatever the switch `cloud.previews` says. With it, an organisation
 * needs that switch too.
 *
 * What runs behind these addresses is code of the people who use the platform, and it is shown in the browsers of people
 * who are signed in to us. So the addresses are on a domain of their own, which shares nothing with ours: a browser gives a
 * page only the cookies of its own site.
 */
import { isIP } from 'node:net'
import { PREVIEW_MAX_DAYS, PREVIEW_NAME } from '@nexgile/platform-client'
import type { NexgileEnv } from '../../config.ts'

export interface PreviewsConfig {
  /** The address below which each preview has its own: `https://previews.example.net` gives `https://<name>.previews.example.net`. */
  address: { protocol: 'http:' | 'https:'; host: string }
  /** The longest age of a preview, and the usual one, in days. */
  days: number
}

const PREFIX = 'PLATFORM_PREVIEWS_'
type Setting = 'ADDRESS' | 'DAYS'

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

export function parsePreviews({ env, nexgileEnv, publicOrigin }: { env: Record<string, string | undefined>; nexgileEnv: NexgileEnv; publicOrigin: string }, problems: string[]): PreviewsConfig | null {
  const isLocal = nexgileEnv === 'development' || nexgileEnv === 'test'
  const value = (name: Setting): string => env[PREFIX + name]?.trim() ?? ''
  const wrong = (name: Setting, message: string) => problems.push(`${PREFIX}${name}: ${message}`)
  const text = value('DAYS')
  const days = text === '' ? PREVIEW_MAX_DAYS : Number(text)
  if (!Number.isInteger(days) || days < 1 || days > PREVIEW_MAX_DAYS) wrong('DAYS', `must be a whole number from 1 to ${PREVIEW_MAX_DAYS}`)
  const address = value('ADDRESS')
  if (address === '' || address === 'none') return null
  const url = URL.parse(address)
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    wrong('ADDRESS', 'must be an address such as https://previews.example.net, below which each preview has its own')
    return null
  }
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:' && /(?:^|\.)localhost$/.test(url.hostname))) wrong('ADDRESS', 'must begin with https:// (http:// only for localhost)')
  else if (url.hostname.length > 180 || isIP(url.hostname.replace(/^\[|\]$/g, ''))) wrong('ADDRESS', 'must have a name: each preview puts its own in front of it')
  // On a developer's machine both are below localhost, where a browser counts each name as a site of its own
  else if (!/(?:^|\.)localhost$/.test(url.hostname) && URL.canParse(publicOrigin) && siteOf(url.hostname) === siteOf(new URL(publicOrigin).hostname)) {
    wrong('ADDRESS', "must be on another domain than the platform's own (PLATFORM_PUBLIC_URL): below the same domain, an app behind a preview address could write and read cookies of ours")
  }
  return { address: { protocol: url.protocol === 'http:' ? 'http:' : 'https:', host: url.host }, days }
}

/** The address of one preview, without a slash at the end: also its origin. */
export const previewOrigin = ({ address }: Pick<PreviewsConfig, 'address'>, name: string): string => `${address.protocol}//${name}.${address.host}`

/** The host of the frame in which visitors write (`comments.ts`). No preview can have this name. */
export const COMMENT_HOST = 'comment'

/**
 * Whether a host is one of a preview, and of which: its name. Null: it is another host. An empty text: it is below the
 * previews' address, and no preview can have it. `COMMENT_HOST`: the one of the frame for comments.
 */
export function previewNameOf({ address }: Pick<PreviewsConfig, 'address'>, host: string | null): string | null {
  const name = host?.toLowerCase() ?? ''
  if (!name.endsWith(`.${address.host}`)) return null
  const label = name.slice(0, -address.host.length - 1)
  return PREVIEW_NAME.test(label) || label === COMMENT_HOST ? label : ''
}
