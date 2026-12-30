import { MINUTE, SECOND } from '../../../packages/common/src/clock.ts'
import { numberSetting } from '../../../packages/common/src/settings.ts'

/** How long a customer can change their mind before the order goes on. */
export const GRACE_MS = numberSetting('GRACE_MINUTES', 1) * MINUTE

/** How often the worker looks for orders whose time is over. */
export const EVERY_MS = 30 * SECOND
