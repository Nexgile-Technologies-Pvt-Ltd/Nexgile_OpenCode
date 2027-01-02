import { afterAll, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeFolder, removeFolderNow } from '../remove-folder.ts'

const all = mkdtempSync(join(tmpdir(), 'remove-folder-'))
afterAll(() => rmSync(all, { recursive: true, force: true }))
const made = (name: string): string => {
  const folder = join(all, name, 'deep')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'file'), 'x')
  return join(all, name)
}

describe('a folder that goes', () => {
  test('with everything in it; one that is not there is no mistake', async () => {
    const [one, two] = [made('one'), made('two')]
    await removeFolder(one)
    removeFolderNow(two)
    expect([existsSync(one), existsSync(two)]).toEqual([false, false])
    await removeFolder(one)
    removeFolderNow(two)
  })

  test('while something still writes in it', async () => {
    const folder = made('busy')
    // for most of a second a file comes again and again, so the folder is not empty when it should go
    const busy = spawn(process.execPath, ['-e', `const fs = require('fs'); const end = Date.now() + 800; while (Date.now() < end) try { fs.mkdirSync('${folder.replaceAll('\\', '/')}/deep', { recursive: true }); fs.writeFileSync('${folder.replaceAll('\\', '/')}/deep/' + Math.random(), 'x') } catch {}`])
    const over = new Promise((resolve) => busy.once('exit', resolve))
    await Bun.sleep(300)
    await removeFolder(folder, 10_000)
    await over
    await removeFolder(folder)
    expect(existsSync(folder)).toBe(false)
  }, 15_000)

  // Windows alone keeps a folder whose file is open
  test.skipIf(process.platform !== 'win32')('once the file in it that is open is closed, and not before', async () => {
    const folder = made('held')
    const file = openSync(join(folder, 'deep', 'file'), 'r')
    const holder = spawn('cmd.exe', ['/d', '/c', 'echo here& ping -n 3 127.0.0.1 > nul'], { cwd: folder })
    await new Promise((resolve) => holder.stdout.once('data', resolve))
    closeSync(file)
    expect(() => removeFolderNow(folder, 200)).toThrow()
    await removeFolder(folder, 10_000)
    expect([existsSync(folder), holder.exitCode]).toEqual([false, 0])
  }, 15_000)
})
