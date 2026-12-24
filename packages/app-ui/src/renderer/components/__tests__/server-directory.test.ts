import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { directoryProblemKey, directoryToSelect } from '../server-directory'

describe('directoryProblemKey', () => {
  test("the system's errors have words; any other message is shown as it is", () => {
    const words = (message: string) => (en as Record<string, string>)[directoryProblemKey(message) ?? '']
    expect(words("ENOTDIR: not a directory, scandir '/data/workspace/shop/README.md'")).toBe('This path is a file. Enter the path of a folder.')
    expect(words("ENOENT: no such file or directory, scandir '/data/workspace/nope'")).toBe('There is no folder at this path.')
    expect(words("EACCES: permission denied, scandir '/root'")).toBe('This folder cannot be opened: the server has no permission to read it.')
    expect(directoryProblemKey('This path is outside the workspace')).toBeNull()
  })
})

describe('directoryToSelect', () => {
  test('a typed path that was not opened yet is opened, not swapped for the listed folder', () => {
    expect(directoryToSelect({ highlighted: null, typed: ' /data/workspace/shop ', listed: '/data/workspace' })).toEqual({ path: '/data/workspace/shop', open: true })
    expect(directoryToSelect({ highlighted: null, typed: '/data/workspace', listed: '/data/workspace' })).toEqual({ path: '/data/workspace', open: false })
  })
  test('the highlighted folder wins, an emptied field means the listed folder, nothing means nothing', () => {
    expect(directoryToSelect({ highlighted: '/data/workspace/shop', typed: '/data/workspace', listed: '/data/workspace' })).toEqual({ path: '/data/workspace/shop', open: false })
    expect(directoryToSelect({ highlighted: null, typed: '', listed: '/data/workspace' })).toEqual({ path: '/data/workspace', open: false })
    expect(directoryToSelect({ highlighted: null, typed: ' ', listed: null })).toBeNull()
  })
})
