/**
 * PRJ-01 "Before you start": the folder check behind the New project form.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { checkProjectFolder, findGitRoot, folderCheckBlocksCreate, probeGit, type GitProbe } from './project-folder-check'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'folder-check-'))
})

afterEach(() => {
  try { chmodSync(join(dir, 'locked'), 0o755) } catch { /* not made */ }
  rmSync(dir, { recursive: true, force: true })
})

const gitOk: GitProbe = async () => ({ unavailable: false, ok: true, stderr: '' })

describe('checkProjectFolder', () => {
  it('passes a readable folder that is not a repository, without running git', async () => {
    let gitRuns = 0
    const check = await checkProjectFolder(dir, async () => { gitRuns++; return { unavailable: false, ok: true, stderr: '' } })
    expect(check).toMatchObject({ path: dir, readable: true, isGitRepository: false, problems: [] })
    expect(folderCheckBlocksCreate(check)).toBe(false)
    expect(gitRuns).toBe(0)
  })

  it('reports a missing folder and blocks Create', async () => {
    const check = await checkProjectFolder(join(dir, 'nope'), gitOk)
    expect(check.readable).toBe(false)
    expect(check.problems.map(p => p.code)).toEqual(['missing'])
    expect(folderCheckBlocksCreate(check)).toBe(true)
  })

  it('reports a file given as the folder', async () => {
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'x')
    const check = await checkProjectFolder(file, gitOk)
    expect(check.problems.map(p => p.code)).toEqual(['not-directory'])
    expect(folderCheckBlocksCreate(check)).toBe(true)
  })

  it('reports an empty or relative path', async () => {
    expect((await checkProjectFolder('', gitOk)).problems.map(p => p.code)).toEqual(['not-absolute'])
    expect((await checkProjectFolder('some/relative', gitOk)).problems.map(p => p.code)).toEqual(['not-absolute'])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports a folder that cannot be listed', async () => {
    const locked = join(dir, 'locked')
    mkdirSync(locked)
    chmodSync(locked, 0o000)
    const check = await checkProjectFolder(locked, gitOk)
    expect(check.problems.map(p => p.code)).toEqual(['not-readable'])
    expect(folderCheckBlocksCreate(check)).toBe(true)
  })

  it('Check again sees a folder that was fixed since', async () => {
    const later = join(dir, 'later')
    expect((await checkProjectFolder(later, gitOk)).readable).toBe(false)
    mkdirSync(later)
    expect((await checkProjectFolder(later, gitOk)).readable).toBe(true)
  })

  it('a repository whose git cannot run is a warning, not a blocker', async () => {
    mkdirSync(join(dir, '.git'))
    const check = await checkProjectFolder(dir, async () => ({ unavailable: true, ok: false, stderr: 'spawn git ENOENT' }))
    expect(check.isGitRepository).toBe(true)
    expect(check.problems.map(p => p.code)).toEqual(['git-unavailable'])
    expect(folderCheckBlocksCreate(check)).toBe(false)
  })

  it('keeps git\'s own message when git refuses the repository', async () => {
    mkdirSync(join(dir, '.git'))
    const check = await checkProjectFolder(dir, async () => ({ unavailable: false, ok: false, stderr: 'fatal: detected dubious ownership' }))
    expect(check.problems).toEqual([{ code: 'git-error', detail: 'fatal: detected dubious ownership' }])
  })

  it('treats a subfolder of a repository as a repository', async () => {
    mkdirSync(join(dir, '.git'))
    mkdirSync(join(dir, 'pkg'))
    expect(findGitRoot(join(dir, 'pkg'))).toBe(dir)
    expect((await checkProjectFolder(join(dir, 'pkg'), gitOk)).isGitRepository).toBe(true)
  })
})

describe('probeGit (real git)', () => {
  let hasGit = true
  try { execFileSync('git', ['--version']) } catch { hasGit = false }

  it.skipIf(!hasGit)('accepts a real repository', async () => {
    execFileSync('git', ['init', '-q', dir])
    const check = await checkProjectFolder(dir, probeGit)
    expect(check).toMatchObject({ readable: true, isGitRepository: true, problems: [] })
  })
})
