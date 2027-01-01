/** SCN-7: what of a branch is new code, over real git. */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { printsOf, tokensOf } from '@nexgile/shared/public-code/fingerprints'
import { NoBase, newCode } from '../new-lines.ts'
import { QUEUE, PARSER } from './made-up-code.ts'

setDefaultTimeout(30_000)
let dir: string
let repo: string
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' } }).trim()
/** A path as the shell of Git reads it: on Windows a backslash would be lost there. */
const inShell = (...parts: string[]) => join(...parts).replaceAll('\\', '/')
const write = (path: string, text: string | Buffer) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text) }
const commit = (message = 'x') => { git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD') }

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'scn7-')))
  repo = join(dir, 'shop')
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  write('app.ts', 'export const a = 1\n')
  write('README.md', '# Shop\n')
  commit()
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-q', '-b', 'work')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const hashes = (prints: readonly number[]) => prints.filter((_, i) => i % 4 === 0)
const own = [...printsOf(tokensOf(QUEUE, 'js')).hash]
const paths = async (opts: Parameters<typeof newCode>[1] = { base: 'main' }) => (await newCode(repo, opts)).files.map((f) => f.path)

describe('the new code of a branch', () => {
  it('a new file: its fingerprints with their lines, and its text for the first lines of a passage', async () => {
    write('src/line.ts', `// ours\n${QUEUE}`)
    const head = commit()
    const { files, leftOut, wfp } = await newCode(repo, { base: 'main', head })
    expect([leftOut, wfp, files.length]).toEqual([false, null, 1])
    const [file] = files
    expect(file).toMatchObject({ path: 'src/line.ts', lines: QUEUE.split('\n').length })
    expect(hashes(file!.prints)).toEqual(own)
    expect(file!.prints[1]).toBeGreaterThan(1)
    expect(file!.text[1]).toBe(QUEUE.split('\n')[0]!)
  })

  it('the folder as it lies there: what was not committed, not added and not saved in Git at all', async () => {
    write('src/committed.ts', QUEUE)
    commit()
    write('src/added.ts', PARSER)
    git('add', '-A')
    write('src/unknown.ts', PARSER)
    write('.gitignore', 'ignored/\n')
    write('ignored/copy.ts', QUEUE)
    expect(await paths()).toEqual(['src/added.ts', 'src/committed.ts', 'src/unknown.ts'])
    // a commit holds only what was committed
    expect(await paths({ base: 'main', head: git('rev-parse', 'HEAD') })).toEqual(['src/committed.ts'])
  })

  it('only new lines of a file that was there', async () => {
    write('app.ts', `${PARSER}\nexport const end = 1\n`)
    commit()
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    write('app.ts', `${PARSER}\n${QUEUE}\nexport const end = 1\n`)
    const { files } = await newCode(repo, { base: 'main', head: commit() })
    expect(files).toHaveLength(1)
    const first = PARSER.split('\n').length
    for (let i = 0; i < files[0]!.prints.length; i += 4) expect(files[0]!.prints[i + 1]).toBeGreaterThan(first - 3)
    expect(files[0]!.lines).toBe(QUEUE.split('\n').filter((l) => l.trim()).length)
    // a passage of old code around one changed word is no new code
    write('app.ts', `${PARSER.replace("'='", "':'")}\n${QUEUE}\nexport const end = 1\n`)
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    expect(await paths({ base: 'main', head: commit() })).toEqual([])
  })

  it('code that was only moved or copied inside the repository is not new', async () => {
    write('old/line.ts', QUEUE)
    commit()
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('mv', 'old/line.ts', 'line-moved.ts')
    write('inside.ts', `import { x } from './x'\n${QUEUE}`)
    write('new.ts', PARSER)
    const { files } = await newCode(repo, { base: 'main', head: commit() })
    const numbers = Object.fromEntries(files.map((f) => [f.path, f.prints.length / 4]))
    // where the new first line and the old code meet there is a number or two, far too few for a passage
    expect(numbers['inside.ts'] ?? 0).toBeLessThanOrEqual(2)
    expect(numbers['line-moved.ts'] ?? 0).toBe(0)
    expect(numbers['new.ts']).toBeGreaterThan(8)
  })

  it('a test, a component and a script count; a text, a table, a picture, a link and generated code do not', async () => {
    write('src/line.test.ts', QUEUE)
    write('ui/Line.vue', `<template><p>x</p></template>\n<script>\n${QUEUE}</script>\n`)
    write('notes.md', QUEUE)
    write('data.json', JSON.stringify(QUEUE))
    write('src/api.generated.ts', QUEUE)
    write('dist/app.js', QUEUE)
    write('src/pb.ts', `// Code generated by a tool. DO NOT EDIT.\n${QUEUE}`)
    write('logo.png', Buffer.from([0x89, 0x50, 0, 1, 2, 3]))
    symlinkSync('/etc/passwd', join(repo, 'link.ts'))
    const expected = ['src/line.test.ts', 'ui/Line.vue']
    expect(await paths()).toEqual(expected)
    expect(await paths({ base: 'main', head: commit() })).toEqual(expected)
  })

  it('names with spaces, umlauts, quotes and line breaks, and lines that look like a patch', async () => {
    // Windows has no names with a double quote or a line break
    const names = process.platform === 'win32' ? ["a b/größe 'x'.ts", "it's.ts", '日本.ts'] : ['a b/größe "x".ts', "it's.ts", 'new\nline.ts', '日本.ts']
    for (const name of names) write(name, `${QUEUE}\n--- a/other.ts\n+++ b/other.ts\n@@ -1,2 +1,9 @@\n`)
    write('app.ts', `export const a = 1\n@@ -1 +1,9 @@\ndiff --git a/x b/x\n${PARSER}`)
    expect((await paths()).toSorted()).toEqual([...names, 'app.ts'].toSorted())
    expect((await paths({ base: 'main', head: commit() })).toSorted()).toEqual([...names, 'app.ts'].toSorted())
  })
})

