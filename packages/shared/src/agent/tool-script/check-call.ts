/**
 * The check a tool script's nested MCP call goes through (MCP-09) before it runs: the same steps
 * a direct call of that tool gets from either backend's PreToolUse, in the same order.
 *
 * 1. hooks.json PreToolUse hooks (a refusal stops the call; `updatedInput` rewrites it; `ask`
 *    forces the approval card).
 * 2. The permission pipeline (`runPreToolUseChecks`): Explore blocks mutations, the session mode's
 *    tool groups and MCP servers apply, permission rules, guide.md prerequisites. A source that is
 *    not active is refused: a script reaches only the sources its catalog listed.
 * 3. The Guarded-mode risk check, when that mode is on.
 * 4. An approval card when the pipeline asks for one ("Always Allow" remembered as usual).
 * 5. The user's Pre Tool Use hooks.
 *
 * The outer `run_tool_script` call itself is allowed in every mode (mode-manager), because each
 * nested call is judged here on its own.
 */

import type { PermissionCallback } from '../backend/types.ts'
import { applyGuardedModeCheck, needsGuardedModeCheck, type GuardedModeCheck } from '../core/guarded-mode.ts'
import { throughPullRequestGate } from '../core/pull-request-gate.ts'
import type { HooksJsonPreToolUseResult } from '../core/hooks-json-runtime.ts'
import {
  beforeToolChecks,
  forceHookPermissionPrompt,
  refusedMeanwhile,
  runPreToolUseChecks,
  type PreToolUseCheckResult,
  type PreToolUseInput,
} from '../core/pre-tool-use.ts'
import type { ScriptCallCheck } from './run-tool-script.ts'

/** What the check needs from the agent. */
export interface ScriptCallCheckDeps {
  runHooksJsonPreToolUse(toolName: string, input: Record<string, unknown>, signal: AbortSignal): Promise<Pick<HooksJsonPreToolUseResult, 'blockReason' | 'updatedInput' | 'ask'>>
  buildCheckInput(toolName: string, input: Record<string, unknown>): PreToolUseInput
  guardedModeCheck: GuardedModeCheck | null
  /**
   * Show an approval card and wait for the answer: true approved; false denied, or nobody can
   * answer; a string is a PermissionRequest hook's refusal, which the caller reads as the reason.
   */
  askPermission(request: Omit<Parameters<PermissionCallback>[0], 'requestId'>, remember: Extract<PreToolUseCheckResult, { type: 'prompt' }>['remember'], signal: AbortSignal): Promise<boolean | string>
  runPreToolUseHooks(toolName: string, input: Record<string, unknown>, signal: AbortSignal): Promise<{ blockReason: string | null }>
  debug?(message: string): void
}

/** Check one nested call. Never throws. */
export async function checkScriptedToolCall(
  deps: ScriptCallCheckDeps,
  toolName: string,
  rawInput: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ScriptCallCheck> {
  try {
    let input = rawInput
    const hooksJson = await deps.runHooksJsonPreToolUse(toolName, input, signal)
    if (hooksJson.blockReason) return { allowed: false, reason: hooksJson.blockReason }
    if (hooksJson.updatedInput) input = hooksJson.updatedInput

    const checkInput = deps.buildCheckInput(toolName, input)
    await beforeToolChecks(checkInput.sessionId, toolName, input)
    let result = runPreToolUseChecks(checkInput)
    if (result.type === 'source_activation_needed') {
      return {
        allowed: false,
        reason: `Source "${result.sourceSlug}" is not active in this session, so a script cannot call its tools.`,
      }
    }
    if (hooksJson.ask) result = forceHookPermissionPrompt(result, toolName, input, hooksJson.ask.reason)
    if (needsGuardedModeCheck(result, checkInput, deps.guardedModeCheck)) {
      result = await applyGuardedModeCheck(result, checkInput, deps.guardedModeCheck, { signal })
    }
    result = await throughPullRequestGate(result, { toolName, input, sessionId: checkInput.sessionId, workingDirectory: checkInput.workingDirectory, signal })

    let finalInput = input
    switch (result.type) {
      case 'block':
        return { allowed: false, reason: result.reason }
      case 'allow':
        break
      case 'modify':
        finalInput = result.input
        break
      case 'prompt': {
        deps.debug?.(`[tool script] asking approval for ${toolName}`)
        const allowed = await deps.askPermission({
          toolName,
          command: result.command ?? '',
          description: result.description,
          type: result.promptType,
          appName: result.appName,
          reason: result.reason,
          impact: result.impact,
          requiresSystemPrompt: result.requiresSystemPrompt,
          canRemember: result.promptType === 'admin_approval' ? undefined : !!result.remember,
          alwaysAsk: result.alwaysAsk,
          denyRule: result.denyRule,
          rememberForMinutes: result.rememberForMinutes,
          commandHash: result.commandHash,
          approvalTtlSeconds: result.approvalTtlSeconds,
        }, result.remember, signal)
        if (allowed !== true) return { allowed: false, reason: typeof allowed === 'string' ? allowed : 'permission denied by user' }
        const meanwhile = await refusedMeanwhile(checkInput)
        if (meanwhile) return { allowed: false, reason: meanwhile }
        finalInput = result.modifiedInput ?? input
        break
      }
      default:
        // call_llm / spawn_session intercepts are session tools, never a script's MCP call
        return { allowed: false, reason: `${toolName} cannot be called from a script` }
    }

    const hooks = await deps.runPreToolUseHooks(toolName, finalInput, signal)
    if (hooks.blockReason) return { allowed: false, reason: hooks.blockReason }
    return { allowed: true, input: finalInput }
  } catch (error) {
    return { allowed: false, reason: `the permission check failed: ${error instanceof Error ? error.message : String(error)}` }
  }
}
