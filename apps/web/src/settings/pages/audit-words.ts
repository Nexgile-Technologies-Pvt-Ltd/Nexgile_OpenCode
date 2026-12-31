import type { AUDIT_OUTCOMES } from '@nexgile/platform-client'

export const OUTCOME_KEYS: Readonly<Record<(typeof AUDIT_OUTCOMES)[number], string>> = {
  success: 'web.settings.audit.outcome.success',
  denied: 'web.settings.audit.outcome.denied',
  failure: 'web.settings.audit.outcome.failure',
}
/** With the overview above the list (SEE-6) both say "Refused": one thing has one name on the page. */
export const outcomeKey = (outcome: (typeof AUDIT_OUTCOMES)[number], hasOverview: boolean): string => (hasOverview && outcome === 'denied' ? 'web.settings.audit.overview.denied' : OUTCOME_KEYS[outcome])
