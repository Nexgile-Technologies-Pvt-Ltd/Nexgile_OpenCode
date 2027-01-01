/** What a chat in the cloud may do with files (CLI-7), on the real disk of this machine. The letters of paths: `paths.test.ts`. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { COMPUTER_LIMITS } from '@nexgile/platform-client'
import { ComputerRefusal, LocalFiles, type SharedFolder } from '../files'

const POSIX = process.platform !== 'win32'
const never = new AbortController().signal
const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')

let base = ''
let home = ''
let folder = ''
let files: LocalFiles
// as the app does it when a folder is picked: Windows gives the long name of `C:\\Users\\OLIVIA~1`, and the folder is still shown as it was picked
const shared = (path: string, write = true): SharedFolder => ({ path, real: realpathSync.native(path), write })
const make = (folders: SharedFolder[]) => new LocalFiles({ folders, home, places: [join(home, '.ssh')] })

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'local-files-')))
  home = join(base, 'home')
  folder = join(home, 'Documents', 'Mybukir')
  mkdirSync(folder, { recursive: true })
  mkdirSync(join(home, '.ssh'))
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'SECRET')
  writeFileSync(join(home, 'Documents', 'Tax.txt'), 'SECRET')
  writeFileSync(join(folder, 'budget.csv'), 'month,sum\nMay,1200\nJune,900\n')
  files = make([shared(folder)])
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

async function why(run: Promise<unknown>): Promise<string> {
  try {
    await run
    return 'done'
  } catch (error) {
    if (!(error instanceof ComputerRefusal)) throw error
    return error.why
  }
}
const write = (path: string, content: string, expects: string | null, signal = never) => files.write({ do: 'write', path, expects, bytes: Buffer.byteLength(content), sha256: sha(content) }, Buffer.from(content), signal)

describe('ways out over the disk', () => {
  test('links that lead out, at every place of a path, for every kind of call', async () => {
    symlinkSync(join(home, '.ssh'), join(folder, 'keys'), 'junction')
    symlinkSync(join(home, 'Documents'), join(folder, 'up'), 'junction')
    if (POSIX) {
      symlinkSync('../Tax.txt', join(folder, 'tax'))
      symlinkSync(join(home, 'Documents', 'new.txt'), join(folder, 'nowhere'))
      symlinkSync('/', join(folder, 'disk'))
      symlinkSync('loop', join(folder, 'loop'))
    }
    const tries = ['keys', 'keys/id_ed25519', 'up/Tax.txt', 'up/Mybukir2', ...(POSIX ? ['tax', 'nowhere', 'disk/etc/passwd', 'disk/proc/self/environ', 'loop'] : [])]
    for (const path of tries) {
      expect([path, await why(files.read({ do: 'read', path }, never))]).toEqual([path, 'outside'])
      expect([path, await why(files.list({ do: 'list', path }, never))]).toEqual([path, 'outside'])
      expect([path, await why(files.search({ do: 'search', path, words: 'S', where: 'both' }, never))]).toEqual([path, 'outside'])
      expect([path, await why(write(path, 'x', null))]).toEqual([path, 'outside'])
      expect([path, await why(write(`${path}/deeper.txt`, 'x', null))]).toEqual([path, 'outside'])
      expect([path, await why(files.folderFor(path))]).toEqual([path, 'outside'])
    }
    expect(readFileSync(join(home, 'Documents', 'Tax.txt'), 'utf8')).toBe('SECRET')
    expect(existsSync(join(home, 'Documents', 'new.txt'))).toBe(false)
    // and the search over everything finds nothing of them
    expect((await files.search({ do: 'search', words: 'secret', where: 'both' }, never)).matches).toEqual([])
  })

  test('a link from one picked folder to another goes, with the rights of the other', async () => {
    const other = join(home, 'Readonly')
    mkdirSync(other)
    writeFileSync(join(other, 'a.txt'), 'A')
    symlinkSync(other, join(folder, 'other'), 'junction')
    files = make([shared(folder), shared(other, false)])
    expect((await files.read({ do: 'read', path: join(folder, 'other', 'a.txt') }, never)).content.toString()).toBe('A')
    expect(await why(write(join(folder, 'other', 'a.txt'), 'B', sha('A')))).toBe('read_only')
    expect(await why(write(join(folder, 'other', 'b.txt'), 'B', null))).toBe('read_only')
  })

  test('a file with a second name somewhere else', async () => {
    linkSync(join(home, 'Documents', 'Tax.txt'), join(folder, 'notes.txt'))
    expect(await why(files.read({ do: 'read', path: 'notes.txt' }, never))).toBe('linked')
    expect(await why(write('notes.txt', 'x', sha('SECRET')))).toBe('linked')
    expect((await files.search({ do: 'search', words: 'secret', where: 'both' }, never)).matches).toEqual([])
  })

  test.if(POSIX)('what is no file does not hold the app up', async () => {
    execFileSync('mkfifo', [join(folder, 'pipe')])
    const began = performance.now()
    expect(await why(files.read({ do: 'read', path: 'pipe' }, never))).toBe('not_a_file')
    expect(await why(write('pipe', 'x', sha('')))).toBe('not_a_file')
    await files.search({ do: 'search', words: 'x', where: 'both' }, never)
    expect(performance.now() - began).toBeLessThan(2_000)
    expect((await files.list({ do: 'list', path: '.' }, never)).entries.find((one) => one.name === 'pipe')?.kind).toBe('other')
  })

  test.if(POSIX)('a folder that turns into a link while it is used', async () => {
    mkdirSync(join(folder, 'sub'))
    writeFileSync(join(folder, 'sub', 'Tax.txt'), 'mine')
    let leaked = 0
    const names: string[] = []
    let isOver = false
    const swapping = (async () => {
      while (!isOver) {
        renameSync(join(folder, 'sub'), join(folder, 'was'))
        symlinkSync('../../Documents', join(folder, 'sub'))
        await Bun.sleep(0)
        rmSync(join(folder, 'sub'))
        renameSync(join(folder, 'was'), join(folder, 'sub'))
        await Bun.sleep(0)
      }
    })()
    for (let turn = 0; turn < 300; turn++) {
      const came = await files.read({ do: 'read', path: 'sub/Tax.txt' }, never).then(({ content }) => content.toString(), () => '')
      if (came === 'SECRET') leaked++
      const listed = await files.list({ do: 'list', path: 'sub' }, never).then(({ entries }) => entries.map((one) => one.name), () => [])
      names.push(...listed.filter((name) => name !== 'Tax.txt'))
      const found = await files.search({ do: 'search', path: '.', words: 'secret', where: 'both' }, never)
      names.push(...found.matches.map((one) => one.path))
      await write('sub/Tax.txt', 'written', sha('SECRET')).catch(() => {})
    }
    isOver = true
    await swapping
    expect(names).toEqual([])
    expect(leaked).toBe(0)
    expect(readFileSync(join(home, 'Documents', 'Tax.txt'), 'utf8')).toBe('SECRET')
  })

  test('the picked folder was moved, or is a link to another place now', async () => {
    renameSync(folder, `${folder}-moved`)
    expect(await why(files.read({ do: 'read', path: 'budget.csv' }, never))).toBe('not_there')
    expect(await files.there()).toEqual([false])
    symlinkSync(join(home, '.ssh'), folder, 'junction')
    expect(await why(files.read({ do: 'read', path: 'id_ed25519' }, never))).toBe('not_there')
    // on Windows this link is a folder
    if (POSIX) rmSync(folder)
    else rmdirSync(folder)
    renameSync(`${folder}-moved`, folder)
    expect(await why(files.read({ do: 'read', path: 'budget.csv' }, never))).toBe('done')
  })

  test('the places of keys, also when a folder around them was picked', async () => {
    files = make([shared(home)])
    expect(await why(files.read({ do: 'read', path: join(home, '.ssh', 'id_ed25519') }, never))).toBe('outside')
    expect((await files.search({ do: 'search', words: 'id_ed', where: 'names' }, never)).matches).toEqual([])
  })

  test('keys that a link leads to: they are where the link leads, in a picked folder', async () => {
    const settings = join(home, 'dotfiles')
    renameSync(join(home, '.ssh'), (mkdirSync(settings), join(settings, 'ssh')))
    writeFileSync(join(settings, 'npmrc'), 'token=SECRET')
    writeFileSync(join(settings, 'vimrc'), 'no SECRET here')
    files = new LocalFiles({ folders: [shared(settings)], home, places: [join(home, '.ssh'), join(home, '.npmrc'), join(home, '.aws')] })
    // the links are made while the folder is open already
    expect(await why(files.read({ do: 'read', path: 'ssh/id_ed25519' }, never))).toBe('done')
    symlinkSync(join(settings, 'ssh'), join(home, '.ssh'), 'junction')
    if (POSIX) symlinkSync('dotfiles/npmrc', join(home, '.npmrc'))
    for (const path of ['ssh/id_ed25519', 'ssh/new', ...(POSIX ? ['npmrc'] : [])]) {
      expect([path, await why(files.read({ do: 'read', path }, never)), await why(write(path, 'x', null))]).toEqual([path, 'outside', 'outside'])
    }
    expect([await why(files.list({ do: 'list', path: 'ssh' }, never)), await why(files.folderFor('ssh'))]).toEqual(['outside', 'outside'])
    const found = (words: string) => files.search({ do: 'search', words, where: 'both' }, never).then(({ matches }) => matches.map((one) => one.path))
    expect(await found('secret')).toEqual([...(POSIX ? [] : [join(settings, 'npmrc')]), join(settings, 'vimrc')])
    expect([await found('id_ed'), await found('ssh')]).toEqual([[], []])
    expect(await why(files.read({ do: 'read', path: 'vimrc' }, never))).toBe('done')
  })

  test.if(POSIX)('single files of the keys as links into the picked folder, also before the file is there', async () => {
    writeFileSync(join(folder, 'my-key'), 'SECRET')
    symlinkSync(join(folder, 'my-key'), join(home, '.ssh', 'id_rsa'))
    symlinkSync('../Documents/Mybukir/later', join(home, '.ssh', 'authorized_keys'))
    expect(await why(files.read({ do: 'read', path: 'my-key' }, never))).toBe('outside')
    expect(await why(write('my-key', 'mine', sha('SECRET')))).toBe('outside')
    expect((await files.search({ do: 'search', words: 'secret', where: 'both' }, never)).matches).toEqual([])
    expect(readFileSync(join(folder, 'my-key'), 'utf8')).toBe('SECRET')
    expect(await why(write('later', 'mine', null))).toBe('outside')
    expect(existsSync(join(folder, 'later'))).toBe(false)
  })

  test('a home folder that is a link itself: its keys count at their real place, also those that are not there yet', async () => {
    const link = join(base, 'olivia')
    symlinkSync(home, link, 'junction')
    const places = [join(link, '.ssh'), join(link, '.config', 'gh')]
    files = new LocalFiles({ folders: [shared(home)], home: link, places })
    expect(await why(files.read({ do: 'read', path: join(home, '.ssh', 'id_ed25519') }, never))).toBe('outside')
    expect(await why(write(join(home, '.config', 'gh', 'hosts.yml'), 'x', null))).toBe('outside')
    expect(existsSync(join(home, '.config'))).toBe(false)
  })
})

describe('reading', () => {
  test('a file, whole, with what tells its content', async () => {
    const { said, content } = await files.read({ do: 'read', path: join(folder, 'budget.csv') }, never)
    expect(content.toString()).toBe('month,sum\nMay,1200\nJune,900\n')
    expect(said).toMatchObject({ did: 'read', bytes: 28, isText: true, version: sha(content) })
    writeFileSync(join(folder, 'picture.png'), Buffer.from([137, 80, 78, 71, 0, 1]))
    expect((await files.read({ do: 'read', path: 'picture.png' }, never)).said.isText).toBe(false)
    writeFileSync(join(folder, 'empty'), '')
    expect((await files.read({ do: 'read', path: 'empty' }, never)).said).toMatchObject({ bytes: 0, isText: true })
  })

  test('a file of 2 GB: not at once, but its lines, without reading all of it', async () => {
    const big = join(folder, 'big.log')
    writeFileSync(big, Array.from({ length: 50_000 }, (_, at) => `line ${at + 1}\n`).join(''))
    truncateSync(big, 2 * 1024 ** 3)
    expect(await why(files.read({ do: 'read', path: 'big.log' }, never))).toBe('too_large')
    const began = performance.now()
    const { said, content } = await files.read({ do: 'read', path: 'big.log', from: 40_000, lines: 3 }, never)
    expect(content.toString()).toBe('line 40000\nline 40001\nline 40002\n')
    expect(said.lines).toEqual({ from: 40_000, count: 3, isMore: true })
    expect(performance.now() - began).toBeLessThan(1_000)
  })

  test('lines at the end, after the end, of a table with no last line feed, of a file without lines', async () => {
    const lines = (from: number, count: number, path = 'budget.csv') => files.read({ do: 'read', path, from, lines: count }, never).then(({ said, content }) => ({ ...said.lines, text: content.toString() }))
    expect(await lines(3, 5)).toEqual({ from: 3, count: 1, isMore: false, text: 'June,900\n' })
    expect(await lines(1, 3)).toEqual({ from: 1, count: 3, isMore: false, text: 'month,sum\nMay,1200\nJune,900\n' })
    expect(await lines(9, 5)).toEqual({ from: 9, count: 0, isMore: false, text: '' })
    writeFileSync(join(folder, 'open.txt'), 'a\nb')
    expect(await lines(2, 5, 'open.txt')).toEqual({ from: 2, count: 1, isMore: false, text: 'b' })
    writeFileSync(join(folder, 'one.json'), 'x'.repeat(3 * 1024 * 1024))
    expect(await why(files.read({ do: 'read', path: 'one.json', from: 1, lines: 1 }, never))).toBe('too_large')
    writeFileSync(join(folder, 'long.txt'), `${'y'.repeat(1_500_000)}\n${'z'.repeat(1_500_000)}\n`)
    expect(await lines(1, 5, 'long.txt')).toMatchObject({ count: 1, isMore: true, text: `${'y'.repeat(1_500_000)}\n` })
    writeFileSync(join(folder, 'b.bin'), Buffer.from([0, 1, 2]))
    expect(await why(files.read({ do: 'read', path: 'b.bin', from: 1 }, never))).toBe('not_text')
  })

  test('what is not there, and what is a folder', async () => {
    expect(await why(files.read({ do: 'read', path: 'x.txt' }, never))).toBe('not_there')
    expect(await why(files.read({ do: 'read', path: '.' }, never))).toBe('not_a_file')
    expect(await why(files.list({ do: 'list', path: 'budget.csv' }, never))).toBe('not_a_folder')
    expect(await why(files.read({ do: 'read', path: 'budget.csv/x' }, never))).toBe('not_a_folder')
    expect(await why(files.list({ do: 'list', path: 'x' }, never))).toBe('not_there')
  })

  test('a list: folders first, 1,000 of more, names as they are', async () => {
    // Windows has no name with < or >
    const name = `Müller 🗂 \u202eגיליון ${POSIX ? '<b>' : ''}x ${'n'.repeat(120)}`
    mkdirSync(join(folder, name))
    for (let at = 0; at < 1_200; at++) writeFileSync(join(folder, `f${String(at).padStart(4, '0')}`), '')
    const said = await files.list({ do: 'list', path: folder }, never)
    expect(said.entries).toHaveLength(1_000)
    expect(said.isMore).toBe(true)
    expect(said.entries[0]).toMatchObject({ name, kind: 'folder' })
    expect(said.entries[1]).toMatchObject({ name: 'budget.csv', kind: 'file', bytes: 28 })
    mkdirSync(join(folder, 'none'))
    expect(await files.list({ do: 'list', path: 'none' }, never)).toMatchObject({ entries: [], isMore: false })
  })

  test('a search in names and texts, in large and small letters and both spellings of an umlaut', async () => {
    mkdirSync(join(folder, 'Büro'.normalize('NFD')))
    writeFileSync(join(folder, 'Büro'.normalize('NFD'), 'notes.md'), 'eins\n  Das BÜRO zieht um\n')
    mkdirSync(join(folder, 'node_modules'))
    writeFileSync(join(folder, 'node_modules', 'x.js'), 'büro')
    const all = await files.search({ do: 'search', words: 'büro', where: 'both' }, never)
    expect(all.matches).toEqual([{ path: join(folder, 'Büro'.normalize('NFD')) }, { path: join(folder, 'Büro'.normalize('NFD'), 'notes.md'), line: 2, text: 'Das BÜRO zieht um' }])
    expect((await files.search({ do: 'search', words: 'büro', where: 'names' }, never)).matches).toHaveLength(1)
    expect((await files.search({ do: 'search', words: '.*', where: 'both' }, never)).matches).toEqual([])
  })
})

describe('writing', () => {
  test('a new file, a change, and what somebody else did meanwhile', async () => {
    const path = join(folder, 'new', 'deep', 'summary.md')
    expect(await write(path, 'one', null)).toMatchObject({ did: 'write', path, bytes: 3, version: sha('one'), isNew: true })
    expect(await why(write(path, 'two', null))).toBe('exists')
    expect(await write(path, 'two', sha('one'))).toMatchObject({ isNew: false })
    expect(await why(write(path, 'three', sha('one')))).toBe('changed')
    expect(await why(write(join(folder, 'gone.txt'), 'x', sha('x')))).toBe('not_there')
    expect(await why(write(folder, 'x', null))).toBe('not_a_file')
    expect(readFileSync(path, 'utf8')).toBe('two')
    expect(readdirSync(dirname(path))).toEqual(['summary.md'])
  })

  test.if(POSIX)('who may read the file stays as it was', async () => {
    chmodSync(join(folder, 'budget.csv'), 0o640)
    await write('budget.csv', 'x', sha(readFileSync(join(folder, 'budget.csv'))))
    expect(statSync(join(folder, 'budget.csv')).mode & 0o777).toBe(0o640)
  })

  test('two at the same moment: one of them is told', async () => {
    const old = sha(readFileSync(join(folder, 'budget.csv')))
    const came = await Promise.all(['a', 'b', 'c', 'd'].map((text) => why(write('budget.csv', text.repeat(1_000), old))))
    const made = await Promise.all(['a', 'b', 'c', 'd'].map((text) => why(write('fresh.csv', text, null))))
    expect(made.filter((one) => one === 'done')).toHaveLength(1)
    expect(new Set(came).has('done')).toBe(true)
    expect(readFileSync(join(folder, 'budget.csv'), 'utf8')).toMatch(/^(a{1000}|b{1000}|c{1000}|d{1000})$/)
    expect(readdirSync(folder).sort()).toEqual(['budget.csv', 'fresh.csv'])
  })

  test('after Stop nothing changes any more, at whatever moment it comes', async () => {
    const before = readFileSync(join(folder, 'budget.csv'))
    let refused = 0
    for (let turn = 0; turn < 60; turn++) {
      writeFileSync(join(folder, 'budget.csv'), before)
      const stop = new AbortController()
      let isStopped = false
      const run = files.write({ do: 'write', path: 'budget.csv', expects: sha(before), bytes: 200_000, sha256: '' }, randomBytes(200_000), stop.signal).then(() => 'done', () => 'refused')
      await Bun.sleep(turn / 20)
      const atStop = readFileSync(join(folder, 'budget.csv')).equals(before)
      stop.abort()
      isStopped = true
      const came = await run
      if (atStop) expect(readFileSync(join(folder, 'budget.csv')).equals(before)).toBe(true)
      if (came === 'refused') refused++
      expect(isStopped).toBe(true)
    }
    expect(refused).toBeGreaterThan(0)
    expect(readdirSync(folder)).toEqual(['budget.csv'])
  })

  test.if(POSIX && process.getuid?.() !== 0)('a folder that the system protects', async () => {
    chmodSync(folder, 0o555)
    expect(await why(write('x.txt', 'x', null))).toBe('failed')
    chmodSync(folder, 0o755)
  })

  test('the limits of the contract hold for what is read', () => {
    expect(COMPUTER_LIMITS.readBytes).toBeGreaterThan(COMPUTER_LIMITS.writeBytes)
  })
})
