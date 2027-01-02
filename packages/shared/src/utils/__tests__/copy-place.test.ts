/** A folder is copied as `cpSync` copies it, and what a command puts under a name of it meanwhile, a link to what nobody may read or write, leads nowhere. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { copyPlaced, type CopyPlacedOptions } from '../copy-place.ts'

const isWindows = process.platform === 'win32'
const SECRET = 'kept for one person'
const AS_IT_IS: CopyPlacedOptions = { recursive: true, verbatimSymlinks: true }
let top: string
let work: string
let closed: string

beforeEach(() => {
  top = realpathSync.native(mkdtempSync(join(tmpdir(), 'copy-place-')))
  work = join(top, 'work')
  closed = join(top, 'closed')
  for (const folder of [join(work, 'from', 'deep', 'er'), join(work, 'from', 'empty'), closed]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(closed, 'key'), SECRET)
  writeFileSync(join(work, 'from', 'key'), 'mine')
  writeFileSync(join(work, 'from', 'deep', 'run.sh'), '#!/bin/sh\n')
  writeFileSync(join(work, 'from', 'deep', 'er', 'large.bin'), Buffer.alloc(3_000_001, 'abcdefg'))
  writeFileSync(join(work, 'from', 'deep', 'nothing'), '')
})
afterEach(() => rmSync(top, { recursive: true, force: true }))

const notClosed = (place: string): void => {
  if (place === closed || place.startsWith(closed + sep)) throw Object.assign(new Error('closed'), { code: 'ENOENT' })
}
const copy = (from: string, to: string, options: CopyPlacedOptions = AS_IT_IS): void => copyPlaced(from, to, options, notClosed, notClosed)
/** Everything in a folder: its kind, its rights, and what is in it. */
const all = (folder: string, under = ''): string[] =>
  readdirSync(join(folder, under)).sort().flatMap((name) => {
    const at = join(folder, under, name)
    const stats = lstatSync(at)
    const said = `${join(under, name)} ${isWindows || stats.isSymbolicLink() ? '' : (stats.mode & 0o777).toString(8)}`
    if (stats.isSymbolicLink()) return [`${said} -> ${readlinkSync(at)}`]
    return stats.isDirectory() ? [`${said}/`, ...all(folder, join(under, name))] : [`${said} ${Bun.hash(readFileSync(at))}`]
  })
const wrong = (act: () => void): { code?: string; message: string } => {
  try {
    act()
  } catch (error) {
    return error as { code?: string; message: string }
  }
  return { message: 'nothing went wrong' }
}

