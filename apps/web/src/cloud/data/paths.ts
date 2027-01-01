/** The address of the databases in the settings, or of one of them: whoever leads there does not load the page for it. */
import { settingsPath } from '../../settings/registry'
import { DATABASE_PART } from './words'

export const dataSettingsPath = (orgSlug: string, connectionId: string | null = null): string => `${settingsPath(orgSlug, 'databases')}${connectionId === null ? '' : `?${DATABASE_PART}=${encodeURIComponent(connectionId)}`}`
