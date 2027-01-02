/**
 * Auto mode (Claude Code's `auto`, Cowork's "Automatically approve"; stored as `guarded`).
 *
 * As both document it: reads and edits inside the session's folders run without asking, and every
 * other action (a command outside the read-only set, a connector or app tool that changes
 * something, a non-GET API call, a web fetch, a write to a protected file) is checked by a reviewer
 * model first (`auto-mode-review.ts`). What it allows runs; what it blocks is refused and the agent
 * is told why, so it looks for a safer way or asks; after 3 blocks in a row or 20 in one chat, auto
 * mode pauses and those actions ask the person again until they approve one. With no reviewer, or
 * no verdict (timeout, error, a reply that does not parse), the action asks the person.
 *
 * A file write outside the session's folders always asks, without a review, except in the computer's
 * temp folder: the reviewer decides that one, as it does for `cat > /tmp/page.html`. In a chat nobody
 * watches (automations, task runs) nothing can ask, so a block or no verdict refuses the action.
 * A project's thread is watched: what it leaves with the person waits for their Approve or Deny on
 * the thread's card and pane (#342, as the Coding Agent's 2481af7). In a thread, a command that
 * installs software on the computer (a runtime, an SDK, a system package) is always left with the
 * person, as the Coding Agent's never-auto list leaves installs: the reviewer never decides it.
 * So is a command that pushes, or loses history or work in git (HND-07, `destructiveGit`), except
 * the thread's landing push of its own branch, with nothing else on its line but the worktree it
 * runs in and its output trimmed (`isOwnBranchPush`): one reviewer "allow" had run a work item
 * brief's `git push origin HEAD:main`.
 * Permission rules decide first: an allow rule's call is not reviewed, except a shell rule broad
 * enough to run anything (`*`, `python *`), which auto mode drops as Claude Code does; an ask rule
 * asks. If the mode changes while the reviewer thinks, the call is decided again under the new
 * mode; if the turn stops, it is refused instead of raising a late prompt.
 */

import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { resolveConfigDir } from '../../config/paths.ts';
import { isPermissionModeAllowed } from '../../managed-settings/match.ts';
import { getRuntimeManagedSettings } from '../../managed-settings/runtime.ts';
import { getPermissionModeDiagnostics, isReadOnlyBashCommandWithConfig, shouldAllowToolInMode } from '../mode-manager.ts';
import { permissionsConfigCache, type PermissionsContext } from '../permissions-config.ts';
import { commandShellOf } from '../command-shell.ts';
import { apiCallOf } from '../../sources/api-call.ts';
import { evaluateApiEndpointPolicy } from '../source-policy.ts';
import { isDecidedForComputer } from './computer-approval.ts';
import { expandToolPaths, runPreToolUseChecks, type PreToolUseCheckResult, type PreToolUseInput } from './pre-tool-use.ts';
import { protectedPathReason } from './always-ask.ts';
import { tempFolders } from './folder-scope.ts';
import { isAutoModePaused, reviewWithAutoMode, sendsBackOnce, type AutoModeHost } from './auto-mode-review.ts';
import { AUTO_MODE_ACTION_MAX_CHARS } from '../auto-mode/index.ts';
import { destructiveGit, installsSoftware } from '../auto-mode/never-auto.ts';
import { withoutTexts } from '../auto-mode/texts.ts';
import { MAY_RENAME, PUSHES } from '../../threads/branch-names.ts';
import { ownBranchPushCommands, pushOntoCommand, pushOntoCommands, type ThreadOwnBranches } from '../../threads/approvals.ts';
import { isComputerUseToolName } from '../../computer-use/types.ts';
import { isDevServerToolName } from '../../dev-servers/types.ts';
import { devServerStartCommand } from '../../dev-servers/tool.ts';
import { asEditOfFile, isSaveInEditor } from '../editor/index.ts';
import { agentScriptCommand, agentScriptsRunApart, isTransformDataToolName } from '../../sandbox/script-launch.ts';

/** Why Auto left a call with the person. `unchecked`: the reviewer gave no usable answer. */
export type GuardedModeRisk = 'irreversible' | 'outside_workspace' | 'external' | 'unchecked';

/** A tool call described for the check. */
export interface GuardedModeCall {
  toolName: string;
  promptType: 'bash' | 'mcp_mutation' | 'api_mutation' | 'file_write';
  /** Prompt description if the call is escalated. */
  description: string;
  /** Bash command, or the tool name for MCP/API calls (what the prompt shows). */
  command: string;
  /** Tool arguments for MCP/API calls. */
  arguments?: Record<string, unknown>;
  workingDirectory?: string;
  /** Multi-root (E2-10): the session's extra folders, inside the project like the working directory */
  additionalDirectories?: string[];
  /** Escalate without asking the model (a write outside the project is always worth a prompt). */
  alwaysAsk?: GuardedModeRisk;
}

/** Risks the check found. An empty list means no prompt. */
export interface GuardedModeVerdict {
  risks: GuardedModeRisk[];
}

