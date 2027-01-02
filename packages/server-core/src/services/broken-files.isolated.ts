/**
 * What a window hears of files that could not be read (#2305). In a process of its own: the folder of the app is chosen when its paths are loaded.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = mkdtempSync(join(tmpdir(), 'broken-files-'))
const home = join(base, 'config')
mkdirSync(home, { recursive: true })
process.env.NEXGILE_CONFIG_DIR = home
afterAll(() => rmSync(base, { recursive: true, force: true }))

const { addWorkspace, ensureConfigDir, saveConfig } = await import('@nexgile/shared/config')
const { createWorkspaceAtPath } = await import('@nexgile/shared/workspaces')
const { forgetBrokenFiles, noteBrokenFile, noteLeftBehind } = await import('@nexgile/shared/utils/broken-files')
const { saveFileSync } = await import('@nexgile/shared/utils/files')
const { brokenFilesFor } = await import('./broken-files')

ensureConfigDir()
saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null })
const [inside, outside] = [join(home, 'workspaces', 'inside'), join(base, 'elsewhere', 'outside')].map(rootPath => {
  createWorkspaceAtPath(rootPath, 'w')
  return { rootPath, id: addWorkspace({ name: 'w', rootPath }).id }
}) as [{ rootPath: string; id: string }, { rootPath: string; id: string }]

const broken = (...path: string[]): string => {
  const file = join(...path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, '{"a":')
  noteBrokenFile(file)
  return file
}

test('a window hears of the files of the app and of its own workspace, by their names there', () => {
  expect(brokenFilesFor(inside.id)).toEqual([])
  const files = [broken(home, 'preferences.json'), broken(inside.rootPath, 'labels', 'config.json'), broken(outside.rootPath, 'views.json'), broken(home, 'workspaces', 'forgotten', 'views.json'), broken(base, 'x.json')]
  const preferences = { name: 'preferences.json', path: files[0]!, isReplaced: false }
  expect(brokenFilesFor(inside.id)).toEqual([preferences, { name: 'labels/config.json', path: files[1]!, isReplaced: false }])
  expect(brokenFilesFor(outside.id)).toEqual([preferences, { name: 'views.json', path: files[2]!, isReplaced: false }])
  // Nobody hears what other workspaces hold, or what lies somewhere else
  for (const nobody of [undefined, null, 'unknown']) expect(brokenFilesFor(nobody)).toEqual([preferences])

  saveFileSync(files[0]!, '{}')
  expect(brokenFilesFor(undefined)).toEqual([{ name: 'preferences.json', path: expect.stringContaining('preferences.json.broken-'), isReplaced: true }])
  // Repaired by hand
  writeFileSync(files[1]!, '{"version":1,"labels":[]}')
  expect(brokenFilesFor(inside.id).map(({ name }) => name)).toEqual(['preferences.json'])
  forgetBrokenFiles()
  expect(brokenFilesFor(inside.id)).toEqual([])
})

test('a window hears of what stayed in the folder of an earlier version, with its whole path', () => {
  const [left, gone] = [broken(base, '.earlier', 'notes.md'), join(base, '.earlier', 'gone.md')]
  forgetBrokenFiles()
  noteLeftBehind([left, gone])
  expect(brokenFilesFor(inside.id)).toEqual([{ name: left, path: left, isReplaced: false, isOfEarlier: true }])
  broken(home, 'preferences.json')
  expect(brokenFilesFor(inside.id).map(({ name }) => name)).toEqual(['preferences.json', left])
  noteLeftBehind([])
})
