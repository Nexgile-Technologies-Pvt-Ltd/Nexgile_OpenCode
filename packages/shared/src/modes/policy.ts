/**
 * The mode check of the permission pipeline (MSH-01): a tool outside the session's
 * mode is refused, and an edit outside the mode's `fileRegex` is refused with the
 * mode's restriction description (the Coding Agent's `FileRestrictionError` text).
 *
 * The mode is held per session (set by the agent backend) and read by the centralized
 * PreToolUse pipeline, so the Claude and Pi backends enforce it the same way.
 */

import * as nativePath from 'node:path';
import { win32 } from 'node:path';
import { isPlanningModeSlug, resolveSessionMode } from './builtin.ts';
import { currentGitBranch, protectedPushReason } from './git-push-guard.ts';
import { docsExtractorWriteProblem } from './docs-extractor-write-check.ts';
import {
  classifyModeTool,
  isToolOfferedInMode,
  modeListsMcpServer,
  sourceSlugOfAppToolCall,
  sourceSlugOfTool,
  type McpServerNamesLookup,
} from './tool-groups.ts';
import { getGroupName, getGroupOptions, type ModeConfig } from './types.ts';
import { collectShellCommands } from '../agent/core/shell-commands.ts';

const sessionModes = new Map<string, ModeConfig>();

/** Set the mode a session's tool calls are checked against (null: back to the default, Code). */
export function setSessionMode(sessionId: string, mode: ModeConfig | null): void {
  if (mode) sessionModes.set(sessionId, mode);
  else sessionModes.delete(sessionId);
}

/** The session's mode (Code when none was set). */
export function getSessionMode(sessionId: string): ModeConfig {
  return sessionModes.get(sessionId) ?? resolveSessionMode(undefined);
}

export type ModeToolDecision = { type: 'allow' } | { type: 'block'; reason: string };

export interface ModeToolCheckContext {
  /** The folder relative paths are taken from (the session's working directory or workspace). */
  workingDirectory?: string;
  /** The session's plans folder: planning modes may write their plans there too. */
  plansFolderPath?: string;
  /**
   * The session's own folder (`<workspace>/sessions/<id>`): a mode whose edit group says
   * `folder: 'session'` (UI Designer) writes only there, never in the person's folder.
   */
  sessionFolderPath?: string;
  /**
   * The project root (where `.nexgile/` lives), when it differs from the working
   * directory: patterns such as Spec's `^\.nexgile/specs/…` match against it too.
   */
  projectRoot?: string;
  /** The names of a source's MCP server besides its slug, for `allowedMcpServers` (MCP-10). */
  mcpServerNames?: McpServerNamesLookup;
  /**
   * The call is the shell command a `dev_server` start runs (the pipeline judges it as Bash):
   * it is not held to one command per call.
   */
  devServerStart?: boolean;
}

/** The servers a mode is limited to, for a refusal ("playwright, github"). */
function allowedServersText(mode: ModeConfig): string {
  const allowed = mode.allowedMcpServers ?? [];
  return allowed.length > 0 ? allowed.join(', ') : 'none';
}

/** Modes that never push to a protected branch (the Shipper). */
const PROTECTED_PUSH_MODE_SLUGS = new Set(['shipper']);

/** Input fields that hold a shell command. */
const COMMAND_FIELDS = ['command'] as const;

/** The shell tools (Claude's Bash and PowerShell, Pi's bash), lower-cased */
const SHELL_TOOL_NAMES = new Set(['bash', 'powershell']);

/** Input fields that name the file an edit tool changes. */
const EDIT_PATH_FIELDS = ['file_path', 'path', 'notebook_path'] as const;

function toPosix(path: string): string {
  return path.split(nativePath.sep).join('/').replace(/\\/g, '/');
}

/** A Windows path (`C:\…`, `C:/…` or `\\server\share`), whatever the platform the check runs on. */
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** The path functions for `base`: Windows rules for a Windows path, so `C:\…` compares on any platform. */
function pathFor(base: string | undefined): typeof nativePath.posix {
  return base && WINDOWS_PATH.test(base) ? win32 : nativePath;
}

/** `filePath` relative to `base`, or undefined when it resolves outside it. */
function relativeInside(filePath: string, base: string | undefined): string | undefined {
  const path = pathFor(base);
  if (!base) return path.isAbsolute(filePath) ? undefined : toPosix(filePath);
  const absolute = path.isAbsolute(filePath) ? filePath : path.resolve(base, filePath);
  const rel = path.relative(base, absolute);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return undefined;
  return toPosix(rel);
}

/**
 * `filePath` relative to the session's folder, or undefined when it is not inside it. A relative
 * path is where the tool writes it, the working directory, so it never counts as the session's.
 */
function relativeInsideSessionFolder(filePath: string, ctx: ModeToolCheckContext): string | undefined {
  if (!ctx.sessionFolderPath) return undefined;
  const path = pathFor(ctx.sessionFolderPath);
  const absolute = path.isAbsolute(filePath)
    ? filePath
    : ctx.workingDirectory ? pathFor(ctx.workingDirectory).resolve(ctx.workingDirectory, filePath) : undefined;
  return absolute ? relativeInside(absolute, ctx.sessionFolderPath) : undefined;
}

