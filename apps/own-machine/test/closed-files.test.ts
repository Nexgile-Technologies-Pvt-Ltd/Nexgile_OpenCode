/** MCH-11 (#2336): what the program of a machine keeps outside of its folder is for administrators alone, whoever wrote it; and the `nohup` of a workspace on a Mac. */
import { afterAll, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { closeFiles } from '../src/native/native.ts'
import { readSettings } from '../src/settings.ts'

const isWindows = process.platform === 'win32'
const work = mkdtempSync(join(tmpdir(), 'nm-closed-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const modeOf = (path: string) => (statSync(path).mode & 0o777).toString(8)

test.skipIf(isWindows)('on a Mac nobody else reads the settings that a person wrote by hand, and what the service said', async () => {
  const [file, log] = [join(work, 'settings.json'), join(work, 'machine.log')]
  writeFileSync(file, '{}', { mode: 0o644 })
  chmodSync(file, 0o664)
  // a first start has no log yet
  await closeFiles({ file, folder: work }, 'macos', log)
  expect([modeOf(file), existsSync(log)]).toEqual(['600', false])
  writeFileSync(log, 'words')
  chmodSync(log, 0o644)
  await closeFiles({ file, folder: work }, 'macos', log)
  expect([modeOf(file), modeOf(log), readFileSync(file, 'utf8')]).toEqual(['600', '600', '{}'])
  // the folder of the settings is not ours alone
  expect(modeOf(work)).not.toBe('600')
})

test.skipIf(isWindows || process.getuid?.() === 0)('whoever may not read the settings hears what to do', () => {
  const file = join(work, 'closed.json')
  writeFileSync(file, '{}', { mode: 0o000 })
  expect(() => readSettings(file, null, 'macos')).toThrow(`Only an administrator of this machine can read ${file}. Start the command with sudo.`)
  expect(() => readSettings(file, null, 'windows')).toThrow('Open the terminal with "Run as administrator".')
})

const NOHUP = resolve(import.meta.dir, '../macos/nohup')
const nohup = async (args: string[], more: object = {}) => {
  const child = Bun.spawn(['/bin/sh', NOHUP, ...args], { stdout: 'pipe', stderr: 'pipe', ...more })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { out, err, code }
}

test.skipIf(isWindows)('nohup of a workspace on a Mac starts the program, which goes on when its shell hangs up', async () => {
  expect(await nohup(['--', 'sh', '-c', 'echo "$1 $2"; echo no >&2; exit 7', 'sh', 'a b', '$HOME'])).toEqual({ out: 'a b $HOME\n', err: 'no\n', code: 7 })
  expect(await nohup(['sh', '-c', 'kill -HUP $$; echo still here'])).toEqual({ out: 'still here\n', err: '', code: 0 })
  // what it is for: without it that is the end
  const alone = Bun.spawn(['/bin/sh', '-c', 'kill -HUP $$; echo still here'], { stdout: 'pipe' })
  expect([await new Response(alone.stdout).text(), await alone.exited]).toEqual(['', 129])
  for (const none of [[], ['--']]) expect(await nohup(none)).toMatchObject({ out: '', err: expect.stringContaining('usage: nohup'), code: 127 })
  expect(await nohup(['no-such-program-39'])).toMatchObject({ out: '', code: 127 })
})

test.skipIf(isWindows)('in a terminal nohup writes into nohup.out, in the home folder where it may not write here', async () => {
  const [here, home] = ['here', 'home'].map((name) => (mkdirSync(join(work, name)), join(work, name))) as [string, string]
  const inTerminal = async (cwd: string) => {
    let said = ''
    const words = new TextDecoder()
    const child = Bun.spawn(['/bin/sh', NOHUP, 'sh', '-c', 'echo out; echo err >&2'], { cwd, env: { ...process.env, HOME: home }, terminal: { data: (_, data) => void (said += words.decode(data, { stream: true })) } })
    expect(await child.exited).toBe(0)
    child.terminal?.close()
    return said.trim()
  }
  expect(await inTerminal(here)).toBe('appending output to nohup.out')
  expect(readFileSync(join(here, 'nohup.out'), 'utf8')).toBe('out\nerr\n')
  // a folder in which nobody makes a file
  expect(await inTerminal(process.platform === 'linux' ? '/proc' : '/dev/fd')).toBe(`appending output to ${join(home, 'nohup.out')}`)
  expect(readFileSync(join(home, 'nohup.out'), 'utf8')).toBe('out\nerr\n')
})
