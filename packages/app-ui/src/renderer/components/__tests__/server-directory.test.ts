import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { directoryProblemKey, directoryToSelect, openStartFolder } from '../server-directory'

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

  test("a folder that only leads to the workspace's own is walked through, not taken", () => {
    const onTheWay = (path: string) => path !== '/data/workspace/team/shop'
    expect(directoryToSelect({ highlighted: null, typed: '/data/workspace', listed: '/data/workspace', onTheWay })).toBeNull()
    expect(directoryToSelect({ highlighted: '/data/workspace/team', typed: '/data/workspace', listed: '/data/workspace', onTheWay }))
      .toEqual({ path: '/data/workspace/team', open: true, take: false })
    expect(directoryToSelect({ highlighted: '/data/workspace/team/shop', typed: '/data/workspace/team', listed: '/data/workspace/team', onTheWay }))
      .toEqual({ path: '/data/workspace/team/shop', open: false })
    expect(directoryToSelect({ highlighted: null, typed: '/data/workspace/team/shop', listed: '/data/workspace', onTheWay }))
      .toEqual({ path: '/data/workspace/team/shop', open: true })
  })
})

describe('openStartFolder', () => {
  const folders = (there: string[]) => {
    const asked: string[] = []
    return { asked, open: async (path: string) => { asked.push(path); if (!there.includes(path)) throw new Error(`no ${path}`) } }
  }
  const home = async () => '/data/workspace'

  test('starts in the folder of the field, and in the workspace when that one cannot be opened', async () => {
    const right = folders(['/data/workspace', '/data/workspace/shop'])
    await openStartFolder('/data/workspace/shop', right.open, home)
    expect(right.asked).toEqual(['/data/workspace/shop'])
    const wrong = folders(['/data/workspace'])
    await openStartFolder('/data/workspace/没有这个', wrong.open, home)
    expect(wrong.asked).toEqual(['/data/workspace/没有这个', '/data/workspace'])
    const empty = folders(['/data/workspace'])
    await openStartFolder(' ', empty.open, home)
    expect(empty.asked).toEqual(['/data/workspace'])
  })

  test('a server that does not name its home is asked for ~ and its root; the last error is told', async () => {
    const old = folders(['/'])
    await openStartFolder(undefined, old.open, async () => { throw new Error('no such channel') })
    expect(old.asked).toEqual(['~', '/'])
    await expect(openStartFolder(undefined, folders([]).open, home)).rejects.toThrow('no /')
  })
})