describe('a folder is copied', () => {
  it('with everything in it, as cpSync does', () => {
    const from = join(work, 'from')
    if (!isWindows) {
      chmodSync(join(from, 'deep', 'run.sh'), 0o751)
      chmodSync(join(from, 'key'), 0o400)
      chmodSync(join(from, 'empty'), 0o500)
      symlinkSync('deep/run.sh', join(from, 'run'))
      symlinkSync(join(closed, 'key'), join(from, 'out'))
      symlinkSync('no-such-file', join(from, 'deep', 'lost'))
    }
    for (const verbatimSymlinks of [true, false]) {
      const [mine, theirs] = [join(work, 'new', `mine-${verbatimSymlinks}`), join(work, 'new', `theirs-${verbatimSymlinks}`)]
      copy(from, mine, { recursive: true, verbatimSymlinks })
      cpSync(from, theirs, { recursive: true, verbatimSymlinks })
      expect(all(mine)).toEqual(all(theirs))
      if (verbatimSymlinks) expect(all(mine)).toEqual(all(from))
    }
    // for the one who cleans up
    if (!isWindows) for (const folder of [from, ...readdirSync(join(work, 'new')).map((name) => join(work, 'new', name))]) chmodSync(join(folder, 'empty'), 0o700)
  })

  it('without what the filter leaves out, which hears the names of the caller', () => {
    const heard: string[] = []
    const [from, to] = [join(work, 'from'), join(work, 'to')]
    copy(from, to, { ...AS_IT_IS, filter: (at, into) => (heard.push(`${at.slice(from.length)}|${into.slice(to.length)}`), !at.endsWith('er')) })
    expect(all(to).map((line) => line.split(' ')[0])).toEqual(['deep', join('deep', 'nothing'), join('deep', 'run.sh'), 'empty', 'key'])
    expect(heard.sort()).toEqual(['|', ...['deep', 'deep/er', 'deep/nothing', 'deep/run.sh', 'empty', 'key'].map((name) => join('/', name)).map((name) => `${name}|${name}`)].sort())
  })

  it('beside what is there already: kept, written over, or an error', () => {
    const [from, to] = [join(work, 'from'), join(work, 'to')]
    mkdirSync(join(to, 'deep'), { recursive: true })
    for (const name of ['key', 'other', join('deep', 'run.sh')]) writeFileSync(join(to, name), 'theirs, and longer than mine')
    copy(from, to, { ...AS_IT_IS, force: false })
    expect([readFileSync(join(to, 'key'), 'utf8'), existsSync(join(to, 'deep', 'er', 'large.bin'))]).toEqual(['theirs, and longer than mine', true])
    expect(wrong(() => copy(from, to, { ...AS_IT_IS, force: false, errorOnExist: true })).code).toBe('ERR_FS_CP_EEXIST')
    copy(from, to)
    expect([readFileSync(join(to, 'key'), 'utf8'), readFileSync(join(to, 'deep', 'run.sh'), 'utf8'), readFileSync(join(to, 'other'), 'utf8')]).toEqual(['mine', '#!/bin/sh\n', 'theirs, and longer than mine'])
    copy(join(from, 'key'), join(to, 'made', 'here', 'one'))
    expect(readFileSync(join(to, 'made', 'here', 'one'), 'utf8')).toBe('mine')
  })

  it('or it says in the words of the caller why not', () => {
    const from = join(work, 'from')
    expect(wrong(() => copy(join(work, 'none'), join(work, 'to'))).code).toBe('ENOENT')
    expect(wrong(() => copy(from, join(from, 'deep', 'again'))).code).toBe('ERR_FS_CP_EINVAL')
    expect(wrong(() => copy(from, join(work, 'to'), {})).code).toBe('ERR_FS_EISDIR')
    expect(wrong(() => copy(from, join(from, 'key'))).code).toBe('ERR_FS_CP_EINVAL')
    writeFileSync(join(work, 'file'), '')
    expect(wrong(() => copy(from, join(work, 'file'))).code).toBe('ERR_FS_CP_DIR_TO_NON_DIR')
    expect(wrong(() => copy(join(from, 'key'), join(from, 'deep'))).code).toBe('ERR_FS_CP_NON_DIR_TO_DIR')
    if (isWindows || process.getuid?.() === 0) return
    chmodSync(join(from, 'deep', 'run.sh'), 0)
    const said = wrong(() => copy(from, join(work, 'to')))
    expect([said.code, said.message.includes(join(from, 'deep', 'run.sh')), said.message.includes('/proc/')]).toEqual(['EACCES', true, false])
  })

  it.skipIf(isWindows)('and a pipe in it holds nobody up', () => {
    expect(Bun.spawnSync(['mkfifo', join(work, 'from', 'deep', 'pipe')]).exitCode).toBe(0)
    const said = wrong(() => copy(join(work, 'from'), join(work, 'to')))
    expect([said.code, said.message.includes(join(work, 'from', 'deep', 'pipe'))]).toEqual(['EINVAL', true])
  })
})

describe.skipIf(isWindows)('while a command swaps something for a link all the time', () => {
  /** What lies in the place of `name` for a moment leads to `closed`. */
  const swapping = async (name: string, link: string, act: () => void): Promise<void> => {
    const program = Bun.spawn([process.execPath, '-e', `
      const { renameSync, rmSync, symlinkSync } = require('node:fs');
      const [name, link] = process.argv.slice(-2);
      for (;;) { renameSync(name, name + '.was'); symlinkSync(link, name); rmSync(name); renameSync(name + '.was', name); }`, name, link], { cwd: work, stdout: 'ignore', stderr: 'ignore' })
    try {
      for (let turn = 0; turn < 400; turn++) act()
    } finally {
      program.kill(9)
      await program.exited
    }
  }

  it.each([['a file', 'from/swapped/key', 'key'], ['a folder', 'from/swapped', '']])('%s of what is copied, nothing from there comes along', async (_what, name, leadsTo) => {
    mkdirSync(join(work, 'from', 'swapped'))
    writeFileSync(join(work, 'from', 'swapped', 'key'), 'mine')
    rmSync(join(work, 'from', 'deep'), { recursive: true })
    const came: string[] = []
    await swapping(name, join(closed, leadsTo), () => {
      const to = join(work, 'to')
      rmSync(to, { recursive: true, force: true })
      try {
        copy(join(work, 'from'), to)
        if (!lstatSync(join(to, 'swapped')).isSymbolicLink() && !lstatSync(join(to, 'swapped', 'key')).isSymbolicLink()) came.push(readFileSync(join(to, 'swapped', 'key'), 'utf8'))
      } catch { /* it was not there, or another thing each time */ }
    })
    expect(new Set(came)).toEqual(new Set(['mine']))
    expect(came.length).toBeGreaterThan(20)
  })

  it('the folder that it is copied into, nothing is made there', async () => {
    mkdirSync(join(work, 'into', 'to'), { recursive: true })
    rmSync(join(work, 'from', 'deep'), { recursive: true })
    let done = 0
    for (const name of ['into', 'into/to']) {
      await swapping(name, closed, () => {
        try {
          copy(join(work, 'from'), join(work, 'into', 'to'))
          done++
        } catch { /* it was not there, or closed */ }
      })
    }
    expect(readdirSync(closed)).toEqual(['key'])
    expect(readFileSync(join(closed, 'key'), 'utf8')).toBe(SECRET)
    expect(done).toBeGreaterThan(20)
  })
})
