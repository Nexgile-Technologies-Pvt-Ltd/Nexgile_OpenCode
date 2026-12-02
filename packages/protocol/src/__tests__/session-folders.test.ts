import { describe, expect, it } from 'bun:test'
import {
  MAX_SESSION_ADDITIONAL_DIRECTORIES,
  isPathWithinFolder,
  normalizeAdditionalDirectories,
  sessionFolderOf,
  sessionFolders,
} from '../session-folders'

// Multi-root sessions (E2-10)
describe('session folders', () => {
  it('tells a folder from a sibling that starts the same', () => {
    expect(isPathWithinFolder('/repo', '/repo')).toBe(true)
    expect(isPathWithinFolder('/repo/', '/repo/src/a.ts')).toBe(true)
    expect(isPathWithinFolder('/repo', '/repo-two/a.ts')).toBe(false)
    expect(isPathWithinFolder('C:\\Work\\App', 'c:\\work\\app\\src')).toBe(true)
    expect(isPathWithinFolder('/', '/etc')).toBe(true)
  })

  it('keeps absolute extra folders that add something, once each, in order', () => {
    expect(normalizeAdditionalDirectories('/work/app', [
      '/work/api/', '/work/app', '/work/app/packages/ui', '/work/api', '/work/api/src', 'relative/dir', '', 42, '/work/web',
    ])).toEqual(['/work/api', '/work/web'])
    expect(normalizeAdditionalDirectories(undefined, undefined)).toEqual([])
    const many = Array.from({ length: MAX_SESSION_ADDITIONAL_DIRECTORIES + 5 }, (_, i) => `/f/${i}`)
    expect(normalizeAdditionalDirectories('/w', many)).toHaveLength(MAX_SESSION_ADDITIONAL_DIRECTORIES)
  })

  it('lists every folder, primary first, and finds the one holding a path', () => {
    expect(sessionFolders('/work/app', ['/work/api'])).toEqual(['/work/app', '/work/api'])
    expect(sessionFolders(undefined, ['/work/api'])).toEqual(['/work/api'])
    expect(sessionFolders('/work/app', undefined)).toEqual(['/work/app'])
    const folders = ['/work/app', '/work/api']
    expect(sessionFolderOf(folders, '/work/api/src/x.ts')).toBe('/work/api')
    expect(sessionFolderOf(folders, '/work/app')).toBe('/work/app')
    expect(sessionFolderOf(folders, '/elsewhere/x.ts')).toBeNull()
    // The innermost folder wins
    expect(sessionFolderOf(['/a', '/a/b'], '/a/b/c.ts')).toBe('/a/b')
  })
})
