/**
 * AI commit message (KR-21): a prompt built from the staged changes, and the model's reply
 * cleaned into a Conventional Commits 1.0.0 message (https://www.conventionalcommits.org).
 */

import { git, gitOrThrow } from './git-exec'

export const CONVENTIONAL_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'] as const

/** `type(scope)!: subject` */
export const CONVENTIONAL_HEADER = new RegExp(`^(${CONVENTIONAL_TYPES.join('|')})(\\([^()\\r\\n]+\\))?!?: \\S.*$`)

/** Diff text sent to the model; larger diffs are cut (the file summary still lists every file). */
export const MAX_DIFF_CHARS = 16_000
const MAX_RECENT_SUBJECTS = 10

export interface CommitContext {
  branch: string | null
  /** `git diff --cached --stat` */
  stat: string
  diff: string
  diffTruncated: boolean
  recentSubjects: string[]
}

/** What the model sees of the staged changes. Throws when nothing is staged. */
export async function collectCommitContext(root: string): Promise<CommitContext> {
  const [stat, diff, log, branch] = await Promise.all([
    gitOrThrow(root, ['diff', '--cached', '--no-ext-diff', '--stat=100']),
    gitOrThrow(root, ['diff', '--cached', '--no-ext-diff', '--no-color', '-U3']),
    git(root, ['log', `-${MAX_RECENT_SUBJECTS}`, '--format=%s']),
    git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
  ])
  if (!stat.trim()) throw new Error('Stage the changes to describe first')
  return {
    branch: branch.stdout.trim() || null,
    stat: stat.trimEnd(),
    diff: diff.length > MAX_DIFF_CHARS ? diff.slice(0, MAX_DIFF_CHARS) : diff,
    diffTruncated: diff.length > MAX_DIFF_CHARS,
    recentSubjects: log.ok ? log.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [],
  }
}

export function buildCommitMessagePrompt(context: CommitContext): string {
  const sections = [
    'Write the git commit message for the staged changes below, in the Conventional Commits 1.0.0 format.',
    '',
    'Rules:',
    '- First line: <type>(<optional scope>): <subject>',
    `- <type> is one of: ${CONVENTIONAL_TYPES.join(', ')}`,
    '- The scope is optional: a short noun for the area changed, e.g. a package or module name.',
    '- Add "!" before the colon only for a breaking change.',
    '- Subject: imperative mood ("add", not "added"), starts lower case, no period at the end; the whole first line is at most 72 characters.',
    '- Add a body only if the subject cannot say enough: a blank line, then short lines (at most 72 characters) on what changed and why.',
    '- Describe only what the diff shows.',
    '- Reply with the commit message only: no code fences, quotes, labels or explanations.',
  ]
  if (context.branch) sections.push('', `Branch: ${context.branch}`)
  if (context.recentSubjects.length > 0) {
    sections.push('', 'Recent commit subjects in this repository (match their scopes and wording where it fits):')
    sections.push(...context.recentSubjects.map(subject => `- ${subject}`))
  }
  sections.push('', 'Staged files:', context.stat)
  sections.push('', context.diffTruncated ? `Staged diff (cut at ${MAX_DIFF_CHARS} characters):` : 'Staged diff:', context.diff.trimEnd())
  return sections.join('\n')
}

/**
 * Turns the model's reply into a commit message: drops reasoning blocks, code fences, labels and
 * quotes, starts at the first Conventional Commits header, and falls back to `chore: <first line>`
 * when the reply has none. Returns null for an empty reply.
 */
export function normalizeCommitMessage(reply: string | null | undefined): string | null {
  if (!reply) return null
  let text = reply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim()

  const fenced = /```[^\n]*\n([\s\S]*?)```/.exec(text)
  if (fenced) text = fenced[1]!.trim()
  text = text.replace(/^(?:commit message|message)\s*:\s*/i, '').trim()
  if (/^(["'`]).*\1$/s.test(text)) text = text.slice(1, -1).trim()

  const lines = text.split(/\r?\n/).map(line => line.trimEnd())
  let start = lines.findIndex(line => CONVENTIONAL_HEADER.test(line.trim()))
  let header: string
  if (start >= 0) {
    header = lines[start]!.trim()
  } else {
    start = lines.findIndex(line => line.trim())
    if (start < 0) return null
    const first = lines[start]!.trim().replace(/^[-*#>\s]+/, '')
    if (!first) return null
    header = `chore: ${first.charAt(0).toLowerCase()}${first.slice(1)}`
  }
  header = header.replace(/\.+$/, '')

  const body = lines
    .slice(start + 1)
    .join('\n')
    .replace(/```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return body ? `${header}\n\n${body}` : header
}
