/**
 * ACC-3: the project home's words and links without React: the prompt chips (their words and the prompt each puts in
 * the agent drawer's question box) and where each **Needs attention** entry leads. What the question box does is in
 * `ask-from-home.ts`.
 *
 * A chip starts a new chat with its prompt in the box and opens the drawer (`openChatWithSkill`); nothing runs until the person
 * sends it. **Connect a repository** opens the project's Repositories settings instead: the agent cannot connect one.
 */
import type { ProjectHomePrompt, SpecPhase } from '@nexgile/platform-client'
import { apart } from '../../shell/display'
import { projectSettingsPath } from '../paths'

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










/** A spec document's words ("Spec › Requirements"), or a project document's title. */
export function homeDocumentLabel(d: { specName: string | null; title: string }): string {
  return d.specName ? `${apart(d.specName)} › ${apart(d.title)}` : d.title
}
