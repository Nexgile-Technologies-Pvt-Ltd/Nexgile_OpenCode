/** The read-only tools of verifier hooks and of Verify threads: a large workspace, and a git worktree. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifierGlob, verifierGrep, verifierPath, verifierRead } from '../verifier-tools.ts'

const isIgnored = () => false
let dir: string

beforeAll(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'verifier-tools-'))) })
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

function write(root: string, path: string, text: string) {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), text)
}

describe('a workspace of many files', () => {
  it('finds a file by its name and by its text behind thousands of others', async () => {
    const projectRoot = join(dir, 'large')
    mkdirSync(join(projectRoot, 'zoo'), { recursive: true })
    for (let i = 0; i < 5_200; i++) writeFileSync(join(projectRoot, 'zoo', `${i}.txt`), 'x\n')
    write(projectRoot, 'docs/freeze/regions.md', '| eu-north | 2026-12-24 |\n')
    const ctx = { projectRoot, isIgnored }
    for (const pattern of ['docs/freeze/regions.md', './docs/**/*.md', '**/regions.md', 'regions.md', `${projectRoot}/docs/freeze/*`]) {
      expect(verifierGlob(ctx, pattern)).toContain('\ndocs/freeze/regions.md')
    }
    expect(verifierGlob(ctx, 'docs/freeze/other.md')).toBe('No file matches docs/freeze/other.md.')
    expect(verifierGlob(ctx, 'nowhere/*.md')).toBe('No file matches nowhere/*.md.')
    expect(await verifierGrep(ctx, 'eu-north')).toContain('docs/freeze/regions.md:1:')
    expect(await verifierGrep(ctx, 'eu-north', 'docs/freeze')).toContain('docs/freeze/regions.md:1:')
    expect(await verifierGrep(ctx, 'eu-north', 'zoo/**')).toBe('No line matches eu-north in zoo/**.')
  })
})

describe('a git worktree', () => {
  it('takes a path of the main checkout for its own file', async () => {
    const main = join(dir, 'shop')
    const projectRoot = join(dir, 'worktree')
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.test', ...args], { cwd: main })
    write(main, 'app.ts', 'export const a = 1\n')
    git('init', '-q', '-b', 'main')
    git('add', '.')
    git('commit', '-qm', 'init')
    git('worktree', 'add', '-q', projectRoot)
    write(projectRoot, 'docs/notes.md', 'the thread wrote this\n')
    const ctx = { projectRoot, isIgnored }
    expect(verifierRead(ctx, join(main, 'docs/notes.md'))).toContain('the thread wrote this')
    expect(verifierGlob(ctx, `${main}/docs/*.md`)).toContain('\ndocs/notes.md')
    expect(await verifierGrep(ctx, 'thread wrote', join(main, 'docs'))).toContain('docs/notes.md:1:')
    expect(await verifierGrep(ctx, 'thread wrote', main)).toContain('docs/notes.md:1:')
    expect(await verifierGrep(ctx, 'thread wrote', `${projectRoot}/`)).toContain('docs/notes.md:1:')
    expect(verifierPath(ctx, join(dir, 'large')).ok).toBe(false)
    // In the main checkout itself, a worktree stays outside
    expect(verifierPath({ projectRoot: main, isIgnored }, join(projectRoot, 'app.ts')).ok).toBe(false)
  })
})

describe('folders beside the workspace', () => {
  it('opens one it was given by its full path, and nothing beside it', async () => {
    const projectRoot = join(dir, 'own')
    const desk = join(dir, 'desk')
    write(projectRoot, 'app.ts', 'export const a = 1\n\n')
    write(desk, 'notes/NOTE.md', 'eu-north is frozen\n')
    write(desk, '.env', 'TOKEN=eu-north\n')
    write(dir, 'desk-private/NOTE.md', 'eu-north, private\n')
    symlinkSync(join(dir, 'desk-private'), join(desk, 'leads-out'))
    const ctx = { projectRoot, isIgnored, alsoIn: [desk] }
    const note = join(desk, 'notes/NOTE.md')
    const shown = (path: string) => path.replaceAll('\\', '/')
    expect(verifierRead(ctx, note)).toContain(`${shown(note)} lines 1-1 of 1:\n1\teu-north is frozen`)
    expect(verifierGlob(ctx, `${desk}/**/*.md`)).toBe(`1 file match ${desk}/**/*.md:\n${shown(note)}`)
    expect(await verifierGrep(ctx, 'eu-north', desk)).toBe(`1 line match:\n${shown(note)}:1: eu-north is frozen`)
    // Its own files are named as before (an empty last line is a line, the end of one is not), and a search without a path stays in them
    expect(verifierRead(ctx, 'app.ts')).toBe('app.ts lines 1-2 of 2:\n1\texport const a = 1\n2\t')
    expect(await verifierGrep(ctx, 'eu-north')).toBe('No line matches eu-north.')
    for (const path of [join(desk, '.env'), join(dir, 'desk-private/NOTE.md'), join(desk, '../desk-private/NOTE.md'), join(desk, 'leads-out/NOTE.md')]) {
      expect(verifierRead(ctx, path)).not.toContain('eu-north')
    }
    expect(verifierRead({ projectRoot, isIgnored }, note)).toBe(`${note} is outside the workspace`)
  })
})

describe('a folder that is reached through a link, as /tmp and /var are on a Mac', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.test', ...args], { cwd })

  it('is the workspace by the path that the person wrote too', async () => {
    write(dir, 'volumes/home/shop/docs/notes.md', 'written by the thread\n')
    write(dir, 'volumes/home/other/notes.md', 'somebody else\n')
    symlinkSync(join(dir, 'volumes/home'), join(dir, 'home'))
    const written = join(dir, 'home/shop')
    for (const projectRoot of [written, join(dir, 'volumes/home/shop')]) {
      const ctx = { projectRoot, isIgnored }
      expect(verifierRead(ctx, join(written, 'docs/notes.md'))).toContain('written by the thread')
      expect(verifierRead(ctx, join(written, 'docs/gone.md'))).toBe(`${join(written, 'docs/gone.md')} does not exist`)
      expect(verifierGlob(ctx, `${written}/**/*.md`)).toContain('\ndocs/notes.md')
      expect(await verifierGrep(ctx, 'by the thread', written)).toContain('docs/notes.md:1:')
      for (const path of [join(dir, 'home/other/notes.md'), join(dir, 'home/other/gone.md'), join(written, '../other/notes.md')]) {
        expect(verifierRead(ctx, path)).toBe(`${path} is outside the workspace`)
      }
    }
  })

  it('is one that was given, and the main checkout of a worktree', () => {
    write(dir, 'disk/desk/NOTE.md', 'eu-north is frozen\n')
    write(dir, 'disk/repo/app.ts', 'export const a = 1\n')
    symlinkSync(join(dir, 'disk'), join(dir, 'work'))
    const repo = join(dir, 'work/repo')
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'init')
    git(repo, 'worktree', 'add', '-q', join(dir, 'work/thread'))
    write(dir, 'disk/thread/notes.md', 'written by the thread\n')
    const ctx = { projectRoot: join(dir, 'work/thread'), isIgnored, alsoIn: [join(dir, 'work/desk')] }
    expect(verifierRead(ctx, join(dir, 'work/desk/NOTE.md'))).toContain('eu-north is frozen')
    expect(verifierRead(ctx, join(repo, 'notes.md'))).toContain('written by the thread')
    expect(verifierGlob(ctx, `${repo}/*.md`)).toContain('\nnotes.md')
  })
})