/** The session's folder as the refusal names it (forward slashes, one trailing slash). */
function sessionFolderText(folder: string): string {
  return `${folder.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
}

function matches(pattern: string, path: string): boolean {
  try {
    return new RegExp(pattern).test(path);
  } catch {
    return false;
  }
}

/**
 * Modes whose instructions run one command per call (Refactor, Test Gen, Doc Gen, Dep Upgrade,
 * DevOps, the issue and PR modes…): "with no `&&`, `||`, `;` or `|`". Models chained them anyway
 * (`node --version; echo "---"; node --test | tail`), so the check refuses a chained line and the
 * agent runs each command on its own. Read from the mode's own text, so a copy of one keeps it:
 * "one command per call", and the wordings that name the tool ("one per `execute_command` call" in
 * Code Reviewer and Docs Extractor, "one `git` or `gh` command per `execute_command` call" in Issue
 * Investigator), which went unchecked: Code Reviewer ran `git ls-files | head -50`.
 */
export function modeRunsOneCommandPerCall(mode: Pick<ModeConfig, 'roleDefinition' | 'customInstructions'>): boolean {
  const text = `${mode.roleDefinition}\n${mode.customInstructions ?? ''}`;
  return /\bone command per\b/i.test(text) || /\bone\b[^.\n]{0,40}?\bper `?execute_command\b/i.test(text);
}

/** The refusal of a chained command line in such a mode */
export function oneCommandPerCallReason(mode: Pick<ModeConfig, 'name'>, count: number): string {
  return `${mode.name} mode runs one command per call, and this line runs ${count} (joined with &&, ||, ; or |). Run each command in its own call, exactly as written in your instructions. Commands already run in the project folder, so a leading "cd <folder> &&" is not needed; to keep only part of a long output, run the command on its own and read the part you need.`;
}

/** The Coding Agent's FileRestrictionError message. */
export function fileRestrictionMessage(
  modeName: string,
  pattern: string,
  description: string | undefined,
  filePath: string,
  tool?: string,
  detail?: string,
): string {
  const toolInfo = tool ? `Tool '${tool}' in mode '${modeName}'` : `This mode (${modeName})`;
  return `${toolInfo} can only edit files matching pattern: ${pattern}${description ? ` (${description})` : ''}. Got: ${filePath}${detail ? ` (${detail})` : ''}`;
}

