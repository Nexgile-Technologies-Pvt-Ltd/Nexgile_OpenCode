/**
 * SSK-2.2: the rules skills of a kind of writing with the text that a model gets of them: for a turn about a document, an area of a long
 * recovery run, and a drafting job. DPH-3 puts the project's list of cases under one of them, DPH-4 the part for requirements in full depth
 * into it (`skillWords`), both only while `specs.full_depth` is on.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatPromptRuleSkill } from '@nexgile/shared/specs/agent-chat-prompt'
import type { SkillRuleAction } from '@nexgile/spec-model/skills'
import { withCases } from '../requirement-cases/agent.ts'
import type { ContextReader } from './context.ts'
import type { RuleSkill } from './skill-rules.ts'
import { readableSkill, skillWords, type SkillWithText } from './skills.ts'

export type RuleWithText = SkillWithText & Pick<RuleSkill, 'cases'> & {
  /** Its text as a model reads it, with the list of cases where it stands under this one. */
  words: string
}

/** Those of `skills` (`ruleSkillsOf`) that are tied to `action` and that the person may read. */
export async function rulesWithText(tx: OrgTx, who: Pick<ContextReader, 'userId' | 'projectId'>, skills: readonly RuleSkill[], action: SkillRuleAction | null, fullDepth: boolean): Promise<RuleWithText[]> {
  const out: RuleWithText[] = []
  for (const k of action ? skills.filter((s) => s.rules.includes(action)) : []) {
    const read = await readableSkill(tx, who, k.id)
    if (read) out.push({ ...read, cases: k.cases, words: withCases(skillWords(read, fullDepth), k.cases) })
  }
  return out
}

/** One of them as a prompt carries it. */
export const ruleForPrompt = (k: RuleWithText): AgentChatPromptRuleSkill => ({ id: k.id, name: k.name, title: k.title, instructions: k.words })
