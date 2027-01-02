import { existsSync, realpathSync, statSync } from '../utils/guarded-fs.ts';
import { dirname, join, relative, resolve } from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { gitProgramOf } from '../git/own-programs.ts';
import {
  escapePromptXmlAttr,
  redactPromptUrlCredentials,
  sanitizePromptBody,
  sanitizePromptLine,
} from './prompt-sanitize.ts';

const DEVELOPER_CONTEXT_TAGS = ['developer_context'] as const;
const MAX_CHANGED_FILE_SAMPLE = 20;
const GIT_TIMEOUT_MS = 700;
/** Asked ahead, Git holds up nobody else, so it may take longer (a `status` of a very large repository). */
const GIT_AHEAD_TIMEOUT_MS = 1500;
/** Where a `status` took longer twice in a row, the next messages do without: each of them would wait for it in vain. */
const SLOW_STATUS_TIMES = 2;
const SLOW_STATUS_REST_MS = 10 * 60_000;
const slowStatus = new Map<string, { times: number; until: number }>();

/**
 * What Git answered to the questions of this file, asked ahead (`askGitAhead`), by folder and arguments. Null is an answer too:
 * there is none (no `origin`, no upstream).
 */
export type GitAnswers = ReadonlyMap<string, string | null>;

const TOPLEVEL = ['rev-parse', '--show-toplevel'];
const ORIGIN = ['remote', 'get-url', 'origin'];
const DEFAULT_BRANCH = ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'];
const BRANCH = ['branch', '--show-current'];
const HEAD_COMMIT = ['rev-parse', '--short', 'HEAD'];
const UPSTREAM = ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'];
const STATUS = ['status', '--porcelain=v1', '--branch', '--untracked-files=all'];
/** How many commits the local copy of the default branch is behind `origin`. */
const behindArgs = (branch: string) => ['rev-list', '--count', `refs/heads/${branch}..refs/remotes/origin/${branch}`];

export interface GitDeveloperContextIdentity {
  repoRoot: string;
  repoParent: string;
  selectedWorkingDirectory: string;
  selectedPathWithinRepo: string;
  originUrl?: string;
  defaultBranch?: string;
}

export interface GitDeveloperContextStatus {
  branch?: string;
  detachedHead?: string;
  upstream?: string;
  worktreeState: 'clean' | 'dirty' | 'unknown';
  stagedFiles: number;
  unstagedFiles: number;
  untrackedFiles: number;
  ahead?: number;
  behind?: number;
  /** The local copy of the default branch, when `origin` is ahead of it: a fetch does not move it. */
  staleDefaultBranch?: { branch: string; behind: number };
  changedFilesSample: string[];
}

export type GitDeveloperContextSnapshot = GitDeveloperContextIdentity & GitDeveloperContextStatus;

