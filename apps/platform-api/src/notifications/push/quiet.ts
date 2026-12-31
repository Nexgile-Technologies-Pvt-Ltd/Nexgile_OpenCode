/** What counts before a person said anything about quiet hours and words (EVR-1). The hours are counted in `quiet-hours.ts` of the platform client. */
import type { PushSettings } from '@nexgile/platform-client'

export { quietUntil, type QuietHours } from '@nexgile/platform-client'

/** Never quiet, and only that something waits. The hours are those that the page offers. */
export const PUSH_DEFAULTS: PushSettings = { quiet: false, quietFrom: 19 * 60, quietTo: 7 * 60 + 30, quietWeekend: false, timeZone: 'UTC', shows: 'waits' }
