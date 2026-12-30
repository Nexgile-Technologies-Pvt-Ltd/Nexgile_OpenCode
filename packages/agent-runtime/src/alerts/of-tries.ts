/**
 * Runs that failed and are tried again (STP-5): the operators hear of one after its last try, once, with every try in the same message. The area needs no
 * alert for that. One of its own that asks about tries stands in its place. docs/agents/tries.md is the page.
 */
import { type AlertRules, alertSchema } from './rule.ts'

/** What its name begins with. No alert of the settings can have such a name. */
export const OF_TRIES = 'tries:'

const RULE = alertSchema.parse({ when: { kind: 'tries_over' }, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: null })

/** `own`: what the settings of the area have. One that is switched off counts too: an administrator wants nobody to be told. */
export const alertOfTries = (own: AlertRules): AlertRules => (Object.values(own).some(({ when }) => when.kind === 'tries_over') ? {} : { [`${OF_TRIES}operators`]: RULE })
