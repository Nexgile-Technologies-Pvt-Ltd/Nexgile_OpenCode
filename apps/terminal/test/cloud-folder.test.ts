/** What of a folder is at no host yet, and the patch that goes along with a start: a thread that begins with it must hold what the folder holds. */
import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { MOST_BYTES, notPushed, packChanges, placeOf, push, remotesOf, standOf } from '../src/cloud/folder'
import { makeRepos, type Folder, type Repos } from './support/repos'

const open: Repos[] = []
const repos = (files: Record<string, string | Uint8Array> = { 'a.ts': 'a\n', 'b.ts': 'b\n' }): Repos => { const one = makeRepos(files); open.push(one); return one }
afterEach(() => { for (const one of open.splice(0)) one.end() })

const look = async (folder: Folder, usual: string | null = 'main') => {
  const stand = await standOf(folder.path)
  const found = await notPushed(stand, 'origin', usual)
  return { ...found, pack: () => packChanges(stand, found) }
}
/** The files that a thread would begin with. */
async function arrives({ thread }: Repos, folder: Folder): Promise<string[]> {
  const sent = await (await look(folder)).pack()
  let files: string[] = []
  thread((one) => { files = one.git('ls-files', '-s').split('\n').map((line) => line.replace(/ 0\t/, ' ')) }, sent)
  return files
}

describe('what is not pushed', () => {
  test('nothing', async () => {
    const all = repos()
    expect(await look(all.mine)).toMatchObject({ base: all.mine.git('rev-parse', 'HEAD'), branch: 'main', commits: 0, files: [], left: [], isBehind: false })
    expect(await (await look(all.mine)).pack()).toBeNull()
  })

  test('changed, new, deleted, renamed and staged files and commits arrive as the folder has them, and nothing is written here', async () => {
    const all = repos({ 'a.ts': 'a\n', 'b.ts': 'b\n', 'c.ts': 'c\n', 'd.ts': 'd\n' })
    const { mine } = all
    mine.git('switch', '-q', '-c', 'feature')
    mine.write({ 'one.ts': '1\n' }).commit('One')
    mine.write({ 'two.ts': '2\n' }).commit('Two')
    mine.write({ 'a.ts': 'changed\n', 'staged.ts': 's\n', 'new dir/ü ß.ts': 'new\n' })
    mine.git('add', 'staged.ts')
    mine.write({ 'staged.ts': 'and more\n' })
    rmSync(join(mine.path, 'b.ts'))
    renameSync(join(mine.path, 'c.ts'), join(mine.path, 'moved.ts'))
    chmodSync(join(mine.path, 'd.ts'), 0o755)
    symlinkSync('a.ts', join(mine.path, 'link'))
    const before = [mine.status, mine.git('count-objects')]
    const found = await look(mine)
    // The branch is not at the host: the thread belongs to the one that it came from
    expect(found).toMatchObject({ base: mine.git('rev-parse', 'origin/main'), branch: 'main', commits: 2, left: [], isBehind: false })
    // d.ts may run now: no file of Windows says that
    expect(found.files.toSorted()).toEqual(['a.ts', 'b.ts', 'c.ts', ...(process.platform === 'win32' ? [] : ['d.ts']), 'link', 'moved.ts', 'new dir/ü ß.ts', 'staged.ts'].toSorted())
    const files = await arrives(all, mine)
    expect([mine.status, mine.git('count-objects')]).toEqual(before)
    // The same as if the person had added everything
    mine.git('add', '-A')
    expect(files).toEqual(mine.git('ls-files', '-s').split('\n').map((line) => line.replace(/ 0\t/, ' ')))
  })

  test('a branch with another name at the host, and one that is behind there', async () => {
    const { mine, clone } = repos()
    mine.git('switch', '-q', '-c', 'here')
    mine.git('push', '-q', '-u', 'origin', 'here:there')
    expect(await look(mine)).toMatchObject({ branch: 'there', commits: 0, isBehind: false })
    const other = clone('other')
    other.git('switch', '-q', 'there')
    other.write({ 'a.ts': 'newer\n' }).commit('Newer')
    other.git('push', '-q')
    mine.git('fetch', '-q')
    expect(await look(mine)).toMatchObject({ branch: 'there', commits: 0, isBehind: true })
  })

  test('no branch checked out, and a commit that only another branch at the host holds', async () => {
    const { mine, clone } = repos()
    const other = clone('other')
    other.git('switch', '-q', '-c', 'colleague')
    const sha = other.write({ 'a.ts': 'theirs\n' }).commit('Theirs')
    other.git('push', '-q', 'origin', 'colleague')
    mine.git('fetch', '-q')
    mine.git('checkout', '-q', '--detach', 'origin/colleague')
    mine.write({ 'b.ts': 'mine\n' })
    expect((await standOf(mine.path)).branch).toBeNull()
    expect(await look(mine)).toMatchObject({ base: sha, branch: 'colleague', commits: 0, files: ['b.ts'] })
  })

  test('a merge from a branch that is at no host', async () => {
    const all = repos()
    const { mine } = all
    mine.git('switch', '-q', '-c', 'side')
    mine.write({ 'side.ts': 's\n' }).commit('Side')
    mine.git('switch', '-q', 'main')
    mine.write({ 'main.ts': 'm\n' }).commit('Main')
    mine.git('merge', '-q', '--no-ff', '-m', 'Merge', 'side')
    expect(await look(mine)).toMatchObject({ base: mine.git('rev-parse', 'origin/main'), commits: 3 })
    expect((await arrives(all, mine)).map((line) => line.split(' ').at(-1))).toEqual(['a.ts', 'b.ts', 'main.ts', 'side.ts'])
  })

  test('a branch of which the host has nothing', async () => {
    const { mine } = repos()
    mine.git('switch', '-q', '--orphan', 'new')
    mine.write({ 'x.ts': 'x\n' }).commit('New')
    const found = await look(mine)
    expect(found).toMatchObject({ base: null, commits: 1 })
    await expect(found.pack()).rejects.toThrow('--push')
  })
})