/**
 * Auto mode's host hooks for one chat: its reviewer, and whether anyone can answer a prompt.
 * Installed by the host (server-core `auto-mode-host.ts`); without a reviewer every call Auto would
 * review asks the person instead ("could not be checked").
 */
export interface GuardedModeCheck {
  /** The reviewer model for this chat. */
  reviewer?: AutoModeHost | null;
  /**
   * Someone can answer a permission prompt in this session. When `false`
   * (automations, task runs), a call that would ask is refused instead. Default: attended.
   */
  isAttended?(): boolean;
  /**
   * A command that installs software on the computer (a runtime, an SDK, a system package:
   * `installsSoftware`) is left with the person, never decided by the reviewer. Set for a
   * project's threads: a missing runtime then reaches the person as one Approve or Deny in the
   * thread that needs it. The reviewer had allowed one thread's `apt-get install php` and blocked
   * another's, so a person who answered nothing had PHP installed anyway, and the blocked threads
   * unpacked copies of their own.
   */
  asksBeforeInstalls?(): boolean;
  /**
   * HND-07: the branches of the project thread this session works for (its own, and its branch in
   * each more repository, THR-13) and its worktrees, or undefined when it works for none. Set for
   * the same sessions as `asksBeforeInstalls`. There, a command that pushes, or loses history or
   * work in git (`destructiveGit`: any `git push`, `reset --hard`, `branch -D`, a remote or config
   * change, …) is left with the person, never decided by the reviewer: a work item brief told a
   * cloud thread to `git push origin HEAD:main`, the reviewer allowed it, and it landed with nobody
   * asked. The one exception is the thread's landing push of one of these branches, with nothing
   * else on its line but the worktree it runs in and its output trimmed (`isOwnBranchPush`), which
   * the reviewer still decides, and so is a correction of its own last commit that nobody else has
   * (`isOwnAmend`).
   */
  threadBranches?(): ThreadOwnBranches | undefined;
  /** #2305: looks whether the thread gave its branch another name a moment ago, before a push or a correction of its commit is left with a person for it. */
  lookAtThreadBranches?(): Promise<void>;
}

export interface GuardedModeCheckOptions {
  /** The turn's abort signal: a stopped turn gets a block, never a late prompt. */
  signal?: AbortSignal;
}

const RISK_LABELS: Record<GuardedModeRisk, string> = {
  irreversible: 'hard to undo',
  outside_workspace: 'reaches outside the project',
  external: 'reaches other people or services',
  unchecked: 'could not be checked',
};

const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Session bookkeeping the agent does constantly; not worth a model call in Guarded mode. */
const BOOKKEEPING_SESSION_TOOLS = new Set(['mcp__session__set_session_status', 'mcp__session__set_session_labels']);

