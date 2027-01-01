/** What the system starts when it is "opened" (program-files.ts). The files are made here, on the computer that runs the test. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { opensAsAProgram } from '../program-files.ts'

let dir: string
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'programs-')) })
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const made = (name: string, what: string | Buffer = 'text', mode = 0o644): string => {
  const path = join(dir, name)
  writeFileSync(path, what)
  chmodSync(path, mode)
  return path
}
const SYSTEMS = ['win32', 'darwin', 'linux'] as const
/** The systems on which a file with this name is a program. */
const on = (path: string) => SYSTEMS.filter((system) => opensAsAProgram(path, system))

describe('by its name', () => {
  test.each([
    ['guide.exe', ['win32', 'linux']], ['report.js', ['win32']], ['report.JSE', ['win32']], ['a.bat', ['win32', 'linux']], ['a.hta', ['win32']], ['a.lnk', ['win32']], ['a.url', ['win32', 'darwin']], ['a.py', ['win32']], ['a.ps1', ['win32']], ['a.msi', ['win32', 'linux']], ['a.scf', ['win32']], ['a.settingcontent-ms', ['win32']],
    ['guide.command', ['darwin']], ['a.tool', ['darwin']], ['a.terminal', ['darwin']], ['a.fileloc', ['darwin']], ['a.inetloc', ['darwin']], ['a.mobileconfig', ['darwin']], ['a.dmg', ['darwin']],
    ['guide.desktop', ['linux']], ['Guide.AppImage', ['linux']], ['a.run', ['linux']], ['a.deb', ['linux']], ['a.flatpakref', ['linux']],
    ['a.jar', ['win32', 'darwin', 'linux']], ['guide.pdf.exe', ['win32', 'linux']], ['.desktop', ['linux']],
  ])('%s', (name, systems) => {
    // also one that is not there any more, or not yet
    expect([on(made(name)), on(join(dir, 'gone', name))]).toEqual([systems as never, systems as never])
  })
  test.each(['guide.pdf', 'README.md', 'README', 'a.html', 'a.docx', 'a.xlsx', 'a.png', 'a.ts', 'a.sh', 'a.txt', 'a.csv', '.gitignore', 'exe', 'command', 'a.exe.txt', 'a.command.md', 'a.zip'])('%s is none', (name) => {
    expect(on(made(name))).toEqual([])
  })
  test('on Windows: dots and blanks at the end, and a second stream, are not what the system looks at', () => {
    for (const name of ['guide.exe.', 'guide.exe. . ', 'guide.exe ', 'guide.txt:b.exe', 'guide.exe::$DATA', 'C:\\shop\\guide.Exe', '\\\\server\\share\\guide.cmd']) expect([name, opensAsAProgram(name, 'win32')]).toEqual([name, true])
    for (const name of ['C:\\tools.exe\\guide.txt', 'guide.exe\\README', 'guide.exe:a.txt']) expect([name, opensAsAProgram(name, 'win32')]).toEqual([name, false])
  })
})

test('a folder is a program only on a Mac, where a program is one', () => {
  const folder = (name: string): string => { mkdirSync(join(dir, name)); return join(dir, name) }
  expect(on(folder('Guide.app'))).toEqual(['darwin'])
  expect(on(folder('shop.exe'))).toEqual([])
  expect(on(folder('build.run'))).toEqual([])
  expect(on(folder('src'))).toEqual([])
})

// Windows has no right to run a file
describe.skipIf(process.platform === 'win32')('by the right to run it and what it holds', () => {
  test('a script or program without an ending, or with a harmless one', () => {
    for (const [name, what] of [['setup', '#!/bin/sh\necho a'], ['notes.txt.sh', '#!/bin/sh'], ['notes.md', '#!/usr/bin/env node'], ['tool', Buffer.from('7f454c46020101', 'hex')], ['mac', Buffer.from('cffaedfe0c', 'hex')], ['both', Buffer.from('cafebabe00', 'hex')]] as const) {
      expect([name, on(made(name, what, 0o755))]).toEqual([name, ['darwin', 'linux']])
      expect([name, on(made(name, what, 0o644))]).toEqual([name, []])
    }
  })
  test('a document that anybody may run, as from a stick or a share, is a document', () => {
    for (const [name, what] of [['guide.pdf', '%PDF-1.7'], ['README.md', '# Shop'], ['empty', ''], ['one', '#'], ['a.html', '<!doctype html>']] as const) expect([name, on(made(name, what, 0o777))]).toEqual([name, []])
  })
})
