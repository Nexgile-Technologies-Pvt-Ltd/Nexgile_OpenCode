/** The read-only tools of verifier hooks and of Verify threads: a large workspace, and a git worktree. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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
    expect(verifierPath(ctx, join(dir, 'large')).ok).toBe(false)
    // In the main checkout itself, a worktree stays outside
    expect(verifierPath({ projectRoot: main, isIgnored }, join(projectRoot, 'app.ts')).ok).toBe(false)
  })
})
