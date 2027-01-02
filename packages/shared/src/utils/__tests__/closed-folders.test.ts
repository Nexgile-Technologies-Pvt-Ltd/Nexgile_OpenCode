/** Folders that take no files of a person's computer, and where a file goes that was meant for one (SHW-8). */
import { expect, test } from 'bun:test'
import { isInClosedFolder, openFolderAround } from '../closed-folders'

test('Git\'s own folder and the settings of the agents are closed, and what is in them', () => {
  for (const path of ['/shop/.git', '/shop/.git/hooks', '/shop/web/.nexgile/steering', '/shop/.NEXGILE', 'C:\\shop\\.git\\hooks']) expect([path, isInClosedFolder(path)]).toEqual([path, true])
  for (const path of ['/shop', '/shop/git', '/shop/.github', '/shop/nexgile', '/shop/.nexgile.bak', '/']) expect([path, isInClosedFolder(path)]).toEqual([path, false])
})

test('the folder around a closed one is the nearest that takes files', () => {
  const around = (...paths: string[]) => paths.map((path) => openFolderAround('/work/shop', path))
  expect(around('/work/shop/.nexgile', '/work/shop/.git/hooks/old')).toEqual(['/work/shop', '/work/shop'])
  expect(around('/work/shop/web/.nexgile/steering', '/work/shop/web/a/.git')).toEqual(['/work/shop/web', '/work/shop/web/a'])
  expect(around('/work/shop', '/work/shop/web', '/work/shop/.github/workflows', '/elsewhere/.git')).toEqual(['/work/shop', '/work/shop/web', '/work/shop/.github/workflows', '/elsewhere/.git'])
  expect([openFolderAround('C:\\shop', 'C:\\shop\\web\\.nexgile'), openFolderAround('C:\\', 'C:\\.git'), openFolderAround('/', '/.git/x'), openFolderAround('/', '/a/.git')]).toEqual(['C:\\shop\\web', 'C:\\', '/', '/a'])
})

test('a folder of the chat that is itself below a closed one is taken as it is', () => {
  expect(openFolderAround('/home/mia/.nexgile/threads/1', '/home/mia/.nexgile/threads/1/web')).toBe('/home/mia/.nexgile/threads/1/web')
  expect(openFolderAround('/home/mia/.nexgile/threads/1', '/home/mia/.nexgile/threads/1/web/.git')).toBe('/home/mia/.nexgile/threads/1/web')
})
