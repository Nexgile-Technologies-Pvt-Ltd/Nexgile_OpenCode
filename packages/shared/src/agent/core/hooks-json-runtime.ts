/**
 * The `hooks.json` hooks of one agent session (MSH-12), shared by both
 * backends: BaseAgent owns one and calls it at each event.
 *
 * - Tool events: `preToolUse` runs before the permission pipeline (a deny
 *   stops the call before any approval); `postToolUse` runs PostToolUse or
 *   PostToolUseFailure, then one file event per file the agent's own file tool
 *   created, changed or deleted (PostFileCreate / PostFileSave /
 *   PostFileDelete). A file the user saves in an editor fires FileChanged
 *   instead (HookSession watches the files FileChanged hooks name).
 * - Everything else goes through `emit`.
 */

import type { LoadedSkill } from '../../skills/types.ts';
import { loadSkillHooks } from '../../hooks/skill-hooks.ts';
import { isAbsolute, resolve } from 'node:path';
import {
  captureAgentFileStates,
  diffAgentFileStates,
  FILE_CHANGE_EVENTS,
  isAgentFileTool,
  toolFilePaths,
  type FileState,
} from '../../hooks/file-changes.ts';
import { HookSession, type HookChatStarter, type HookEmitInput, type HookSessionOptions } from '../../hooks/session.ts';
import type { HookEventName } from '../../hooks/events.ts';
import type { HookEventOutcomeWithExtras, HookToolContext } from '../../hooks/engine.ts';
import { hookRelativePath } from '../../hooks/matcher.ts';
import { escapeHookAgentText, type HookAnswerExtra } from '../../hooks/contract.ts';
import type { HookModelAsk } from '../../hooks/model-actions.ts';
import type { HookMcpToolCaller } from '../../hooks/network-actions.ts';

/** The approval card's line for a PreToolUse hook that answered "ask": who asks, and its own reason when it gave one. */
export function hookAskReason(hookId: string, reason: string | undefined): string {
  const asks = `A PreToolUse hook ("${hookId}") asks you to confirm this call`;
  const why = reason?.trim();
  return why ? `${asks}: ${why}` : `${asks}.`;
}

/**
 * What the agent reads when a PreToolUse hook blocks a call. The hook's own words alone would read as output of a
 * command that never ran, and the agent would look for the program that printed them. It is also told what a block
 * means, as a permission rule's is: an agent whose Edit of a frozen file was blocked made the same edit with a script
 * in the shell, which the hook does not look at. A hook that names the way to take ("use bun, not npm") is followed.
 */
export function hookBlockReason(hookId: string | undefined, reason: string | undefined): string {
  const blocked = `A PreToolUse hook of the user ("${hookId ?? '?'}") blocked this call, so it did not run`;
  const why = reason?.trim();
  return `${why ? `${blocked}: ${why}` : `${blocked}.`}\n${HOOK_BLOCK_MEANING}`;
}

const HOOK_BLOCK_MEANING =
  'It is a rule of the user. Unless these words name the way to take instead, do not try to reach the same result another way (another tool, a script, the same file by another name): leave it undone, and tell the user what was blocked and why.';

export interface AgentHooksRuntimeDeps {
  getProjectRoot: () => string;
  /** The workspace folder (its plugins' hooks, COW-01). */
  getWorkspaceRoot?: () => string | undefined;
  getSessionId: () => string;
  /** The session's mode (its mode slug: code, chat, plan or a custom mode). */
  getMode: () => string;
  /** The directory relative tool paths are resolved against. */
  getCwd: () => string;
  parentSessionId?: string;
  isSubtask?: boolean;
  debug?: (message: string) => void;
  /** Test seam: options passed to the HookSession. */
  sessionOptions?: Partial<HookSessionOptions>;
  /** Notices raised outside a turn (FileChanged). */
  onNotice?: (notice: string) => void;
  /** The folder of the variables hooks keep for the agent's commands (`CLAUDE_ENV_FILE`, hooks/env-file.ts). */
  getEnvFileDir?: () => string | undefined;
  /** Asks a model for a prompt or verifier hook (MSH-13). */
  askModel?: HookModelAsk;
  /** The model prompt and verifier hooks ask; undefined: the backend's fast model. */
  getHookModel?: () => string | undefined;
  /** Calls a tool of an enabled source for an mcp_tool hook (MSH-13). */
  callMcpTool?: HookMcpToolCaller;
  /** Starts a new chat for an agent hook with `newChat` (OpenCode extension, MSH-20). */
  startChat?: HookChatStarter;
}

/** What a PreToolUse run decided. */
export interface HooksJsonPreToolUseResult {
  /** The refusal, escaped for the agent (null: the call may go on). */
  blockReason: string | null;
  context: string | null;
  /**
   * The call's new arguments (`hookSpecificOutput.updatedInput`): the first
   * hook's that wrote one (global hooks run first). The permission pipeline
   * judges the rewritten call as the model's own.
   */
  updatedInput: Record<string, unknown> | null;
  /** A hook answered `ask`: the call shows the approval card, whatever the permission mode. */
  ask: { reason: string } | null;
  outcome: HookEventOutcomeWithExtras | null;
}

