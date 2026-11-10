/**
 * Built-in prompt commands (MSH-08): `/init`, `/review`, `/security-review`, `/create-skill`.
 *
 * The chat shows the command as typed; the model gets the prompt built by
 * `@nexgile/shared/slash-commands/prompt-commands`, filled in here with what the app found in the
 * project: the change set to review (read with git, never through a shell), the built-in
 * scanner's findings, the project's instruction files and where skills go.
 */

import { execFile } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import {
  REVIEW_TARGETS,
  buildCreateSkillPrompt,
  buildInitPrompt,
  buildReviewPrompt,
  buildSecurityReviewPrompt,
  describeReviewTarget,
  parseCreateSkillArgs,
  parseReviewArgs,
  parseSecurityReviewArgs,
  type InitContext,
  type PromptCommandId,
  type ReviewChangeSet,
  type ReviewTarget,
  type SecurityScanSummary,
} from '@nexgile/shared/slash-commands/prompt-commands'
import { scanProjectCode } from '@nexgile/shared/security-scan/code-scan'
import { GLOBAL_AGENT_SKILLS_DIR, PROJECT_AGENT_SKILLS_DIR } from '@nexgile/shared/skills'

/** Diff text the prompt carries at most; the agent runs the commands for the rest */
export const REVIEW_DIFF_MAX = 60_000
const GIT_TIMEOUT_MS = 15_000
const UNTRACKED_FILE_MAX = 20_000

export interface PromptCommandContext {
  /** The session's project folder (working directory) */
  projectRoot: string
  /** Whether the session has a project folder of its own (not the workspace folder) */
  hasProjectFolder: boolean
  /** Global skills folder (tests point it elsewhere) */
  globalSkillsDir?: string
}

interface GitResult { ok: boolean; stdout: string; stderr: string }

