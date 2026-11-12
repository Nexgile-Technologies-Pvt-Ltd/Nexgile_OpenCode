/**
 * Guarded permission mode (issue #14, CW-39): screened automatic execution.
 *
 * Guarded mode runs tool calls like Execute, but screens every call that is not
 * read-only first (a Bash command outside the read-only allowlist, an MCP
 * mutation including session tools Explore blocks, a non-GET API call, a file
 * write outside the project):
 * - the built-in rules (`guarded-rules.ts`) flag calls that are hard to undo,
 *   reach other people or services, or change the machine outside the project;
 * - when the AI decision model's `guardedMode` feature is also on, calls the
 *   rules let through are described to the model, which can flag them too.
 * A flagged call becomes an ordinary permission prompt in an attended session,
 * and is blocked in an unattended one (automations, task runs), where nobody
 * could answer. A file write outside the working directory and the session's
 * plans/data folders always prompts. File writes inside the project run as in
 * Execute. Execute mode itself is never screened.
 *
 * Tighten-only by construction: the screen can turn an allow into a prompt or
 * block, never a block or prompt into an allow. A model that gives no answer or
 * fails turns the call into a prompt ("could not be checked"), as in Ask to
 * Edit. If the mode changes while the model thinks, the call is re-decided under
 * the new mode; if the turn stops, it is blocked instead of raising a late prompt.
 * Its prompts carry no `remember` key, so "Always Allow" cannot whitelist them.
 */

import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { applyTurnPermissionCeiling, getPermissionModeDiagnostics, isReadOnlyBashCommandWithConfig, shouldAllowToolInMode } from '../mode-manager.ts';
import { permissionsConfigCache, type PermissionsContext } from '../permissions-config.ts';
import { evaluateApiEndpointPolicy } from '../source-policy.ts';
import { expandToolPaths, runPreToolUseChecks, type PreToolUseCheckResult, type PreToolUseInput } from './pre-tool-use.ts';
import { screenGuardedCall } from './guarded-rules.ts';
import { threadAutoModeRefusal } from './thread-approval-rules.ts';
import { getThreadApprovals, isThreadSession } from '../session-scoped-tool-callback-registry.ts';
import { suggestDenyRule } from './permission-rules.ts';
import type { PermissionRule } from '../mode-types.ts';
import { isComputerUseToolName } from '../../computer-use/types.ts';
import { isDevServerToolName } from '../../dev-servers/types.ts';
import { devServerStartCommand } from '../../dev-servers/tool.ts';

/** `unchecked`: the check gave no usable answer, so the call asks rather than runs unjudged. */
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
 * Host hooks for Guarded mode. The built-in rules run without any host; the host
 * adds the AI model check and says whether anyone can answer a prompt.
 * `isActive` is synchronous so an off toggle costs the tool path nothing.
 */
export interface GuardedModeCheck {
  /** The AI model check can run (feature on and someone there to answer a prompt); checked on every call. */
  isActive(): boolean;
  /** Judge one call with the model; `null` means no answer. `signal` aborts when the turn stops. */
  check(call: GuardedModeCall, signal?: AbortSignal): Promise<GuardedModeVerdict | null>;
  /**
   * Someone can answer a permission prompt in this session. When `false`
   * (automations, task runs), a flagged call is blocked instead. Default: attended.
   */
  isAttended?(): boolean;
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

/** The same risks after "because it": "it is hard to undo, reaches other people or services". */
const RISK_CLAUSES: Record<GuardedModeRisk, string> = {
  irreversible: 'is hard to undo',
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
    if (isInside(workingDirectory, target) || isInside(ctx.plansFolderPath, target) || isInside(ctx.dataFolderPath, target)) return null;
    if (ctx.additionalDirectories?.some(dir => isInside(dir, target))) return null;
    return { toolName, promptType: 'file_write', description: `${toolName}: ${target}`, command: target, workingDirectory, alwaysAsk: 'outside_workspace' };
  }

