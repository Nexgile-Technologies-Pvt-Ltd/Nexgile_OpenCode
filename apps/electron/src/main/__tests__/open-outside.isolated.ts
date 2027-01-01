/** What leaves the app for the rest of the computer (open-outside.ts), and what a frame may ask the system for (frame-permissions.ts). */
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MessageBoxOptions } from 'electron'
import { setupI18n } from '@nexgile/shared/i18n'
import { electronStub } from './support/electron-stub'

const shown: Array<{ window: unknown; options: MessageBoxOptions }> = []
let answer = { response: 1, checkboxChecked: false }
const handed: string[] = []
mock.module('electron', () => ({
  ...electronStub,
  dialog: { ...electronStub.dialog, showMessageBox: async (...of: [unknown, MessageBoxOptions] | [MessageBoxOptions]) => { shown.push(of.length === 2 ? { window: of[0], options: of[1] } : { window: null, options: of[0] }); return answer } },
  shell: { ...electronStub.shell, openExternal: async (url: string) => { handed.push(url) }, openPath: async (path: string) => { handed.push(path); return '' }, showItemInFolder: (path: string) => { handed.push(`shown ${path}`) } },
}))
setupI18n()
const { forgetOpenedFromNowOn, openAddress, openFileOutside } = await import('../open-outside')
const { limitPermissionsOfFrames } = await import('../frame-permissions')

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'outside-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => { shown.length = 0; handed.length = 0; answer = { response: 1, checkboxChecked: false }; forgetOpenedFromNowOn() })

describe('an address', () => {
  test('of the web, and for a mail, opens at once', async () => {
    for (const url of ['https://example.test/a', 'http://localhost:3000', 'mailto:a@example.test']) expect(await openAddress(url)).toBe(true)
    expect([handed, shown]).toEqual([['https://example.test/a', 'http://localhost:3000', 'mailto:a@example.test'], []])
  })

  test('that the system would start by itself is never opened, and nobody is asked about it', async () => {
    for (const url of ['file:///tmp/a', 'search-ms:query=a', 'smb://example.test/a', 'javascript:1', 'C:\\a.exe', '']) await expect(openAddress(url)).rejects.toThrow('URL blocked')
    expect([handed, shown]).toEqual([[], []])
  })

  test('of another program waits for a yes, and the question says what it is', async () => {
    const window = { isDestroyed: () => false } as never
    expect(await openAddress('obsidian://open?vault=mine', { window })).toBe(false)
    expect(handed).toEqual([])
    expect(shown[0]).toMatchObject({ window, options: { message: 'Open this link in another program?', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1 } })
    expect(shown[0]!.options.detail).toContain('takes “obsidian” links:\n\nobsidian://open?vault=mine\n\n')
    answer = { response: 0, checkboxChecked: false }
    expect(await openAddress('obsidian://open?vault=mine')).toBe(true)
    expect(await openAddress('obsidian://open?vault=mine')).toBe(true)
    expect([handed.length, shown.length]).toEqual([2, 3])
  })

  test('is not asked about again when the person said so: for this kind alone, and not after a no', async () => {
    answer = { response: 1, checkboxChecked: true }
    await openAddress('obsidian://a')
    answer = { response: 0, checkboxChecked: true }
    await openAddress('obsidian://b')
    await openAddress('OBSIDIAN://c')
    expect([handed, shown.length]).toEqual([['obsidian://b', 'OBSIDIAN://c'], 2])
    await openAddress('zed://a')
    expect(shown.length).toBe(3)
  })

  test('stands in the question as it is: nothing in it turns the writing around, begins a line or fills the screen', async () => {
    await openAddress(`obsidian://a/\u202Egpj.exe\u200B\u2028b${'x'.repeat(5_000)} {{scheme}} $t(common.cancel)`)
    await openAddress('obsidian://a/{{scheme}} $t(common.cancel)')
    const [long, words] = shown.map(({ options }) => options.detail!)
    expect(long!.length).toBeLessThan(700)
    expect(long).toContain('obsidian://a/\uFFFDgpj.exe\uFFFD\uFFFDbxxx')
    expect(words).toContain('\n\nobsidian://a/{{scheme}} $t(common.cancel)\n\n')
  })
})