function git(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise(done => {
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      done({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? ''
}

function nameStatusLines(output: string): string[] {
  return output.split('\n').map(line => line.trim()).filter(Boolean).map(line => line.replace(/\t+/g, ' '))
}

/** Files of name-status lines ("M\tpath", "R100\told\tnew") */
function filesOf(lines: string[]): string[] {
  return lines.map(line => {
    const parts = line.split(' ')
    return parts[parts.length - 1]!
  })
}

/** The default branch to compare a branch against */
async function defaultBranch(cwd: string): Promise<string | null> {
  const head = await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  if (head.ok && firstLine(head.stdout)) return firstLine(head.stdout)
  for (const candidate of ['origin/main', 'origin/master', 'main', 'master']) {
    if ((await git(cwd, ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`])).ok) return candidate
  }
  return null
}

function untrackedDiff(root: string, files: string[], budget: number): string {
  let out = ''
  for (const file of files) {
    if (out.length >= budget) break
    try {
      const full = join(root, file)
      const stat = statSync(full)
      if (!stat.isFile() || stat.size > UNTRACKED_FILE_MAX) {
        out += `diff --git a/${file} b/${file}\nnew file (${stat.size} bytes, not shown)\n`
        continue
      }
      const text = readFileSync(full, 'utf-8')
      if (text.includes('\u0000')) continue
      const body = text.split('\n').map(line => `+${line}`).join('\n')
      out += `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n${body}\n`
    } catch {
      // gone since git listed it
    }
  }
  return out
}

function capDiff(diff: string): { diff: string; diffTruncated: boolean } {
  if (diff.length <= REVIEW_DIFF_MAX) return { diff, diffTruncated: false }
  const cut = diff.lastIndexOf('\n', REVIEW_DIFF_MAX)
  return { diff: diff.slice(0, cut > 0 ? cut : REVIEW_DIFF_MAX), diffTruncated: true }
}

/** Read a review target's change set with git */
export async function readChangeSet(root: string, target: ReviewTarget, ref?: string): Promise<ReviewChangeSet> {
  const base = { target, ...(ref ? { ref } : {}) }
  const empty = (commands: string[], error?: string): ReviewChangeSet => ({ ...base, commands, files: [], diff: '', diffTruncated: false, ...(error ? { error } : {}) })
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree'])
  if (!inside.ok || firstLine(inside.stdout) !== 'true') {
    return empty([], 'the project folder is not a git repository')
  }
  const hasHead = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok

  switch (target) {
    case 'uncommitted': {
      const commands = hasHead ? ['git status', 'git diff HEAD'] : ['git status', 'git diff --cached']
      const tracked = await git(root, hasHead ? ['diff', '--name-status', 'HEAD'] : ['diff', '--cached', '--name-status'])
      const untracked = await git(root, ['ls-files', '--others', '--exclude-standard'])
      const diff = await git(root, hasHead ? ['diff', 'HEAD'] : ['diff', '--cached'])
      const untrackedFiles = untracked.stdout.split('\n').map(f => f.trim()).filter(Boolean)
      const files = [...nameStatusLines(tracked.stdout), ...untrackedFiles.map(f => `A ${f} (untracked)`)]
      const text = diff.stdout + untrackedDiff(root, untrackedFiles, REVIEW_DIFF_MAX - diff.stdout.length)
      return { ...base, commands, files, ...capDiff(text) }
    }
    case 'staged': {
      const names = await git(root, ['diff', '--cached', '--name-status'])
      const diff = await git(root, ['diff', '--cached'])
      if (!names.ok) return empty(['git diff --cached'], firstLine(names.stderr) || 'git diff failed')
      return { ...base, commands: ['git diff --cached'], files: nameStatusLines(names.stdout), ...capDiff(diff.stdout) }
    }
    case 'unpushed': {
      const upstream = await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
      if (!upstream.ok) return empty(['git log @{upstream}..HEAD'], 'this branch has no upstream branch, so nothing counts as unpushed')
      const range = `${firstLine(upstream.stdout)}...HEAD`
      const names = await git(root, ['diff', '--name-status', range])
      const diff = await git(root, ['diff', range])
      return { ...base, commands: [`git log ${firstLine(upstream.stdout)}..HEAD`, `git diff ${range}`], files: nameStatusLines(names.stdout), ...capDiff(diff.stdout) }
    }
    case 'branch': {
      const branch = await defaultBranch(root)
      if (!branch) return empty([], 'no default branch (main or master) was found to compare with')
      const mergeBase = await git(root, ['merge-base', 'HEAD', branch])
      if (!mergeBase.ok) return empty([], `this branch has no common history with ${branch}`)
      const baseSha = firstLine(mergeBase.stdout)
      const names = await git(root, ['diff', '--name-status', baseSha])
      const diff = await git(root, ['diff', baseSha])
      return { ...base, commands: [`git diff $(git merge-base HEAD ${branch})`], files: nameStatusLines(names.stdout), ...capDiff(diff.stdout) }
    }
    case 'commit': {
      const commit = ref ?? 'HEAD'
      if (!hasHead) return empty([], 'the repository has no commits yet')
      const names = await git(root, ['show', '--name-status', '--format=', '--end-of-options', commit])
      if (!names.ok) return empty([`git show ${commit}`], firstLine(names.stderr) || `${commit} is not a commit`)
      const diff = await git(root, ['show', '--end-of-options', commit])
      return { ...base, commands: [`git show ${commit}`], files: nameStatusLines(names.stdout), ...capDiff(diff.stdout) }
    }
    case 'pr':
      return empty(ref ? [`gh pr view ${ref}`, `gh pr diff ${ref}`] : ['gh pr view', 'gh pr diff'])
  }
}

/** `/security-review`'s scan: a review target scans its changed files, a path that path, else the project */
async function securityScan(root: string, scope: string): Promise<{ scan: SecurityScanSummary; changeSet?: ReviewChangeSet }> {
  const first = scope.split(/\s+/)[0]?.toLowerCase() ?? ''
  if ((REVIEW_TARGETS as readonly string[]).includes(first) && first !== 'pr') {
    const changeSet = await readChangeSet(root, first as ReviewTarget, scope.split(/\s+/)[1])
    const files = filesOf(changeSet.files).map(f => f.replace(/ \(untracked\)$/, ''))
    const result = scanProjectCode(root, { files })
    const label = describeReviewTarget(changeSet.target, changeSet.ref)
    return {
      changeSet,
      scan: { scope: `the files in ${label}`, fileCount: result.fileCount, findings: result.findings, omitted: result.omitted, ...(changeSet.error ? { error: changeSet.error } : {}) },
    }
  }
  if (scope) {
    const target = resolve(root, scope)
    const rel = relative(root, target)
    if (!rel.startsWith('..') && existsSync(target)) {
      if (statSync(target).isFile()) {
        const result = scanProjectCode(root, { files: [rel] })
        return { scan: { scope: rel, fileCount: result.fileCount, findings: result.findings, omitted: result.omitted } }
      }
      const result = scanProjectCode(target)
      const prefix = rel ? `${rel.split('\\').join('/')}/` : ''
      return {
        scan: {
          scope: rel ? `the folder ${rel}` : 'the whole project',
          fileCount: result.fileCount,
          findings: result.findings.map(f => ({ ...f, file: prefix + f.file })),
          omitted: result.omitted,
        },
      }
    }
  }
  const result = scanProjectCode(root)
  return { scan: { scope: result.truncated ? 'the first files of the project' : 'the whole project', fileCount: result.fileCount, findings: result.findings, omitted: result.omitted } }
}

const INSTRUCTION_FILES = ['CLAUDE.md', 'GEMINI.md', '.cursorrules', '.cursor/rules', '.github/copilot-instructions.md', '.windsurfrules', '.clinerules', '.roo/rules', '.nexgile/steering']

export function readInitContext(root: string): InitContext {
  const agentsMd = existsSync(join(root, 'AGENTS.md')) ? 'AGENTS.md' : null
  const instructionFiles = INSTRUCTION_FILES.filter(file => existsSync(join(root, file)))
  let topLevel: string[] = []
  try {
    topLevel = readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.name !== '.git' && entry.name !== 'node_modules')
      .map(entry => (entry.isDirectory() ? `${entry.name}/` : entry.name))
      .sort()
      .slice(0, 80)
  } catch {
    // unreadable folder: the agent explores it itself
  }
  return { agentsMd, instructionFiles, topLevel }
}

/** The message the model gets for a prompt command */
export async function expandPromptCommand(command: PromptCommandId, args: string, ctx: PromptCommandContext): Promise<string> {
  const root = ctx.projectRoot
  switch (command) {
    case 'init':
      return buildInitPrompt(args, readInitContext(root))
    case 'review': {
      const parsed = parseReviewArgs(args)
      return buildReviewPrompt(parsed, await readChangeSet(root, parsed.target, parsed.ref))
    }
    case 'security-review': {
      const parsed = parseSecurityReviewArgs(args)
      let found: Awaited<ReturnType<typeof securityScan>>
      try {
        found = await securityScan(root, parsed.scope)
      } catch (error) {
        found = { scan: { scope: parsed.scope || 'the project', fileCount: 0, findings: [], omitted: 0, error: error instanceof Error ? error.message : String(error) } }
      }
      return buildSecurityReviewPrompt(parsed, found.scan, found.changeSet)
    }
    case 'create-skill':
      return buildCreateSkillPrompt(parseCreateSkillArgs(args), {
        projectSkillsDir: ctx.hasProjectFolder ? join(root, PROJECT_AGENT_SKILLS_DIR) : null,
        globalSkillsDir: ctx.globalSkillsDir ?? GLOBAL_AGENT_SKILLS_DIR,
      })
  }
}
