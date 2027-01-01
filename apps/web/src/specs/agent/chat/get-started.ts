/**
 * GRN-1.3: the web side of GRN-1's guided workflow **Get started** (the built-in skill `builtin/get-started` of
 * GRN-1.2, whose progress GRN-1.1 keeps per project in `spec_workflow_runs`):
 *
 * - **Get started** on the project home (the Specs tab), while `specs.workflows.get` offers it: the project has no spec,
 *   its product documents hold their starter text only, the person may suggest (Commenter and up), and Ask the agent with
 *   its skills and writes is on. It opens the agent drawer on a new chat and sends "Get started" with the project's
 *   copy of the skill chosen, so the agent starts at once: it names the notes it read and asks whether the product is
 *   new or exists already. It sends only when nothing else would go with the words: with chips in the drawer's box,
 *   words the person typed there, a question being sent, or no copy of the skill (a project made before the skill
 *   shipped, or a team that deleted it), the drawer opens with the words in its box, for the person to look at and
 *   send. A person who closes the drawer while the chat is set up keeps it closed, and nothing is sent.
 * - The progress strip at the top of the drawer while a run is under way (`GetStartedStrip`): "Product overview ›
 *   Features › Requirements › Design › Work items", the step the run is at marked as the current one and those before
 *   it as done. The run's `knowledge` and `product` steps are both **Product overview**. RPL-4: while the agent asks
 *   about the areas of a product that is partly built, partly new, it reads "Areas of the product › Next steps".
 */
import type { AgentChatMessageContext, SpecWorkflowView } from '@nexgile/platform-client'
import type { GetStartedStep } from '@nexgile/platform-client/schemas/specs-workflows'
import { platform } from '../../../shell/platform'
import { watchDrawerClose, type DrawerCloseWatch } from '../../tests/draft-with-agent'
import { openForQuestion } from '../setup-wanted'
import { skillsSourceFor, type ChatSkill, type SkillsSource } from './skill-menu'
import { chatStoreFor, type ChatClient, type ChatState } from './store'

/** The built-in skill's catalogue source (`GET_STARTED_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app). */
export const GET_STARTED_SOURCE = 'builtin/get-started'

/** The strip's steps, in order. */
export const GET_STARTED_STAGES = ['overview', 'features', 'requirements', 'design', 'work_items'] as const
export type GetStartedStage = (typeof GET_STARTED_STAGES)[number]

/** RPL-4: the strip of a product that is partly built, partly new, while the agent asks about its areas: then come the next steps, on the project's home. */
export const AREA_STAGES = ['areas', 'next_steps'] as const
export type StripStage = GetStartedStage | (typeof AREA_STAGES)[number]

/** Each step's words (literal, so the coverage lint sees them). */
export const STAGE_KEYS: Readonly<Record<StripStage, string>> = {
  areas: 'specs.agent.getStarted.stage.areas',
  next_steps: 'specs.agent.getStarted.stage.nextSteps',
  overview: 'specs.agent.getStarted.stage.overview',
  features: 'specs.agent.getStarted.stage.features',
  requirements: 'specs.agent.getStarted.stage.requirements',
  design: 'specs.agent.getStarted.stage.design',
  work_items: 'specs.agent.getStarted.stage.workItems',
}

/** The strip's step of the run's step (`done`: every step is done). */
export function stageOf(step: GetStartedStep): GetStartedStage | 'areas' | 'done' {
  switch (step) {
    case 'knowledge':
    case 'product':
      return 'overview'
    case 'areas':
    case 'features':
    case 'requirements':
    case 'design':
    case 'work_items':
    case 'done':
      return step
  }
}

export type StageMark = 'done' | 'current' | 'todo'

/** The strip: each step, done (before the run's), current (the run's) or still to do. */
export function stripOf(step: GetStartedStep): Array<{ stage: StripStage; mark: StageMark }> {
  const at = stageOf(step)
  const stages: readonly StripStage[] = at === 'areas' ? AREA_STAGES : GET_STARTED_STAGES
  const index = at === 'done' ? stages.length : stages.indexOf(at)
  return stages.map((stage, i) => ({ stage, mark: i < index ? 'done' : i === index ? 'current' : 'todo' }))
}

/** The run of Get started under way (started and not done; a step this release does not know is none), or null: the strip shows only then. */
export function runUnderWay(view: Pick<SpecWorkflowView, 'run'> | null | undefined): { step: GetStartedStep } | null {
  const step = view?.run?.step as GetStartedStep | undefined
  if (!step || step === 'done') return null
  return stageOf(step) === undefined ? null : { step }
}

/** The project's copy of the skill among its skills (found by its catalogue source: a team may rename it), or null. */
export function getStartedSkillOf(skills: readonly ChatSkill[]): ChatSkill | null {
  return skills.find((s) => s.source === GET_STARTED_SOURCE) ?? null
}

