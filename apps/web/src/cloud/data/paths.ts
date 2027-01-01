/** The addresses of the databases of an organisation: `/o/<slug>/settings/databases`, one of them, and the form for a new one. */
import type { DataSystem } from '@nexgile/platform-client'
import { settingsPath } from '../../settings/registry'
import { DATABASE_PART } from './words'

/** The part of the address that opens the form for a new one: with the system that is meant, or empty. */
export const CONNECT_PART = 'connect'

export const dataSettingsPath = (orgSlug: string, connectionId: string | null = null): string => `${settingsPath(orgSlug, 'databases')}${connectionId === null ? '' : `?${DATABASE_PART}=${encodeURIComponent(connectionId)}`}`
export const connectDataPath = (orgSlug: string, system: DataSystem | null = null): string => `${settingsPath(orgSlug, 'databases')}?${CONNECT_PART}=${system ?? ''}`
