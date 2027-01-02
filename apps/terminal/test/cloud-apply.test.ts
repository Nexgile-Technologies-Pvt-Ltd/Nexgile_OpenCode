/**
 * `nexgile cloud apply`: the change of a thread in the folder of a person. Every case ends with what the folder holds, because what must never happen
 * is that something of the person is gone.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { CoworkThreadPatch } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { apply, changedOf, type Applied } from '../src/cloud/apply'
import { notPushed, packChanges, standOf } from '../src/cloud/folder'
import { madeUpThread, makeRepos, type Folder, type Repos } from './support/repos'

setDefaultTimeout(30_000)

const LINES = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`)
const TEXT = `${LINES.join('\n')}\n`
const withLine = (number: number, words: string, text = TEXT): string => text.split('\n').map((line, i) => (i === number - 1 ? words : line)).join('\n')
const FILES = { 'src/export.ts': TEXT, 'src/old.ts': 'old\n', 'README.md': 'Read me\n' }

const open: Repos[] = []
const repos = (files: Record<string, string | Uint8Array> = FILES): Repos => { const one = makeRepos(files); open.push(one); return one }
afterEach(() => { for (const one of open.splice(0)) one.end() })

const bring = (folder: Folder, patch: CoworkThreadPatch, { isCheck = false, thread = {} }: { isCheck?: boolean; thread?: Parameters<typeof madeUpThread>[0] } = {}) => apply({ folder: folder.path, thread: madeUpThread(thread), patch, isCheck })
const results = (applied: Applied | null) => Object.fromEntries((applied?.files ?? []).map((one) => [one.path, one.result]))

async function sentFrom(folder: Folder) {
  const stand = await standOf(folder.path)
  return packChanges(stand, await notPushed(stand, 'origin', 'main'))
}

describe('a folder without work of its own', () => {
  test('gets everything: changed, new and deleted files, and nothing goes into the stash', async () => {
    const { mine, thread } = repos()
    const patch = thread((folder) => { folder.write({ 'src/export.ts': withLine(3, 'line three'), 'src/deep/new file ä.ts': 'new\n' }); rmSync(join(folder.path, 'src/old.ts')) })
    const applied = await bring(mine, patch)
    expect(applied).toEqual({ kept: null, files: [
      { path: 'src/deep/new file ä.ts', change: 'added', result: 'taken' }, { path: 'src/export.ts', change: 'modified', result: 'taken' }, { path: 'src/old.ts', change: 'deleted', result: 'taken' },
    ] })
    expect([mine.read('src/export.ts'), mine.read('src/deep/new file ä.ts'), existsSync(join(mine.path, 'src/old.ts'))]).toEqual([withLine(3, 'line three'), 'new\n', false])
    expect(mine.git('stash', 'list')).toBe('')
    // Not committed and not staged: the person looks at it first
    expect(mine.status.toSorted()).toEqual([' D src/old.ts', ' M src/export.ts', '?? "src/deep/new file \\303\\244.ts"'].toSorted())
    // A second time there is nothing to do
    const again = await bring(mine, patch)
    expect([changedOf(again!), again!.files.map((one) => one.result)]).toEqual([[], ['there', 'there', 'there']])
  })

  test('only looked at: the same answer, and the folder stays', async () => {
    const { mine, thread } = repos()
    const applied = await bring(mine, thread((folder) => { folder.write({ 'src/export.ts': withLine(3, 'x') }) }), { isCheck: true })
    expect(results(applied)).toEqual({ 'src/export.ts': 'taken' })
    expect([mine.status, mine.read('src/export.ts')]).toEqual([[], TEXT])
  })

  test('a thread that changed nothing', async () => {
    const { mine, thread } = repos()
    expect(await bring(mine, thread(() => {}))).toBeNull()
  })

  test('a folder that is empty afterwards goes, one that still holds something stays', async () => {
    const { mine, thread } = repos({ 'a/b/one.ts': '1\n', 'c/two.ts': '2\n' })
    mine.write({ 'c/own.log': 'mine\n' })
    await bring(mine, thread((folder) => { rmSync(join(folder.path, 'a'), { recursive: true }); rmSync(join(folder.path, 'c/two.ts')) }))
    expect([existsSync(join(mine.path, 'a')), mine.read('c/own.log')]).toEqual([false, 'mine\n'])
  })

  test('files that are no text, rights and links', async () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 254, 10, 13, 10])
    const { mine, thread } = repos({ 'run.sh': 'echo\n', 'logo.png': new Uint8Array([0, 9]) })
    await bring(mine, thread((folder) => {
      folder.write({ 'logo.png': bytes })
      chmodSync(join(folder.path, 'run.sh'), 0o755)
      symlinkSync('run.sh', join(folder.path, 'start'))
    }))
    expect(new Uint8Array(await Bun.file(join(mine.path, 'logo.png')).arrayBuffer())).toEqual(bytes)
    if (process.platform !== 'win32') expect(statSync(join(mine.path, 'run.sh')).mode & 0o111).not.toBe(0)
    expect(readlinkSync(join(mine.path, 'start'))).toBe('run.sh')
  })

  test('from a folder below the top, and with a name that Git would take for an option or a pattern', async () => {
    const { mine, thread } = repos()
    mkdirSync(join(mine.path, 'docs'))
    // Windows has only the first two of these names
    const names = ['-x', '[a-z].ts', ...(process.platform === 'win32' ? [] : ['*.ts', 'tab\tname', ':(top)x'])]
    const patch = thread((folder) => { folder.write(Object.fromEntries(names.map((name) => [name, `in ${name}\n`]))) })
    await apply({ folder: join(mine.path, 'docs'), thread: madeUpThread(), patch, isCheck: false })
    expect(names.map((name) => mine.read(name))).toEqual(names.map((name) => `in ${name}\n`))
  })
})

describe('a folder with work of the person', () => {
  test('both changed different lines: both are there, and what was there before is in the stash', async () => {
    const { mine, thread } = repos()
    mine.write({ 'src/export.ts': withLine(1, 'mine'), 'README.md': 'my own words\n', 'notes.txt': 'never committed\n' })
    mine.git('add', 'README.md')
    const applied = await bring(mine, thread((folder) => { folder.write({ 'src/export.ts': withLine(12, 'theirs') }) }))
    expect(results(applied)).toEqual({ 'src/export.ts': 'merged' })
    expect(mine.read('src/export.ts')).toBe(withLine(12, 'theirs', withLine(1, 'mine')))
    // What the thread did not touch is as it was, also in the index
    expect(mine.status).toEqual(['M  README.md', ' M src/export.ts', '?? notes.txt'])
    expect(mine.git('stash', 'list')).toContain('nexgile: before thread 0198a1b2-c3d4')
    expect(mine.git('rev-parse', 'stash@{0}')).toBe(applied!.kept!)
    expect(`${mine.git('show', 'stash@{0}:src/export.ts')}\n`).toBe(withLine(1, 'mine'))
    // The stash does what a stash does
    mine.git('checkout', '-q', '--', '.')
    mine.git('reset', '-q', '--hard')
    mine.git('stash', 'pop', '-q')
    expect([mine.read('src/export.ts'), mine.read('README.md')]).toEqual([withLine(1, 'mine'), 'my own words\n'])
  })

  test('both changed the same line: a conflict of Git with all three versions, and one file without a conflict beside it', async () => {
    const { mine, thread } = repos()
    mine.write({ 'src/export.ts': withLine(3, 'mine') })
    const applied = await bring(mine, thread((folder) => { folder.write({ 'src/export.ts': withLine(3, 'theirs'), 'README.md': 'new\n' }) }))
    expect(results(applied)).toEqual({ 'README.md': 'taken', 'src/export.ts': 'conflict' })
    expect(mine.read('src/export.ts')).toBe(withLine(3, '<<<<<<< your file\nmine\n=======\ntheirs\n>>>>>>> thread 0198a1b2-c3d4'))
    expect(mine.status).toEqual([' M README.md', 'UU src/export.ts'])
    expect([1, 2, 3].map((stage) => `${mine.git('show', `:${stage}:src/export.ts`)}\n`)).toEqual([TEXT, withLine(3, 'mine'), withLine(3, 'theirs')])
    mine.git('checkout', '--ours', '--', 'src/export.ts')
    expect(mine.read('src/export.ts')).toBe(withLine(3, 'mine'))
    // Until it is solved nothing else comes on top of it
    await expect(bring(mine, thread(() => {}))).rejects.toThrow('not solved yet')
    mine.git('add', 'src/export.ts')
    expect(mine.status).toContain('M  src/export.ts')
  })

  test('a file that the person never committed and that the thread made too', async () => {
    const { mine, thread } = repos()
    mine.write({ 'config.ts': 'mine\n', 'same.ts': 'same\n' })
    const applied = await bring(mine, thread((folder) => { folder.write({ 'config.ts': 'theirs\n', 'same.ts': 'same\n' }) }))
    expect(results(applied)).toEqual({ 'config.ts': 'conflict', 'same.ts': 'there' })
    expect(mine.read('config.ts')).toContain('mine\n')
    expect(mine.git('show', ':2:config.ts')).toBe('mine')
    expect(mine.git('show', `${applied!.kept!}:config.ts`)).toBe('mine')
  })

  test('one deleted what the other changed: nothing is lost, and Git says who did what', async () => {
    const { mine, thread } = repos({ 'a.ts': 'a\n', 'b.ts': 'b\n', 'c.ts': 'c\n' })
    mine.write({ 'a.ts': 'mine\n' })
    rmSync(join(mine.path, 'b.ts'))
    rmSync(join(mine.path, 'c.ts'))
    const applied = await bring(mine, thread((folder) => { rmSync(join(folder.path, 'a.ts')); folder.write({ 'b.ts': 'theirs\n' }); rmSync(join(folder.path, 'c.ts')) }))
    expect(results(applied)).toEqual({ 'a.ts': 'conflict', 'b.ts': 'conflict', 'c.ts': 'there' })
    expect([mine.read('a.ts'), mine.read('b.ts')]).toEqual(['mine\n', 'theirs\n'])
    expect(mine.status).toEqual(['UD a.ts', 'DU b.ts', ' D c.ts'])
  })

  test('a file that is no text and that both changed stays as the person has it', async () => {
    const { mine, thread } = repos({ 'logo.png': new Uint8Array([0, 1]) })
    mine.write({ 'logo.png': new Uint8Array([0, 2]) })
    const applied = await bring(mine, thread((folder) => { folder.write({ 'logo.png': new Uint8Array([0, 3]) }) }))
    expect(results(applied)).toEqual({ 'logo.png': 'conflict' })
    expect([...await Bun.file(join(mine.path, 'logo.png')).bytes()]).toEqual([0, 2])
    mine.git('checkout', '--theirs', '--', 'logo.png')
    expect([...await Bun.file(join(mine.path, 'logo.png')).bytes()]).toEqual([0, 3])
  })

  test('a file that was written in the same moment as the index, with the same number of signs, is work of the person', async () => {
    const { mine, thread } = repos({ 'a.ts': 'one\n' })
    const at = join(mine.path, 'a.ts')
    // On a fast computer everything else that Git looks at is the same too
    mine.git('config', 'core.checkStat', 'minimal')
    mine.git('config', 'core.trustctime', 'false')
    // Git wrote the file and its index, and the person wrote the file again: time and size say that nothing changed
    const now = Math.floor(Date.now() / 1_000)
    utimesSync(at, now, now)
    mine.git('update-index', '--refresh')
    mine.write({ 'a.ts': 'own\n' })
    for (const file of [at, join(mine.path, '.git/index')]) utimesSync(file, now, now)
    const applied = await bring(mine, thread((folder) => { folder.write({ 'a.ts': 'two\n' }) }))
    expect(results(applied)).toEqual({ 'a.ts': 'conflict' })
    expect(mine.read('a.ts')).toContain('own')
  })

  test('the person went on and committed: the change goes onto that, and the folder that lacks the commit gets it from the host', async () => {
    const { mine, clone, thread } = repos()
    const other = clone('other')
    other.write({ 'later.ts': 'later\n' }).commit('Later')
    other.git('push', '-q', 'origin', 'main')
    const patch = thread((folder) => { folder.write({ 'src/export.ts': withLine(12, 'theirs'), 'later.ts': 'changed\n' }) })
    mine.write({ 'src/export.ts': withLine(1, 'mine') }).commit('Mine')
    expect(() => mine.git('cat-file', '-e', patch.baseCommit!)).toThrow()
    const applied = await bring(mine, patch)
    // `later.ts` was there when the thread began, and is not here yet
    expect(results(applied)).toEqual({ 'later.ts': 'conflict', 'src/export.ts': 'merged' })
    expect(mine.read('src/export.ts')).toBe(withLine(12, 'theirs', withLine(1, 'mine')))
    // Everything that changed was committed, so there is nothing to keep
    expect(applied!.kept).toBeNull()
  })

  test('a file that the thread made a folder of, and a folder that it made a file of', async () => {
    const { mine, thread } = repos({ 'one.ts': 'one\n', 'two/a.ts': 'a\n', 'two/b/c.ts': 'c\n', 'README.md': 'Read me\n' })
    // Something empty of the person is in nobody's way
    mkdirSync(join(mine.path, 'two/empty'))
    const patch = thread((folder) => { folder.git('rm', '-q', '-r', 'one.ts', 'two'); folder.write({ 'one.ts/inside.ts': 'inside\n', two: 'two\n' }) })
    expect(results(await bring(mine, patch, { isCheck: true }))).toEqual({ 'one.ts': 'taken', 'one.ts/inside.ts': 'taken', two: 'taken', 'two/a.ts': 'taken', 'two/b/c.ts': 'taken' })
    expect(mine.status).toEqual([])
    await bring(mine, patch)
    expect([mine.read('one.ts/inside.ts'), mine.read('two')]).toEqual(['inside\n', 'two\n'])
    expect(results(await bring(mine, patch))).toEqual({ 'one.ts': 'there', 'one.ts/inside.ts': 'there', two: 'there', 'two/a.ts': 'there', 'two/b/c.ts': 'there' })
  })

  test('nothing is left beside the files, and what a killed program left goes after a while', async () => {
    const { mine, thread } = repos()
    const old = join(mine.path, '.git', 'nexgile-apply-old')
    const young = join(mine.path, '.git', 'nexgile-apply-young')
    for (const at of [old, young]) mkdirSync(at)
    utimesSync(old, new Date(0), new Date(0))
    await bring(mine, thread((folder) => { folder.write({ 'README.md': 'new\n' }) }))
    expect(readdirSync(join(mine.path, '.git')).filter((name) => name.startsWith('nexgile'))).toEqual(['nexgile-apply-young'])
    expect(mine.status).toEqual([' M README.md'])
  })

  test.each([
    ['a folder where the thread made a file', (f: Folder) => { f.write({ 'thing/inside.txt': 'mine\n' }) }, (f: Folder) => { f.write({ thing: 'x\n' }) }, 'it is a folder here'],
    ['a file where the thread made a folder', (f: Folder) => { f.write({ thing: 'mine\n' }) }, (f: Folder) => { f.write({ 'thing/a.ts': 'x\n' }) }, 'it is a file here'],
    ['a folder with a file of the person where the thread made a file of it', (f: Folder) => { f.write({ 'src/mine.ts': 'mine\n' }) }, (f: Folder) => { f.git('rm', '-q', '-r', 'src'); f.write({ src: 'x\n' }) }, 'src: it is a folder here'],
    ['a changed file that the thread made a folder of', (f: Folder) => { f.write({ 'src/old.ts': 'mine\n' }) }, (f: Folder) => { f.git('rm', '-q', 'src/old.ts'); f.write({ 'src/old.ts/a.md': 'x\n' }) }, 'src/old.ts: it is a file here'],
    ['a link out of the folder to one that has such a file', (f: Folder) => { f.git('init', '-q', '../outside'); new (f.constructor as new (path: string) => Folder)(join(f.path, '../outside')).write({ 'a.ts': 'outside\n' }); symlinkSync('../outside', join(f.path, 'thing')) }, (f: Folder) => { f.write({ 'thing/a.ts': 'x\n' }) }, 'thing: it is a link here'],
    ['a link out of the folder', (f: Folder) => { symlinkSync('..', join(f.path, 'thing')) }, (f: Folder) => { f.write({ 'thing/a.ts': 'x\n' }) }, 'it is a link here'],
  ] as const)('%s: refused, and not even the other files change', async (_, mineMade, theirsMade, words) => {
    const { mine, thread } = repos()
    mineMade(mine)
    const before = mine.status
    await expect(bring(mine, thread((folder) => { theirsMade(folder); folder.write({ 'README.md': 'new\n' }) }))).rejects.toThrow(words)
    expect([mine.status, mine.read('README.md')]).toEqual([before, 'Read me\n'])
    expect(existsSync(join(mine.path, '..', 'a.ts'))).toBe(false)
  })

  test('a file that somebody saves while this looks at it: nothing is written', async () => {
    const { mine, thread } = repos({ ...FILES, '.gitattributes': 'README.md filter=saves\n' })
    // Git runs this when it reads the file, which is after the time was taken and before anything is written
    mine.git('config', 'filter.saves.clean', 'cat; echo saved >> README.md')
    mine.write({ 'README.md': 'mine\n' })
    await expect(bring(mine, thread((folder) => { folder.write({ 'README.md': 'theirs\n', 'src/old.ts': 'theirs\n' }) }))).rejects.toThrow('README.md changed while this looked at it. Nothing was written')
    expect([mine.read('README.md').startsWith('mine\nsaved\n'), mine.read('README.md').includes('<<<'), mine.read('src/old.ts'), mine.git('stash', 'list')]).toEqual([true, false, 'old\n', ''])
  })

  test('on a system that takes README.md and Readme.md for the same file', async () => {
    const { mine, thread } = repos({ 'a.ts': 'a\n' })
    mine.git('config', 'core.ignorecase', 'true')
    mine.write({ 'README.md': 'mine\n' })
    await expect(bring(mine, thread((folder) => { folder.write({ 'Readme.md': 'theirs\n' }) }))).rejects.toThrow('the folder has README.md')
  })

  describe('on a system that takes names for the same when only their capitals differ', () => {
    const blind = (files: Record<string, string>) => { const made = repos(files); made.mine.git('config', 'core.ignorecase', 'true'); return made }
    /** What a thread on Linux adds, with names that a folder here may not hold beside each other. */
    const adds = ({ clone }: Repos, ...files: Array<[path: string, text: string, mode?: string]>): CoworkThreadPatch => {
      const folder = clone('thread-by-hand')
      for (const [path, text, mode = '100644'] of files) {
        const sha = folder.bytes(['hash-object', '-w', '--stdin'], Buffer.from(text)).toString('latin1').trim()
        folder.git('-c', 'core.ignorecase=false', 'update-index', '--add', '--cacheinfo', `${mode},${sha},${path}`)
      }
      const [base, tree] = [folder.git('rev-parse', 'HEAD'), folder.git('write-tree')]
      const text = folder.bytes(['diff', '--binary', '--full-index', '--no-renames', base, tree]).toString('base64')
      return { state: 'read', notice: null, thread: madeUpThread(), base: 'main', baseCommit: base, sent: null, patch: { encoding: 'base64', text }, tooLarge: false }
    }

    test('two files of the thread, of which the folder can hold one: nothing is half done', async () => {
      const made = blind({ 'a.ts': 'a\n' })
      await expect(bring(made.mine, adds(made, ['Foo.ts', 'one\n'], ['foo.ts', 'two\n'], ['z.ts', 'z\n']))).rejects.toThrow('foo.ts: the thread has Foo.ts, and this system takes the two for the same file')
      expect(made.mine.status).toEqual([])
    })

    test.each([['z', 'Z/id'], ['Z', 'z/id'], ['deep/z', 'Deep/Z/id']])('a link %s and a file %s: what lies where the link leads is left alone', async (link, file) => {
      const made = blind({ 'a.ts': 'a\n' })
      const outside = made.clone('outside').write({ id: 'of the person\n' })
      await expect(bring(made.mine, adds(made, [link, outside.path, '120000'], [file, 'theirs\n']))).rejects.toThrow(`the thread has ${link}, and this system`)
      expect([made.mine.status, outside.read('id')]).toEqual([[], 'of the person\n'])
    })

    test('a file that only gets other capitals, and one of the person that was changed', async () => {
      const { mine, thread } = blind({ 'readme.md': 'Read me\n', 'b.ts': 'b\n' })
      const patch = thread((folder) => { folder.git('mv', 'readme.md', 'README.md'); folder.write({ 'b.ts': 'theirs\n' }) })
      mine.write({ 'readme.md': 'mine\n' })
      await expect(bring(mine, patch)).rejects.toThrow('README.md: the folder has readme.md')
      expect([mine.read('readme.md'), mine.read('b.ts')]).toEqual(['mine\n', 'b\n'])
      mine.git('checkout', '-q', '--', 'readme.md')
      expect(results(await bring(mine, patch))).toEqual({ 'README.md': 'taken', 'b.ts': 'taken', 'readme.md': 'taken' })
      expect([readdirSync(mine.path).filter((name) => name !== '.git').toSorted(), mine.read('README.md')]).toEqual([['README.md', 'b.ts'], 'Read me\n'])
      // And once more there is nothing to do
      expect(changedOf((await bring(mine, patch))!)).toEqual([])
    })

    test('a folder that only gets other capitals keeps its files', async () => {
      const { mine, thread } = blind({ 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' })
      await bring(mine, thread((folder) => { folder.git('mv', 'src', 'moving'); folder.git('mv', 'moving', 'Src'); folder.write({ 'Src/b.ts': 'theirs\n' }) }))
      expect([readdirSync(mine.path).filter((name) => name !== '.git'), mine.read('Src/a.ts'), mine.read('Src/b.ts')]).toEqual([['Src'], 'a\n', 'theirs\n'])
    })

    test('a folder that is written in another way here than in the repository', async () => {
      const { mine, thread } = blind({ 'src/a.ts': 'a\n' })
      renameSync(join(mine.path, 'src'), join(mine.path, 'Src'))
      const patch = thread((folder) => { folder.write({ 'src/a.ts': 'theirs\n' }) })
      // Only where the system itself takes the two for the same does Git find the file
      if (!existsSync(join(mine.path, 'src'))) return
      expect(results(await bring(mine, patch))).toEqual({ 'src/a.ts': 'taken' })
      expect([readdirSync(mine.path).filter((name) => name !== '.git'), mine.read('src/a.ts')]).toEqual([['Src'], 'theirs\n'])
    })
  })

  test('another Git works in the folder at that moment: nothing is half done', async () => {
    const { mine, thread } = repos()
    mine.write({ 'src/export.ts': withLine(3, 'mine'), '.git/index.lock': '' })
    await expect(bring(mine, thread((folder) => { folder.write({ 'src/export.ts': withLine(3, 'theirs'), 'README.md': 'new\n' }) }))).rejects.toThrow('index.lock')
    expect([mine.read('src/export.ts'), mine.read('README.md')]).toEqual([withLine(3, 'mine'), 'Read me\n'])
  })

  test('with line ends of Windows', async () => {
    const { mine, thread } = repos({ 'a.ts': TEXT, 'b.ts': TEXT })
    mine.git('config', 'core.autocrlf', 'true')
    const windows = (text: string) => text.replaceAll('\n', '\r\n')
    mine.write({ 'a.ts': windows(TEXT), 'b.ts': windows(withLine(1, 'mine')) })
    const applied = await bring(mine, thread((folder) => { folder.write({ 'a.ts': withLine(2, 'theirs'), 'b.ts': withLine(12, 'theirs') }) }))
    expect(results(applied)).toEqual({ 'a.ts': 'taken', 'b.ts': 'merged' })
    expect([mine.read('a.ts'), mine.read('b.ts')]).toEqual([windows(withLine(2, 'theirs')), windows(withLine(12, 'theirs', withLine(1, 'mine')))])
  })
})

