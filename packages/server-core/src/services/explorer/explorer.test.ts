import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WORKBENCH_MAX_DIR_ENTRIES } from '@nexgile/shared/protocol'
import { compareEntries, explorerDecorations, getExplorerStatus, hideExplorerEntries, readExplorerDirectory } from './index'

const IDENTITY = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' }
const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...IDENTITY } })

let base: string
let repo: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'explorer-test-'))
  repo = join(base, 'repo')
  mkdirSync(join(repo, 'src', 'widgets'), { recursive: true })
  mkdirSync(join(repo, 'node_modules', 'dep'), { recursive: true })
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n*.log\n')
  writeFileSync(join(repo, 'README.md'), '# Repo\n')
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const a = 1\n')
  writeFileSync(join(repo, 'src', 'old.ts'), 'old\n')
  writeFileSync(join(repo, 'src', 'widgets', 'spring.ts'), 'export const rate = 7\n')
  writeFileSync(join(repo, 'src', 'file10.ts'), '')
  writeFileSync(join(repo, 'src', 'file2.ts'), '')
  sh(repo, 'init', '-q', '-b', 'main')
  sh(repo, 'config', 'core.autocrlf', 'false')
  sh(repo, 'add', '.')
  sh(repo, 'commit', '-q', '-m', 'init')
  // Working-tree changes: one modified, one new, one deleted, one staged new file, one ignored
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const a = 2\n')
  writeFileSync(join(repo, 'src', 'widgets', 'gear.ts'), 'export const teeth = 12\n')
  rmSync(join(repo, 'src', 'old.ts'))
  writeFileSync(join(repo, 'src', 'staged.ts'), 'staged\n')
  sh(repo, 'add', 'src/staged.ts')
  writeFileSync(join(repo, 'debug.log'), 'log\n')
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('readExplorerDirectory', () => {
  it("leaves out what the host keeps in a folder, and lists the same name anywhere else", async () => {
    const root = join(base, 'workspace')
    for (const folder of ['.index', '.releases', 'acme/shop/.index']) mkdirSync(join(root, folder), { recursive: true })
    writeFileSync(join(root, '.ignore'), '/.index/\n')
    writeFileSync(join(root, 'notes.md'), '')
    hideExplorerEntries(root, ['.index', '.releases', '.ignore'])
    expect((await readExplorerDirectory(root)).entries.map(e => e.name)).toEqual(['acme', 'notes.md'])
    expect((await readExplorerDirectory(join(root, 'acme', 'shop'))).entries.map(e => e.name)).toEqual(['.index'])
  })

  it('lists folders first, in natural name order, hides .git and marks ignored entries', async () => {
    const listing = await readExplorerDirectory(repo)
    expect(listing.path).toBe(repo)
    expect(listing.entries.map(e => `${e.kind}:${e.name}${e.ignored ? ' (ignored)' : ''}`)).toEqual([
      'directory:node_modules (ignored)',
      'directory:src',
      'file:.gitignore',
      'file:debug.log (ignored)',
      'file:README.md',
    ])
    expect(listing.entries.find(e => e.name === 'src')!.path).toBe(join(repo, 'src'))
    const src = await readExplorerDirectory(join(repo, 'src'))
    expect(src.entries.map(e => e.name)).toEqual(['widgets', 'file2.ts', 'file10.ts', 'index.ts', 'staged.ts'])
  })

  it('shows a symbolic link as what it points to', async () => {
    const dir = join(base, 'links')
    mkdirSync(join(dir, 'target'), { recursive: true })
    try {
      symlinkSync(join(dir, 'target'), join(dir, 'link'), 'dir')
    } catch {
      return // creating links needs extra rights on Windows
    }
    const listing = await readExplorerDirectory(dir)
    expect(listing.entries.find(e => e.name === 'link')).toMatchObject({ kind: 'directory', isSymlink: true })
    // Outside a repository nothing is marked ignored
    expect(listing.entries.some(e => e.ignored)).toBe(false)
  })

  it('cuts a huge folder short', async () => {
    const dir = join(base, 'huge')
    mkdirSync(dir)
    for (let i = 0; i < WORKBENCH_MAX_DIR_ENTRIES + 5; i++) writeFileSync(join(dir, `f${i}`), '')
    const listing = await readExplorerDirectory(dir)
    expect(listing.entries).toHaveLength(WORKBENCH_MAX_DIR_ENTRIES)
    expect(listing.truncated).toBe(true)
  })

  it('rejects a relative path', async () => {
    await expect(readExplorerDirectory('relative/dir')).rejects.toThrow('A folder path is required')
  })
})

describe('getExplorerStatus', () => {
  it('marks every changed file by its path relative to the folder', async () => {
    const status = await getExplorerStatus(repo)
    expect(status.repo).toBe(true)
    if (!status.repo) return
    expect(status.branch).toBe('main')
    expect(status.gitDir).toBe(join(repo, '.git'))
    expect(status.files).toEqual({
      'src/index.ts': 'modified',
      'src/widgets/gear.ts': 'untracked',
      'src/old.ts': 'deleted',
      'src/staged.ts': 'added',
    })
  })

  it('keys paths relative to a subfolder and leaves out changes outside it', async () => {
    writeFileSync(join(repo, 'README.md'), '# Changed\n')
    try {
      const status = await getExplorerStatus(join(repo, 'src'))
      expect(status.repo && status.files).toEqual({
        'index.ts': 'modified',
        'widgets/gear.ts': 'untracked',
        'old.ts': 'deleted',
        'staged.ts': 'added',
      })
    } finally {
      writeFileSync(join(repo, 'README.md'), '# Repo\n')
    }
  })

  it('reports a folder outside any repository', async () => {
    const dir = join(base, 'plain')
    mkdirSync(dir)
    // GIT_CEILING_DIRECTORIES keeps git from finding a repository above the temp folder
    const saved = process.env.GIT_CEILING_DIRECTORIES
    process.env.GIT_CEILING_DIRECTORIES = base
    try {
      expect(await getExplorerStatus(dir)).toEqual({ repo: false })
    } finally {
      if (saved === undefined) delete process.env.GIT_CEILING_DIRECTORIES
      else process.env.GIT_CEILING_DIRECTORIES = saved
    }
    expect(await getExplorerStatus(join(base, 'missing'))).toEqual({ repo: false, reason: 'The folder does not exist' })
  })
})

describe('explorerDecorations', () => {
  it('lets a conflict or a staged new file win over other changes to the same file', () => {
    expect(explorerDecorations({
      conflicts: [{ path: 'a.ts', status: 'conflicted' }],
      staged: [{ path: 'b.ts', status: 'added' }, { path: 'c.ts', status: 'copied' }],
      unstaged: [{ path: 'a.ts', status: 'modified' }, { path: 'b.ts', status: 'modified' }, { path: 'd.ts', status: 'type-changed' }],
    }, '')).toEqual({ 'a.ts': 'conflicted', 'b.ts': 'added', 'c.ts': 'added', 'd.ts': 'modified' })
  })
})

describe('compareEntries', () => {
  it('sorts folders before files', () => {
    const file = { name: 'a', path: '/a', kind: 'file' as const }
    const dir = { name: 'z', path: '/z', kind: 'directory' as const }
    expect([file, dir].sort(compareEntries)).toEqual([dir, file])
  })
})