const NO_PRE_TOOL_DECISION: HooksJsonPreToolUseResult = { blockReason: null, context: null, updatedInput: null, ask: null, outcome: null };

const MAX_PENDING_FILE_STATES = 200;

export class AgentHooksRuntime {
  private session: HookSession | null = null;
  private readonly fileStates = new Map<string, Map<string, FileState>>();

  constructor(private readonly deps: AgentHooksRuntimeDeps) {}

  /** The session's hooks (the snapshot is taken on first use and kept). */
  /**
   * A skill was used in the session: its front-matter hooks run from now on
   * (MSH-16). Returns how many were added (0 when already added or none).
   */
  useSkill(skill: LoadedSkill): number {
    try {
      const session = this.getSession();
      const source = `skill:${skill.path}`;
      if (session.hasSessionHookSource(source)) return 0;
      const { hooks, issues } = loadSkillHooks(skill);
      if (hooks.length === 0 && issues.length === 0) return 0;
      session.addSessionHooks(source, hooks, issues);
      for (const issue of issues) this.deps.debug?.(`[hooks.json] skill ${skill.slug}: ${issue.message}`);
      if (hooks.length) this.deps.debug?.(`[hooks.json] skill ${skill.slug} registered ${hooks.length} hook(s)`);
      return hooks.length;
    } catch (error) {
      this.deps.debug?.(`[hooks.json] could not register the hooks of skill ${skill.slug}: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  }

  getSession(): HookSession {
    if (!this.session) {
      this.session = new HookSession({
        sessionId: this.deps.getSessionId(),
        projectRoot: this.deps.getProjectRoot(),
        ...(this.deps.getWorkspaceRoot?.() ? { workspaceRoot: this.deps.getWorkspaceRoot()! } : {}),
        getMode: this.deps.getMode,
        ...(this.deps.parentSessionId ? { parentSessionId: this.deps.parentSessionId } : {}),
        ...(this.deps.isSubtask ? { isSubtask: true } : {}),
        ...(this.deps.onNotice ? { onNotice: this.deps.onNotice } : {}),
        ...(this.deps.getEnvFileDir?.() ? { envFileDir: this.deps.getEnvFileDir()! } : {}),
        ...(this.deps.askModel ? { askModel: this.deps.askModel } : {}),
        ...(this.deps.getHookModel ? { getHookModel: this.deps.getHookModel } : {}),
        ...(this.deps.callMcpTool ? { callMcpTool: this.deps.callMcpTool } : {}),
        ...(this.deps.startChat ? { startChat: this.deps.startChat } : {}),
        // The Hooks panel's hooks keep their run history in the workspace folder (MSH-20)
        ...(this.deps.getWorkspaceRoot?.() ? { historyRoot: this.deps.getWorkspaceRoot()! } : {}),
        ...this.deps.sessionOptions,
      });
      // Take the snapshot now: it is what this session runs to its end
      this.session.getSnapshot();
    }
    return this.session;
  }

  /** The person picked another folder for the chat: its project hooks run from now on (HookSession.changeProject). */
  followFolder(): void {
    try {
      this.session?.changeProject(this.deps.getProjectRoot());
    } catch (error) {
      this.deps.debug?.(`[hooks.json] could not read the hooks of the new folder: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The folder of the variables hooks keep for the agent's commands (undefined: none). */
  envFileDir(): string | undefined {
    return this.deps.getEnvFileDir?.();
  }

  /** Run an event's hooks. Never throws. */
  async emit(event: HookEventName, input: HookEmitInput = {}): Promise<HookEventOutcomeWithExtras> {
    return this.getSession().emit(event, input);
  }

  hasHooks(event: HookEventName): boolean {
    try {
      return this.getSession().hasHooksForEvent(event);
    } catch {
      return false;
    }
  }

  /** The tool context of a call: name, arguments and the files it names. */
  toolContext(toolName: string, input: Record<string, unknown> | undefined, toolUseId?: string): HookToolContext {
    return {
      name: toolName,
      ...(input ? { input } : {}),
      ...(toolUseId ? { toolUseId } : {}),
      paths: toolFilePaths(input, this.deps.getCwd()),
    };
  }

  private toolPayload(tool: HookToolContext): Record<string, unknown> {
    return { kind: 'tool_use', name: tool.name, ...(tool.toolUseId ? { toolUseId: tool.toolUseId } : {}), arguments: tool.input ?? {} };
  }

  private fileStateKey(toolName: string, input: Record<string, unknown> | undefined, toolUseId?: string): string {
    if (toolUseId) return toolUseId;
    try {
      return `${toolName}\0${JSON.stringify(input ?? {})}`;
    } catch {
      return toolName;
    }
  }

  /**
   * PreToolUse, before the permission pipeline: a refusal blocks the call (its
   * reason goes to the agent). Also notes the files an agent file tool is
   * about to change, when file-event hooks exist.
   */
  async preToolUse(toolName: string, input: Record<string, unknown>, toolUseId?: string, signal?: AbortSignal): Promise<HooksJsonPreToolUseResult> {
    try {
      const session = this.getSession();
      if (isAgentFileTool(toolName) && Object.values(FILE_CHANGE_EVENTS).some(event => session.hasHooksForEvent(event))) {
        const states = captureAgentFileStates(toolName, input, this.deps.getCwd(), this.deps.getProjectRoot());
        if (states) {
          this.fileStates.set(this.fileStateKey(toolName, input, toolUseId), states);
          if (this.fileStates.size > MAX_PENDING_FILE_STATES) {
            const oldest = this.fileStates.keys().next().value;
            if (oldest !== undefined) this.fileStates.delete(oldest);
          }
        }
      }
      if (!session.hasHooksForEvent('PreToolUse')) return NO_PRE_TOOL_DECISION;
      const tool = this.toolContext(toolName, input, toolUseId);
      const outcome = await session.emit('PreToolUse', { tool, fields: { tool: this.toolPayload(tool) }, ...(signal ? { signal } : {}) });
      if (outcome.blocked) {
        return { ...NO_PRE_TOOL_DECISION, blockReason: escapeHookAgentText(hookBlockReason(outcome.blockedBy, outcome.reason)), outcome };
      }
      let updatedInput: Record<string, unknown> | null = null;
      let ask: { reason: string } | null = null;
      for (const { hook, extra } of outcome.extras) {
        const answer = extra as HookAnswerExtra;
        if (answer.updatedInput) {
          if (!updatedInput) {
            updatedInput = answer.updatedInput;
            this.deps.debug?.(`[hooks.json] PreToolUse hook "${hook.hook.id}" rewrote the ${toolName} call`);
          } else {
            this.deps.debug?.(`[hooks.json] updatedInput of "${hook.hook.id}" was ignored: an earlier hook's rewrite applies`);
          }
        }
        if (answer.decision === 'ask' && !ask) ask = { reason: hookAskReason(hook.hook.id, answer.reason) };
      }
      return {
        blockReason: null,
        context: outcome.agentContext.length ? outcome.agentContext.join('\n') : null,
        updatedInput,
        ask,
        outcome,
      };
    } catch (error) {
      this.deps.debug?.(`[hooks.json] PreToolUse failed: ${error instanceof Error ? error.message : String(error)}`);
      return NO_PRE_TOOL_DECISION;
    }
  }

  /** True when a post-tool or file-event hook may run for this tool (Pi asks before sending the result back). */
  hasPostToolHooks(toolName: string): boolean {
    try {
      const session = this.getSession();
      if (session.hasHooksForEvent('PostToolUse') || session.hasHooksForEvent('PostToolUseFailure')) return true;
      return isAgentFileTool(toolName) && Object.values(FILE_CHANGE_EVENTS).some(event => session.hasHooksForEvent(event));
    } catch {
      return false;
    }
  }

  /**
   * PostToolUse or PostToolUseFailure, then the file events of an agent file
   * tool. Returns the text for the agent (or null) and the notices for the user.
   */
  async postToolUse(
    toolName: string,
    input: Record<string, unknown> | undefined,
    output: string,
    isError: boolean,
    toolUseId?: string,
    signal?: AbortSignal,
  ): Promise<{ context: string | null; notices: string[] }> {
    const parts: string[] = [];
    const notices: string[] = [];
    try {
      const session = this.getSession();
      const event: HookEventName = isError ? 'PostToolUseFailure' : 'PostToolUse';
      const tool = this.toolContext(toolName, input, toolUseId);
      if (session.hasHooksForEvent(event)) {
        const outcome = await session.emit(event, {
          tool,
          fields: {
            tool: this.toolPayload(tool),
            result: isError ? { outcome: 'failed', error: output.slice(0, 4000), output: output.slice(0, 4000) } : { outcome: 'ok' },
          },
          ...(signal ? { signal } : {}),
        });
        parts.push(...outcome.agentContext);
        notices.push(...outcome.notices);
      }

      const key = this.fileStateKey(toolName, input, toolUseId);
      const before = this.fileStates.get(key);
      if (before) {
        this.fileStates.delete(key);
        const projectRoot = this.deps.getProjectRoot();
        for (const { path, change } of diffAgentFileStates(before)) {
          const fileEvent = FILE_CHANGE_EVENTS[change];
          const absolutePath = isAbsolute(path) ? path : resolve(projectRoot, path);
          const outcome = await session.emit(fileEvent, {
            tool,
            filePath: absolutePath,
            fields: {
              file: { path: hookRelativePath(absolutePath, projectRoot), absolutePath, change },
              tool: { name: toolName, ...(toolUseId ? { toolUseId } : {}) },
            },
            ...(signal ? { signal } : {}),
          });
          parts.push(...outcome.agentContext);
          notices.push(...outcome.notices);
        }
      }
    } catch (error) {
      this.deps.debug?.(`[hooks.json] post-tool hooks failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { context: parts.length ? parts.join('\n') : null, notices };
  }

  dispose(): void {
    this.session?.dispose();
    this.session = null;
    this.fileStates.clear();
  }
}