describe('a thread that began with changes of the person', () => {
  test('in the folder that they came from: the change of the thread comes, and theirs are not touched', async () => {
    const { mine, thread } = repos()
    mine.write({ 'src/export.ts': withLine(1, 'mine'), 'new.ts': 'one\ntwo\nthree\n', 'README.md': 'my words\n' })
    const sent = await sentFrom(mine)
    const patch = thread((folder) => { expect(folder.read('new.ts')).toBe('one\ntwo\nthree\n'); folder.write({ 'src/export.ts': withLine(12, 'theirs', withLine(1, 'mine')), 'new.ts': 'one\ntwo\n3\n' }) }, sent)
    const applied = await bring(mine, patch)
    expect(results(applied)).toEqual({ 'new.ts': 'taken', 'src/export.ts': 'taken' })
    expect([mine.read('src/export.ts'), mine.read('new.ts'), mine.read('README.md')]).toEqual([withLine(12, 'theirs', withLine(1, 'mine')), 'one\ntwo\n3\n', 'my words\n'])
    // It was nowhere but here, so it is kept, the new file too
    expect(mine.git('show', `${applied!.kept!}:new.ts`)).toBe('one\ntwo\nthree')
  })

  test('the person went on with them meanwhile', async () => {
    const { mine, thread } = repos()
    mine.write({ 'src/export.ts': withLine(1, 'mine') })
    const sent = await sentFrom(mine)
    mine.write({ 'src/export.ts': withLine(1, 'mine, second try') })
    const patch = thread((folder) => { folder.write({ 'src/export.ts': withLine(12, 'theirs', withLine(1, 'mine')) }) }, sent)
    expect(results(await bring(mine, patch))).toEqual({ 'src/export.ts': 'merged' })
    expect(mine.read('src/export.ts')).toBe(withLine(12, 'theirs', withLine(1, 'mine, second try')))
  })

  test('the person took one of them back meanwhile: it does not come back', async () => {
    const { mine, thread } = repos()
    mine.write({ 'src/export.ts': withLine(1, 'mine'), 'README.md': 'my words\n' })
    const sent = await sentFrom(mine)
    mine.git('checkout', '-q', '--', 'src/export.ts')
    const patch = thread((folder) => { folder.write({ 'src/export.ts': withLine(12, 'theirs', withLine(1, 'mine')) }) }, sent)
    expect(results(await bring(mine, patch))).toEqual({ 'src/export.ts': 'merged' })
    expect(mine.read('src/export.ts')).toBe(withLine(12, 'theirs'))
  })

  test('another folder of the same repository gets both', async () => {
    const { mine, clone, thread } = repos()
    mine.write({ 'new.ts': 'one\n', 'src/export.ts': withLine(1, 'mine') })
    const sent = await sentFrom(mine)
    const patch = thread((folder) => { folder.write({ 'src/export.ts': withLine(12, 'theirs', withLine(1, 'mine')) }) }, sent)
    const other = clone('other')
    expect(results(await bring(other, patch))).toEqual({ 'new.ts': 'taken', 'src/export.ts': 'taken' })
    expect([other.read('new.ts'), other.read('src/export.ts')]).toEqual(['one\n', withLine(12, 'theirs', withLine(1, 'mine'))])
  })
})

