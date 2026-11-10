/**
 * MSH-08 prompt commands: the change sets `/review` reads with git, `/security-review`'s scan and
 * the context `/init` and `/create-skill` get.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expandPromptCommand, readChangeSet, readInitContext } from './session-manager/prompt-commands'

const AWS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')
const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'prompt-cmd-'))
  dirs.push(dir)
  return dir
}

function write(root: string, file: string, content: string): void {
  mkdirSync(join(root, file, '..'), { recursive: true })
  writeFileSync(join(root, file), content)
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf-8' })
}

/** A repo with one commit, one staged change, one unstaged change and one untracked file */
function repo(): string {
  const root = tempDir()
  git(root, 'init', '-q', '-b', 'main')
  write(root, 'src/app.ts', 'export const a = 1\n')
  write(root, 'src/db.ts', 'export const q = 1\n')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'first')
  write(root, 'src/app.ts', 'export const a = 2 // STAGED-CHANGE\n')
  git(root, 'add', 'src/app.ts')
  write(root, 'src/db.ts', 'export const q = 2 // UNSTAGED-CHANGE\n')
  write(root, 'src/new.ts', 'export const n = 1 // UNTRACKED-FILE\n')
  return root
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('readChangeSet', () => {
  it('staged: only the staged changes', async () => {
    const set = await readChangeSet(repo(), 'staged')
    expect(set.files).toEqual(['M src/app.ts'])
    expect(set.diff).toContain('STAGED-CHANGE')
    expect(set.diff).not.toContain('UNSTAGED-CHANGE')
    expect(set.diff).not.toContain('UNTRACKED-FILE')
    expect(set.commands).toEqual(['git diff --cached'])
  })

  it('uncommitted: staged, unstaged and untracked', async () => {
    const set = await readChangeSet(repo(), 'uncommitted')
    expect(set.files).toEqual(['M src/app.ts', 'M src/db.ts', 'A src/new.ts (untracked)'])
    for (const marker of ['STAGED-CHANGE', 'UNSTAGED-CHANGE', 'UNTRACKED-FILE']) expect(set.diff).toContain(marker)
  })

  it('commit, unpushed and branch', async () => {
    const root = repo()
    git(root, 'commit', '-q', '-m', 'second')
    const commit = await readChangeSet(root, 'commit')
    expect(commit.files).toEqual(['M src/app.ts'])
    expect(commit.diff).toContain('second')
    expect((await readChangeSet(root, 'commit', 'nope123')).error).toBeTruthy()
    expect((await readChangeSet(root, 'unpushed')).error).toContain('no upstream')
    git(root, 'checkout', '-q', '-b', 'feature', 'HEAD~1')
    write(root, 'src/feature.ts', 'export const f = 1 // FEATURE\n')
    git(root, 'add', 'src/feature.ts')
    git(root, 'commit', '-q', '-m', 'feature')
    const branch = await readChangeSet(root, 'branch')
    expect(branch.files).toContain('A src/feature.ts')
    expect(branch.diff).toContain('FEATURE')
  })

  it('reports a folder that is not a git repository', async () => {
    expect((await readChangeSet(tempDir(), 'staged')).error).toBe('the project folder is not a git repository')
  })
})

describe('expandPromptCommand', () => {
  it('/review staged reviews only the staged diff', async () => {
    const prompt = await expandPromptCommand('review', 'staged', { projectRoot: repo(), hasProjectFolder: true })
    expect(prompt).toContain('<command name="review" target="staged">')
    expect(prompt).toContain('STAGED-CHANGE')
    expect(prompt).not.toContain('UNSTAGED-CHANGE')
  })

  it('/security-review quick lists scanner findings with severities', async () => {
    const root = repo()
    write(root, 'src/config.ts', `export const key = "${AWS_KEY}"\n`)
    const prompt = await expandPromptCommand('security-review', 'quick', { projectRoot: root, hasProjectFolder: true })
    expect(prompt).toContain('<command name="security-review" depth="quick">')
    expect(prompt).toContain('- [Critical] src/config.ts:1 (secret.aws-access-key)')
    expect(prompt).toContain('checked the whole project (4 files)')
    // A review target scans only its files
    const staged = await expandPromptCommand('security-review', 'staged', { projectRoot: root, hasProjectFolder: true })
    expect(staged).toContain('checked the files in the staged changes only')
    expect(staged).not.toContain('src/config.ts')
    expect(staged).toContain('<change_set>')
    // A folder scope
    const folder = await expandPromptCommand('security-review', 'src', { projectRoot: root, hasProjectFolder: true })
    expect(folder).toContain('- [Critical] src/config.ts:1')
  })

  it('/init knows whether AGENTS.md exists and which instruction files there are', async () => {
    const root = repo()
    write(root, 'CLAUDE.md', '# notes')
    expect(readInitContext(root)).toEqual({ agentsMd: null, instructionFiles: ['CLAUDE.md'], topLevel: ['CLAUDE.md', 'src/'] })
    const prompt = await expandPromptCommand('init', '', { projectRoot: root, hasProjectFolder: true })
    expect(prompt).toContain('The file starts with the line "# AGENTS.md".')
    write(root, 'AGENTS.md', '# AGENTS.md\n')
    expect(await expandPromptCommand('init', '', { projectRoot: root, hasProjectFolder: true })).toContain("improve the project's AGENTS.md")
  })

  it('/create-skill writes to the project or the global skills folder', async () => {
    const root = tempDir()
    const project = await expandPromptCommand('create-skill', '--from-chat', { projectRoot: root, hasProjectFolder: true, globalSkillsDir: '/g/skills' })
    expect(project).toContain(`${join(root, '.agents', 'skills')}/<slug>/SKILL.md`)
    const global = await expandPromptCommand('create-skill', 'x', { projectRoot: root, hasProjectFolder: false, globalSkillsDir: '/g/skills' })
    expect(global).toContain('/g/skills/<slug>/SKILL.md')
  })
})
