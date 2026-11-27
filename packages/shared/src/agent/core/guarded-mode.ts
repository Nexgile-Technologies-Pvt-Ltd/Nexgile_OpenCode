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
 * A file write outside the session's folders always asks, without a review. In a chat nobody
 * watches (automations, task runs) nothing can ask, so a block or no verdict refuses the action.
 * A project's thread is watched: what it leaves with the person waits for their Approve or Deny on
 * the thread's card and pane (#342, as the Coding Agent's 2481af7). In a thread, a command that
 * installs software on the computer (a runtime, an SDK, a system package) is always left with the
 * person, as the Coding Agent's never-auto list leaves installs: the reviewer never decides it.
 * Permission rules decide first: an allow rule's call is not reviewed, except a shell rule broad
 * enough to run anything (`*`, `python *`), which auto mode drops as Claude Code does; an ask rule
 * asks. If the mode changes while the reviewer thinks, the call is decided again under the new
 * mode; if the turn stops, it is refused instead of raising a late prompt.
 */

import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { getPermissionModeDiagnostics, isReadOnlyBashCommandWithConfig, shouldAllowToolInMode } from '../mode-manager.ts';
import { permissionsConfigCache, type PermissionsContext } from '../permissions-config.ts';
import { evaluateApiEndpointPolicy } from '../source-policy.ts';
import { expandToolPaths, runPreToolUseChecks, type PreToolUseCheckResult, type PreToolUseInput } from './pre-tool-use.ts';
import { protectedPathReason } from './always-ask.ts';
import { isAutoModePaused, reviewWithAutoMode, type AutoModeHost } from './auto-mode-review.ts';
import { installsSoftware } from '../auto-mode/never-auto.ts';
import { isComputerUseToolName } from '../../computer-use/types.ts';
import { isDevServerToolName } from '../../dev-servers/types.ts';
import { devServerStartCommand } from '../../dev-servers/tool.ts';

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

/**
 * Describe a call for the check, or `null` when it is read-only (nothing to
 * check) or of a kind the check does not judge.
 */
export function getGuardedModeCall(
  toolName: string,
  input: Record<string, unknown>,
  ctx: Pick<PreToolUseInput, 'workspaceRootPath' | 'activeSourceSlugs' | 'plansFolderPath' | 'dataFolderPath' | 'workingDirectory' | 'additionalDirectories'>,
): GuardedModeCall | null {
  const permissionsContext: PermissionsContext = { workspaceRootPath: ctx.workspaceRootPath, activeSourceSlugs: ctx.activeSourceSlugs };
  // Without a session working directory the agent runs in the workspace root.
  const workingDirectory = ctx.workingDirectory ?? ctx.workspaceRootPath;

  if (FILE_WRITE_TOOLS.has(toolName)) {
    const target = writeTarget(input, workingDirectory);
    if (!target) return null;
    const inside = isInside(workingDirectory, target) || isInside(ctx.plansFolderPath, target) || isInside(ctx.dataFolderPath, target)
      || !!ctx.additionalDirectories?.some(dir => isInside(dir, target));
    if (inside) {
      // A protected file (agent configuration, .git, permission and hook files) goes to the reviewer
      const reason = protectedPathReason(target, { workingDirectory, workspaceRootPath: ctx.workspaceRootPath });
      return reason ? { toolName, promptType: 'file_write', description: `${toolName}: ${target} (${reason})`, command: target, workingDirectory } : null;
    }
    return { toolName, promptType: 'file_write', description: `${toolName}: ${target}`, command: target, workingDirectory, alwaysAsk: 'outside_workspace' };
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

  // A web fetch reaches a site the agent chose: the reviewer decides it
  if (toolName === 'WebFetch') {
    const url = typeof input.url === 'string' ? input.url : '';
    return url ? { toolName, promptType: 'mcp_mutation', description: `Fetch ${url}`, command: url, arguments: input, workingDirectory } : null;
  }

  // A dev server start runs its command in a shell as Bash does; list / output / stop only look or stop it
  if (isDevServerToolName(toolName)) {
    const command = devServerStartCommand(input);
    if (!command?.trim()) return null;
    const call = getGuardedModeCall('Bash', { command }, ctx);
    return call ? { ...call, toolName, description: `Start a dev server: ${command}` } : null;
  }

  if (toolName.startsWith('mcp__') && !BOOKKEEPING_SESSION_TOOLS.has(toolName)) {
    // Read-only by the same rules as Explore mode, including the workspace and source patterns
    // (built-in session tools too: pages, agent messages and the like are what Explore blocks).
    if (shouldAllowToolInMode(toolName, input, 'safe', { plansFolderPath: ctx.plansFolderPath, dataFolderPath: ctx.dataFolderPath, permissionsContext }).allowed) return null;
    const serverAndTool = toolName.replace('mcp__', '').replace(/__/g, '/');
    return { toolName, promptType: 'mcp_mutation', description: `MCP: ${serverAndTool}`, command: toolName, arguments: input, workingDirectory };
  }

  if (toolName.startsWith('api_')) {
    const method = ((input.method as string) || 'GET').toUpperCase();
    const path = input.path as string | undefined;
    const policy = evaluateApiEndpointPolicy(method, path, permissionsContext);
    if (policy.decision === 'allow') return null;
    return { toolName, promptType: 'api_mutation', description: `API: ${policy.description}`, command: policy.description, arguments: input, workingDirectory };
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
  if ((result.type !== 'allow' && result.type !== 'modify') || !isGuardableTool(ctx.toolName)) return false;
  // An allow permission rule (issue #13) is the user's own say: it is not screened.
  if (result.byRule) return false;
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

  const leave = (risk: GuardedModeRisk, note: string): PreToolUseCheckResult => {
    ctx.onDebug?.(`Auto mode: ${ctx.toolName} left with the person (${note})`);
    // #342: a thread in auto mode asks the person too (Needs you, Approve or Deny on its card and
    // pane), as a chat does; it was refused at once, so a paused auto mode refused every command
    // with nobody asked and nothing to approve that would resume it.
    if (!isAttended(check)) {
      return {
        type: 'block',
        reason: `Auto mode did not run this action (${note}): ${call!.description}. `
          + 'Nobody is watching this session to approve it. Run it from an attended session, or switch this one to Bypass permissions.',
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
  if (call.promptType === 'bash' && asksBeforeInstalls(check) && installsSoftware(call.command, {
    platform: process.platform,
    cwd: call.workingDirectory ?? ctx.workspaceRootPath,
    homeDir: homedir(),
  })) {
    return leave('outside_workspace', INSTALLS_SOFTWARE_NOTE);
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
