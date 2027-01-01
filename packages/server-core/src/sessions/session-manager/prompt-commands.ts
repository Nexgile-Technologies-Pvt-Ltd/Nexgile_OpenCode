/**
 * Built-in prompt commands (MSH-08): `/init`, `/review`, `/security-review`, `/create-skill`, `/batch`
 * and `/computer-use` (whose `<computer_use_setup>` block says how computer use is set up here).
 *
 * The chat shows the command as typed; the model gets the reference app's prompt for it, built by
 * `@nexgile/shared/slash-commands/prompt-commands`, plus where skills go and, for `/review`, the
 * change set the app read with git (never through a shell). `/security-review` gets its scanner
 * findings from the `security_scan` session tool.
 */

import { execFile } from 'child_process'
import { lstatSync } from '@nexgile/shared/utils/guarded-fs'
import { join } from 'path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import {
  buildPromptCommandMessage,
  formatReviewChangeSet,
  parseReviewArgs,
  type PromptCommandId,
  type ReviewChangeSet,
  type ReviewTarget,
} from '@nexgile/shared/slash-commands/prompt-commands'
import { parseSlashCommandText } from '@nexgile/shared/slash-commands'
import { gitProgramOf, gitRestsText } from '@nexgile/shared/git/own-programs'
import { COMPUTER_USE_OFF_MESSAGE, computerUseSetupBlock, parseComputerUseCommandArgs } from '@nexgile/shared/slash-commands/computer-use-command'
import { computerUsePlace, getComputerUseSettings } from '@nexgile/shared/computer-use'
import { PLAIN_NAMES } from '../../services/git'
import { resetSecurityScanCount } from './security-scan-tool'
import { translated } from './project-usage'
import { PROJECT_NEXGILE_SKILLS_DIR, globalNexgileSkillsDir } from '@nexgile/shared/skills'
import { readAsInGit } from '@nexgile/shared/agent/project-files'

/** Diff text the prompt carries at most; the agent runs the commands for the rest */
export const REVIEW_DIFF_MAX = 60_000
const GIT_TIMEOUT_MS = 15_000
const UNTRACKED_FILE_MAX = 20_000

export interface PromptCommandContext {
  /** The session the command runs in (a `/security-review` run restarts its scan count) */
  sessionId?: string
  /** The session's project folder (working directory) */
  projectRoot: string
  /** Whether the session has a project folder of its own (not the workspace folder) */
  hasProjectFolder: boolean
  /** Global skills folder (tests point it elsewhere) */
  globalSkillsDir?: string
  /** The session's plans folder (`/batch` writes its plan there for SubmitPlan) */
  plansDir?: string
  /** The session's permission mode (`/computer-use` says when Explore only lets it look) */
  permissionMode?: string
  /** `process.platform` (tests set another) */
  platform?: string
}

interface GitResult { ok: boolean; stdout: string; stderr: string }

function git(cwd: string, args: string[]): Promise<GitResult> {
  const program = gitProgramOf(cwd, args)
  if (program) return Promise.resolve({ ok: false, stdout: '', stderr: gitRestsText(program) })
  return new Promise(done => {
    execFile(programOnPath('git'), [...PLAIN_NAMES, ...args], { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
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
      const stat = lstatSync(full)
      if ((!stat.isFile() && !stat.isSymbolicLink()) || stat.size > UNTRACKED_FILE_MAX) {
        out += `diff --git a/${file} b/${file}\nnew file (${stat.size} bytes, not shown)\n`
        continue
      }
      const { mode, bytes } = readAsInGit(full)
      const text = bytes.toString('utf-8')
      if (text.includes('\u0000')) continue
      const body = text.split('\n').map(line => `+${line}`).join('\n')
      out += `diff --git a/${file} b/${file}\nnew file mode ${mode}\n--- /dev/null\n+++ b/${file}\n${body}\n`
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
  const program = gitProgramOf(root)
  if (program) return empty([], gitRestsText(program))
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

/** The prompt commands that work on the chat's project (`/create-skill` can write a global skill instead) */
export const PROJECT_PROMPT_COMMANDS: readonly PromptCommandId[] = ['init', 'review', 'security-review', 'batch']

/**
 * Why a prompt command cannot run in a chat without a project folder, or null. Without one, `/init`
 * had the agent go looking for a codebase: it read another project the person has (from the app's
 * project records) and planned to write AGENTS.md into it. A command file of the same name (a global
 * one may replace `/review`) still runs.
 */
export function promptCommandWithoutFolder(
  message: string,
  hasProjectFolder: boolean,
  hasCommandFile: (name: string) => boolean,
): string | null {
  if (hasProjectFolder) return null
  const name = parseSlashCommandText(message)?.name.toLowerCase()
  if (!name || !(PROJECT_PROMPT_COMMANDS as readonly string[]).includes(name) || hasCommandFile(name)) return null
  return translated(
    'chat.promptCommand.noFolder',
    `This chat has no project folder, so /${name} has nothing to work on. Choose your project with the folder button under the message box, then run /${name} again.`,
    { command: name },
  )
}

/** The message the model gets for a prompt command: the reference prompt plus what the app read */
export async function expandPromptCommand(command: PromptCommandId, args: string, ctx: PromptCommandContext): Promise<string> {
  const root = ctx.projectRoot
  const paths = {
    // New skills go to the Coding Agent's locations (NAM-06)
    projectSkillsDir: ctx.hasProjectFolder ? join(root, PROJECT_NEXGILE_SKILLS_DIR) : null,
    globalSkillsDir: ctx.globalSkillsDir ?? globalNexgileSkillsDir(),
    plansDir: ctx.plansDir ?? null,
  }
  const appContext: string[] = []
  if (command === 'computer-use') {
    // send-message already turned computer use on (or off) for the chat
    if (parseComputerUseCommandArgs(args).off) return `/computer-use off\n\n${COMPUTER_USE_OFF_MESSAGE}`
    const settings = getComputerUseSettings()
    appContext.push(computerUseSetupBlock({
      platform: ctx.platform ?? process.platform,
      mode: settings.mode,
      onInSettings: settings.enabled,
      readOnly: ctx.permissionMode === 'safe',
      ownScreen: computerUsePlace() === 'workspace',
    }))
  }
  if (command === 'security-review' && ctx.sessionId) resetSecurityScanCount(ctx.sessionId)
  if (command === 'review') {
    const parsed = parseReviewArgs(args)
    appContext.push(formatReviewChangeSet(await readChangeSet(root, parsed.target, parsed.ref)))
  }
  return buildPromptCommandMessage(command, args, paths, appContext)
}
