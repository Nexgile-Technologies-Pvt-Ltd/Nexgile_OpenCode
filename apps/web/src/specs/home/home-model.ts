/**
 * ACC-3: the project home's words and links without React: the prompt chips (their words and the prompt each puts in
 * the agent drawer's question box), where each **Needs attention** entry leads, and what the home's question box and
 * chips do with the project's agent chat (the drawer's store, shared with the Agent page).
 *
 * - The box: Enter starts a new chat with the question and opens the drawer on it. When the drawer holds something the
 *   person did not see go with it (chips added from a page, a skill chosen) or the question is longer
 *   than a message may be, it is not sent: the drawer opens with it in its box, where the person sees what goes, or why not.
 * - A chip starts a new chat with its prompt in the box and opens the drawer; nothing runs until the person sends it.
 *   **Connect a repository** opens the project's Repositories settings instead: the agent cannot connect one.
 */
import { AGENT_CHAT_LIMITS, type AgentChatMessageContext, type ProjectHome, type ProjectHomeApproval, type ProjectHomeComments, type ProjectHomeContractClause, type ProjectHomePrompt, type ProjectHomeSuggestions, type SpecPhase } from '@nexgile/platform-client'
import { apart } from '../../shell/display'
import { documentPath } from '../agent/chat/answer-changes'
import type { ChatState } from '../agent/chat/store'
import { demandsHref } from '../demands/model'
import { automationRunPath, projectSettingsPath, specPath, urgentFixPath, workItemPath, workItemsPath } from '../paths'

/** Where the home's links lead: the organisation's slug and the project's key. */
export interface HomePlace {
  orgSlug: string
  projectKey: string
}

/** A chip's words and the prompt it puts in the question box (null: the chip leads to a page instead). */
export interface PromptWords {
  label: string
  prompt: string | null
}

/** Each prompt's i18n keys (literal, so the coverage lint sees them). */
export const PROMPT_WORDS: Readonly<Record<ProjectHomePrompt, PromptWords>> = {
  write_product_overview: { label: 'specs.project.prompts.writeProductOverview', prompt: 'specs.project.prompts.writeProductOverviewPrompt' },
  first_spec: { label: 'specs.project.prompts.firstSpec', prompt: 'specs.project.prompts.firstSpecPrompt' },
  connect_repository: { label: 'specs.project.prompts.connectRepository', prompt: null },
  items_without_phase: { label: 'specs.project.prompts.itemsWithoutPhase', prompt: 'specs.project.prompts.itemsWithoutPhasePrompt' },
  requirements_without_design: { label: 'specs.project.prompts.requirementsWithoutDesign', prompt: 'specs.project.prompts.requirementsWithoutDesignPrompt' },
  uncovered_criteria: { label: 'specs.project.prompts.uncoveredCriteria', prompt: 'specs.project.prompts.uncoveredCriteriaPrompt' },
}

/** A phase's document as an approval entry names it ("Sign-in links › Requirements"). */
export const PHASE_DOCUMENT_KEYS: Readonly<Record<SpecPhase, string>> = {
  requirements: 'specs.project.attention.phase.requirements',
  bugfix: 'specs.project.attention.phase.bugfix',
  design: 'specs.project.attention.phase.design',
  tasks: 'specs.project.attention.phase.tasks',
}

/** The page a chip without a prompt opens. */
export function promptHref(prompt: ProjectHomePrompt, place: HomePlace): string | null {
  return prompt === 'connect_repository' ? projectSettingsPath(place.orgSlug, place.projectKey, 'repositories') : null
}

/** The prompts the home knows, in the server's order (one from a newer server is left out). */
export function knownPrompts(prompts: readonly string[]): ProjectHomePrompt[] {
  return prompts.filter((p): p is ProjectHomePrompt => Object.hasOwn(PROMPT_WORDS, p))
}

/** How many things need the person: the lists' counts together. */
export function attentionTotal(home: Pick<ProjectHome, 'needsAttention'>): number {
  const n = home.needsAttention
  return n.approvals.count + n.suggestions.count + n.comments.count + n.statusProposals.count + n.blockedItems.count + n.automationCalls.count + n.urgentFixes.count + n.ruleChecks.count + n.expertQuestions.count + n.contractClauses.count + n.questionSets.count + n.restrictedTexts.count
}

/** AUTO-3: an automation's call that waits for the person: its run's page, where Approve and Reject are. */
export function automationCallHref(runId: string, place: HomePlace): string {
  return automationRunPath(place.orgSlug, place.projectKey, runId)
}

