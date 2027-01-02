/** `whole-saves.cjs` in a Node.js of its own, saving as VS Code's server does it: open for writing, write, close. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'nexgile-whole-'))
const project = join(dir, 'project')
const halves = join(dir, 'Halves')
const PRELOAD = join(import.meta.dir, '..', 'whole-saves.cjs')
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => {
  rmSync(project, { recursive: true, force: true })
  rmSync(halves, { recursive: true, force: true })
  mkdirSync(project)
})

/** VS Code's way: `import { open } from 'fs'` through promisify, the whole text in one call. `at` ends the process there, as `docker kill` does. */
const SAVE = `
import * as fs from 'node:fs'
import { promisify } from 'node:util'
const [path, text, at] = process.argv.slice(1)
const stop = (now) => { if (at === now) process.kill(process.pid, 'SIGKILL') }
const fd = await promisify(fs.open)(path, 'w')
stop('opened')
try {
  const bytes = Buffer.from(text)
  await promisify(fs.write)(fd, bytes, 0, bytes.byteLength, null)
  stop('written')
} finally { await promisify(fs.close)(fd) }
stop('closed')
console.log('saved')
`
function save(name: string, text: string, at = '', preload = true) {
  const { stdout, stderr, signal } = spawnSync('node', [...(preload ? ['--require', PRELOAD] : []), '--input-type=module', '-e', SAVE, join(project, name), text, at], { env: { PATH: process.env.PATH, NEXGILE_HALVES: halves }, encoding: 'utf8' })
  return { out: stdout.trim(), said: stderr, signal }
}
const read = (name: string) => readFileSync(join(project, name), 'utf8')
const noted = () => (existsSync(halves) ? readdirSync(halves) : [])

/** A computer with Windows has no editor in the browser (docs/cloud/own-machines-windows-macos.md), and these tests use file rights and names of files that it does not have. What the others try is right there, too. */
const notOnWindows = test.skipIf(process.platform === 'win32')

describe('a file that VS Code saves', () => {
  notOnWindows('holds the new text, with the rights that it had, and nothing lies beside it', () => {
    writeFileSync(join(project, 'run.sh'), 'old\n')
    chmodSync(join(project, 'run.sh'), 0o750)
    expect(save('run.sh', 'new\n').out).toBe('saved')
    expect(read('run.sh')).toBe('new\n')
    expect(statSync(join(project, 'run.sh')).mode & 0o7777).toBe(0o750)
    expect(readdirSync(project)).toEqual(['run.sh'])
    expect(noted()).toEqual([])
  })

  notOnWindows('is as it was when the workspace is killed in the middle, and the next start takes the rest away', () => {
    for (const at of ['opened', 'written']) {
      writeFileSync(join(project, 'log.txt'), 'one\ntwo\n')
      expect(save('log.txt', 'one\ntwo\nthree\n', at).signal).toBe('SIGKILL')
      expect(read('log.txt')).toBe('one\ntwo\n')
      expect(readdirSync(project).filter(name => name.endsWith('.half'))).toHaveLength(1)
      expect(save('other.txt', 'x').out).toBe('saved')
      expect(readdirSync(project).sort()).toEqual(['log.txt', 'other.txt'])
      expect(noted()).toEqual([])
    }
    // Without it the file is empty: what this is for
    expect(save('log.txt', 'one\ntwo\nthree\n', 'opened', false).signal).toBe('SIGKILL')
    expect(read('log.txt')).toBe('')
  })

  test('is written in place when it is new, a link, or has a second name, and a link stays a link', () => {
    expect(save('new.txt', 'first').out).toBe('saved')
    expect(read('new.txt')).toBe('first')
    writeFileSync(join(project, 'a.txt'), 'a')
    linkSync(join(project, 'a.txt'), join(project, 'b.txt'))
    save('a.txt', 'both')
    expect(read('b.txt')).toBe('both')
    writeFileSync(join(project, 'real.txt'), 'r')
    symlinkSync('real.txt', join(project, 'link.txt'))
    save('link.txt', 'through the link')
    expect(lstatSync(join(project, 'link.txt')).isSymbolicLink()).toBe(true)
    expect(read('real.txt')).toBe('through the link')
  })

  test('has a name of 255 bytes, in letters of two and four', () => {
    const name = `${'ü'.repeat(60)}${'🙂'.repeat(33)}.t`
    writeFileSync(join(project, name), 'old')
    expect(save(name, 'new').out).toBe('saved')
    expect(read(name)).toBe('new')
    expect(readdirSync(project)).toEqual([name])
  })

  notOnWindows('keeps its old text when the new one does not fit, and VS Code hears why', () => {
    writeFileSync(join(project, 'big.txt'), 'old text')
    const limited = spawnSync('sh', ['-c', 'ulimit -f 8; trap "" XFSZ; exec node --require "$0" --input-type=module -e "$1" "$2" "$3"', PRELOAD, SAVE, join(project, 'big.txt'), 'x'.repeat(60_000)], { env: { PATH: process.env.PATH, NEXGILE_HALVES: halves }, encoding: 'utf8' })
    expect(limited.stdout).not.toContain('saved')
    expect(limited.stderr).toContain('EFBIG')
    expect(read('big.txt')).toBe('old text')
    expect(readdirSync(project)).toEqual(['big.txt'])
  })

  test('a folder that takes no new file: it is written in place', () => {
    writeFileSync(join(project, 'only.txt'), 'old')
    chmodSync(project, 0o500)
    try {
      expect(save('only.txt', 'new').out).toBe('saved')
      expect(read('only.txt')).toBe('new')
    } finally { chmodSync(project, 0o700) }
  })
})

