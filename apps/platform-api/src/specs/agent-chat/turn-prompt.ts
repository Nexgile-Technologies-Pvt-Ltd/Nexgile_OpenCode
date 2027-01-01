/**
 * The prompts of an Ask the agent turn, from what the turn read (turns.ts `prepare`): pure, so SSK-3.2's skill test
 * harness (`test/skill-harness/`) builds a built-in skill's turn on a fixture project with the same code.
 *
 * - `agentChatTurnSkillLines`: what comes before the question (SSK-2.2's writing rules of the document's kind, then
 *   AGT-3's chosen skill), with and without the tools, and which rules skills it carries whole.
 * - `chatWritingRules`: the skills tied to each kind of writing the chat's tools write, for the instructions' list.
 * - `agentChatTurnPrompts`: the three prompts a runner gets (with the tools, without them, and the follow-up of a
 *   session that holds the chat), each within the runner's limit (the references' text gives way first).
 */
import {
  agentChatFitSources,
  agentChatRulesLines,
  agentChatSkillLines,
  buildAgentChatInstructions,
  renderAgentChatTurn,
  type AgentChatPromptChosenSkill,
  type AgentChatPromptInput,
  type AgentChatPromptRule,
  type AgentChatPromptRuleSkill,
  type AgentChatTurnMessage,
  type AgentChatWriteLimits,
} from '@nexgile/shared/specs/agent-chat-prompt'
import { skillRuleActionOfKind, type SkillRuleAction } from '@nexgile/spec-model/skills'

/** SSK-2.2: the kinds of writing the chat's tools write, in the order the instructions list their rules. */
export const CHAT_RULE_ACTIONS: readonly SkillRuleAction[] = ['requirements.write', 'design.write', 'work_items.write', 'knowledge.write']

/** SSK-2.2: the skills tied to each kind of writing the chat's tools write (kinds with none left out). DPH-4: in full depth those of requirements hold for the page of a feature too. */
export function chatWritingRules(skills: ReadonlyArray<{ name: string; title: string; rules: readonly string[] }>, fullDepth: boolean): AgentChatPromptRule[] {
  return CHAT_RULE_ACTIONS.map((action) => ({ action, ...(fullDepth && action === skillRuleActionOfKind('feature', true) ? { withFeatures: true } : {}), skills: skills.filter((k) => k.rules.includes(action)).map((k) => ({ name: k.name, title: k.title })) })).filter((r) => r.skills.length > 0)
}

export interface AgentChatTurnSkillInput {
  /** SSK-2.2: the rules skills tied to the kind of the document the question is about, with their text. */
  rules: readonly AgentChatPromptRuleSkill[]
  /** That document's kind ('' when the question is about no document). */
  documentKind: string
  /** AGT-3: the skill the question chose, read as the person; null for none. */
  chosen: AgentChatPromptChosenSkill | null
  /** The question chose a skill the person can no longer read. */
  chosenUnavailable: boolean
}

/** The lines before the question: the rules of the document's kind, then the chosen skill; and the rules carried whole. */
export function agentChatTurnSkillLines(input: AgentChatTurnSkillInput, withTools: boolean, rules: readonly AgentChatPromptRuleSkill[] = input.rules): { lines: string[]; includedRules: string[] } {
  const ruled = agentChatRulesLines(rules, { documentKind: input.documentKind, toolsAvailable: withTools })
  const skill = agentChatSkillLines(input.chosen, { toolsAvailable: withTools, unavailable: input.chosenUnavailable })
  return { lines: [...ruled.lines, ...skill], includedRules: ruled.included }
}

/** What the instructions are built from, but the switches the turn sets for its two sessions. */
export type AgentChatTurnBase = Omit<AgentChatPromptInput, 'toolsAvailable' | 'writesAvailable' | 'writeLimits' | 'questionsAvailable' | 'oneQuestion' | 'testCasesAvailable' | 'itemChangesAvailable' | 'wireframesAvailable' | 'contractsAvailable' | 'termsAvailable' | 'qualityAvailable' | 'demandsAvailable' | 'topicsAvailable' | 'casesAvailable' | 'questionSetsAvailable' | 'openPointsAvailable' | 'outsideActionsAvailable' | 'changeRequestsAvailable' | 'impactAvailable' | 'ruleFilesAvailable'>

