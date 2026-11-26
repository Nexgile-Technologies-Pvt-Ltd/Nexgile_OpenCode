/**
 * Runs the one-time copies that follow the namespace rename, before anything
 * else in the main process touches the directories involved:
 *
 * 1. The app config dir: ~/.nexgile (the default until 2026-11), else
 *    ~/.craft-agent -> ~/.nexgile-opencode
 *    (see @nexgile/shared/config/legacy-config-migration).
 * 2. Electron's userData dir: <appData>/@craft-agent/electron ->
 *    <appData>/@nexgile/electron (see ./legacy-user-data-migration).
 *
 * This module is the FIRST import of the main process entry (index.ts), so it
 * evaluates before any other module reads or creates CONFIG_DIR (the logger,
 * config storage, credentials, ...) and before Chromium opens its profile
 * (which happens at app ready). Keep its imports limited to Electron, Node
 * built-ins and the two migration modules.
 *
 * Results are logged from index.ts once the logger is ready.
 */
import { app } from 'electron'
import { migrateLegacyConfigDir, type LegacyConfigMigrationResult } from '@nexgile/shared/config/legacy-config-migration'
import { migrateLegacyUserData, type LegacyUserDataMigrationResult } from './legacy-user-data-migration'

export const legacyConfigMigrationResult: LegacyConfigMigrationResult = migrateLegacyConfigDir()

function runUserDataMigration(): LegacyUserDataMigrationResult {
  let appData = ''
  let userData = ''
  try {
    appData = app.getPath('appData')
    userData = app.getPath('userData')
    return migrateLegacyUserData({ appData, userData })
  } catch (error) {
    return {
      status: 'failed',
      from: appData,
      to: userData,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export const legacyUserDataMigrationResult: LegacyUserDataMigrationResult = runUserDataMigration()