describe('the format of an outside service', () => {
  it('numbers its files, says none of their names, and leaves the lines empty that were there before', async () => {
    write('src/secret-plan.ts', `${QUEUE}${QUEUE}`)
    const { wfp } = await newCode(repo, { base: 'main', withWfp: true })
    expect(wfp).toMatch(/^file=[0-9a-f]{32},\d+,0\.ts\n\d+=[0-9a-f]{8}/)
    expect(wfp).not.toContain('secret')
    expect(wfp).not.toMatch(/Waiting|items/)
    expect((await newCode(repo, { base: 'main' })).wfp).toBeNull()
  })
})

describe('what it goes into', () => {
  it('the branch at the Git server, not a stale one of the same name here', async () => {
    write('src/line.ts', QUEUE)
    commit()
    git('update-ref', 'refs/remotes/origin/next', 'HEAD')
    write('src/new.ts', PARSER)
    expect(await paths({ base: 'next' })).toEqual(['src/new.ts'])
    expect(await paths({ base: 'origin/next' })).toEqual(['src/new.ts'])
    expect(await paths({ base: 'main' })).toEqual(['src/line.ts', 'src/new.ts'])
    // a name that nobody knows, and one that is no name: the main branch
    for (const base of ['nowhere', '--output=/tmp/x', 'a..b', 'x y']) expect(await paths({ base })).toEqual(['src/line.ts', 'src/new.ts'])
  })

  it('what came into the branch from there meanwhile is not its own', async () => {
    write('src/mine.ts', PARSER)
    commit()
    git('checkout', '-q', 'main')
    write('src/theirs.ts', QUEUE)
    commit()
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('checkout', '-q', 'work')
    git('merge', '-q', '--no-edit', 'main')
    expect(await paths({ base: 'main', head: git('rev-parse', 'HEAD') })).toEqual(['src/mine.ts'])
  })

  it('nobody can say what is new without it, or without the commit', async () => {
    await expect(newCode(repo, { base: 'main', head: 'a'.repeat(40) })).rejects.toThrow(NoBase)
    await expect(newCode(repo, { base: 'main', head: '' })).rejects.toThrow(NoBase)
    await expect(newCode(repo, { base: 'main', head: '--help' })).rejects.toThrow(NoBase)
    await expect(newCode(dir, { base: 'main' })).rejects.toThrow(NoBase)
    git('update-ref', '-d', 'refs/remotes/origin/main')
    git('branch', '-q', '-D', 'main')
    await expect(newCode(repo, { base: 'main' })).rejects.toThrow('not known here')
  })
})

describe('limits and foreign settings', () => {
  it('20,000 lines are read in some seconds', async () => {
    write('src/big.ts', Array.from({ length: 640 }, (_, i) => QUEUE.replaceAll('WaitingLine', `Line${i}`)).join('\n'))
    const began = performance.now()
    const { files, leftOut } = await newCode(repo, { base: 'main', head: commit() })
    expect([files.length, leftOut]).toEqual([1, false])
    expect(files[0]!.text.length).toBeGreaterThan(20_000)
    expect(performance.now() - began).toBeLessThan(15_000)
  })

  it('a file that is too large is left out, and that is said', async () => {
    write('src/data.ts', `export const x = [\n${"  'some words of a long list',\n".repeat(160_000)}]\n`)
    write('src/line.ts', QUEUE)
    for (const head of [undefined, commit()]) expect(await newCode(repo, { base: 'main', ...(head ? { head } : {}) })).toMatchObject({ leftOut: true, files: [{ path: 'src/line.ts' }] })
  })

  it("the repository's own settings run no program", async () => {
    const mark = inShell(dir, 'ran')
    git('config', 'diff.external', `touch ${mark}`)
    git('config', 'core.fsmonitor', `touch ${mark}`)
    git('config', 'diff.evil.textconv', `touch ${mark}; cat`)
    write('.gitattributes', '*.ts diff=evil filter=evil\n')
    git('config', 'filter.evil.clean', `touch ${mark}; cat`)
    write('src/line.ts', QUEUE)
    expect(await paths()).toContain('src/line.ts')
    expect(await Bun.file(mark).exists()).toBe(false)
  })

  it('a filter of its own is not asked for a file that was saved either, whatever its name and wherever it is set', async () => {
    write('parser.ts', PARSER)
    write('old.ts', PARSER)
    commit()
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    write('.git/info/attributes', 'app.ts filter=a=b.c\nparser.ts filter=Long\nold.ts filter=Long\n')
    writeFileSync(join(dir, 'more'), `[filter "a=b.c"]\n\tclean = "touch ${inShell(dir, 'clean')}; cat"\n\trequired\n`)
    git('config', 'include.path', join(dir, 'more'))
    git('config', 'filter.Long.process', `touch ${inShell(dir, 'process')}; cat`)
    git('config', 'filter.Long.required', 'true')
    write('app.ts', QUEUE)
    write('parser.ts', `${PARSER}\n${QUEUE}`)
    const { files } = await newCode(repo, { base: 'main' })
    // what was written there is found all the same
    expect(files.map(({ path, prints }) => [path, hashes(prints)])).toEqual([['app.ts', expect.arrayContaining(own)], ['parser.ts', expect.arrayContaining(own)]])
    expect(['clean', 'process'].filter((mark) => existsSync(join(dir, mark)))).toEqual([])
  })
})