/** SCP-2: a clause of a contract that is due: it, open in its list. */
export function contractClauseHref(clause: Pick<ProjectHomeContractClause, 'listId' | 'demandId'>, place: HomePlace): string {
  return demandsHref(place.orgSlug, place.projectKey, { list: clause.listId, demand: clause.demandId })
}

/** IMP-5: an urgent fix whose spec is overdue: its page, where the draft and the closing are. */
export function urgentFixHref(fixId: string, place: HomePlace): string {
  return urgentFixPath(place.orgSlug, place.projectKey, fixId)
}

/** An approval asked of the person: the phase's document of the spec. */
export function approvalHref(a: Pick<ProjectHomeApproval, 'specSlug' | 'phase'>, place: HomePlace): string {
  return specPath(place.orgSlug, place.projectKey, a.specSlug, a.phase)
}

/** A document with suggestions to decide: the document (its suggestions show in it and in its Suggestions panel). */
export function suggestionsHref(d: Pick<ProjectHomeSuggestions, 'documentId' | 'specSlug' | 'kind' | 'name'>, place: HomePlace): string | null {
  return documentPath(d, place)
}

/** A document with comments the person has not seen: the document with that thread open (SPC-05's `?thread=`). */
export function commentsHref(d: Pick<ProjectHomeComments, 'documentId' | 'specSlug' | 'kind' | 'name' | 'threadId'>, place: HomePlace): string | null {
  const path = documentPath(d, place)
  return path === null ? null : `${path}?thread=${encodeURIComponent(d.threadId)}`
}

/** A status proposal: the work items, where **Check against code** shows its proposals with Accept and Reject. */
export function proposalHref(place: HomePlace): string {
  return workItemsPath(place.orgSlug, place.projectKey)
}

/** A blocked work item of the person's: its page. */
export function blockedHref(key: string, place: HomePlace): string {
  return workItemPath(place.orgSlug, place.projectKey, key)
}

/** A spec document's words ("Spec › Requirements"), or a project document's title. */
export function homeDocumentLabel(d: { specName: string | null; title: string }): string {
  return d.specName ? `${apart(d.specName)} › ${apart(d.title)}` : d.title
}

/** What the home's box and chips use of the project's chat store (the drawer's). */
export interface HomeChat {
  snapshot(): Pick<ChatState, 'busy' | 'references' | 'skill'>
  open(chatId: string | null): Promise<void>
  setDraft(text: string): void
  send(opts?: { context?: AgentChatMessageContext | null }): Promise<boolean>
}

export interface HomeAgent {
  chat: HomeChat
  /** Opens the drawer (its question box takes the focus; Escape gives it back to `from`). */
  openDrawer(from?: Element | null): void
  /** What a question sent from the drawer now carries (the drawer's chip: the Specs page). */
  context(): AgentChatMessageContext | null
}

/** Whether a question from the home can go at once, or opens in the drawer's box for the person to look at first. */
export function sendsAtOnce(text: string, chat: Pick<ChatState, 'busy' | 'references' | 'skill'>): boolean {
  if (!text.trim() || [...text].length > AGENT_CHAT_LIMITS.messageChars) return false
  // the chips and the skill stay in the box for the next question (a new chat keeps them); files belong to their chat
  return !chat.busy && chat.references.length === 0 && chat.skill === null
}

/**
 * The box's Enter: a new chat with the question, the drawer open on it. Answers `sent`, `filled` (in the drawer's box,
 * not sent: see `sendsAtOnce`, or the send was refused and the drawer says why) or `empty` (nothing typed).
 */
export async function askFromHome(agent: HomeAgent, text: string, from?: Element | null): Promise<'sent' | 'filled' | 'empty'> {
  if (!text.trim()) return 'empty'
  const atOnce = sendsAtOnce(text, agent.chat.snapshot())
  await agent.chat.open(null)
  agent.chat.setDraft(text)
  agent.openDrawer(from)
  if (!atOnce) return 'filled'
  return (await agent.chat.send({ context: agent.context() })) ? 'sent' : 'filled'
}

/** A chip: a new chat with `prompt` in the drawer's box, the drawer open; nothing is sent. */
export async function fillFromHome(agent: HomeAgent, prompt: string, from?: Element | null): Promise<void> {
  await agent.chat.open(null)
  agent.chat.setDraft(prompt)
  agent.openDrawer(from)
}