describe('a file', () => {
  const made = (name: string): string => { writeFileSync(join(dir, name), 'text'); return join(dir, name) }

  test('that is a document, and a folder, opens at once', async () => {
    const path = made('guide.pdf')
    expect([await openFileOutside(path), await openFileOutside(dir)]).toEqual(['', ''])
    expect([handed, shown]).toEqual([[path, dir], []])
  })

  test('that is a program is shown in its folder, started or left alone, as the person says', async () => {
    const path = made('guide.jar')
    for (const response of [2, 0, 1]) { answer = { response, checkboxChecked: false }; expect(await openFileOutside(path)).toBe('') }
    expect(handed).toEqual([`shown ${path}`, path])
    expect(shown[0]!.options).toMatchObject({ message: '“guide.jar” is a program', buttons: ['Show in folder', 'Start it', 'Cancel'], defaultId: 0, cancelId: 2 })
    expect(shown[0]!.options.detail).toContain(path)
  })

  test.skipIf(process.platform === 'win32')('that is a link is what it leads to, and is opened there', async () => {
    const path = made('tool.jar')
    symlinkSync(path, join(dir, 'harmless.pdf'))
    symlinkSync(made('words.txt'), join(dir, 'named.jar'))
    answer = { response: 1, checkboxChecked: false }
    await openFileOutside(join(dir, 'harmless.pdf'))
    expect([shown[0]!.options.message, handed]).toEqual(['“tool.jar” is a program', [path]])
    await openFileOutside(join(dir, 'named.jar'))
    expect(shown.length).toBe(2)
  })

  test('that is not there: the system says it', async () => {
    await openFileOutside(join(dir, 'gone.pdf'))
    expect([handed, shown]).toEqual([[join(dir, 'gone.pdf')], []])
  })
})

test('a link of a frame goes the way of every link: with its question, and not when it is never opened', async () => {
  let request: (...of: never[]) => void = () => {}
  limitPermissionsOfFrames({ setPermissionRequestHandler: (handler) => { request = handler as never }, setPermissionCheckHandler: () => {} })
  const answers: boolean[] = []
  const click = async (externalURL: string | undefined, isMainFrame = false) => { request(...[{}, 'openExternal', (is: boolean) => answers.push(is), { isMainFrame, externalURL }] as never[]); await Bun.sleep(1) }
  for (const url of ['mailto:a@example.test', 'obsidian://a', 'search-ms:query=a', undefined]) await click(url)
  await click('obsidian://b', true)
  expect(answers).toEqual([false, false, false, false, false])
  expect([handed, shown.length]).toEqual([['mailto:a@example.test'], 2])
  answer = { response: 0, checkboxChecked: false }
  await click('obsidian://c')
  expect(handed).toEqual(['mailto:a@example.test', 'obsidian://c'])
})

test('a frame gets no right of the system, and the pages of the app keep theirs', () => {
  let request: (...of: never[]) => void = () => {}
  let check: (...of: never[]) => boolean = () => false
  limitPermissionsOfFrames({ setPermissionRequestHandler: (handler) => { request = handler as never }, setPermissionCheckHandler: (handler) => { check = handler as never } })
  const answers: boolean[] = []
  for (const isMainFrame of [true, false]) for (const permission of ['notifications', 'media', 'clipboard-read']) {
    request(...[{}, permission, (is: boolean) => answers.push(is), { isMainFrame, requestingUrl: 'about:srcdoc' }] as never[])
    answers.push(check(...[{}, permission, 'file:///', { isMainFrame }] as never[]))
  }
  expect(answers).toEqual([...Array.from({ length: 6 }, () => true), ...Array.from({ length: 6 }, () => false)])
})