describe('what stays here', () => {
  test('files with a key that nobody committed, repositories inside, and what Git LFS keeps', async () => {
    const all = repos({ 'a.ts': 'a\n', '.env.example': 'KEY=\n', '.env.shared': 'A=1\n' })
    const { mine } = all
    const key = `AKIA${'QWERTYUIOPASDFGH'}`
    mine.write({ '.env': 'SECRET=1\n', 'id_rsa': 'x\n', 'notes.txt': `the key is ${key}\n`, 'ok.txt': 'fine\n', '.env.shared': 'A=2\n', '.gitattributes': '*.psd filter=lfs\n', 'big.psd': 'picture\n', 'inside/x.ts': 'x\n' })
    new (mine.constructor as new (path: string) => Folder)(join(mine.path, 'inside')).git('init', '-q')
    const { left, files, pack } = await look(mine)
    // `.env.shared` was committed before: somebody decided that others read it
    expect(files.toSorted()).toEqual(['.env.shared', '.gitattributes', 'ok.txt'])
    expect(Object.fromEntries(left.map(({ path, why }) => [path, why]))).toEqual({
      '.env': 'it may hold a key', 'id_rsa': 'it may hold a key', 'notes.txt': 'it may hold a key', 'inside/': 'it is a repository of its own', 'big.psd': 'Git LFS keeps it: commit and push it',
    })
    const { patch } = (await pack())!
    expect(patch).not.toContain(key)
    expect(patch).not.toContain('SECRET')
  })

  test('a submodule: its new commit does not go along, and its name is said', async () => {
    const { mine, clone } = repos()
    clone('part').write({ 'part.ts': 'p\n' }).commit('Part')
    mine.git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', '../part', 'part')
    mine.commit('With a part')
    mine.git('push', '-q')
    const inside = new (mine.constructor as new (path: string) => Folder)(join(mine.path, 'part'))
    inside.git('config', 'user.name', 'Made Up')
    inside.git('config', 'user.email', 'made-up@shop.test')
    inside.write({ 'part.ts': 'newer\n' }).commit('Newer')
    mine.write({ 'a.ts': 'mine\n' })
    const { files, left, pack } = await look(mine)
    expect([files, left]).toEqual([['a.ts'], [{ path: 'part', why: 'it is a repository of its own (a submodule)' }]])
    expect((await pack())!.patch).not.toContain('Subproject')
  })

  test('ignored files', async () => {
    const { mine } = repos({ '.gitignore': 'dist/\n' })
    mine.write({ 'dist/a.js': 'x\n' })
    expect(await look(mine)).toMatchObject({ files: [], left: [] })
  })
})