/** Decide one tool call against a mode: the tool's group first, then the edit group's `fileRegex`. */
export function evaluateModeToolUse(
  mode: ModeConfig,
  toolName: string,
  input: Record<string, unknown>,
  ctx: ModeToolCheckContext = {},
): ModeToolDecision {
  if (!isToolOfferedInMode(mode, toolName, ctx.mcpServerNames)) {
    // A tool of an MCP server the mode leaves out of `allowedMcpServers` (MCP-10)
    const slug = sourceSlugOfTool(toolName);
    if (slug && mode.allowedMcpServers && classifyModeTool(toolName) === 'mcp' && !modeListsMcpServer(mode, slug, ctx.mcpServerNames?.(slug))) {
      return {
        type: 'block',
        reason: `Tool "${toolName}" belongs to the MCP server "${slug}", which ${mode.name} mode does not use (it uses only these MCP servers: ${allowedServersText(mode)}). Continue with the tools this mode has, or ask the user to switch modes.`,
      };
    }
    return {
      type: 'block',
      reason: `Tool "${toolName}" is not allowed in ${mode.name} mode. Continue with the tools this mode has, or ask the user to switch modes.`,
    };
  }
  // Resources and prompts of an MCP server the mode leaves out (MCP-10)
  const reached = sourceSlugOfAppToolCall(toolName, input);
  if (reached && !modeListsMcpServer(mode, reached, ctx.mcpServerNames?.(reached))) {
    return {
      type: 'block',
      reason: `The MCP server "${reached}" is not used in ${mode.name} mode (it uses only these MCP servers: ${allowedServersText(mode)}). Continue with the tools this mode has, or ask the user to switch modes.`,
    };
  }
  const cls = classifyModeTool(toolName);
  if (cls === 'command' && PROTECTED_PUSH_MODE_SLUGS.has(mode.slug)) {
    for (const field of COMMAND_FIELDS) {
      const command = input[field];
      if (typeof command !== 'string') continue;
      const reason = protectedPushReason(command, currentGitBranch(ctx.workingDirectory));
      if (reason) {
        return {
          type: 'block',
          reason: `${mode.name} mode never pushes to main, master or develop, never force-pushes and never deletes a remote branch: this command was refused because ${reason}. Push the feature branch instead (create one with git checkout -b if you are on a protected branch).`,
        };
      }
    }
  }
  // The rule is about the shell tools (the modes' `execute_command`): a dev server started with
  // `dev_server` may need `$env:PORT=3100; npm start` in PowerShell. The pipeline judges a start as
  // the Bash call it runs, so it says so (`devServerStart`); API Tester's start with a data file
  // set first was refused "runs 4" and told to run each command in its own call.
  if (cls === 'command' && SHELL_TOOL_NAMES.has(toolName.toLowerCase()) && !ctx.devServerStart && modeRunsOneCommandPerCall(mode)) {
    for (const field of COMMAND_FIELDS) {
      const command = input[field];
      if (typeof command !== 'string') continue;
      const count = collectShellCommands(command).length;
      if (count > 1) {
        return { type: 'block', reason: oneCommandPerCallReason(mode, count) };
      }
      if (mode.slug === 'issue-investigator') {
        const parsed = collectShellCommands(command)[0];
        if (parsed?.redirects.length || parsed?.background) {
          return { type: 'block', reason: 'Issue Investigator commands must run in the foreground without redirection. Read the returned output directly; use the approved body-file workflow for comments.' };
        }
        const argv = parsed?.argv ?? [];
        const executable = argv[0]?.toLowerCase();
        // Comment-file cleanup remains subject to the normal permission pipeline.
        const cleanupTargets = argv.slice(1).filter(arg => !arg.startsWith('-') && arg !== '/f' && arg !== '/q');
        const cleanup = ['rm', 'del', 'remove-item'].includes(executable ?? '')
          && cleanupTargets.length === 1
          && ['.nexgile-gh-comment.md', './.nexgile-gh-comment.md'].includes(cleanupTargets[0]!);
        if (!['git', 'gh'].includes(executable ?? '') && !cleanup) {
          return { type: 'block', reason: 'Issue Investigator uses file-reading/search tools for local inspection and single read-only git/gh commands for repository evidence. Do not execute Python, application code, shell find/grep, or shell wrappers. Use List/Glob/Grep/Read instead. Only the approved comment file may be removed after posting.' };
        }
        if (executable === 'git' && argv.includes('grep') && argv.includes('--all')) {
          return { type: 'block', reason: 'git grep --all does not search all branches. List references with git branch -a, verify paths with git ls-tree, then use git show REF:PATH or git grep -n -e PATTERN REF -- PATH separately for each verified reference. Use --all-match only when intentionally requiring every pattern in a file.' };
        }
      }
    }
  }
  if (cls !== 'edit') return { type: 'allow' };

  const editGroup = mode.groups.find(group => getGroupName(group) === 'edit');
  const options = editGroup ? getGroupOptions(editGroup) : undefined;
  if (!options?.fileRegex) return { type: 'allow' };

  const planning = isPlanningModeSlug(mode.slug);
  for (const field of EDIT_PATH_FIELDS) {
    const value = input[field];
    if (typeof value !== 'string' || !value) continue;
    if (options.folder === 'session') {
      const inSession = relativeInsideSessionFolder(value, ctx);
      if (inSession !== undefined && matches(options.fileRegex, inSession)) continue;
      const where = ctx.sessionFolderPath
        ? `this mode writes only in this session's own folder, ${sessionFolderText(ctx.sessionFolderPath)}, never in the person's folder: write the full path there`
        : "this mode writes only in this session's own folder, which this session does not have";
      return {
        type: 'block',
        reason: fileRestrictionMessage(mode.name, options.fileRegex, options.description, value, toolName, where),
      };
    }
    const inWorkspace = relativeInside(value, ctx.workingDirectory);
    const inProject = ctx.projectRoot && ctx.projectRoot !== ctx.workingDirectory ? relativeInside(value, ctx.projectRoot) : undefined;
    const inPlans = planning && ctx.plansFolderPath ? relativeInside(value, ctx.plansFolderPath) : undefined;
    const ok = (inWorkspace !== undefined && matches(options.fileRegex, inWorkspace))
      || (inProject !== undefined && matches(options.fileRegex, inProject))
      || (inPlans !== undefined && matches(options.fileRegex, inPlans));
    if (ok) continue;
    const detail = inWorkspace === undefined
      ? (inPlans !== undefined ? undefined : 'it resolves outside the workspace')
      : (inWorkspace !== toPosix(value) ? `it resolves to ${inWorkspace}` : undefined);
    return {
      type: 'block',
      reason: fileRestrictionMessage(mode.name, options.fileRegex, options.description, value, toolName, detail),
    };
  }
  if (mode.slug === 'docs-extractor') {
    const reason = docsExtractorWriteProblem(toolName, input, ctx.workingDirectory);
    if (reason) return { type: 'block', reason };
  }
  return { type: 'allow' };
}

/** The pipeline's entry point: the session's mode decides the call. */
export function evaluateSessionModeToolUse(
  sessionId: string,
  toolName: string,
  input: Record<string, unknown>,
  ctx: ModeToolCheckContext = {},
): ModeToolDecision {
  return evaluateModeToolUse(getSessionMode(sessionId), toolName, input, ctx);
}
