/** The organisation's rules for guests as a form (SGN-2.2), without React. */
import { GUEST_LIMITS, MAIL_DOMAIN_PATTERN, type GuestSettings } from '@nexgile/platform-client'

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

type Rules = Pick<GuestSettings, 'enabled' | 'allowedDomains' | 'allowWithSso' | 'reviewMonths' | 'agent' | 'agentAnswers'>

/** The choices of **Ask the projects to confirm their guests**, in months; 0: never. */
export const REVIEW_CHOICES = [1, 2, 3, 6, 12, 0] as const

/** The answers of a month as typed; null when it is no number the server takes. */
export function answersOf(typed: string): number | null {
  const n = /^\d{1,6}$/.test(typed.trim()) ? Number(typed) : NaN
  return n >= 1 && n <= GUEST_LIMITS.agentAnswersMax ? n : null
}

/** Whether the form differs from what is saved; the order of the domains says nothing. */
export function settingsChanged(saved: Rules, next: Rules): boolean {
  const same = saved.allowedDomains.length === next.allowedDomains.length && saved.allowedDomains.every(domain => next.allowedDomains.includes(domain))
  return saved.enabled !== next.enabled || saved.allowWithSso !== next.allowWithSso || saved.reviewMonths !== next.reviewMonths || saved.agent !== next.agent || saved.agentAnswers !== next.agentAnswers || !same
}
