/**
 * CLI-5: what a folder can be besides a clone with changes: with submodules, with large files kept outside of Git, with the
 * line ends of Windows, without a Git host, without Git. And what stays: keys, ignored files, names that lead outside.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PackedFolder } from '@nexgile/shared/chat-moves/types'
import { addTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import { closeFolders, commitsToAskFor, FolderChangedError, lookAtFolder, openFolder, openFolders, packFolder } from '../folders'
import { assertSafePath, choosePlace, isSafePath, makeFolder, removePlace, validBranch } from '../git-apply'
import { isFolderAddress, withoutCredentials } from '../git-look'
import { PackReader, PackWriter, TooLargeError } from '../pack-file'
import { commit, env, files, git, gitFolderOf, move, patient, put, says, setUp, tearDown, top, world, type World } from './move-lib'

setDefaultTimeout(patient(60_000))
beforeAll(setUp)
afterAll(tearDown)

const STRIPE = ['sk', 'test', '4eC39HqLyjWDarjtT1zdp7dc'].join('_')
const look = async (folder: string) => {
  const opened = await openFolders(folder)
  try {
    return await Promise.all(opened.map((one, number) => lookAtFolder(one, number)))
  } finally {
    await closeFolders(opened)
  }
}

describe.concurrent('branches of the cloud', () => {
  it('a branch with other commits stays as it is, and the chat gets a new name', async () => {
    const w = world()
    put(w.computer, 'mine.ts', 'mine\n')
    commit(w.computer, 'mine')
    git(w.cloud, 'branch', 'voucher', 'main~1')
    const before = git(w.cloud, 'rev-parse', 'voucher')
    const moved = await move(w)
    expect(git(moved.folder, 'branch', '--show-current').trim()).toBe('voucher-2')
    expect(git(moved.folder, 'log', '--format=%s', '-1').trim()).toBe('mine')
    expect(git(w.cloud, 'rev-parse', 'voucher')).toBe(before)
  })

  it('a branch at the same commit is used, unless another folder stands on it', async () => {
    const w = world()
    git(w.cloud, 'branch', 'voucher', 'main')
    expect(git((await move(w)).folder, 'branch', '--show-current').trim()).toBe('voucher')
    expect(git((await move(w)).folder, 'branch', '--show-current').trim()).toBe('voucher-2')
  })

  it('work on main gets a branch beside it, since the checkout there stands on main', async () => {
    const w = world()
    git(w.computer, 'switch', '-q', 'main')
    appendFileSync(join(w.computer, 'README.md'), 'more\n')
    const moved = await move(w)
    expect(git(moved.folder, 'branch', '--show-current').trim()).toBe('main-2')
    expect(git(w.cloud, 'status', '--porcelain')).toBe('')
  })

  it('is named as it is, also with a tag of the same name, and when it has the name that Git shows for no branch', async () => {
    const w = world()
    git(w.computer, 'tag', 'voucher')
    put(w.computer, 'mine.ts', 'mine\n')
    commit(w.computer, 'Rabatt für „Ä“ 🎟️ <b>x</b>')
    expect((await look(w.computer))[0]!.look).toMatchObject({ branch: 'voucher', commits: 1, commitTitles: ['Rabatt für „Ä“ 🎟️ <b>x</b>'], fileCount: 0 })
    git(w.computer, 'switch', '-qc', '(detached)')
    expect((await look(w.computer))[0]!.look.branch).toBe('(detached)')
    git(w.computer, 'switch', '-q', '--detach')
    expect((await look(w.computer))[0]!.look.branch).toBeNull()
  })

  it('who is not asked about keys hears the same of the folder, and what it asks for begins where the own commits do', async () => {
    const w = world()
    const begin = git(w.computer, 'rev-parse', 'HEAD').trim()
    for (const name of ['one', 'two']) {
      put(w.computer, `${name}.ts`, `const key = '${STRIPE}'\n`)
      commit(w.computer, name)
    }
    git(w.computer, 'rm', '-q', 'one.ts')
    const opened = await openFolder(w.computer)
    const [asked, unasked] = [await lookAtFolder(opened, 0), await lookAtFolder(opened, 0, { keys: false })]
    expect(asked.keys.map(key => key.path)).toEqual(['one.ts', 'two.ts'])
    expect(unasked.keys).toEqual([])
    expect(unasked.look.bytes).toBeGreaterThan(0)
    expect({ ...unasked.look, bytes: 0 }).toEqual({ ...asked.look, bytes: 0 })
    expect(asked.look).toMatchObject({ commits: 2, commitTitles: ['two', 'one'], files: [{ path: 'one.ts', what: 'deleted' }] })
    expect((await commitsToAskFor(opened.state))[0]).toBe(begin)
  })

  it('a name that is in the way of a folder of names gets a number', async () => {
    const w = world()
    git(w.computer, 'branch', '-m', 'fix/voucher')
    git(w.cloud, 'branch', 'fix')
    expect(git((await move(w)).folder, 'branch', '--show-current').trim()).toBe('fix-voucher')
  })

  it('says how far the branch is ahead, and pushes nothing', async () => {
    const w = world()
    put(w.computer, 'mine.ts', 'mine\n')
    commit(w.computer, 'mine')
    git(w.computer, 'push', '-q', '-u', 'origin', 'voucher')
    put(w.computer, 'mine.ts', 'mine two\n')
    commit(w.computer, 'mine two')
    git(w.cloud, 'fetch', '-q')
    const refs = git(join(w.dir, 'origin.git'), 'for-each-ref')
    const moved = await move(w)
    expect(git(moved.folder, 'status', '-sb')).toBe(git(w.computer, 'status', '-sb'))
    expect(git(moved.folder, 'status', '-sb')).toContain('[ahead 1]')
    expect(git(join(w.dir, 'origin.git'), 'for-each-ref')).toBe(refs)
  })
})

describe.concurrent('a repository the workspace does not know', () => {
  it('arrives whole, with its Git host and how far it is ahead', async () => {
    const w = world()
    git(w.computer, 'push', '-q', '-u', 'origin', 'voucher')
    git(w.computer, 'remote', 'set-url', 'origin', 'https://ana:geheim123@git.acme.test/acme/shop-demo.git')
    put(w.computer, 'mine.ts', 'mine\n')
    commit(w.computer, 'mine')
    appendFileSync(join(w.computer, 'README.md'), 'more\n')
    const moved = await move(w, { checkout: null })
    expect(says(moved.folder)).toEqual(says(w.computer))
    expect(git(moved.folder, 'remote', '-v')).toContain('https://git.acme.test/acme/shop-demo.git')
    expect(git(moved.folder, 'remote', '-v')).not.toContain('geheim')
    expect(git(moved.folder, 'status', '-sb')).toBe(git(w.computer, 'status', '-sb'))
    git(moved.folder, 'fsck')
  })

  it('without a remote', async () => {
    const w = world()
    git(w.computer, 'remote', 'remove', 'origin')
    appendFileSync(join(w.computer, 'README.md'), 'more\n')
    const [found] = await look(w.computer)
    expect(found!.look.commits).toBe(2)
    const moved = await move(w, { checkout: null })
    expect(says(moved.folder)).toEqual(says(w.computer))
    expect(git(moved.folder, 'remote').trim()).toBe('')
  })

  it('without a commit', async () => {
    const folder = join(top, 'fresh', 'project')
    mkdirSync(folder, { recursive: true })
    git(folder, 'init', '-q')
    put(folder, 'a.ts', 'a\n')
    git(folder, 'add', 'a.ts')
    put(folder, 'a.ts', 'b\n')
    put(folder, 'b.ts', 'b\n')
    const moved = await move({ computer: folder, cloud: '', dir: join(top, 'fresh') }, { checkout: null })
    expect(git(moved.folder, 'status', '--porcelain=v2', '--branch')).toBe(git(folder, 'status', '--porcelain=v2', '--branch'))
    expect(files(moved.folder)).toEqual(files(folder))
  })

  it('of which only the newest commits are here', async () => {
    const w = world()
    const shallow = join(w.dir, 'computer', 'shallow')
    execFileSync('git', ['clone', '-q', '--depth=1', `file://${join(w.dir, 'origin.git')}`, shallow], { env, stdio: 'ignore' })
    put(shallow, 'mine.ts', 'mine\n')
    commit(shallow, 'mine')
    w.computer = shallow
    const alone = await move(w, { checkout: null })
    expect(says(alone.folder)).toEqual(says(shallow))
    git(alone.folder, 'fsck', '--connectivity-only')
    // Where the whole history is known, it is whole there
    const known = await move(w)
    expect(git(known.folder, 'log', '--format=%s')).toBe('mine\nsecond\nfirst\n')
  })

  it('a folder without Git: its files, without what nobody wrote', async () => {
    const folder = join(top, 'plain', 'notes')
    put(folder, 'a.md', 'a\n')
    put(folder, 'sub/b.md', 'b\n')
    put(folder, 'run.sh', '#!/bin/sh\n')
    chmodSync(join(folder, 'run.sh'), 0o755)
    symlinkSync('a.md', join(folder, 'link'))
    put(folder, 'node_modules/x.js', 'x\n')
    put(folder, '.env', `KEY=${STRIPE}\n`)
    const [found] = await look(folder)
    expect(found!.look).toMatchObject({ kind: 'folder', branch: null, commit: null, commits: 0, fileCount: 4 })
    expect(found!.look.ignored).toEqual(['.env', 'node_modules/'])
    expect(found!.keys).toEqual([])
    const moved = await move({ computer: folder, cloud: '', dir: join(top, 'plain') }, { checkout: null })
    expect(files(moved.folder)).toEqual(files(folder))
    expect(existsSync(join(moved.folder, '.git'))).toBe(false)
    expect(existsSync(join(moved.folder, '.env'))).toBe(false)
    expect(existsSync(join(folder, '.git'))).toBe(false)
  })
})

describe.concurrent('submodules', () => {
  const withSubmodule = (w: World): void => {
    const lib = join(w.dir, 'lib-seed')
    mkdirSync(lib)
    git(lib, 'init', '-q')
    put(lib, 'lib.ts', 'lib\n')
    commit(lib, 'lib')
    execFileSync('git', ['clone', '-q', '--bare', lib, join(w.dir, 'lib.git')], { env })
    const seed = join(w.dir, 'seed')
    git(seed, 'submodule', '--quiet', 'add', join(w.dir, 'lib.git'), 'vendor/lib')
    commit(seed, 'a submodule')
    git(seed, 'push', '-q', join(w.dir, 'origin.git'), 'main')
    for (const clone of [w.computer, w.cloud]) {
      git(clone, 'pull', '-q', 'origin', 'main')
      git(clone, 'submodule', '--quiet', 'update', '--init')
    }
  }

  it('with commits and changes of its own arrives as it is', async () => {
    const w = world()
    withSubmodule(w)
    const sub = join(w.computer, 'vendor/lib')
    git(sub, 'switch', '-qc', 'mine')
    put(sub, 'more.ts', 'more\n')
    commit(sub, 'more')
    put(sub, 'lib.ts', 'changed\n')
    put(sub, 'new.ts', 'new\n')
    const [outer, inner] = await look(w.computer)
    expect(outer!.look.at).toBeUndefined()
    expect(inner!.look).toMatchObject({ at: 'vendor/lib', branch: 'mine', commits: 1, fileCount: 2 })
    const moved = await move(w)
    expect(moved.differs).toEqual([])
    expect(says(moved.folder)).toEqual(says(w.computer))
    expect(says(join(moved.folder, 'vendor/lib'))).toEqual(says(sub))
    expect(git(join(moved.folder, 'vendor/lib'), 'branch', '--show-current').trim()).toBe('mine')
    expect(files(moved.folder)).toEqual(files(w.computer))
  })

  it('that nobody changed goes the usual way of the workspace', async () => {
    const w = world()
    withSubmodule(w)
    expect((await look(w.computer)).length).toBe(1)
    expect((await move(w)).packed.length).toBe(1)
  })
})

describe.concurrent('what Windows and programs of this computer do to files', () => {
  it('its own line ends do not turn every line into a change', async () => {
    const w = world()
    git(w.computer, 'config', 'core.autocrlf', 'true')
    rmSync(join(w.computer, 'src/total.ts'))
    git(w.computer, 'checkout', '--', 'src/total.ts')
    expect(readFileSync(join(w.computer, 'src/total.ts'), 'utf8')).toContain('\r\n')
    appendFileSync(join(w.computer, 'src/total.ts'), 'export const more = 1\r\n')
    put(w.computer, 'new.ts', 'a\r\nb\r\n')
    const before = gitFolderOf(w.computer)
    const moved = await move(w)
    expect(gitFolderOf(w.computer)).toEqual(before)
    expect(git(moved.folder, 'diff', '--stat')).toContain('1 file changed, 1 insertion(+)')
    expect(git(moved.folder, 'diff')).toBe(git(w.computer, 'diff'))
    expect(readFileSync(join(moved.folder, 'new.ts'), 'utf8')).toBe('a\nb\n')
  })

  it('a file that always had them keeps them', async () => {
    const w = world()
    put(w.computer, 'win.txt', 'a\r\nb\r\n')
    commit(w.computer, 'win')
    git(w.computer, 'config', 'core.autocrlf', 'true')
    put(w.computer, 'win.txt', 'a\r\nb\r\nc\r\n')
    const moved = await move(w)
    expect(readFileSync(join(moved.folder, 'win.txt'), 'utf8')).toBe('a\r\nb\r\nc\r\n')
    expect(git(moved.folder, 'diff')).toBe(git(w.computer, 'diff'))
  })

  it('a file that a program of this computer decrypts goes as the repository keeps it', async () => {
    const w = world()
    git(w.computer, 'config', 'filter.vault.clean', 'tr a-z A-Z')
    git(w.computer, 'config', 'filter.vault.smudge', 'tr A-Z a-z')
    put(w.computer, '.gitattributes', '*.vault filter=vault\n')
    put(w.computer, 'pay.vault', 'readable\n')
    commit(w.computer, 'vault')
    put(w.computer, 'pay.vault', 'readable and more\n')
    // Until somebody trusts the folder, none of its programs starts
    await expect(move(w)).rejects.toThrow('Git is not asked in this folder until you trust it: the folder brings Git settings of its own that can start a program (filter.vault.clean).')
    addTrustedFolder(w.computer)
    const moved = await move(w)
    expect(readFileSync(join(moved.folder, 'pay.vault'), 'utf8')).toBe('READABLE AND MORE\n')
  })

  it('a large file kept outside of Git goes along while no Git host has it', async () => {
    const w = world()
    const content = 'x'.repeat(50_000)
    const oid = createHash('sha256').update(content).digest('hex')
    // What `git lfs` does when a file is added: the pointer into Git, the content beside it
    put(w.computer, '.gitattributes', '*.psd filter=lfs diff=lfs merge=lfs -text\n')
    for (const name of ['big.psd', 'big copy.psd']) put(w.computer, name, `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${content.length}\n`)
    commit(w.computer, 'big')
    put(w.computer, `.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`, content)
    const moved = await move(w)
    for (const name of ['big.psd', 'big copy.psd']) expect(readFileSync(join(moved.folder, name), 'utf8')).toBe(content)
    expect(git(moved.folder, 'status', '--porcelain')).toBe('')
    expect(existsSync(join(w.cloud, `.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`))).toBe(true)
  })
})

describe.concurrent('what stays', () => {
  it('a key in a changed file is found with its line, and stays unless the person sends it', async () => {
    const w = world()
    put(w.computer, 'test/pay.ts', `a\nb\nc\nconst key = '${STRIPE}'\n`)
    appendFileSync(join(w.computer, 'README.md'), 'more\n')
    const [found] = await look(w.computer)
    expect(found!.keys).toEqual([{ id: '0:test/pay.ts', place: 'file', path: 'test/pay.ts', line: 4, more: 0 }])
    expect(JSON.stringify(found)).not.toContain(STRIPE)
    const without = await move(w)
    expect(existsSync(join(without.folder, 'test/pay.ts'))).toBe(false)
    expect(git(without.folder, 'status', '--porcelain')).toBe(' M README.md\n')
    expect(readFileSync(without.reader.path).includes(STRIPE)).toBe(false)
    const withIt = await move(w, { answers: { '0:test/pay.ts': 'send' } })
    expect(says(withIt.folder)).toEqual(says(w.computer))
  })

  it('a key that is staged and taken out again in the folder is found too', async () => {
    const w = world()
    put(w.computer, 'src/total.ts', `const key = '${STRIPE}'\n`)
    git(w.computer, 'add', '-A')
    put(w.computer, 'src/total.ts', 'const key = process.env.KEY\n')
    expect((await look(w.computer))[0]!.keys).toEqual([{ id: '0:src/total.ts', place: 'file', path: 'src/total.ts', line: 1, more: 0 }])
    const moved = await move(w)
    expect(git(moved.folder, 'status', '--porcelain')).toBe('')
    expect(readFileSync(moved.reader.path).includes(STRIPE)).toBe(false)
    git(moved.folder, 'fsck', '--connectivity-only')
  })

  it('a key in a commit: the commits stay, and what they changed arrives as staged without that file', async () => {
    const w = world()
    put(w.computer, 'good.ts', 'good\n')
    commit(w.computer, 'good')
    put(w.computer, 'bad.ts', `const key = '${STRIPE}'\n`)
    put(w.computer, 'other.ts', 'other\n')
    commit(w.computer, 'bad')
    put(w.computer, 'later.ts', 'later\n')
    commit(w.computer, 'later')
    put(w.computer, 'now.ts', 'now\n')
    expect((await look(w.computer))[0]!.keys).toEqual([{ id: '0:bad.ts', place: 'commit', path: 'bad.ts', line: 1, more: 0 }])
    const moved = await move(w)
    expect(moved.packed[0]!.git!.commitsStayed).toBe(2)
    expect(git(moved.folder, 'log', '--format=%s', '-1').trim()).toBe('good')
    expect(git(moved.folder, 'status', '--porcelain')).toBe('A  later.ts\nA  other.ts\n?? now.ts\n')
    expect(readFileSync(moved.reader.path).includes(STRIPE)).toBe(false)
    const sent = await move(w, { answers: { '0:bad.ts': 'send' } })
    expect(git(sent.folder, 'log', '--format=%s', '-1').trim()).toBe('later')
  })

  it('a key in two files of the same content is found in both, and left out it is in none', async () => {
    const w = world()
    put(w.computer, 'zebra.ts', `const key = '${STRIPE}'\n`)
    commit(w.computer, 'the first one')
    put(w.computer, 'ant.ts', `const key = '${STRIPE}'\n`)
    commit(w.computer, 'its copy')
    for (const name of ['staged.ts', 'staged-too.ts']) put(w.computer, name, `// staged\nconst key = '${STRIPE}'\n`)
    git(w.computer, 'add', '-A')
    rmSync(join(w.computer, 'staged.ts'))
    rmSync(join(w.computer, 'staged-too.ts'))
    expect((await look(w.computer))[0]!.keys.map(({ path, place }) => [path, place])).toEqual([['ant.ts', 'commit'], ['staged-too.ts', 'file'], ['staged.ts', 'file'], ['zebra.ts', 'commit']])
    const moved = await move(w)
    expect(git(moved.folder, 'log', '--format=%s', '-1').trim()).toBe('second')
    expect(git(moved.folder, 'cat-file', '--batch', '--batch-all-objects')).not.toContain(STRIPE)
  })

  it('a key that an older commit held and a later one took out is found', async () => {
    const w = world()
    put(w.computer, 'bad.ts', `const key = '${STRIPE}'\n`)
    commit(w.computer, 'bad')
    put(w.computer, 'bad.ts', 'const key = process.env.KEY\n')
    commit(w.computer, 'good')
    expect((await look(w.computer))[0]!.keys).toEqual([{ id: '0:bad.ts', place: 'commit', path: 'bad.ts', line: 1, more: 0 }])
    expect(git((await move(w)).folder, 'log', '--format=%s', '-1').trim()).toBe('second')
  })

  it('a file that is one for keys by its name, and an example that is none', async () => {
    const w = world()
    put(w.computer, 'deploy/id_rsa', 'not a key in here\n')
    put(w.computer, 'web/.env.local', 'A=1\n')
    put(w.computer, '.env.example', 'KEY=\n')
    put(w.computer, 'src/private/notes.ts', 'x\n')
    expect((await look(w.computer))[0]!.keys.map(key => [key.path, key.line])).toEqual([['deploy/id_rsa', null], ['web/.env.local', null]])
  })

  it('ignored files, other repositories inside, files Git passes over and stashes are named', async () => {
    const w = world()
    appendFileSync(join(w.computer, 'README.md'), 'stashed\n')
    git(w.computer, 'stash', '-q')
    mkdirSync(join(w.computer, 'inner'))
    git(join(w.computer, 'inner'), 'init', '-q')
    put(w.computer, 'inner/x.ts', 'x\n')
    commit(join(w.computer, 'inner'), 'x')
    git(w.computer, 'update-index', '--skip-worktree', 'docs/a.md')
    appendFileSync(join(w.computer, 'docs/a.md'), 'my own setting\n')
    put(w.computer, 'debug.log', 'x\n')
    const [found] = await look(w.computer)
    expect(found!.look).toMatchObject({ ignored: ['.env', 'debug.log', 'node_modules/'], ignoredCount: 3, nested: ['inner/'], hidden: ['docs/a.md'], stashes: 1, fileCount: 0 })
    const moved = await move(w)
    expect(existsSync(join(moved.folder, 'inner'))).toBe(false)
    expect(readFileSync(join(moved.folder, 'docs/a.md'), 'utf8')).toBe('a\n')
  })

  it('a folder in the middle of a rebase is not sent', async () => {
    const w = world()
    appendFileSync(join(w.computer, 'README.md'), 'mine\n')
    commit(w.computer, 'mine')
    git(w.computer, 'switch', '-qc', 'other', 'main')
    appendFileSync(join(w.computer, 'README.md'), 'other\n')
    commit(w.computer, 'other')
    expect(() => git(w.computer, 'rebase', 'voucher')).toThrow()
    expect((await look(w.computer))[0]!.look.blocked).toBe('git_busy')
  })
})

describe.concurrent('the file that travels', () => {
  const packed = async (w: World, during?: () => void): Promise<string> => {
    const opened = await openFolder(w.computer)
    const path = join(w.dir, `p-${Math.random().toString(36).slice(2)}`)
    const writer = await PackWriter.create(path)
    try {
      during?.()
      await writer.finish({ folders: [await packFolder(writer, opened, { number: 0, has: [], answers: {}, keys: [] })] })
      return path
    } finally {
      await writer.close()
      await opened.close()
    }
  }

  it('is refused when somebody saves a file meanwhile', async () => {
    const w = world()
    put(w.computer, 'a.ts', 'one\n')
    await expect(packed(w, () => put(w.computer, 'a.ts', 'two\n'))).rejects.toBeInstanceOf(FolderChangedError)
    await expect(packed(w, () => put(w.computer, 'b.ts', 'new\n'))).rejects.toBeInstanceOf(FolderChangedError)
    await expect(packed(w)).resolves.toBeString()
  })

  it('says when a byte is not what it was, when it is cut off, and when it is something else', async () => {
    const w = world()
    put(w.computer, 'a.ts', 'one and more\n')
    const path = await packed(w)
    const whole = readFileSync(path)
    const name = 'folder/0/file/0'
    const other = join(w.dir, 'other')
    writeFileSync(other, Buffer.concat([whole.subarray(0, whole.indexOf('one and more')), Buffer.from('two'), whole.subarray(whole.indexOf('one and more') + 3)]))
    await expect((await PackReader.open(other)).bytes(name)).rejects.toThrow('not what was sent')
    writeFileSync(other, whole.subarray(0, whole.length - 5))
    await expect(PackReader.open(other)).rejects.toThrow('cut off')
    writeFileSync(other, 'something else that is long enough to be one')
    await expect(PackReader.open(other)).rejects.toThrow('not a chat')
    expect(await (await PackReader.open(path)).text(name)).toBe('one and more\n')
  })

  it('stops at its limit', async () => {
    const writer = await PackWriter.create(join(top, 'limited'), 100)
    await expect(writer.add('x', Buffer.alloc(200))).rejects.toBeInstanceOf(TooLargeError)
    await writer.close()
  })

  it('leads nowhere outside of its folder', async () => {
    for (const path of ['../x', 'a/../../x', '/etc/passwd', '.git/hooks/pre-commit', 'a/.GIT/config', '.git ', 'git~1/x', '', 'a//b', 'a\0b']) expect(() => assertSafePath(path)).toThrow()
    // Windows takes both signs for the way down, and a colon for a drive or a second stream of a file
    for (const path of ['..\\..\\x', 'a\\..\\..\\x', 'C:/x', 'a.txt:b']) expect([isSafePath(path, 'win32'), isSafePath(path, 'linux')]).toEqual([false, true])
    for (const path of ['a', '.gitignore', '.github/x.yml', 'a b/ä.md', '..a/b', 'x.git/y']) expect(() => assertSafePath(path)).not.toThrow()
    const w = world()
    put(w.computer, 'sub/x.ts', 'x\n')
    const path = await packed(w)
    const reader = await PackReader.open(path)
    const folder = structuredClone((reader.manifest as { folders: PackedFolder[] }).folders[0]!)
    // A link that this side made itself, and a file that wants to be written through it
    mkdirSync(join(w.dir, 'outside'))
    folder.files.unshift({ path: 'sub', kind: 'link', entry: folder.files[0]!.entry! })
    const place = await choosePlace(folder, { checkout: w.cloud, parent: join(w.dir, 'cloud') })
    await expect(makeFolder(reader, folder, place)).rejects.toThrow('behind a link')
  })

  it('names of branches that Git refuses are not taken over', () => {
    for (const name of ['-x', 'a..b', 'a b', 'a~1', 'a.lock', 'a/.b', '@', 'HEAD', 'a\\b', '/a', 'a/', 'a@{1}', '']) expect(validBranch(name)).toBeNull()
    for (const name of ['main', 'fix/voucher', 'Ümlaut', 'a.b', 'a-b_c']) expect(validBranch(name)).toBe(name)
  })

  it('addresses of Git hosts go without a password, folders of this computer not at all', () => {
    expect(withoutCredentials('https://ana:pw@git.acme.test/a/b.git')).toBe('https://git.acme.test/a/b.git')
    expect(withoutCredentials('https://token@git.acme.test/a/b.git')).toBe('https://git.acme.test/a/b.git')
    expect(withoutCredentials('ssh://git@git.acme.test:22/a/b.git')).toBe('ssh://git@git.acme.test:22/a/b.git')
    expect(withoutCredentials('ssh://git:pw@git.acme.test/a/b.git')).toBe('ssh://git@git.acme.test/a/b.git')
    expect(withoutCredentials('git@git.acme.test:a/b.git')).toBe('git@git.acme.test:a/b.git')
    for (const address of ['C:\\repos\\x', 'c:/repos/x', '/srv/git/x.git', '../x.git', 'file:///srv/x', '\\\\server\\share\\x']) expect(isFolderAddress(address)).toBe(true)
    for (const address of ['https://a.test/b', 'git@a.test:b/c', 'ssh://git@a.test/b']) expect(isFolderAddress(address)).toBe(false)
  })

  it('what an unfinished move made is taken away, and nothing else', async () => {
    const w = world()
    put(w.computer, 'mine.ts', 'mine\n')
    commit(w.computer, 'mine')
    const [branches, trees] = [git(w.cloud, 'branch'), git(w.cloud, 'worktree', 'list')]
    const reader = await PackReader.open(await packed(w))
    const folder = (reader.manifest as { folders: PackedFolder[] }).folders[0]!
    const place = await choosePlace(folder, { checkout: w.cloud, parent: join(w.dir, 'cloud') })
    await makeFolder(reader, folder, place)
    expect(git(w.cloud, 'branch')).not.toBe(branches)
    await removePlace(place, folder.git!.head)
    expect(git(w.cloud, 'branch')).toBe(branches)
    expect(git(w.cloud, 'worktree', 'list')).toBe(trees)
    expect(existsSync(place.folder)).toBe(false)
    // Again, when nothing is there
    await removePlace(place, folder.git!.head)
  })
})
