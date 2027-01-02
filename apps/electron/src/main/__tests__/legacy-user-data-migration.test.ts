import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { migrateLegacyUserData, USER_DATA_MIGRATION_MARKER_FILE } from '../legacy-user-data-migration'

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

describe('migrateLegacyUserData', () => {
  let appData: string
  let legacy: string
  let userData: string

  beforeEach(() => {
    appData = mkdtempSync(join(tmpdir(), 'nexgile-userdata-'))
    legacy = join(appData, '@craft-agent', 'electron')
    userData = join(appData, '@nexgile', 'electron')
    // Electron creates the (empty) userData dir before the main script runs.
    mkdirSync(userData, { recursive: true })
  })

  afterEach(() => {
    rmSync(appData, { recursive: true, force: true })
  })

  it('copies browser partitions, local storage and logs but not caches or locks', () => {
    write(join(legacy, 'Partitions', 'browser-pane', 'Cookies'), 'cookie-db')
    write(join(legacy, 'Partitions', 'browser-pane', 'Cache', 'Cache_Data', 'f_000001'), 'cached')
    write(join(legacy, 'Local Storage', 'leveldb', '000003.log'), 'ls')
    write(join(legacy, 'logs', 'main.log'), 'old log')
    write(join(legacy, 'Code Cache', 'js', 'index'), 'code cache')
    write(join(legacy, 'SingletonLock'), 'host-123')
    write(join(legacy, 'Crashpad', 'settings.dat'), 'crashpad')

    const result = migrateLegacyUserData({ appData, userData })

    expect(result).toMatchObject({ status: 'migrated', from: legacy, to: userData })
    expect(readFileSync(join(userData, 'Partitions', 'browser-pane', 'Cookies'), 'utf-8')).toBe('cookie-db')
    expect(readFileSync(join(userData, 'Local Storage', 'leveldb', '000003.log'), 'utf-8')).toBe('ls')
    expect(readFileSync(join(userData, 'logs', 'main.log'), 'utf-8')).toBe('old log')
    expect(existsSync(join(userData, 'Partitions', 'browser-pane', 'Cache'))).toBe(false)
    expect(existsSync(join(userData, 'Code Cache'))).toBe(false)
    expect(existsSync(join(userData, 'SingletonLock'))).toBe(false)
    expect(existsSync(join(userData, 'Crashpad'))).toBe(false)
    expect(existsSync(join(userData, USER_DATA_MIGRATION_MARKER_FILE))).toBe(true)
    // Legacy dir untouched.
    expect(readFileSync(join(legacy, 'Partitions', 'browser-pane', 'Cache', 'Cache_Data', 'f_000001'), 'utf-8')).toBe('cached')
    expect(readFileSync(join(legacy, 'SingletonLock'), 'utf-8')).toBe('host-123')
  })

  it('never overwrites files already in the new directory and runs once', () => {
    write(join(legacy, 'Preferences'), '{"old":true}')
    write(join(legacy, 'Local State'), '{"legacy":true}')
    write(join(userData, 'Preferences'), '{"new":true}')

    expect(migrateLegacyUserData({ appData, userData }).status).toBe('migrated')
    expect(readFileSync(join(userData, 'Preferences'), 'utf-8')).toBe('{"new":true}')
    expect(readFileSync(join(userData, 'Local State'), 'utf-8')).toBe('{"legacy":true}')

    write(join(legacy, 'Local State'), '{"changed":true}')
    expect(migrateLegacyUserData({ appData, userData })).toMatchObject({ status: 'skipped', reason: 'already-migrated' })
    expect(readFileSync(join(userData, 'Local State'), 'utf-8')).toBe('{"legacy":true}')
  })

  // Root opens every file
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('copies the rest when a file cannot be read', () => {
    write(join(legacy, 'Local Storage', 'a.log'), 'kept')
    write(join(legacy, 'Cookies'), 'held by the old app')
    chmodSync(join(legacy, 'Cookies'), 0o000)
    expect(migrateLegacyUserData({ appData, userData })).toMatchObject({ status: 'migrated', leftBehind: ['Cookies'] })
    expect(readFileSync(join(userData, 'Local Storage', 'a.log'), 'utf-8')).toBe('kept')
  })

  it('skips when there is no legacy directory', () => {
    expect(migrateLegacyUserData({ appData, userData })).toMatchObject({ status: 'skipped', reason: 'no-legacy-dir' })
    expect(existsSync(join(userData, USER_DATA_MIGRATION_MARKER_FILE))).toBe(false)
  })

  it('skips when userData is still the legacy directory', () => {
    mkdirSync(legacy, { recursive: true })
    expect(migrateLegacyUserData({ appData, userData: legacy })).toMatchObject({ status: 'skipped', reason: 'same-directory' })
  })
})