  // Monitor runs its `command` in a shell as Bash does; without one it watches a WebSocket (a read)
  if (toolName === 'Bash' || toolName === 'Monitor') {
    const command = typeof input.command === 'string' ? input.command : '';
    if (!command.trim()) return null;
    if (isReadOnlyBashCommandWithConfig(command, permissionsConfigCache.getMergedConfig(permissionsContext))) return null;
    return { toolName, promptType: 'bash', description: `Execute: ${command}`, command, workingDirectory, additionalDirectories: ctx.additionalDirectories };
  }

  // Computer use has its own per-app prompt (allow / always / deny), as in Ask mode.
  if (isComputerUseToolName(toolName)) return null;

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
  // A turn ceiling (a question: changes ask first) takes the turn out of Guarded mode.
  return applyTurnPermissionCeiling(ctx.sessionId, getPermissionModeDiagnostics(ctx.sessionId).permissionMode) === 'guarded';
}

/** The "Always Deny" suggestion for a Guarded-mode prompt. */
function withDenyRule(ctx: PreToolUseInput): { denyRule?: PermissionRule } {
  const denyRule = suggestDenyRule(ctx.toolName, expandToolPaths(ctx.toolName, ctx.input).input, {
    workingDirectory: ctx.workingDirectory ?? ctx.workspaceRootPath,
    workspaceRootPath: ctx.workspaceRootPath,
  });
  return denyRule ? { denyRule } : {};
}

function modelCheckActive(check: GuardedModeCheck | null | undefined): check is GuardedModeCheck {
  if (!check) return false;
  try {
    return check.isActive();
  } catch {
    return false;
  }
}

function isAttended(check: GuardedModeCheck | null | undefined): boolean {
  if (!check?.isAttended) return true;
  try {
    return check.isAttended();
  } catch {
    return true;
  }
}

/**
 * Consult the check for an allowed call in Guarded mode. Returns the original
 * result unless the check reports a risk, in which case the call becomes a
 * permission prompt. Never throws.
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

  let risks: GuardedModeRisk[] = [];
  if (call.alwaysAsk) {
    risks = [call.alwaysAsk];
  } else {
    try {
      risks = screenGuardedCall(call);
    } catch {
      risks = ['unchecked'];
    }
    // The rules let it through: the AI model, when on, gets a say too (it can only add risks).
    if (risks.length === 0 && modelCheckActive(check)) {
      try {
        const verdict = await check.check(call, options.signal);
        risks = Array.isArray(verdict?.risks) ? verdict.risks.filter(risk => Object.hasOwn(RISK_LABELS, risk)) : ['unchecked'];
      } catch {
        risks = ['unchecked'];
      }
    }
  }

  // The turn stopped while the check thought: nothing should run, and a prompt now would be a ghost.
  if (options.signal?.aborted) return { type: 'block', reason: 'The turn was stopped.' };
  // The mode changed meanwhile: decide under the current mode instead of returning a Guarded-mode allow.
  if (getPermissionModeDiagnostics(ctx.sessionId).permissionMode !== 'guarded') return runPreToolUseChecks(ctx);
  if (risks.length === 0) return result;

  const reason = risks.map(risk => RISK_LABELS[risk]).join(', ');
  const because = risks.map(risk => RISK_CLAUSES[risk]).join(', ');
  ctx.onDebug?.(`Guarded mode: ${ctx.toolName} flagged (${reason})`);
  // THR-22: a thread in auto mode is refused at once instead of asking the person.
  if (isThreadSession(ctx.sessionId)) {
    const refused = threadAutoModeRefusal(getThreadApprovals(ctx.sessionId), 'guarded', `it ${because}: ${call.description}`);
    if (refused) return refused;
  }
  if (!isAttended(check)) {
    return {
      type: 'block',
      reason: `The Guarded permission level blocked this action because it ${because}: ${call.description}. `
        + 'Nobody is watching this session to approve it. Run it from an attended session, or switch this one to Execute mode.',
    };
  }
  return {
    type: 'prompt',
    promptType: call.promptType,
    description: `Guarded (${reason}) · ${call.description}`,
    command: call.command,
    modifiedInput: result.type === 'modify' ? result.input : undefined,
    ...withDenyRule(ctx),
  };
}