describe('the patch', () => {
  test('text that is not UTF-8 and files that are no text go in base64, and arrive the same', async () => {
    const all = repos({ 'old.txt': new Uint8Array([0x67, 0x72, 0xfc, 0xdf, 10]) })
    all.mine.write({ 'old.txt': new Uint8Array([0x67, 0x72, 0xfc, 0xdf, 0xe4, 10]), 'logo.png': new Uint8Array([0, 1, 2, 250]) })
    const { pack } = await look(all.mine)
    expect((await pack())!.encoding).toBe('base64')
    const files = await arrives(all, all.mine)
    all.mine.git('add', '-A')
    expect(files).toEqual(all.mine.git('ls-files', '-s').split('\n').map((line) => line.replace(/ 0\t/, ' ')))
  })

  test('too large: refused with what to do instead', async () => {
    const { mine } = repos()
    mine.write({ 'large.txt': crypto.getRandomValues(new Uint8Array(60_000)).toHex().repeat(Math.ceil(MOST_BYTES / 120_000) + 1) })
    await expect((await look(mine)).pack()).rejects.toThrow(/MB, and at most 5 MB go along.*--push/)
  })

  test('a setting of the person that changes what Git shows does not change the patch', async () => {
    const all = repos({ 'a.ts': 'one\ntwo\n' })
    for (const [name, value] of [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true'], ['diff.external', '/bin/false'], ['color.ui', 'always'], ['diff.context', '0']] as const) all.mine.git('config', name, value)
    all.mine.write({ 'a.ts': 'one\n2\n' })
    expect(await arrives(all, all.mine)).toHaveLength(1)
    expect((await (await look(all.mine)).pack())!.patch).toStartWith('diff --git a/a.ts b/a.ts\n')
  })
})

describe('folders that cannot be taken', () => {
  test('no repository, no commit, and conflicts that are open', async () => {
    const { mine, clone } = repos()
    await expect(placeOf('/')).rejects.toThrow('belongs to no Git repository')
    const other = clone('other')
    mine.write({ 'a.ts': 'mine\n' }).commit('Mine')
    other.write({ 'a.ts': 'theirs\n' }).commit('Theirs')
    other.git('push', '-q')
    mine.git('fetch', '-q')
    expect(() => mine.git('merge', 'origin/main')).toThrow()
    await expect(look(mine)).rejects.toThrow('not solved yet')
    const empty = clone('empty')
    empty.git('switch', '-q', '--orphan', 'nothing')
    await expect(standOf(empty.path)).rejects.toThrow('no commit yet')
  })
})

describe('the hosts of a folder', () => {
  test('the one of the branch comes first, then origin; a password in an address goes nowhere, and a short address is made long', async () => {
    const { mine } = repos()
    mine.git('remote', 'set-url', 'origin', 'https://somebody:hunter2@git.test/acme/shop.git')
    mine.git('remote', 'add', 'aaa', 'work:acme/other.git')
    mine.git('remote', 'add', 'fork', 'git@git.test:eddie/shop.git')
    mine.git('config', 'url.https://git.test/.insteadOf', 'work:')
    mine.git('config', 'branch.main.remote', 'fork')
    expect(await remotesOf(mine.path, 'main')).toEqual([{ name: 'fork', url: 'git@git.test:eddie/shop.git' }, { name: 'origin', url: 'https://git.test/acme/shop.git' }, { name: 'aaa', url: 'https://git.test/acme/other.git' }])
    expect((await remotesOf(mine.path, null)).map((one) => one.name)).toEqual(['origin', 'aaa', 'fork'])
  })
})

describe('the push', () => {
  test('brings the branch there and follows it; what the host refuses stops everything', async () => {
    const { mine, host, clone } = repos()
    mine.git('switch', '-q', '-c', 'feature/x')
    const sha = mine.write({ 'a.ts': 'x\n' }).commit('X')
    const said: string[] = []
    expect(await push(await standOf(mine.path), 'origin', (line) => { said.push(line) })).toBe('feature/x')
    expect([host.git('rev-parse', 'feature/x'), said, mine.git('rev-parse', '--abbrev-ref', '@{u}')]).toEqual([sha, ['git push origin feature/x'], 'origin/feature/x'])
    const other = clone('other')
    other.git('switch', '-q', 'feature/x')
    other.write({ 'a.ts': 'theirs\n' }).commit('Theirs')
    other.git('push', '-q')
    mine.write({ 'a.ts': 'mine\n' }).commit('Mine')
    await expect(push(await standOf(mine.path), 'origin', () => {})).rejects.toThrow('nothing was started')
    expect(host.git('log', '-1', '--format=%s', 'feature/x')).toBe('Theirs')
    mine.git('checkout', '-q', '--detach')
    await expect(push(await standOf(mine.path), 'origin', () => {})).rejects.toThrow('No branch is checked out')
  })
})
