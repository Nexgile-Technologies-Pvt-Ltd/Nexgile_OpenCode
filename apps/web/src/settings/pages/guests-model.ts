/** The organisation's rules for guests as a form (SGN-2.2), without React. */
import { MAIL_DOMAIN_PATTERN, type GuestSettings } from '@nexgile/platform-client'

/**
 * The mail domains typed in a box, one to a line or with commas or spaces between: lower case, without a leading `@`,
 * each once, in the order typed. `wrong`: the first that is no domain.
 */
export function parseDomains(text: string): { domains: string[]; wrong: string | null } {
  const domains: string[] = []
  let wrong: string | null = null
  for (const part of text.split(/[\s,;]+/)) {
    const domain = part.trim().toLowerCase().replace(/^@/, '')
    if (domain === '' || domains.includes(domain)) continue
    if (MAIL_DOMAIN_PATTERN.test(domain)) domains.push(domain)
    else wrong ??= part
  }
  return { domains, wrong }
}

type Rules = Pick<GuestSettings, 'enabled' | 'allowedDomains' | 'allowWithSso'>

/** Whether the form differs from what is saved; the order of the domains says nothing. */
export function settingsChanged(saved: Rules, next: Rules): boolean {
  const same = saved.allowedDomains.length === next.allowedDomains.length && saved.allowedDomains.every(domain => next.allowedDomains.includes(domain))
  return saved.enabled !== next.enabled || saved.allowWithSso !== next.allowWithSso || !same
}
