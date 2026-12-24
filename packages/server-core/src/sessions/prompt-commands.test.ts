/**
 * MSH-08 prompt commands: the change sets `/review` reads with git, the messages the model gets,
 * and the `security_scan` tool `/security-review` calls.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expandPromptCommand, readChangeSet } from './session-manager/prompt-commands'
import { runSecurityScanForAgent } from './session-manager/security-scan-tool'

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

  it("a file's name in any script stands as it is, with its text", async () => {
    const root = repo()
    writeFileSync(join(root, 'src', '订单说明.md'), '优惠券\n')
    const set = await readChangeSet(root, 'uncommitted')
    expect(set.files).toContain('A src/订单说明.md (untracked)')
    expect(set.diff).toContain('优惠券')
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
  it('/review staged sends the reference prompt and the staged diff the app read', async () => {
    const prompt = await expandPromptCommand('review', 'staged', { projectRoot: repo(), hasProjectFolder: true })
    expect(prompt).toStartWith('/review staged\n\n<command name="review">\nDescription: Review code changes [uncommitted, staged, unpushed, branch, commit, pr]')
    expect(prompt).toContain('<app_change_set>')
    expect(prompt).toContain('STAGED-CHANGE')
    expect(prompt).not.toContain('UNSTAGED-CHANGE')
  })

  it('/security-review sends the reference prompt; the scan is the security_scan tool', async () => {
    const prompt = await expandPromptCommand('security-review', 'staged quick', { projectRoot: repo(), hasProjectFolder: true })
    expect(prompt).toContain('<command name="security-review">')
    expect(prompt).toContain('call security_scan exactly ONCE')
    expect(prompt).not.toContain('<app_change_set>')
  })

  it('/init sends the reference prompt', async () => {
    const prompt = await expandPromptCommand('init', '', { projectRoot: repo(), hasProjectFolder: true })
    expect(prompt).toContain('Please analyze this codebase and create an AGENTS.md file containing:')
  })

  it('/create-skill names the project or the global skills folder', async () => {
    const root = tempDir()
    const project = await expandPromptCommand('create-skill', '--from-chat', { projectRoot: root, hasProjectFolder: true, globalSkillsDir: '/g/skills' })
    expect(project).toContain(`this project's skills are in ${join(root, '.nexgile', 'skills')}`)
    const global = await expandPromptCommand('create-skill', 'x', { projectRoot: root, hasProjectFolder: false, globalSkillsDir: '/g/skills' })
    expect(global).toContain('this chat has no project folder')
    expect(global).toContain('global ones are in /g/skills')
  })

  it('/computer-use sends the task with how computer use is set up on this computer', async () => {
    const root = tempDir()
    const prompt = await expandPromptCommand('computer-use', 'open Calculator and add 2 and 3', { projectRoot: root, hasProjectFolder: false, platform: 'win32', permissionMode: 'ask' })
    expect(prompt).toStartWith('/computer-use open Calculator and add 2 and 3\n\n<command name="computer-use">')
    expect(prompt).toContain('open Calculator and add 2 and 3\n</command>')
    expect(prompt).toContain('<computer_use_setup>')
    // The test config has Settings > Computer use off: only this chat has it
    expect(prompt).toContain('on for this chat only')
    expect(prompt).toContain('Mode: background windows')
    expect(prompt).toContain('Start-Process calc')
    expect(prompt).not.toContain('blocks clicking and typing')
    // Explore only looks
    const explore = await expandPromptCommand('computer-use', 'x', { projectRoot: root, hasProjectFolder: false, platform: 'darwin', permissionMode: 'safe' })
    expect(explore).toContain('blocks clicking and typing')
    expect(explore).toContain('open -a')
  })

  it('/computer-use off only asks the model to confirm', async () => {
    const prompt = await expandPromptCommand('computer-use', 'off', { projectRoot: tempDir(), hasProjectFolder: false })
    expect(prompt).toStartWith('/computer-use off\n\nThe user ran /computer-use off')
    expect(prompt).not.toContain('<command name="computer-use">')
  })
})

describe('security_scan', () => {
  it('scans the staged diff and allows 4 scans per /security-review run', async () => {
    const root = repo()
    write(root, 'src/config.ts', `export const key = "${AWS_KEY}"\n`)
    git(root, 'add', 'src/config.ts')
    const sessionId = `s-${Date.now()}`
    await expandPromptCommand('security-review', 'staged', { sessionId, projectRoot: root, hasProjectFolder: true })
    const first = runSecurityScanForAgent(sessionId, root, { scope: 'staged' })
    expect(first.ok && first.text).toContain('"rule": "secret.aws-access-key"')
    expect(first.ok && first.text).toContain('<untrusted_scanner_output>')
    for (let i = 0; i < 3; i++) runSecurityScanForAgent(sessionId, root, { scope: 'staged' })
    const fifth = runSecurityScanForAgent(sessionId, root, { scope: 'staged' })
    expect(fifth.ok && fifth.text).toContain('call_limit_reached')
    // A new run starts the count again
    await expandPromptCommand('security-review', 'staged', { sessionId, projectRoot: root, hasProjectFolder: true })
    const again = runSecurityScanForAgent(sessionId, root, { scope: 'staged' })
    expect(again.ok && again.text).toContain('"status": "ok"')
    expect(runSecurityScanForAgent(sessionId, root, { scope: 'pr' })).toEqual({ ok: false, error: expect.stringContaining('Unknown scope') })
  })
})