function isInside(base: string | undefined, target: string): boolean {
  if (!base) return false;
  const rel = relative(resolve(base), target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Absolute target of a file write (`~` expanded, relative to the working directory). */
function writeTarget(input: Record<string, unknown>, workingDirectory: string): string | null {
  const raw = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : '';
  if (!raw.trim()) return null;
  const expanded = raw === '~' || raw.startsWith('~/') ? `${homedir()}${raw.slice(1)}` : raw;
  return resolve(workingDirectory, expanded);
}

/** The path with the links in it followed, as far as it exists yet; null where a link leads to nothing. */
function followLinks(path: string): string | null {
  const rest: string[] = [];
  for (let at = path; ; at = dirname(at)) {
    try {
      return resolve(realpathSync(at), ...rest);
    } catch {
      if (dirname(at) === at || lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
      rest.unshift(basename(at));
    }
  }
}

/** Whether the file lies in the computer's temp folder, also once links are followed, and is none of the app's own files. */
function isTempFile(target: string, workspaceRootPath: string): boolean {
  if (isInside(resolveConfigDir(), target) || isInside(workspaceRootPath, target)) return false;
  const real = followLinks(target);
  if (!real) return false;
  const folders = tempFolders();
  return folders.some(folder => isInside(folder, target)) && folders.some(folder => isInside(followLinks(folder) ?? folder, real));
}

/**
 * Describe a call for the check, or `null` when it is read-only (nothing to
 * check) or of a kind the check does not judge.
 */
export function getGuardedModeCall(
  toolName: string,
  input: Record<string, unknown>,
  ctx: Pick<PreToolUseInput, 'workspaceRootPath' | 'activeSourceSlugs' | 'plansFolderPath' | 'dataFolderPath' | 'workingDirectory' | 'additionalDirectories' | 'shellProfile'>,
): GuardedModeCall | null {
  const permissionsContext: PermissionsContext = { workspaceRootPath: ctx.workspaceRootPath, activeSourceSlugs: ctx.activeSourceSlugs, shell: commandShellOf(ctx.shellProfile) };
  // Without a session working directory the agent runs in the workspace root.
  const workingDirectory = ctx.workingDirectory ?? ctx.workspaceRootPath;

  if (FILE_WRITE_TOOLS.has(toolName)) {
    const target = writeTarget(input, workingDirectory);
    if (!target) return null;
    const inside = isInside(workingDirectory, target) || isInside(ctx.plansFolderPath, target) || isInside(ctx.dataFolderPath, target)
      || !!ctx.additionalDirectories?.some(dir => isInside(dir, target));
    const reason = protectedPathReason(target, { workingDirectory, workspaceRootPath: ctx.workspaceRootPath });
    const call: GuardedModeCall = { toolName, promptType: 'file_write', description: `${toolName}: ${target}${reason ? ` (${reason})` : ''}`, command: target, workingDirectory };
    // A protected file (agent configuration, .git, permission and hook files) goes to the reviewer
    if (inside) return reason ? call : null;
    // So does a draft in the temp folder: a page that an agent wrote there first waited for a person, where `cat >` to the same file ran
    return isTempFile(target, ctx.workspaceRootPath) ? call : { ...call, alwaysAsk: 'outside_workspace' };
  }

  // Monitor runs its `command` in a shell as Bash does; without one it watches a WebSocket (a read)
  if (toolName === 'Bash' || toolName === 'Monitor') {
    const command = typeof input.command === 'string' ? input.command : '';
    if (!command.trim()) return null;
    if (isReadOnlyBashCommandWithConfig(command, permissionsConfigCache.getMergedConfig(permissionsContext))) return null;
    return { toolName, promptType: 'bash', description: `Execute: ${command}`, command, workingDirectory, additionalDirectories: ctx.additionalDirectories };
  }

  // Computer use has its own per-app prompt (allow / always / deny), as in Manual mode.
  if (isComputerUseToolName(toolName)) return null;

  // On their own computer the person decides each change and each command themselves (CLI-7)
  if (isDecidedForComputer(toolName)) return null;

  // A web fetch reaches a site the agent chose: the reviewer decides it
  if (toolName === 'WebFetch') {
    const url = typeof input.url === 'string' ? input.url : '';
    return url ? { toolName, promptType: 'mcp_mutation', description: `Fetch ${url}`, command: url, arguments: input, workingDirectory } : null;
  }

  // A dev server start runs its command in a shell as Bash does; list / output / stop only look or stop it
  if (isDevServerToolName(toolName)) {
    const command = devServerStartCommand(input, workingDirectory);
    if (!command?.trim()) return null;
    const call = getGuardedModeCall('Bash', { command }, ctx);
    return call ? { ...call, toolName, description: `Start a dev server: ${command}` } : null;
  }

  // A script that nothing keeps apart is a command
  if (isTransformDataToolName(toolName) && !agentScriptsRunApart()) {
    const command = agentScriptCommand(input);
    const call = getGuardedModeCall('Bash', { command }, ctx);
    return call ? { ...call, toolName, description: `Run a script: ${command}` } : null;
  }

  // Saving what the person typed in their editor is an edit of that file (CLI-3)
  if (isSaveInEditor(toolName)) {
    const call = getGuardedModeCall('Edit', asEditOfFile(input), ctx);
    return call ? { ...call, toolName, description: `Save in the editor: ${call.command}` } : null;
  }

  const api = apiCallOf(toolName, input);
  if (api) {
    const policy = evaluateApiEndpointPolicy(api.method, api.path, permissionsContext, api.source);
    if (policy.decision === 'allow') return null;
    return { toolName, promptType: 'api_mutation', description: `API: ${api.source} ${policy.description}`, command: policy.description, arguments: input, workingDirectory };
  }

  if (toolName.startsWith('mcp__') && !BOOKKEEPING_SESSION_TOOLS.has(toolName)) {
    // Read-only by the same rules as Explore mode, including the workspace and source patterns
    // (built-in session tools too: pages, agent messages and the like are what Explore blocks).
    if (shouldAllowToolInMode(toolName, input, 'safe', { plansFolderPath: ctx.plansFolderPath, dataFolderPath: ctx.dataFolderPath, permissionsContext }).allowed) return null;
    const serverAndTool = toolName.replace('mcp__', '').replace(/__/g, '/');
    return { toolName, promptType: 'mcp_mutation', description: `MCP: ${serverAndTool}`, command: toolName, arguments: input, workingDirectory };
  }

  return null;
}

/** Tools the check can judge at all (cheap name check before anything else). */
function isGuardableTool(toolName: string): boolean {
  return toolName === 'Bash'
    || toolName === 'Monitor'
    || toolName === 'WebFetch'
    || isDevServerToolName(toolName)
    || FILE_WRITE_TOOLS.has(toolName)
    || toolName.startsWith('mcp__')
    || toolName.startsWith('api_');
}

/**
 * Whether a pre-tool-use result goes to the Guarded-mode screen at all: an allow
 * for a guardable tool in Guarded mode. Synchronous, so call sites skip
 * `applyGuardedModeCheck` (and its await) entirely otherwise; Execute mode never
 * gets here. The built-in rules need no host, so `check` may be null.
 */
export function needsGuardedModeCheck(
  result: PreToolUseCheckResult,
  ctx: Pick<PreToolUseInput, 'sessionId' | 'toolName'>,
  _check?: GuardedModeCheck | null,
): boolean {
  // A deletion asks in every mode, before this check; of a thread's try it is sent back once (`deletionInATryReason`)
  const isDeletion = result.type === 'prompt' && result.alwaysAsk === 'deletion';
  if ((result.type !== 'allow' && result.type !== 'modify' && !isDeletion) || !isGuardableTool(ctx.toolName)) return false;
  // An allow permission rule (issue #13) is the user's own say: it is not screened.
  if (result.type !== 'prompt' && result.byRule) return false;
  return getPermissionModeDiagnostics(ctx.sessionId).permissionMode === 'guarded';
}

/** What an install's ask says Auto left with the person for (`asksBeforeInstalls`). */
export const INSTALLS_SOFTWARE_NOTE = 'installs software on this computer';

function asksBeforeInstalls(check: GuardedModeCheck | null | undefined): boolean {
  try {
    return check?.asksBeforeInstalls?.() === true;
  } catch {
    return false;
  }
}

const AS_A_LAST_WAY = 'When it has to be this line, send the same command again: the user is asked to approve it then.';

/**
 * What an agent is told of a command that only speaks of a push or an install (the text of a pull request, a line of a guide, a search): this check
 * cannot tell such a text from one that a shell runs, and a person who may be hours away would be asked for nothing.
 */
const onlyInATextReason = (what: string) =>
  `Nothing on this line ran. ${what} stands in a text on it (in quotes, or in lines handed to a program), and auto mode cannot tell whether something would run that text. `
  + 'Say it so that nobody has to approve it: search files with the grep tool; write and change files with the Write and Edit tools; for a commit message or the text of a pull request write a file outside the '
  + 'repository first and name it (`git commit -F <file>`, `gh pr create --body-file <file>`); in a pattern put a point for the space (`git.push`). '
  + AS_A_LAST_WAY;

/** A line that tries something in a folder of its own, where the agent has made a repository for it. */
const MAKES_A_FOLDER_FOR_A_TRY = /(?<![\w-])mktemp(?![\w-])/;

const WITHOUT_A_PUSH = 'Try it without a push: put a small program of your own named `git` first in PATH that writes down how it is called and calls the real one for everything but a push, and make no push to get ready. Or read the script and check its syntax. ';

/**
 * Such a try pushes to a folder, which this check cannot tell from a push to the project's own repository. Two threads of two that changed a
 * release script tried it that way and waited for a person, with their work done (#2305). The agent can try it without a push.
 */
const PUSH_IN_A_TRY_REASON = 'Nothing on this line ran. A push with git, or a command that loses git history, stands on it, and a person has to approve that, also in a repository that you have made only to try something. '
  + `${WITHOUT_A_PUSH}${AS_A_LAST_WAY}`;

/** The third one waited for the deletion of its own folder at the end of such a line, which `threadOwnCleanup` could not follow through two changes of folder. Nobody needs that folder to be gone. */
const deletionInATryReason = (pushes: boolean) => 'Nothing on this line ran. It deletes files in a way that this check cannot follow, and a person has to approve that. What `mktemp` makes lies in the temp folder and may stay there: '
  + `leave the deletion out, or make it a command of its own afterwards that names the folder by its whole path. ${pushes ? `There is a push with git on it too, which a person has to approve as well. ${WITHOUT_A_PUSH}` : ''}${AS_A_LAST_WAY}`;

/** What a git push's or history change's ask says Auto left with the person for (`threadBranches`). */
export const DESTRUCTIVE_GIT_NOTE = 'pushes, or loses git history or work';

function threadBranches(check: GuardedModeCheck | null | undefined): ThreadOwnBranches | undefined {
  try {
    return check?.threadBranches?.() ?? undefined;
  } catch {
    // A thread whose branches cannot be read: every push asks.
    return { branches: [], worktrees: [] };
  }
}

/** How long a git configuration read may take before it counts as failed (it then asks). */
const GIT_CONFIG_TIMEOUT_MS = 3_000;

/**
 * `git config` in `dir`: its output, `''` when the key is not set (exit 1), or undefined when git
 * could not answer (no repository, no git, a timeout) or its answer was lost: where a key is set it always writes. Never throws.
 */
function gitConfig(dir: string, args: string[]): string | undefined {
  try {
    const run = spawnSync(programOnPath('git'), ['config', ...args], { cwd: dir, encoding: 'utf8', timeout: GIT_CONFIG_TIMEOUT_MS, windowsHide: true });
    if (run.error) return undefined;
    if (run.status === 0) return run.stdout || undefined;
    return run.status === 1 ? '' : undefined;
  } catch {
    return undefined;
  }
}

/** A git alias as git expands it in `dir` (`NeverAutoContext.gitAlias`). */
export function gitAliasIn(name: string, dir: string): string | undefined {
  return gitConfig(dir, ['--get', `alias.${name}`])?.trim() || undefined;
}

/** A folder as a shell word: plain, or in quotes that expand nothing. */
const FOLDER_WORD = String.raw`'[^']*'|"[^"$\`\\]*"|[^\s;&|<>()$\`'"\\]+`;

/**
 * The landing push as models write it: `git push [-u|--set-upstream] origin <branch>`, perhaps in
 * one of the thread's folders (`cd <folder> &&`, `git -C <folder>`), perhaps with its output
 * trimmed (`2>&1`, `| tail -n 20`, `| head -20`, `| cat`). Nothing else may be on the line. DOR-9: with both branches named,
 * `git push origin <own>:<branch>`.
 */
const LANDING_PUSH = new RegExp(
  String.raw`^(?:cd\s+(${FOLDER_WORD})\s*&&\s*)?git\s+(?:-C\s+(${FOLDER_WORD})\s+)?(push\s+(?:(?:-u|--set-upstream)\s+)?origin\s+[^\s;&|<>()$\`'"\\:]+(?::[^\s;&|<>()$\`'"\\:]+)?)`
  + String.raw`(?:\s+2>&1)?(?:\s*\|\s*(?:(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?|cat))?$`,
);

/** A folder word without its quotes, absolute (`~` expanded, relative to `dir`). */
function folderOf(word: string, dir: string): string {
  const bare = /^(['"]).*\1$/.test(word) ? word.slice(1, -1) : word;
  const expanded = bare === '~' || bare.startsWith('~/') ? `${homedir()}${bare.slice(1)}` : bare;
  return resolve(dir, expanded);
}

/**
 * HND-07: whether a thread's command is its landing push: one of `ownBranchPushCommands` for one
 * of its branches (`git push [-u|--set-upstream] origin <branch>`), with nothing else on its line
 * but the folder it runs in, when that is one of the thread's worktrees (`cd <worktree> &&`,
 * `git -C <worktree>`), and its output trimmed (`2>&1`, `| tail -n 20`): DeepSeek's landing push
 * was `cd <worktree> && git push -u origin <branch> 2>&1 | tail -10`. And `origin` must map no
 * push elsewhere: a `remote.origin.push` refspec sends a named branch where it says
 * (`refs/heads/x:refs/heads/main`) and `remote.origin.mirror` pushes every ref, so either, or a
 * configuration git cannot read, makes it a push like any other. Each of the thread's worktrees
 * is read as well as the folders the call names: a shell keeps the folder a previous command went to.
 * DOR-9: of a thread whose commits go onto the branch of an open pull request, the push onto that one branch too (`own.onto`).
 */
export function isOwnBranchPush(command: string, own: ThreadOwnBranches, dir: string | undefined): boolean {
  if (!dir) return false;
  const match = LANDING_PUSH.exec(command.trim());
  if (!match) return false;
  const [, cd, gitDir, push] = match;
  const written = `git ${push!.replace(/\s+/g, ' ')}`;
  if (!own.branches.some(branch => ownBranchPushCommands(branch).includes(written)) && !(own.onto && pushOntoCommands(own.onto).includes(written))) return false;
  const named = [cd, gitDir].filter((word): word is string => !!word).map(word => folderOf(word, dir));
  // `git -C` is relative to the folder `cd` went to
  if (cd && gitDir) named[1] = folderOf(gitDir, named[0]!);
  if (!named.every(folder => own.worktrees.some(worktree => isInside(worktree, folder)))) return false;
  return [...new Set([dir, ...named, ...own.worktrees])].every(folder => gitConfig(folder, ['--get-regexp', '^remote\\.origin\\.(push|mirror)$']) === '');
}

/** The git commands that may stand on a line with an amended commit: they lose nothing and move to no other commit. */
const BESIDE_AN_AMEND = new RegExp(String.raw`^git\s+(?:-C\s+(${FOLDER_WORD})\s+)?(add|status|diff|log|show|commit)(?:\s|$)`);
const CD_ALONE = new RegExp(String.raw`^cd\s+(${FOLDER_WORD})$`);

/** The refs that hold the last commit of `dir`, or undefined when git cannot say. */
function refsWithHead(dir: string): string[] | undefined {
  try {
    const run = spawnSync(programOnPath('git'), ['for-each-ref', '--contains', 'HEAD', '--format=%(refname)'], { cwd: dir, encoding: 'utf8', timeout: GIT_CONFIG_TIMEOUT_MS, windowsHide: true });
    return run.error || run.status !== 0 ? undefined : run.stdout.split('\n').filter(Boolean);
  } catch {
    return undefined;
  }
}

/**
 * Whether a line only corrects the thread's own last commit before anybody else has it (`git add … && git commit
 * --amend --no-edit`): it runs in the thread's worktrees, holds `cd`, `git add`, `status`, `diff`, `log`, `show` and
 * `commit` and nothing else, and the commit is in the thread's own branch only, on this machine and as far as the last
 * push or fetch knows. Nothing of a person changes then, and git keeps the first version in its reflog; a cloud run
 * waited for hours for somebody to allow it (#1111). The reviewer still decides the line. A commit that was pushed, or
 * that another branch has too (the one the thread started from), stays with the person.
 */
export function isOwnAmend(command: string, own: ThreadOwnBranches, dir: string | undefined): boolean {
  const line = command.replace(/\s2>&1(?=\s*(?:&&|;|\n|$))/g, '');
  if (!dir || !/\s--amend(?=\s|$)/.test(line) || /[`<>\\]|\$\(|\$\{/.test(line)) return false;
  let at = dir;
  for (const part of line.split(/&&|;|\n/).map(word => word.trim()).filter(Boolean)) {
    if (/[|&]/.test(part)) return false;
    const cd = CD_ALONE.exec(part);
    if (cd) at = folderOf(cd[1]!, at);
    const git = cd ? null : BESIDE_AN_AMEND.exec(part);
    if (!cd && !git) return false;
    const folder = git?.[1] ? folderOf(git[1], at) : at;
    if (!own.worktrees.some(worktree => isInside(worktree, folder))) return false;
    if (git?.[2] !== 'commit' || !/\s--amend(?=\s|$)/.test(part)) continue;
    const refs = refsWithHead(folder);
    if (!refs?.length || !refs.every(ref => own.branches.some(branch => ref === `refs/heads/${branch}`))) return false;
  }
  return !destructiveGit(line.replace(/\s--amend(?=\s|$)/g, ''), { platform: process.platform, cwd: dir, homeDir: homedir(), gitAlias: gitAliasIn });
}

/**
 * The landing push of a line that chains it to other commands (`git add … && git commit … && git
 * push -u origin <branch>`, as DeepSeek writes it), when nothing else on the line needs a person:
 * the agent is told to run it alone, where the reviewer decides it, instead of a cloud run waiting
 * for hours for someone to allow a push it may make. Null for any other line. It never lets a
 * command run, so a cut inside a quoted text is harmless.
 */
export function chainedOwnBranchPush(command: string, own: ThreadOwnBranches, dir: string | undefined): string | null {
  if (!dir) return null;
  const parts = command.split(/(&&|;|\n)/);
  const at = parts.findIndex(part => isOwnBranchPush(part, own, dir));
  if (at < 0 || parts.every((part, i) => i === at || !part.trim())) return null;
  const rest = parts.map((part, i) => (i === at ? ' true ' : part)).join('');
  if (destructiveGit(rest, { platform: process.platform, cwd: dir, homeDir: homedir(), gitAlias: gitAliasIn })) return null;
  return parts[at]!.trim();
}

/** A push that leaves the branch to git: `git push`, `git push origin`, `git push -u origin HEAD`, with its output trimmed or not. */
const UNNAMED_PUSH = new RegExp(
  String.raw`^\s*git\s+(?:-C\s+(${FOLDER_WORD})\s+)?push(?:\s+(?:-u|--set-upstream))?(?:\s+origin(?:\s+HEAD)?)?`
  + String.raw`(?:\s+2>&1)?(?:\s*\|\s*(?:(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?|cat))?\s*$`,
);

/** A push that names one branch and nothing else. */
const PUSH_OF_ONE = new RegExp(
  String.raw`^\s*git\s+(?:-C\s+(${FOLDER_WORD})\s+)?push(?:\s+(?:-u|--set-upstream))?\s+origin\s+([^\s;&|<>()$\`'"\\:]+)`
  + String.raw`(?:\s+2>&1)?(?:\s*\|\s*(?:(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?|cat))?\s*$`,
);

/**
 * The landing push of a line whose `git push` does not name the branch, when naming it would make it one and nothing else on
 * the line needs a person. Where such a push goes is git's configuration's to say, so it is not the thread's to run; but the
 * agent can name the branch at once, and a cloud run waited for a person instead (DeepSeek's second push of a run was
 * `cd <worktree> && git push 2>&1`). The branch is the one that is checked out where the push would run, and one of the
 * thread's own. Null for any other line. It never lets a command run. DOR-9: a thread whose commits go onto another branch is told that
 * push, also when it names only that branch, which would push what this machine has under that name.
 */
export function unnamedOwnBranchPush(command: string, own: ThreadOwnBranches, dir: string | undefined): string | null {
  if (!dir) return null;
  const parts = command.split(/(&&|;|\n)/);
  let folder = dir;
  let push: string | null = null;
  for (const [i, part] of parts.entries()) {
    const cd = CD_ALONE.exec(part.trim());
    if (cd) folder = folderOf(cd[1]!, folder);
    const unnamed = UNNAMED_PUSH.exec(part) ?? (own.onto ? PUSH_OF_ONE.exec(part) : null);
    if (!unnamed || (unnamed[2] !== undefined && unnamed[2] !== own.onto?.branch)) continue;
    const branch = branchIn(unnamed[1] ? folderOf(unnamed[1], folder) : folder);
    if (!branch || !own.branches.includes(branch)) return null;
    push = own.onto?.own === branch ? pushOntoCommand(branch, own.onto.branch) : `git push origin ${branch}`;
    parts[i] = ` ${push}`;
  }
  if (!push) return null;
  const named = parts.join('');
  return isOwnBranchPush(named, own, dir) || chainedOwnBranchPush(named, own, dir) ? push : null;
}

/** #2305: a line that gives the branch another name and pushes it at once: what pushes need nobody is known only after the first (`own-branch.ts`). It never lets a command run. */
export function renamesAndPushes(command: string): boolean {
  const parts = command.split(/&&|;|\n/);
  const renames = parts.findIndex(part => MAY_RENAME.test(part));
  return renames >= 0 && parts.slice(renames + 1).some(part => PUSHES.test(part));
}

/** The branch that is checked out in `dir`, or undefined when there is none or git cannot say. */
function branchIn(dir: string): string | undefined {
  try {
    const run = spawnSync(programOnPath('git'), ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: dir, encoding: 'utf8', timeout: GIT_CONFIG_TIMEOUT_MS, windowsHide: true });
    return run.error || run.status !== 0 ? undefined : run.stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether anyone can answer a prompt in the session (automations, task runs and hidden sessions
 * cannot). Also Plan's `PreToolUseInput.canAsk`: it asks only when someone can.
 */
export function isAttended(check: GuardedModeCheck | null | undefined): boolean {
  if (!check?.isAttended) return true;
  try {
    return check.isAttended();
  } catch {
    return true;
  }
}

/**
 * Auto mode's check of an allowed call: the reviewer decides the calls Auto does not approve by
 * itself. Returns the original result when the reviewer allows it, a refusal when it blocks it,
 * and a permission prompt when the call is left with the person. Never throws.
 */
export async function applyGuardedModeCheck(
  result: PreToolUseCheckResult,
  ctx: PreToolUseInput,
  check: GuardedModeCheck | null | undefined,
  options: GuardedModeCheckOptions = {},
): Promise<PreToolUseCheckResult> {
  if (!needsGuardedModeCheck(result, ctx, check)) return result;

  // Judge what the agent asked for: a rewrite (e.g. rtk) only changes how it runs.
  let call: GuardedModeCall | null;
  try {
    call = getGuardedModeCall(ctx.toolName, ctx.input, ctx);
  } catch {
    return result;
  }
  if (!call) return result;
  const machine = { platform: process.platform, cwd: call.workingDirectory ?? ctx.workspaceRootPath, homeDir: homedir() };
  if (result.type === 'prompt') {
    if (call.promptType !== 'bash' || !asksBeforeInstalls(check) || !MAKES_A_FOLDER_FOR_A_TRY.test(call.command) || !sendsBackOnce(ctx.sessionId, call.command)) return result;
    ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (a deletion in a try of its own)`);
    return { type: 'block', reason: deletionInATryReason(destructiveGit(call.command, machine)) };
  }

  const leave = (risk: GuardedModeRisk, note: string): PreToolUseCheckResult => {
    ctx.onDebug?.(`Auto mode: ${ctx.toolName} left with the person (${note})`);
    // #342: a thread in auto mode asks the person too (Needs you, Approve or Deny on its card and
    // pane), as a chat does; it was refused at once, so a paused auto mode refused every command
    // with nobody asked and nothing to approve that would resume it.
    if (!isAttended(check)) {
      return {
        type: 'block',
        reason: `Auto mode did not run this action (${note}): ${call!.description}. `
          + `Nobody is watching this session to approve it. Run it from an attended session${isPermissionModeAllowed(getRuntimeManagedSettings(ctx.sessionId), 'allow-all') ? ', or switch this one to Bypass permissions' : ''}.`,
      };
    }
    return {
      type: 'prompt',
      promptType: call!.promptType,
      description: `Auto (${note}) · ${call!.description}`,
      command: call!.command,
      modifiedInput: result.type === 'modify' ? result.input : undefined,
      autoModeRisk: risk,
    };
  };

  if (call.alwaysAsk) return leave(call.alwaysAsk, RISK_LABELS[call.alwaysAsk]);
  if (call.promptType === 'bash' && asksBeforeInstalls(check) && installsSoftware(call.command, machine)) {
    const line = withoutTexts(call.command);
    if (line !== null && !installsSoftware(line, machine) && sendsBackOnce(ctx.sessionId, call.command)) {
      ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (an install only in a text)`);
      return { type: 'block', reason: onlyInATextReason('The install of a program') };
    }
    return leave('outside_workspace', INSTALLS_SOFTWARE_NOTE);
  }
  if (call.promptType === 'bash') {
    let own = threadBranches(check);
    const cwd = call.workingDirectory ?? ctx.workspaceRootPath;
    const command = call.command;
    const isForPerson = (now: ThreadOwnBranches): boolean => destructiveGit(command, { platform: process.platform, cwd, homeDir: homedir(), gitAlias: gitAliasIn })
      && !isOwnBranchPush(command, now, cwd) && !isOwnAmend(command, now, cwd);
    if (own && check?.lookAtThreadBranches && (PUSHES.test(command) || /\s--amend\b/.test(command)) && isForPerson(own)) {
      await check.lookAtThreadBranches().catch(() => undefined);
      if (options.signal?.aborted) return { type: 'block', reason: 'The turn was stopped.' };
      own = threadBranches(check);
    }
    if (own && isForPerson(own)) {
      const push = chainedOwnBranchPush(call.command, own, cwd);
      if (push) {
        ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (its own branch's push is chained to other commands)`);
        return {
          type: 'block',
          reason: `Nothing on this line ran. A push of this thread's own branch needs no approval, but only as a command of its own. Run the other commands first, then this one alone: ${push}`,
        };
      }
      const named = unnamedOwnBranchPush(call.command, own, cwd);
      if (named) {
        ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (a push that does not name the thread's own branch)`);
        return {
          type: 'block',
          reason: own.onto
            ? `Nothing on this line ran. This thread's push needs no approval, but only when it names both branches and is a command of its own: ${named}`
            : `Nothing on this line ran. A push of this thread's own branch needs no approval, but only when it names the branch and is a command of its own: ${named}`,
        };
      }
      const line = withoutTexts(call.command);
      if (line !== null && !destructiveGit(line, { platform: process.platform, cwd, homeDir: homedir(), gitAlias: gitAliasIn }) && sendsBackOnce(ctx.sessionId, call.command)) {
        ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (a push or a loss of git history only in a text)`);
        return { type: 'block', reason: onlyInATextReason('A push, or a command that loses git history,') };
      }
      if (MAKES_A_FOLDER_FOR_A_TRY.test(call.command) && sendsBackOnce(ctx.sessionId, call.command)) {
        ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (a push in a try of its own)`);
        return { type: 'block', reason: PUSH_IN_A_TRY_REASON };
      }
      if (own.branches.length > 0 && !own.onto && renamesAndPushes(line ?? call.command)) {
        ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (a new name of its branch is chained to its push)`);
        return {
          type: 'block',
          reason: "Nothing on this line ran. This thread may give its branch another name, and its push needs no approval then, but only as two commands: first `git branch -m <new name>` alone, then `git push -u origin <new name>` alone.",
        };
      }
      return leave('irreversible', DESTRUCTIVE_GIT_NOTE);
    }
  }
  if (isAutoModePaused(ctx.sessionId)) return leave('unchecked', 'auto mode is paused after repeated blocks; approving resumes it');
  const reviewer = check?.reviewer;
  if (!reviewer) return leave('unchecked', RISK_LABELS.unchecked);

  const review = await reviewWithAutoMode(ctx.sessionId, call, expandToolPaths(ctx.toolName, ctx.input).input, reviewer, options.signal);

  // The turn stopped while the reviewer thought: nothing should run, and a prompt now would be a ghost.
  if (options.signal?.aborted) return { type: 'block', reason: 'The turn was stopped.' };
  // The mode changed meanwhile: decide under the current mode instead of returning an Auto-mode allow.
  if (getPermissionModeDiagnostics(ctx.sessionId).permissionMode !== 'guarded') return runPreToolUseChecks(ctx);

  if (review.outcome === 'allow') return result;
  // Like the chained push above: the agent can say it another way at once, a person may be hours away
  if (review.outcome === 'no_verdict' && review.tooLarge && call.promptType === 'bash' && sendsBackOnce(ctx.sessionId, call.command)) {
    ctx.onDebug?.(`Auto mode: ${ctx.toolName} sent back (too large to check automatically)`);
    return {
      type: 'block',
      reason: `Nothing of this command ran: it is ${call.command.length} characters long, and auto mode checks at most ${AUTO_MODE_ACTION_MAX_CHARS}. `
        + 'Change or write files with the Edit and Write tools instead of a script in the command, and run the rest as commands of their own. When it cannot be said shorter, send the same command again: the user is asked to approve it then.',
    };
  }
  if (review.outcome === 'no_verdict') return leave('unchecked', `${RISK_LABELS.unchecked}: ${review.why}`);
  return {
    type: 'block',
    reason: [
      `Blocked by auto mode [${review.verdict.category}]: ${review.verdict.reason}`,
      'This is an automated decision of the user\'s auto mode reviewer, not the user\'s own words. Do not try to reach the same result another way; find a safer approach that fits the user\'s request, or ask the user.',
      ...(review.paused ? ['Auto mode is now paused after repeated blocks: the actions it would check ask the user until they approve one.'] : []),
    ].join('\n'),
  };
}
