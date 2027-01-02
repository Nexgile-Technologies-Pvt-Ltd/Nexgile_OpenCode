/** MCH-11: a login shell of a company's Mac finds the programs of the workspace before those of the Mac. */
import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { makeLoginFiles } from '../tool-folders.ts'

const work = mkdtempSync(join(tmpdir(), 'login-files-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const SYSTEM = '/usr/bin:/bin:/usr/sbin:/sbin'
// a name that no sentence of a shell may take for its own
const helpers = join(work, "it's $HOME helpers")
const programs = join(work, 'programs')
const home = (name: string) => (mkdirSync(join(work, name)), join(work, name))
mkdirSync(helpers)
mkdirSync(programs)
for (const folder of [helpers, programs]) writeFileSync(join(folder, 'nohup'), '#!/bin/sh\necho ours\n', { mode: 0o755 })

const found = async (shell: string, homeDir: string, PATH: string): Promise<string> => {
  const child = Bun.spawn([shell, '-l', '-c', 'command -v nohup; command -v ls >/dev/null && echo "and the system\'s"'], { env: { HOME: homeDir, PATH }, stdout: 'pipe', stderr: 'pipe' })
  return (await new Response(child.stdout).text()).trim()
}

for (const shell of ['/bin/bash', '/bin/zsh']) {
  test.skipIf(process.platform === 'win32' || !existsSync(shell))(`a login shell of ${shell} has the programs of the workspace first, and those of the system`, async () => {
    const [with_, without] = [home(`with-${shell.slice(5)}`), home(`without-${shell.slice(5)}`)]
    const path = `${helpers}:${programs}:/opt/homebrew/bin:/usr/local/bin:${SYSTEM}`
    // the order that `path_helper` of macOS makes of it, so that the same is tried everywhere
    const reordered = `/usr/local/bin:${SYSTEM}:${helpers}:${programs}:/opt/homebrew/bin`
    makeLoginFiles(with_, path)
    expect(await found(shell, with_, reordered)).toBe(`${join(helpers, 'nohup')}\nand the system's`)
    // what it is for: without the files the system's own one comes first
    expect(await found(shell, without, process.platform === 'darwin' ? path : reordered)).toBe("/usr/bin/nohup\nand the system's")
  })
}

test('the files name what stands before the folders of the system, are written anew at each start, and are none where nothing does', () => {
  const to = home('texts')
  makeLoginFiles(to, `/a:/b::${SYSTEM}`)
  makeLoginFiles(to, `/c:/opt/homebrew/bin:${SYSTEM}:/later`)
  expect(readdirSync(to).sort()).toEqual(['.bash_profile', '.zprofile'])
  for (const name of readdirSync(to)) expect(readFileSync(join(to, name), 'utf8')).toEndWith(`\nexport PATH='/c:/opt/homebrew/bin':"$PATH"\n`)
  const none = home('none')
  makeLoginFiles(none, SYSTEM)
  expect(readdirSync(none)).toEqual([])
})

test('a file that cannot be written is said, and the other one is there', () => {
  const to = home('failed')
  mkdirSync(join(to, '.zprofile', 'in-the-way'), { recursive: true })
  const said: string[] = []
  makeLoginFiles(to, `/a:${SYSTEM}`, (file) => said.push(file))
  expect(said).toEqual([posix.join(to, '.zprofile')])
  expect(existsSync(join(to, '.bash_profile'))).toBe(true)
  expect(readdirSync(to).filter((name) => name.startsWith('..'))).toEqual([])
})