describe('what VS Code keeps of a text that is not saved', () => {
  const kept = join(dir, 'User', 'Backups', '-2497c3e0', 'vscode-remote')
  const keep = (name: string, about: string, text: string, age = 10) => {
    mkdirSync(kept, { recursive: true })
    writeFileSync(join(kept, name), `vscode-remote://shop.example${about.split('/').map(encodeURIComponent).join('/')} {"mtime":1,"size":4,"etag":"a"}\n${text}`)
    const at = Date.now() / 1_000 - age
    utimesSync(join(kept, name), at, at)
  }
  beforeEach(() => rmSync(join(dir, 'User'), { recursive: true, force: true }))

  notOnWindows('goes with the save of that file, also when the workspace is killed right after it, and only that one', () => {
    writeFileSync(join(project, 'grüße 1.txt'), 'old')
    writeFileSync(join(project, 'empty.txt'), '')
    keep('one', join(project, 'grüße 1.txt'), 'old and more')
    keep('two', join(project, 'other.txt'), 'something else')
    keep('three', join(project, 'empty.txt'), 'a')
    writeFileSync(join(kept, 'four'), 'no address\n')
    expect(save('grüße 1.txt', 'old and more, saved', 'closed').signal).toBe('SIGKILL')
    expect(readdirSync(kept).sort()).toEqual(['four', 'three', 'two'])
    // A file that is written in place too
    save('empty.txt', 'a, saved')
    expect(readdirSync(kept).sort()).toEqual(['four', 'two'])
  })

  notOnWindows('stays when the save does not get there, and when it was kept after the save began', () => {
    writeFileSync(join(project, 'log.txt'), 'one\n')
    keep('one', join(project, 'log.txt'), 'one\ntwo\n')
    expect(save('log.txt', 'one\ntwo\n', 'written').signal).toBe('SIGKILL')
    expect(readdirSync(kept)).toEqual(['one'])
    keep('one', join(project, 'log.txt'), 'one\ntwo\nthree\n', -60)
    expect(save('log.txt', 'one\ntwo\n').out).toBe('saved')
    expect(readdirSync(kept)).toEqual(['one'])
  })
})

test('a note that names something else takes nothing away', () => {
  mkdirSync(halves)
  writeFileSync(join(project, 'mine.txt'), 'mine')
  writeFileSync(join(halves, 'aaaaaaaaaaaa'), join(project, 'mine.txt'))
  save('other.txt', 'x')
  expect(read('mine.txt')).toBe('mine')
  expect(noted()).toEqual([])
})
