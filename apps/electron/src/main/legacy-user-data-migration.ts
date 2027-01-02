/**
 * One-time copy of Electron's userData directory after the package rename.
 *
 * Electron names the userData directory after the app's package.json name
 * (there is no productName in apps/electron/package.json), so renaming the
 * package from `@craft-agent/electron` to `@nexgile/electron` moves it from
 * `<appData>/@craft-agent/electron` to `<appData>/@nexgile/electron`. That
 * directory holds the built-in browser's cookies and site logins
 * (`Partitions/browser-pane`), renderer localStorage and logs, so it is copied
 * once on the first launch after the upgrade.
 *
 * Like the config-dir migration this copies and never moves: the old
 * directory may also belong to an installed Craft Agents app. Chromium caches
 * (rebuilt on demand) and single-instance lock files are not copied. Files that
 * already exist in the new directory are never overwritten. What cannot be read
 * (the old app runs and holds its cookies) stays there, and the rest comes along.
 *
 * Pure (no Electron import) so it can be unit tested; the caller passes
 * `app.getPath('appData')` and `app.getPath('userData')`.
 */
import { cpSync, existsSync, statSync, writeFileSync } from 'fs'
import { basename, join, relative } from 'path'
import { isCopyable } from '@nexgile/shared/config/legacy-config-migration'

/** userData directory name used before the package rename. */
export const LEGACY_USER_DATA_SUBPATH = join('@craft-agent', 'electron')

/** Written into the new userData directory once the copy has completed. */
export const USER_DATA_MIGRATION_MARKER_FILE = '.migrated-from-craft-agent.json'

/** Regenerable Chromium caches and per-process lock files: not worth copying (or unsafe to copy). */
const SKIPPED_NAMES = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'ShaderCache',
  'Crashpad',
  'SingletonLock',
  'SingletonSocket',
  'SingletonCookie',
])

export interface LegacyUserDataMigrationResult {
  status: 'migrated' | 'skipped' | 'failed'
  reason?: 'no-legacy-dir' | 'same-directory' | 'already-migrated'
  from: string
  to: string
  /** What could not be read, by its place in the old directory */
  leftBehind?: string[]
  error?: string
}

export function migrateLegacyUserData(options: {
  appData: string
  userData: string
  now?: () => Date
}): LegacyUserDataMigrationResult {
  const { appData, userData } = options
  const now = options.now ?? (() => new Date())
  const legacy = join(appData, LEGACY_USER_DATA_SUBPATH)
  const base = { from: legacy, to: userData }

  if (legacy === userData) return { ...base, status: 'skipped', reason: 'same-directory' }

  let legacyIsDir = false
  try {
    legacyIsDir = statSync(legacy).isDirectory()
  } catch {
    legacyIsDir = false
  }
  if (!legacyIsDir) return { ...base, status: 'skipped', reason: 'no-legacy-dir' }
  if (existsSync(join(userData, USER_DATA_MIGRATION_MARKER_FILE))) {
    return { ...base, status: 'skipped', reason: 'already-migrated' }
  }

  const unreadable: string[] = []
  try {
    // Electron has usually created an empty userData dir by now; merge into it.
    cpSync(legacy, userData, {
      recursive: true,
      force: false,
      errorOnExist: false,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      filter: (source) => !SKIPPED_NAMES.has(basename(source)) && isCopyable(source, unreadable),
    })
    writeFileSync(
      join(userData, USER_DATA_MIGRATION_MARKER_FILE),
      JSON.stringify({ from: legacy, to: userData, migratedAt: now().toISOString() }, null, 2) + '\n',
      'utf-8',
    )
    return { ...base, status: 'migrated', leftBehind: unreadable.map((path) => relative(legacy, path)) }
  } catch (error) {
    return { ...base, status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}