/** What of the drawer's chat store Get started uses. */
export interface GetStartedChat {
  snapshot(): Pick<ChatState, 'busy' | 'references' | 'draft'>
  open(chatId: string | null): Promise<void>
  setDraft(text: string): void
  chooseSkill(skill: ChatSkill | null): void
  send(opts?: { context?: AgentChatMessageContext | null }): Promise<boolean>
}

/** The box's text: the words, then what the person had typed (once: a second press does not repeat them). */
export function getStartedDraft(words: string, typed: string): string {
  if (typed === words || typed.startsWith(`${words}\n`)) return typed
  return typed.trim() ? `${words}\n\n${typed}` : words
}

/**
 * Whether the words go at once: the skill is chosen, and nothing the person put in the box would go with them unseen
 * (chips, their own words) while no question is being sent. Spaces and new lines around the words do not count: a
 * second Enter on the button can reach the box once the drawer has opened and moved the focus there.
 */
export function sendsGetStarted(chat: Pick<ChatState, 'busy' | 'references' | 'draft'>, words: string, skill: ChatSkill | null): boolean {
  const draft = chat.draft.trim()
  return skill !== null && !chat.busy && chat.references.length === 0 && (!draft || draft === words)
}

/** What a press came to: the words sent, left in the box (see `sendsGetStarted`, or the send was refused and the drawer says why), nothing (closed), or the chat where the agent waits for an answer (opened). */
export type GetStartedOutcome = 'sent' | 'filled' | 'closed' | 'opened'

export interface GetStartedInput {
  orgId: string
  projectId: string
  /** The words that start it ("Get started"). */
  words: string
  /** What the question carries (the drawer's chip: the page). */
  context?: () => AgentChatMessageContext | null
  /** The chat in which the agent of the plan waits for an answer: it is shown, and no other one begins (WLK-1). */
  asks?: string | undefined
  from?: Element | null
  /** Since when a close of the drawer counts; started here when not given. */
  watch?: DrawerCloseWatch
  client?: ChatClient
  /** The drawer's store and the project's skills (tests); the page's own by default. */
  chat?: GetStartedChat
  skills?: Pick<SkillsSource, 'load' | 'snapshot'>
  openDrawer?: (from?: Element | null) => void
}

/** The presses under way, per project: a second press while the first sets the chat up does nothing. */
const starting = new Map<string, Promise<GetStartedOutcome>>()

/** **Get started**: a new chat in the drawer with the skill chosen, and the words sent (or left in its box). */
export function startGetStarted(input: GetStartedInput): Promise<GetStartedOutcome> {
  const key = `${input.orgId}/${input.projectId}`
  const under = starting.get(key)
  if (under) return under
  const watch = input.watch ?? watchDrawerClose()
  const run = startWith(input, watch).finally(() => {
    starting.delete(key)
    if (!input.watch) watch.stop()
  })
  starting.set(key, run)
  return run
}

async function startWith(input: GetStartedInput, watch: DrawerCloseWatch): Promise<GetStartedOutcome> {
  if (watch.closed()) return 'closed'
  const client = input.client ?? platform
  const chat = input.chat ?? chatStoreFor(client, { orgId: input.orgId, projectId: input.projectId })
  const skills = input.skills ?? skillsSourceFor(client, input.orgId, input.projectId)
  const openDrawer = input.openDrawer ?? ((from?: Element | null) => openForQuestion(from ? { from } : {}))
  if (input.asks) {
    await chat.open(input.asks)
    if (watch.closed()) return 'closed'
    openDrawer(input.from)
    return 'opened'
  }
  // the list may be a minute old: the server checks the choice again when the question is sent (skill_not_found)
  const loaded = skills.load()
  await chat.open(null)
  const fill = () => chat.setDraft(getStartedDraft(input.words, chat.snapshot().draft))
  // closed while the chats were read: the words wait in the box, and the drawer stays closed
  if (watch.closed()) {
    fill()
    return 'closed'
  }
  openDrawer(input.from)
  // the words come into the box together with the skill: a second Enter that is in the box before that would send them without it
  await loaded
  fill()
  const skill = getStartedSkillOf(skills.snapshot().skills)
  if (skill) chat.chooseSkill(skill)
  if (watch.closed() || !sendsGetStarted(chat.snapshot(), input.words, skill)) return watch.closed() ? 'closed' : 'filled'
  // the words themselves go (not a new line a second Enter added, nor an empty box the person cleared meanwhile)
  if (chat.snapshot().draft !== input.words) chat.setDraft(input.words)
  return (await chat.send({ context: input.context?.() ?? null })) ? 'sent' : 'filled'
}

/** Forgets the presses under way (tests). */
export function resetGetStarted(): void {
  starting.clear()
}
