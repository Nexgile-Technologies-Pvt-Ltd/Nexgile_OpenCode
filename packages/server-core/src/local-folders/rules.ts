/**
 * What the app's own permission rules say to something that a chat in the cloud wants here (CLI-7). The rules of this computer hold, whatever mode the chat in the
 * cloud has: those of the person for every workspace, and those of each workspace of this computer, because a folder can belong to any of them. The strictest one
 * counts. A rule that allows something takes no question away: that is for the chats of this computer. And what every chat of this computer asks for each time (the
 * hooks and settings of Git, the settings of agents and of their rules) is asked here too, also when the person allowed changes without a question.
 */
import { getWorkspaces } from '@nexgile/shared/config'
import { type CompiledPermissionRule, evaluatePermissionRules, permissionRuleBlockReason, permissionsConfigCache, protectedPathReason } from '@nexgile/shared/agent'
import type { RuleSays } from './bridge'

export type RuledCall = { kind: 'run'; command: string; folder: string } | { kind: 'write'; path: string }

/** The rules of one workspace, with where it is. */
export interface RulesOfPlace { root: string; rules: readonly CompiledPermissionRule[] }

export function rulesHere(): RulesOfPlace[] {
  const roots = getWorkspaces().filter((one) => !one.cloud).map((one) => one.rootPath)
  // Without a workspace the rules for all of them count
  return (roots.length > 0 ? roots : ['']).map((root) => ({ root, rules: permissionsConfigCache.getMergedConfig({ workspaceRootPath: root }).rules ?? [] }))
}

export function ruleOf(call: RuledCall, places: readonly RulesOfPlace[] = rulesHere()): RuleSays {
  const [tool, input, workingDirectory] = call.kind === 'run' ? ['Bash', { command: call.command }, call.folder] : ['Write', { file_path: call.path }, null]
  let says: RuleSays = null
  for (const { root, rules } of places) {
    const decision = evaluatePermissionRules(tool!, input as Record<string, unknown>, rules, { workingDirectory: workingDirectory ?? root, workspaceRootPath: root })
    if (decision?.effect === 'deny') return { effect: 'deny', words: permissionRuleBlockReason(decision, call.kind === 'run' ? 'The command' : 'The change') }
    if (decision?.effect === 'ask') says = { effect: 'ask', words: '' }
  }
  return call.kind === 'write' && [{ root: '' }, ...places].some(({ root }) => protectedPathReason(call.path, root ? { workspaceRootPath: root } : {}) !== null) ? { effect: 'ask', words: '', isProtected: true } : says
}
