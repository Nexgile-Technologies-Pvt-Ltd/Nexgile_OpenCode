/**
 * RUN-06: where a member's browser profile and a chat's downloads are kept (step 4): a member's folder
 * name never leaves the profiles folder, a profile is written owner-only and whole, a broken one starts
 * empty, and a download's name is one safe file name that never replaces a file.
 */

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SILENT_LOG } from '../log'
import { loadStorageState, mainProfileFile, memberFolderName, safeDownloadName, uniqueFilename, writeStorageState } from '../profiles'

describe('profiles and downloads (RUN-06)', () => {
  test('a member\'s folder name never leaves the profiles folder or lands in another member\'s', () => {
    expect(memberFolderName('user_123')).toBe('user_123')
    for (const sub of ['..', '.', '../other', 'a/b', 'google-oauth2|123', 'workspace', 'sub-abc', '', 'x'.repeat(200)]) {
      const name = memberFolderName(sub)
      expect(name).toMatch(/^sub-[0-9a-f]{32}$/)
    }
    expect(memberFolderName('a/b')).not.toBe(memberFolderName('a|b'))
    expect(mainProfileFile('/cfg', null)).toBe(join('/cfg', 'browser', 'profiles', 'workspace', 'main', 'storage.json'))
    expect(mainProfileFile('/cfg', 'alice')).toBe(join('/cfg', 'browser', 'profiles', 'alice', 'main', 'storage.json'))
  })

  test('a profile is written owner-only and whole, read back, and a broken one starts empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'profiles-'))
    try {
      const file = join(dir, 'p', 'main', 'storage.json')
      const state = { cookies: [{ name: 'a', value: 'b', domain: 'x.test', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' as const }], origins: [] }
      writeStorageState(file, state)
      // Windows has no POSIX file modes
      if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
      if (process.platform !== 'win32') expect(statSync(join(dir, 'p', 'main')).mode & 0o777).toBe(0o700)
      expect(readdirSync(join(dir, 'p', 'main'))).toEqual(['storage.json'])
      expect(loadStorageState(file, SILENT_LOG)).toEqual(state)
      writeFileSync(file, '{not json')
      const warnings: string[] = []
      expect(loadStorageState(file, { ...SILENT_LOG, warn: message => warnings.push(message) })).toBeUndefined()
      expect(warnings[0]).toContain('profile not loaded')
      expect(loadStorageState(join(dir, 'missing.json'), SILENT_LOG)).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a download\'s name is one safe file name, never replacing a file', () => {
    expect(safeDownloadName('../../etc/passwd')).toBe('passwd')
    expect(safeDownloadName('C:\\Users\\x\\report.pdf')).toBe('report.pdf')
    expect(safeDownloadName('.bashrc')).toBe('bashrc')
    expect(safeDownloadName('a\u0000b<c>.txt')).toBe('a_b_c_.txt')
    expect(safeDownloadName('...')).toBe('download')
    expect(safeDownloadName('')).toBe('download')
    const dir = mkdtempSync(join(tmpdir(), 'downloads-'))
    try {
      expect(uniqueFilename(dir, 'report.csv')).toBe('report.csv')
      writeFileSync(join(dir, 'report.csv'), '')
      expect(uniqueFilename(dir, 'report.csv')).toBe('report_1.csv')
      writeFileSync(join(dir, 'report_1.csv'), '')
      expect(uniqueFilename(dir, 'report.csv')).toBe('report_2.csv')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
