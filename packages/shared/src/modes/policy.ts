/**
 * The mode check of the permission pipeline (MSH-01): a tool outside the session's
 * mode is refused, and an edit outside the mode's `fileRegex` is refused with the
 * mode's restriction description (the Coding Agent's `FileRestrictionError` text).
 *
 * The mode is held per session (set by the agent backend) and read by the centralized
 * PreToolUse pipeline, so the Claude and Pi backends enforce it the same way.
 */

import { isAbsolute, relative, resolve, sep } from 'node:path';
import { resolveSessionMode } from './builtin.ts';
import { classifyModeTool, isToolOfferedInMode } from './tool-groups.ts';
import { getGroupName, getGroupOptions, type ModeConfig } from './types.ts';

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
}

/** Input fields that name the file an edit tool changes. */
const EDIT_PATH_FIELDS = ['file_path', 'path', 'notebook_path'] as const;

/** Modes whose plan files may live in the session's plans folder. */
const PLANNING_MODE_SLUGS = new Set(['plan']);

function toPosix(path: string): string {
  return path.split(sep).join('/').replace(/\\/g, '/');
}

/** `filePath` relative to `base`, or undefined when it resolves outside it. */
function relativeInside(filePath: string, base: string | undefined): string | undefined {
  if (!base) return isAbsolute(filePath) ? undefined : toPosix(filePath);
  const absolute = isAbsolute(filePath) ? filePath : resolve(base, filePath);
  const rel = relative(base, absolute);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined;
  return toPosix(rel);
}

function matches(pattern: string, path: string): boolean {
  try {
    return new RegExp(pattern).test(path);
  } catch {
    return false;
  }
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
  if (!isToolOfferedInMode(mode, toolName)) {
    return {
      type: 'block',
      reason: `Tool "${toolName}" is not allowed in ${mode.name} mode. Continue with the tools this mode has, or ask the user to switch modes.`,
    };
  }
  if (classifyModeTool(toolName) !== 'edit') return { type: 'allow' };

  const editGroup = mode.groups.find(group => getGroupName(group) === 'edit');
  const options = editGroup ? getGroupOptions(editGroup) : undefined;
  if (!options?.fileRegex) return { type: 'allow' };

  const planning = PLANNING_MODE_SLUGS.has(mode.slug);
  for (const field of EDIT_PATH_FIELDS) {
    const value = input[field];
    if (typeof value !== 'string' || !value) continue;
    const inWorkspace = relativeInside(value, ctx.workingDirectory);
    const inPlans = planning && ctx.plansFolderPath ? relativeInside(value, ctx.plansFolderPath) : undefined;
    const ok = (inWorkspace !== undefined && matches(options.fileRegex, inWorkspace))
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
