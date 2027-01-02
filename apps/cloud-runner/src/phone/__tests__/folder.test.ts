/** The folder of Android's tools, in which every command writes: what one of them puts there leads the runner nowhere else. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { offerTools, withdrawTools } from '../folder.ts'
import { until, world } from './support.ts'

let folder = ''
const at = (path: string) => join(folder, path)
const LICENCE = 'home/.android/sdk/licenses/android-sdk-license'
const offer = () => offerTools(at('home'), at('layers/platform-tools'), at('data'))

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'phone-folder-'))
  for (const name of ['home/.android', 'layers/platform-tools/lib64', 'data', 'other/licenses']) mkdirSync(at(name), { recursive: true })
  writeFileSync(at('layers/platform-tools/adb'), 'adb')
  chmodSync(at('layers/platform-tools/adb'), 0o755)
  writeFileSync(at('layers/platform-tools/lib64/libc++.so'), 'library')
  writeFileSync(at('other/settings.json'), 'what the runner goes by')
  writeFileSync(at('other/licenses/android-sdk-license'), 'another file')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** What lies outside is as it was. */
const nothingElseChanged = () => {
  expect(readFileSync(at('other/settings.json'), 'utf8')).toBe('what the runner goes by')
  expect(readFileSync(at('other/licenses/android-sdk-license'), 'utf8')).toBe('another file')
  expect(readdirSync(at('other')).sort()).toEqual(['licenses', 'settings.json'])
  expect(readdirSync(at('other/licenses'))).toEqual(['android-sdk-license'])
}

describe('Android\'s tools for the commands', () => {
  test('the licence and adb with what belongs to it, and the licence alone goes again', () => {
    offer()
    expect(readFileSync(at(LICENCE), 'utf8')).toBe('\n24333f8a63b6825ea9c5514f83c2829b004d1fee')
    // Windows has no such right: there the name says what is a program
    if (process.platform !== 'win32') expect(statSync(at('home/.android/sdk/platform-tools/adb')).mode & 0o111).toBe(0o111)
    expect(readFileSync(at('home/.android/sdk/platform-tools/lib64/libc++.so'), 'utf8')).toBe('library')
    expect(readdirSync(at('data'))).toEqual([])
    // What a build put there stays, also the next time
    writeFileSync(at('home/.android/sdk/platform-tools/adb'), 'of a build')
    writeFileSync(at('home/.android/sdk/licenses/another-license'), 'of a build')
    offer()
    withdrawTools(at('home'))
    withdrawTools(at('home'))
    expect(readFileSync(at('home/.android/sdk/platform-tools/adb'), 'utf8')).toBe('of a build')
    expect(readdirSync(at('home/.android/sdk/licenses'))).toEqual(['another-license'])
  })

  test('without the tools yet: the licence, and taking it back makes no folder', () => {
    withdrawTools(at('home'))
    expect(readdirSync(at('home/.android'))).toEqual([])
    offerTools(at('home'), null, at('data'))
    expect(readdirSync(at('home/.android/sdk'))).toEqual(['licenses'])
  })

  test('a link in the place of the licence goes, and the file that it leads to stays as it is', () => {
    mkdirSync(at('home/.android/sdk/licenses'), { recursive: true })
    symlinkSync(at('other/settings.json'), at(LICENCE))
    offer()
    expect(lstatSync(at(LICENCE)).isFile()).toBe(true)
    nothingElseChanged()
    rmSync(at(LICENCE))
    symlinkSync(at('other/settings.json'), at(LICENCE))
    withdrawTools(at('home'))
    expect(existsSync(at(LICENCE))).toBe(false)
    nothingElseChanged()
  })

  for (const [name, link] of [['the folder of the tools', 'home/.android/sdk'], ['the folder of the licences', 'home/.android/sdk/licenses']] as const) {
    test(`a link in the place of ${name}: nothing is written or removed where it leads`, () => {
      mkdirSync(join(at(link), '..'), { recursive: true })
      symlinkSync(at(link.endsWith('sdk') ? 'other' : 'other/licenses'), at(link))
      expect(offer).toThrow()
      expect(() => withdrawTools(at('home'))).toThrow()
      nothingElseChanged()
    })
  }

  test('a link in the place of adb\'s folder, also one that leads nowhere, is what somebody put there', () => {
    mkdirSync(at('home/.android/sdk'), { recursive: true })
    symlinkSync(at('other/platform-tools'), at('home/.android/sdk/platform-tools'))
    offer()
    nothingElseChanged()
  })

  test('whatever stands there, the workspace starts and a phone runs', async () => {
    const w = await world({ homeDir: at('home') })
    try {
      w.phones.setOffer(false, false)
      rmSync(at('home/.android/sdk'), { recursive: true, force: true })
      writeFileSync(at('home/.android/sdk'), 'a file')
      w.phones.setOffer(true, true)
      const { id } = w.phones.startFor('chat-a')
      await until(() => w.phones.state().phones[0]?.status === 'running')
      expect(id).toBe('phone-1')
      w.phones.setOffer(true, false)
      expect(w.phones.state().status).toBe('licence')
    } finally {
      await w.end()
    }
  })
})
