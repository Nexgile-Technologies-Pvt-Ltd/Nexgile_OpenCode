/**
 * SSK-2.2: the skill rules of a Specs agent turn's writes (specs/agent-chat/skill-rules.ts). Before
 * `suggest_spec_change` suggests on a document, `propose_document` proposes a new one, `propose_work_items` proposes
 * work items or `propose_rename` a new title, `checkTurnRules` refuses with the tool error `rules_not_read` while a
 * skill of the chat's project tied to that kind of writing is not read in the turn at its current revision. The
 * refusal names the skills (`details.skills`: name and title), so the agent reads them with `read_skill` and calls
 * again. Which kind each write is: `writingOf` (`skillRuleActionOfKind` of `@nexgile/spec-model/skills`).
 *
 * Only a turn's token is held to the rules (a coding agent's MCP client is not: the story leaves those out). An
 * automation's suggestion kept for a person (AUTO-1.2) is checked before it is kept (suggest-spec-change.ts
 * `beforeHold`), not when the approved call runs: the person approved that change as it is. Off while
 * the kill switch `specs.skill_rules` is off, and while `specs.agent_chat_skills` is (read_skill answers
 * `feature_disabled` then, so a rule could never be met). Comments, moves and deletions write no content of a kind, and
 * are never held.
 */
import type { OrgTx } from '@nexgile/db'
import { skillRuleActionOfKind, type SkillRuleAction } from '@nexgile/spec-model/skills'
import { rulesToHold } from '../specs/agent-chat/skill-rules.ts'
import { fullDepthOn } from '../specs/full-depth.ts'
import { recordAnswerUses } from '../specs/skill-uses/record.ts'
import { agentTurnOf } from './agent-turn.ts'
import { McpToolFailure } from './errors.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'

/** What each action is, in the words of a refusal. */
const ACTION_WORDS: Record<SkillRuleAction, string> = {
  'requirements.write': 'requirements',
  'design.write': 'designs',
  'work_items.write': 'work items and task lists',
  'knowledge.write': 'knowledge notes',
  'tests.write': 'test cases',
  'feedback.write': 'feedback',
}

/** Skills a refusal names at most (the agent reads them one by one; the project holds at most 200). */
const NAMED_MAX = 20

/**
 * The kind of writing a change to a document of `kind` is in this answer. DPH-4: the page of a feature is written by the requirements rules
 * while `specs.full_depth` is on, so an agent has read them, with the project's list of cases, before it writes on one.
 */
export const writingOf = (deps: Pick<McpToolDeps, 'app'>, ctx: Pick<McpToolContext, 'principal'>, orgId: string, kind: string): SkillRuleAction | null =>
  skillRuleActionOfKind(kind, fullDepthOn(deps.app.flags, orgId, ctx.principal.userId))

/** Whether skill rules hold for the organisation and person: both kill switches on. */
export function skillRulesOn(flags: McpToolDeps['app']['flags'], who: { orgId: string; userId: string }): boolean {
  return flags.isEnabled('specs.skill_rules', who) && flags.isEnabled('specs.agent_chat_skills', who)
}

/**
 * Refuses a turn's write of `action` in `projectId` with `rules_not_read` while a skill tied to it is unread, in the
 * caller's transaction (nothing for any other caller, or with no action).
 */
export async function requireRulesRead(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, projectId: string, action: SkillRuleAction | null): Promise<void> {
  const turn = agentTurnOf(ctx)
  if (!turn || !action || tx.orgId !== turn.orgId || turn.automation?.approved) return
  if (!skillRulesOn(deps.app.flags, { orgId: turn.orgId, userId: ctx.principal.userId })) return
  const { unread, read } = await rulesToHold(tx, turn, projectId, fullDepthOn(deps.app.flags, turn.orgId, ctx.principal.userId), action)
  // LRN-2: the answer writes something by them
  if (unread.length === 0) return recordAnswerUses(tx, turn, read.map((s) => s.id))
  deps.app.metrics.specsAgentLimitRefusals.inc({ limit: 'rules_not_read' })
  const refusal = rulesNotRead(action, unread)
  throw new McpToolFailure('rules_not_read', refusal.message, refusal.details)
}

/** The refusal of a write while `unread` skills tied to `action` are unread: its message and details (SSK-3.2's harness gives the same). */
export function rulesNotRead(action: SkillRuleAction, unread: ReadonlyArray<{ name: string; title: string }>): { message: string; details: { action: SkillRuleAction; skills: Array<{ name: string; title: string }> } } {
  const named = unread.slice(0, NAMED_MAX)
  const list = named.map((s) => `"${s.name}"`).join(', ') + (unread.length > named.length ? ` and ${unread.length - named.length} more (list_skills lists them)` : '')
  return {
    message: `The team's rules for ${ACTION_WORDS[action]} must be read first in this answer, as they are now: call read_skill for ${list}, follow ${unread.length === 1 ? 'it' : 'them'}, then make this change again.`,
    details: { action, skills: named.map((s) => ({ name: s.name, title: s.title })) },
  }
}

/** `requireRulesRead` in a transaction of its own, in the turn's organisation. */
export async function checkTurnRules(deps: McpToolDeps, ctx: McpToolContext, target: { orgId: string; projectId: string; action: SkillRuleAction | null }): Promise<void> {
  const turn = agentTurnOf(ctx)
  if (!turn || !target.action || target.orgId !== turn.orgId || turn.automation?.approved) return
  if (!skillRulesOn(deps.app.flags, { orgId: turn.orgId, userId: ctx.principal.userId })) return
  await deps.app.db.withOrg(turn.orgId, (tx) => requireRulesRead(deps, ctx, tx, target.projectId, target.action), { userId: ctx.principal.userId, name: 'mcp.turn_rules.check' })
}