/** Return the nearest git worktree root for a directory, or null outside git. */
export function findGitRepositoryRoot(workingDirectory?: string): string | null {
  if (!workingDirectory) return null;

  let current: string;
  try {
    const resolved = resolve(workingDirectory);
    const stat = statSync(resolved);
    current = stat.isDirectory() ? resolved : dirname(resolved);
  } catch {
    return null;
  }

  while (true) {
    if (existsSync(join(current, '.git'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function collectGitDeveloperContext(workingDirectory?: string): GitDeveloperContextSnapshot | null {
  const identity = collectGitDeveloperIdentity(workingDirectory, true);
  if (!identity) return null;
  return {
    ...identity,
    ...collectGitDeveloperStatus(identity.repoRoot),
  };
}

function collectGitDeveloperIdentity(
  workingDirectory: string | undefined,
  includeRemoteDetails: boolean,
  answers?: GitAnswers,
): GitDeveloperContextIdentity | null {
  const discoveredRoot = findGitRepositoryRoot(workingDirectory);
  if (!discoveredRoot || !workingDirectory) return null;

  const selectedWorkingDirectory = realPathOrResolve(workingDirectory);
  const gitRoot = runGit(selectedWorkingDirectory, TOPLEVEL, answers) ?? discoveredRoot;
  const repoRoot = realPathOrResolve(gitRoot);
  const repoParent = dirname(repoRoot);
  const selectedPathWithinRepo = normalizeRelativePath(relative(repoRoot, selectedWorkingDirectory)) || '.';

  if (!includeRemoteDetails) {
    return {
      repoRoot,
      repoParent,
      selectedWorkingDirectory,
      selectedPathWithinRepo,
    };
  }

  const originRaw = runGit(repoRoot, ORIGIN, answers);
  const originUrl = originRaw ? redactPromptUrlCredentials(originRaw) : undefined;
  const defaultBranch = normalizeDefaultBranch(
    runGit(repoRoot, DEFAULT_BRANCH, answers)
  );

  return {
    repoRoot,
    repoParent,
    selectedWorkingDirectory,
    selectedPathWithinRepo,
    originUrl,
    defaultBranch,
  };
}

function collectGitDeveloperStatus(repoRoot: string, answers?: GitAnswers): GitDeveloperContextStatus {
  const output = runGit(repoRoot, STATUS, answers);
  const { branch, upstream } = output === null
    // The repository is too large for a quick status: its branch is still known at once
    ? { branch: runGit(repoRoot, BRANCH, answers) || undefined, upstream: runGit(repoRoot, UPSTREAM, answers) || undefined }
    : branchOfStatus(output);
  const detachedHead = branch ? undefined : runGit(repoRoot, HEAD_COMMIT, answers) || undefined;

  return {
    branch,
    detachedHead,
    upstream,
    staleDefaultBranch: staleDefaultBranch(repoRoot, answers),
    ...parseStatus(output),
  };
}

/**
 * The branch and its upstream from the first line of `status --porcelain=v1 --branch`, which Git never translates: `## feature`,
 * `## feature...origin/main [ahead 1, behind 2]`, `## feature...origin/gone [gone]`, `## No commits yet on main`, `## HEAD (no branch)`.
 * No branch name holds two dots after each other, a space or a bracket.
 */
export function branchOfStatus(output: string): { branch?: string; upstream?: string } {
  const head = /^## (?:No commits yet on )?(.*)$/m.exec(output)?.[1] ?? '';
  if (!head || head === 'HEAD (no branch)') return {};
  const [names = '', track = ''] = head.split(' ');
  const [branch, upstream] = names.split('...');
  return { branch: branch || undefined, upstream: track === '[gone]' ? undefined : upstream || undefined };
}

function staleDefaultBranch(repoRoot: string, answers?: GitAnswers): GitDeveloperContextStatus['staleDefaultBranch'] {
  const branch = normalizeDefaultBranch(runGit(repoRoot, DEFAULT_BRANCH, answers));
  if (!branch) return undefined;
  const behind = Number(runGit(repoRoot, behindArgs(branch), answers) ?? 0);
  return behind > 0 ? { branch, behind } : undefined;
}

export function formatStableGitDeveloperContext(workingDirectory?: string, answers?: GitAnswers): string | null {
  const ctx = collectGitDeveloperIdentity(workingDirectory, true, answers);
  if (!ctx) return null;

  const lines = [
    `<developer_context kind="git_repository" scope="stable">`,
    `repoRoot: ${line(ctx.repoRoot)}`,
    `repoParent: ${line(ctx.repoParent)}`,
    `selectedWorkingDirectory: ${line(ctx.selectedWorkingDirectory)}`,
    `selectedPathWithinRepo: ${line(ctx.selectedPathWithinRepo)}`,
  ];
  if (ctx.originUrl) lines.push(`origin: ${line(ctx.originUrl)}`);
  if (ctx.defaultBranch) lines.push(`defaultBranch: ${line(ctx.defaultBranch)}`);

  lines.push('', 'Guidance:');
  lines.push('- Treat uncommitted changes as user work; inspect before overwriting.');
  lines.push('- Prefer minimal, reviewable diffs.');
  lines.push('- Read the root CLAUDE.md/AGENTS.md first, then path-specific context files when relevant.');
  lines.push('- Update the nearest CLAUDE.md/AGENTS.md when behavior or conventions change.');
  lines.push('- Do not switch branches, reset, rebase, force-push, or delete work unless explicitly requested.');
  lines.push('- When creating a git worktree, create it as a sibling of repoRoot inside repoParent unless the user explicitly asks for another location.');
  if (ctx.defaultBranch) {
    // A checkout that a tool made (a cloud workspace's above all) fetches but never pulls: its own default branch is
    // the one of the day it was cloned, and a comparison with it tells everybody's work since as this branch's.
    const remote = `origin/${line(ctx.defaultBranch)}`;
    lines.push(`- To say what a branch changes or what is new, compare with \`${remote}\` (\`git diff ${remote}...\`), not with the local \`${line(ctx.defaultBranch)}\`: a fetch does not move the local branch, so it may be old.`);
  }
  lines.push('- Before committing, check status and include the configured co-author trailer when required.');
  lines.push('</developer_context>');

  return lines.join('\n');
}

/**
 * The volatile git block. `isIgnored` (absolute path) leaves files the agent ignore files exclude
 * out of `changedFilesSample`, so their names do not reach the model (QA 2026-11-10 item 1).
 */
export function formatVolatileGitDeveloperContext(
  workingDirectory?: string,
  isIgnored?: (absolutePath: string) => boolean,
  answers?: GitAnswers,
): string | null {
  const identity = collectGitDeveloperIdentity(workingDirectory, false, answers);
  if (!identity) return null;
  const ctx = collectGitDeveloperStatus(identity.repoRoot, answers);
  if (isIgnored) {
    ctx.changedFilesSample = ctx.changedFilesSample.filter((entry) =>
      // A rename reads `old -> new`; leave it out when either side is ignored.
      !entry.split(' -> ').some((file) => {
        const unquoted = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file;
        try {
          return isIgnored(join(identity.repoRoot, unquoted));
        } catch {
          return false;
        }
      }));
  }

  const lines = [
    `<developer_context kind="git_repository" scope="volatile">`,
  ];
  if (ctx.branch) {
    lines.push(`branch: ${line(ctx.branch)}`);
  } else if (ctx.detachedHead) {
    lines.push(`branch: detached@${line(ctx.detachedHead)}`);
  }
  if (ctx.upstream) lines.push(`upstream: ${line(ctx.upstream)}`);
  if (typeof ctx.ahead === 'number') lines.push(`ahead: ${ctx.ahead}`);
  if (typeof ctx.behind === 'number') lines.push(`behind: ${ctx.behind}`);
  if (ctx.staleDefaultBranch) {
    const { branch, behind } = ctx.staleDefaultBranch;
    lines.push(`localDefaultBranch: ${line(branch)} is ${behind} commit${behind === 1 ? '' : 's'} behind origin/${line(branch)}`);
  }
  if (ctx.worktreeState === 'unknown') {
    lines.push('worktreeState: unknown (not read before this message; run git status when you need it)');
  } else {
    lines.push(`worktreeState: ${ctx.worktreeState}`);
    lines.push(`stagedFiles: ${ctx.stagedFiles}`);
    lines.push(`unstagedFiles: ${ctx.unstagedFiles}`);
    lines.push(`untrackedFiles: ${ctx.untrackedFiles}`);
  }

  if (ctx.changedFilesSample.length > 0) {
    lines.push('changedFilesSample:');
    for (const file of ctx.changedFilesSample.slice(0, MAX_CHANGED_FILE_SAMPLE)) {
      lines.push(`- ${line(file)}`);
    }
  }

  lines.push('</developer_context>');
  return lines.join('\n');
}

const asked = (cwd: string, args: readonly string[]) => `${cwd}\0${args.join('\0')}`;

// --no-optional-locks: this runs before each message and is stopped after GIT_TIMEOUT_MS. A `git status` holds
// index.lock while it looks for untracked files; one stopped there can leave the lock, and it makes a commit that
// runs at the same moment fail.
const gitArgs = (cwd: string, args: readonly string[]) => ['--no-optional-locks', '-c', 'core.quotePath=false', '-C', cwd, ...args];
const GIT_OPTIONS = { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true } as const;

/** The answer given ahead, or Git's own now: the process waits for it, for as long as Git takes. */
function runGit(cwd: string, args: readonly string[], answers?: GitAnswers): string | null {
  const known = answers?.get(asked(cwd, args));
  if (known !== undefined) return known;
  if (gitProgramOf(cwd, args)) return null;
  const result = spawnSync(programOnPath('git'), gitArgs(cwd, args), GIT_OPTIONS);
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim() || null;
}

function noteStatus(root: string, isTooSlow: boolean): void {
  if (!isTooSlow) {
    slowStatus.delete(root);
    return;
  }
  const times = (slowStatus.get(root)?.times ?? 0) + 1;
  slowStatus.set(root, { times, until: times >= SLOW_STATUS_TIMES ? Date.now() + SLOW_STATUS_REST_MS : 0 });
}

/**
 * Asks Git everything that the blocks of this file say of a folder, at the same time and without holding up the process: ten questions
 * one after the other took over half a second in a cloud workspace, where each Git runs in a sandbox, and stopped everybody's work there.
 * Whatever went wrong is no answer, as with `runGit`; nor is what Git could start a program for in a folder that nobody trusts.
 */
export async function askGitAhead(workingDirectory?: string): Promise<GitAnswers> {
  const answers = new Map<string, string | null>();
  const discoveredRoot = findGitRepositoryRoot(workingDirectory);
  if (!discoveredRoot || !workingDirectory) return answers;
  const ask = (cwd: string, args: readonly string[]) => new Promise<string | null>((resolve) => {
    if (gitProgramOf(cwd, args)) return resolve(null);
    if (args === STATUS && (slowStatus.get(cwd)?.until ?? 0) > Date.now()) {
      answers.set(asked(cwd, args), null);
      return resolve(null);
    }
    execFile(programOnPath('git'), gitArgs(cwd, args), { ...GIT_OPTIONS, timeout: GIT_AHEAD_TIMEOUT_MS }, (error, stdout) => {
      if (args === STATUS) noteStatus(cwd, error?.killed === true);
      const answer = error ? null : stdout.trim() || null;
      answers.set(asked(cwd, args), answer);
      resolve(answer);
    });
  });
  const root = realPathOrResolve(discoveredRoot);
  await Promise.all([
    ask(realPathOrResolve(workingDirectory), TOPLEVEL),
    ask(root, ORIGIN),
    ask(root, STATUS).then(async (status) => {
      const [branch] = status === null ? await Promise.all([ask(root, BRANCH), ask(root, UPSTREAM)]) : [branchOfStatus(status).branch];
      if (!branch) await ask(root, HEAD_COMMIT);
    }),
    ask(root, DEFAULT_BRANCH).then((ref) => {
      const branch = normalizeDefaultBranch(ref);
      return branch ? ask(root, behindArgs(branch)) : null;
    }),
  ]);
  return answers;
}

function parseStatus(statusOutput: string | null): Pick<GitDeveloperContextStatus,
  'worktreeState' | 'stagedFiles' | 'unstagedFiles' | 'untrackedFiles' | 'ahead' | 'behind' | 'changedFilesSample'
> {
  if (statusOutput === null) {
    return {
      worktreeState: 'unknown',
      stagedFiles: 0,
      unstagedFiles: 0,
      untrackedFiles: 0,
      changedFilesSample: [],
    };
  }

  let stagedFiles = 0;
  let unstagedFiles = 0;
  let untrackedFiles = 0;
  let ahead: number | undefined;
  let behind: number | undefined;
  const changedFilesSample: string[] = [];

  for (const rawLine of statusOutput.split('\n')) {
    if (!rawLine) continue;
    if (rawLine.startsWith('## ')) {
      const aheadMatch = rawLine.match(/ahead (\d+)/);
      const behindMatch = rawLine.match(/behind (\d+)/);
      ahead = aheadMatch ? Number(aheadMatch[1]) : undefined;
      behind = behindMatch ? Number(behindMatch[1]) : undefined;
      continue;
    }

    const indexStatus = rawLine[0] ?? ' ';
    const worktreeStatus = rawLine[1] ?? ' ';
    const file = rawLine.slice(3).trim();

    if (rawLine.startsWith('??')) {
      untrackedFiles += 1;
    } else {
      if (indexStatus !== ' ') stagedFiles += 1;
      if (worktreeStatus !== ' ') unstagedFiles += 1;
    }

    if (file && changedFilesSample.length < MAX_CHANGED_FILE_SAMPLE) {
      changedFilesSample.push(file);
    }
  }

  return {
    worktreeState: stagedFiles + unstagedFiles + untrackedFiles > 0 ? 'dirty' : 'clean',
    stagedFiles,
    unstagedFiles,
    untrackedFiles,
    ahead,
    behind,
    changedFilesSample,
  };
}

function realPathOrResolve(value: string): string {
  try {
    return realpathSync.native(resolve(value));
  } catch {
    return resolve(value);
  }
}

function normalizeDefaultBranch(value: string | null): string | undefined {
  if (!value) return undefined;
  return value.replace(/^origin\//, '') || undefined;
}

function normalizeRelativePath(value: string): string {
  return value.replace(/\\/g, '/');
}

function line(value: string): string {
  return sanitizePromptLine(redactPromptUrlCredentials(value), DEVELOPER_CONTEXT_TAGS);
}

export function sanitizeDeveloperContextBody(value: string): string {
  return sanitizePromptBody(value, DEVELOPER_CONTEXT_TAGS);
}

export function escapeDeveloperContextAttr(value: string): string {
  return escapePromptXmlAttr(value);
}
