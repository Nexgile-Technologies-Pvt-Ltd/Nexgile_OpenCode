/** How a version of the program becomes the one that is used, on a disk and without a program. */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { pathLine } from '../src/commands/install'
import { install, installedAs, versionsIn } from '../src/update/place'

let home: string
let root: string
let bin: string
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-place-')))
  root = join(home, 'share', 'nexgile')
  bin = join(home, 'bin')
})
afterEach(() => { rmSync(home, { recursive: true, force: true }) })

function unpacked(version: string, folder = join(root, 'versions', version)): string {
  mkdirSync(join(folder, 'bin'), { recursive: true })
  mkdirSync(join(folder, 'lib'), { recursive: true })
  writeFileSync(join(folder, 'bin', 'nexgile'), version)
  writeFileSync(join(folder, 'lib', 'version.json'), JSON.stringify({ version, system: 'linux-x64' }))
  return join(folder, 'lib')
}
const used = () => readFileSync(join(root, 'current', 'bin', 'nexgile'), 'utf8')
const typed = () => readFileSync(join(bin, 'nexgile'), 'utf8')

describe('install', () => {
  it('makes a version the one that is used, keeps the one before it, and takes older ones away', () => {
    expect(install(unpacked('1.0.0'), { binDir: bin, path: '/usr/bin' })).toEqual({ version: '1.0.0', before: null, link: 'made', isOnPath: false })
    expect(typed()).toBe('1.0.0')
    expect(install(unpacked('1.1.0'), { inUse: null })).toEqual({ version: '1.1.0', before: '1.0.0', link: null, isOnPath: false })
    expect(typed()).toBe('1.1.0')
    expect(versionsIn(root).sort()).toEqual(['1.0.0', '1.1.0'])
    install(unpacked('1.2.0'), { inUse: null })
    expect(typed()).toBe('1.2.0')
    expect(versionsIn(root).sort()).toEqual(['1.1.0', '1.2.0'])
    // The way back needs no download
    expect(install(join(root, 'versions', '1.1.0', 'lib'), { inUse: null })).toMatchObject({ version: '1.1.0', before: '1.2.0' })
    expect(typed()).toBe('1.1.0')
    expect(versionsIn(root).sort()).toEqual(['1.1.0', '1.2.0'])
  })

  it('keeps a version that an engine still runs from', () => {
    for (const version of ['1.0.0', '1.1.0', '1.2.0']) install(unpacked(version), { inUse: '1.0.0' })
    expect(versionsIn(root).sort()).toEqual(['1.0.0', '1.1.0', '1.2.0'])
  })

  it('takes the same version once more without losing the way back', () => {
    install(unpacked('1.0.0'), { inUse: null })
    install(unpacked('1.1.0'), { inUse: null })
    expect(install(unpacked('1.1.0'), { binDir: bin, inUse: null })).toMatchObject({ version: '1.1.0', before: null, link: 'made' })
    expect(versionsIn(root).sort()).toEqual(['1.0.0', '1.1.0'])
  })

  it('takes away what a download that was cut off left', () => {
    unpacked('2.0.0', join(root, 'versions', '.new-4711', 'nexgile'))
    install(unpacked('1.0.0'), { inUse: null })
    expect(existsSync(join(root, 'versions', '.new-4711'))).toBe(false)
  })

  it('leaves a program of somebody else alone that has the same name', () => {
    mkdirSync(bin)
    writeFileSync(join(bin, 'nexgile'), 'of somebody else')
    expect(install(unpacked('1.0.0'), { binDir: bin })).toMatchObject({ link: 'other' })
    expect(typed()).toBe('of somebody else')
    rmSync(join(bin, 'nexgile'))
    symlinkSync('/usr/bin/env', join(bin, 'nexgile'))
    expect(install(unpacked('1.0.0'), { binDir: bin })).toMatchObject({ link: 'other' })
    expect(resolve(readlinkSync(join(bin, 'nexgile')))).toBe(resolve('/usr/bin/env'))
  })

  it('works when the folder was moved, and when `current` leads nowhere', () => {
    install(unpacked('1.0.0'), { inUse: null })
    const moved = join(home, 'elsewhere')
    renameSync(root, moved)
    // On Windows `current` holds the whole way, so it leads nowhere until the next install
    if (process.platform !== 'win32') expect(readFileSync(join(moved, 'current', 'bin', 'nexgile'), 'utf8')).toBe('1.0.0')
    rmSync(join(moved, 'versions', '1.0.0'), { recursive: true })
    expect(install(unpacked('1.1.0', join(moved, 'versions', '1.1.0')), { inUse: null })).toMatchObject({ version: '1.1.0' })
    expect(readFileSync(join(moved, 'current', 'bin', 'nexgile'), 'utf8')).toBe('1.1.0')
  })

  it('switches the way of Windows too, where no folder can be renamed over another one', () => {
    install(unpacked('1.0.0'), { isWindows: true, inUse: null })
    install(unpacked('1.1.0'), { isWindows: true, inUse: null })
    expect(used()).toBe('1.1.0')
    expect(lstatSync(join(root, 'current')).isSymbolicLink()).toBe(true)
    expect(versionsIn(root).sort()).toEqual(['1.0.0', '1.1.0'])
  })

  it('refuses a folder that is none of ours', () => {
    expect(() => install(unpacked('1.0.0', join(home, 'nexgile')))).toThrow('install script')
  })

  it('knows when the shell finds it', () => {
    expect(install(unpacked('1.0.0'), { binDir: bin, path: ['/usr/bin', `${bin}/`].join(delimiter) })).toMatchObject({ isOnPath: true })
    expect(pathLine(bin, 'fish')).toBe(`fish_add_path "${bin}"`)
    expect(pathLine(bin, 'zsh')).toBe(`echo 'export PATH="${bin}:$PATH"' >> ~/.zshrc`)
    expect(pathLine(bin, 'dash')).toContain('~/.profile')
  })
})

describe('installedAs', () => {
  it('knows who brought the program here', () => {
    install(unpacked('1.0.0'), { inUse: null })
    expect(installedAs(join(root, 'versions', '1.0.0', 'lib'))).toEqual({ kind: 'own', root, version: '1.0.0' })
    expect(installedAs('/opt/homebrew/Caskroom/nexgile/1.0.0/nexgile/lib')).toEqual({ kind: 'brew' })
    expect(installedAs('C:\\Users\\a\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Nexgile.Terminal_x\\nexgile\\lib')).toEqual({ kind: 'winget' })
    expect(installedAs(unpacked('1.0.0', join(home, 'Downloads', 'nexgile')))).toEqual({ kind: 'unpacked' })
    expect(installedAs(null)).toEqual({ kind: 'checkout' })
  })
})