export interface AgentChatTurnPromptInput {
  base: AgentChatTurnBase
  /** AGT-2: the turn's token may write. */
  writes: boolean
  writeLimits: AgentChatWriteLimits
  /** GRN-2: the turn may ask a Questions card. */
  questions: boolean
  /** EAS-2: one at a time. */
  oneQuestion?: boolean
  /** TST-2: the turn may propose test cases. */
  testCases: boolean
  /** WI-2: the turn may propose work item changes. */
  itemChanges: boolean
  /** UX-1: the turn may propose wireframes. */
  wireframes?: boolean
  /** DSI-1: the turn may propose API contracts. */
  contracts?: boolean
  /** DSI-4: `specs.terms` is on: the turn reads the project's list of terms, and proposes terms when it may write. */
  terms?: boolean
  /** USE-5: `cloud.company_map` is on: `list_terms` reads the company map too. */
  companyMap?: boolean
  /** SCP-5: `specs.quality_targets` is on: the turn reads the quality questions, and suggests the answers when it may write. */
  quality?: boolean
  /** SCP-1: `specs.demands` is on: the turn reads the source of a list of demands, and proposes what it asks for when it may write. */
  demands?: boolean
  /** SCP-12: `specs.missing_topics` is on: a turn that may write checks which topics no document speaks of. */
  topics?: boolean
  /** DPH-6: `specs.full_depth` is on: a turn that may write records how requirements stand with the list of cases. */
  cases?: boolean
  /** SCP-6: `specs.question_sets` is on: a turn that may write proposes questions for people who are not in the chat. */
  questionSets?: boolean
  /** REG-1: `specs.open_points` is on: the turn reads what is not settled, and proposes a contradiction when it may write. */
  openPoints?: boolean
  /** NXT-1: `specs.outside_actions` is on: a turn that may write has a list made of what follows in other systems. */
  outsideActions?: boolean
  /** SCP-3: `specs.change_requests` is on: the turn reads what a change request asks for. */
  changeRequests?: boolean
  /** IMP-1: `specs.impact` is on: the turn reads what a spec touches. */
  impact?: boolean
  /** CIX-8: `specs.rule_files` is on: the turn reads processes and decision tables in words. */
  ruleFiles?: boolean
  /** The conversation, the question last. */
  messages: AgentChatTurnMessage[]
  /** LIV-6: the summary with which the chat began, when it goes on from an earlier one. */
  summary?: string | null
  /** The lines before the question, with and without the tools (`agentChatTurnSkillLines`). */
  skill: (withTools: boolean) => string[]
  /** The same for a session that holds the chat (the rules only when they changed since its last answer). */
  followUpSkill: string[]
  /** The references' lines within `budget` characters, with and without the tools. */
  references: (withTools: boolean, budget: number) => string[]
  /** TIM-1: what comes after the question when its answer goes on in a new turn, for a session that holds what it did, and for one that does not. */
  goesOn?: ((continued: boolean) => string[]) | null;
  /** What the person looks at now, for a session that holds the chat, when it changed; null when not. */
  contextNow: string[] | null
  /** What the person wrote and a session that holds the chat may not have (`agentChatNotReadLines`); empty: nothing. */
  notRead?: string[]
  /** The runner's limit of a prompt. */
  maxChars: number
}

/** The turn's three prompts, each within `maxChars`. */
export function agentChatTurnPrompts(input: AgentChatTurnPromptInput): { prompt: string; promptWithoutTools: string; followUp: string } {
  const { base, messages, summary = null } = input
  const withTools = buildAgentChatInstructions({ ...base, toolsAvailable: true, writesAvailable: input.writes, writeLimits: input.writeLimits, questionsAvailable: input.questions, ...(input.oneQuestion ? { oneQuestion: true } : {}), testCasesAvailable: input.testCases, itemChangesAvailable: input.itemChanges, wireframesAvailable: input.wireframes === true, contractsAvailable: input.contracts === true, termsAvailable: input.terms === true, mapAvailable: input.companyMap === true, qualityAvailable: input.quality === true, demandsAvailable: input.demands === true, topicsAvailable: input.topics === true, casesAvailable: input.cases === true, questionSetsAvailable: input.questionSets === true, openPointsAvailable: input.openPoints === true, outsideActionsAvailable: input.outsideActions === true, changeRequestsAvailable: input.changeRequests === true, impactAvailable: input.impact === true, ruleFilesAvailable: input.ruleFiles === true })
  const withoutTools = buildAgentChatInstructions({ ...base, toolsAvailable: false, knowledgeAvailable: false })
  const fit = (tools: boolean, render: (references: string[]) => string) => agentChatFitSources((budget) => render(input.references(tools, budget)), input.maxChars)
  return {
    prompt: fit(true, (references) => renderAgentChatTurn({ instructions: withTools, messages, summary, continued: false, references, skill: input.skill(true), after: input.goesOn?.(false) })),
    promptWithoutTools: fit(false, (references) => renderAgentChatTurn({ instructions: withoutTools, messages, summary, continued: false, references, skill: input.skill(false), after: input.goesOn?.(false) })),
    followUp: fit(true, (references) => input.goesOn
      ? renderAgentChatTurn({ instructions: withTools, messages, continued: true, after: input.goesOn(true) })
      : renderAgentChatTurn({ instructions: withTools, messages, continued: true, contextNow: [...(input.notRead ?? []), ...(input.contextNow ?? [])], references, skill: input.followUpSkill })),
  }
}