describe('what the workspace cannot give', () => {
  const asleep = (patch: CoworkThreadPatch): CoworkThreadPatch => ({ ...patch, state: 'asleep', notice: 'The workspace sleeps.', base: null, baseCommit: null, sent: null, patch: null })

  test('comes from the branch of the thread at the host, and leaves no name behind', async () => {
    const { mine, clone, thread } = repos()
    const cloud = clone('cloud')
    cloud.git('switch', '-q', '-c', 'nexgile/export')
    cloud.write({ 'src/export.ts': withLine(3, 'theirs') }).commit('Work')
    cloud.git('push', '-q', 'origin', 'nexgile/export')
    mine.write({ 'src/export.ts': withLine(12, 'mine') })
    const applied = await bring(mine, asleep(thread(() => {})), { thread: { branch: 'nexgile/export' } })
    expect(results(applied)).toEqual({ 'src/export.ts': 'merged' })
    expect(mine.read('src/export.ts')).toBe(withLine(12, 'mine', withLine(3, 'theirs')))
    expect(mine.git('for-each-ref', 'refs/nexgile')).toBe('')
  })

  test('and when it is not there either, the words say how to get it', async () => {
    const { mine, thread } = repos()
    await expect(bring(mine, asleep(thread(() => {})), { thread: { branch: 'nexgile/gone' } })).rejects.toThrow('The workspace sleeps. The branch of the thread is not at the Git host')
  })

  test('a folder of another repository', async () => {
    const { thread } = repos()
    const other = repos({ 'other.ts': 'x\n' })
    await expect(bring(other.mine, thread((folder) => { folder.write({ 'README.md': 'new\n' }) }))).rejects.toThrow('Is this a folder of acme/shop?')
  })
})

test('links are looked at as links', async () => {
  const { mine, thread } = repos({ 'a.ts': 'a\n' })
  symlinkSync('a.ts', join(mine.path, 'b.ts'))
  const applied = await bring(mine, thread((folder) => { folder.write({ 'b.ts': 'theirs\n' }) }))
  expect(results(applied)).toEqual({ 'b.ts': 'conflict' })
  expect(lstatSync(join(mine.path, 'b.ts')).isSymbolicLink()).toBe(true)
})
