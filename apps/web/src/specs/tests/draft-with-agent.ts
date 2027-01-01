/**
 * TST-2.2: the ways into the built-in skill **Draft test cases** (`builtin/draft-test-cases`, SSK-3's catalogue;
 * the skill and its rubric are in `@nexgile/spec-model`).
 *
 * - **Draft test cases** in the toolbar of a spec's requirements (or bugfix) document: the drawer's chip is already that
 *   document (the editor names it), so the question carries the spec as its context.
 * - **Draft from requirements** on the Test cases list: the person picks a spec, or a feature in full depth (WLK-6), and its
 *   requirements document or page goes with the question as a reference (AGT-4's chip), while the references' switch is on.
 * - RUL-8: **Draft test cases** in the toolbar of a feature document, for its rules and their limits, while
 *   `specs.rule_tests` is on too.
 *
 * All open the agent drawer on a new chat with the request filled in (`specs.tests.draft.request`, the spec's title and
 * slug: the words of the skill's description, so the agent finds the skill by itself if the copy is gone) and the
 * project's copy of the skill chosen. Nothing is sent: the person reads the request, may add to it, and sends it. What
 * they had typed in the box stays, after the request. A project without its copy (made before the skill shipped, or a
 * team deleted it) gets the request without a skill; **Add built-in skill** on the Skills tab brings it back.
 *
 * Shown to people who may write test cases (the cases are theirs to create) while Ask the agent, the agent's writes,
 * the Tests tab and drafting test cases are on (`specs.agent_chat`, `specs.agent_writes`, `specs.tests`,
 * `specs.agent_test_cases`), on a document of the person's own project (not one shared with them alone).
 */
import type { AgentChatTask } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { addToChatShown } from '../agent/chat/add-to-chat'
import { agentDrawerSnapshot, subscribeAgentDrawer } from '../agent/chat/drawer-state'
import { lastFilled } from '../agent/chat/last-filled'
import { documentLabel, referenceKey, type DraftReference } from '../agent/chat/references'
import { skillsSourceFor, type ChatSkill } from '../agent/chat/skill-menu'
import { chatStoreFor, type ChatClient } from '../agent/chat/store'
import { openForQuestion } from '../agent/setup-wanted'
import type { SpecDocumentContext } from '../editor/registries'
import { shortText } from '../../short-text'

/** The built-in skill's source (`DRAFT_TEST_CASES_SOURCE` of `@nexgile/spec-model/skills/draft-test-cases`, whose catalogue stays out of the web app). */
export const DRAFT_TEST_CASES_SOURCE = 'builtin/draft-test-cases'

/** The kill switches the two buttons need, all on. */
export const DRAFT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.tests', 'specs.agent_test_cases'] as const

/** Document kinds whose criteria cases are drafted from. */
export const CRITERIA_KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix']

/** RUL-8: the request for the rules of a feature document. */
export const FEATURE_REQUEST_KEY = 'specs.tests.draft.featureRequest'

/** The same for the page of a feature in full depth, whose requirements have criteria (`{{feature}}`: its title). */
export const FEATURE_PAGE_REQUEST_KEY = 'specs.tests.draft.featurePageRequest'

/** The four switches are on in the organisation (off only when the platform said so). */
export function draftFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof DRAFT_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return DRAFT_FLAGS.every((key) => isOn(orgId, key))
}

/**
 * **Draft test cases** shows in the toolbar of a spec's requirements or bugfix document, in every mode, for a person of
 * the project who may edit it (an Editor, Admin or Owner, who may also write test cases), not on a document shared with
 * them alone.
 */
export function draftActionShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'specId' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = draftFlagsOn): boolean {
  return ctx.specId !== null && CRITERIA_KINDS.includes(ctx.kind) && !ctx.shared && ctx.allowed.includes('document.edit') && flagsOn(ctx.orgId)
}

/**
 * RUL-8: the same on a feature document of the project, whose rules the cases are for. A feature document is no spec's,
 * and an approved one stays editable for this: its rules are what holds today.
 */
export function draftFeatureActionShown(
  ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'specId' | 'allowed' | 'shared' | 'locked'>,
  flagsOn: (orgId: string) => boolean = (orgId) => draftFlagsOn(orgId) && flagsStore.isOn(orgId, 'specs.rule_tests'),
): boolean {
  return ctx.kind === 'feature' && ctx.specId === null && !ctx.shared && (ctx.allowed.includes('document.edit') || (ctx.locked === true && ctx.allowed.includes('suggestion.decide'))) && flagsOn(ctx.orgId)
}

/** The spec a request names: its title and slug. */
export interface DraftSpec {
  title: string
  slug: string
}

/** A spec's title as the request quotes it: one line, at most 120 characters. */
export function requestTitle(title: string): string {
  const line = title.replace(/\s+/g, ' ').trim()
  return shortText(line, 120)
}

/**
 * The box's text: the request, then what the person had typed (once: a second press does not repeat it, whether the
 * person wrote on the request's line or below it). `replaced` is the request another button filled in before (GRN-3.2:
 * Ask me questions on the requirements, then on the design): left as it was, it gives way to this one instead of
 * staying in front of the person's words.
 */
export function draftWith(request: string, typed: string, replaced?: string | null): string {
  if (typed.startsWith(request)) return typed
  if (replaced && replaced !== request && typed.startsWith(replaced)) typed = typed.slice(replaced.length).replace(/^\s+/, '')
  return typed.trim() ? `${request}\n\n${typed}` : request
}

/** The project's copy of a built-in skill (Draft test cases unless another source is named) among its skills, or null. */
export function draftSkillOf(skills: readonly ChatSkill[], source: string = DRAFT_TEST_CASES_SOURCE): ChatSkill | null {
  return skills.find((s) => s.source === source) ?? null
}

/** A spec's requirements (or bugfix) document as a chip of the box: "<spec>: <document>". */
export function criteriaReference(spec: DraftSpec, document: { id: string; title: string }): DraftReference {
  const ref = { kind: 'document' as const, id: document.id }
  return { key: referenceKey(ref), ref, kind: 'document', label: documentLabel({ title: document.title, specTitle: spec.title }) }
}

/** The page of a feature as a chip of the box. */
export function featureReference(feature: { id: string; title: string }): DraftReference {
  const ref = { kind: 'document' as const, id: feature.id }
  return { key: referenceKey(ref), ref, kind: 'document', label: documentLabel({ title: feature.title, specTitle: null }) }
}

/** Which documents of a spec cases are drafted from (requirements first), or null when it has none. */
export function criteriaDocumentOf<D extends { id: string; kind: SpecDocumentKind; title: string }>(documents: readonly D[]): D | null {
  for (const kind of CRITERIA_KINDS) {
    const d = documents.find((x) => x.kind === kind)
    if (d) return d
  }
  return null
}

export interface DraftInput {
  orgId: string
  projectId: string
  /** The request, filled in (`specs.tests.draft.request`). */
  request: string
  /**
   * The built-in skill whose project copy is chosen (its catalogue source): Draft test cases when absent; GRN-3.2's Ask
   * me questions names a Q&A skill; null: a request without a skill (RPL-4).
   */
  source?: string | null
  /** The tool that hands in what the request asks for, when that goes through a whole project: its turn gets the time for it. */
  task?: AgentChatTask
  /** The requirements document as a chip (the Test cases list); none on the document itself. */
  reference?: DraftReference | null
  from?: Element | null
  /**
   * Since when a close of the drawer counts (`watchDrawerClose`, started when the button was pressed): a person who
   * closed it while the request was read keeps it closed. Started here when not given.
   */
  watch?: DrawerCloseWatch
  client?: ChatClient
  /** AGT-4's references are on (`specs.agent_chat_references`): the chip goes with the question only then. */
  referencesOn?: (orgId: string) => boolean
}

/**
 * What happened: the skill chosen, the request alone (no copy of the skill, or the skills could not be read), or
 * nothing at all (`closed`: the person closed the drawer before the chat was set up).
 */
export type DraftOutcome = 'skill' | 'noSkill' | 'closed'

/** Whether the person closed the agent drawer since the watch started. */
export interface DrawerCloseWatch {
  closed(): boolean
  stop(): void
}

/**
 * Watches the drawer for a close from now on: a press of **Draft test cases** reads the spec and the skills first, and
 * Escape pressed meanwhile must not be undone by the drawer opening again a moment later.
 */
export function watchDrawerClose(): DrawerCloseWatch {
  let open = agentDrawerSnapshot().open
  let closed = false
  const stop = subscribeAgentDrawer(() => {
    const now = agentDrawerSnapshot().open
    if (open && !now) closed = true
    open = now
  })
  return { closed: () => closed, stop }
}

/**
 * Opens the drawer on a new chat with the request, the skill and the reference; sends nothing. TST-2.2's two buttons,
 * and GRN-3.2's **Ask me questions** with its Q&A skill's `source`.
 */
export async function openChatWithSkill(input: DraftInput): Promise<DraftOutcome> {
  const watch = input.watch ?? watchDrawerClose()
  try {
    return await draftWithWatch(input, watch)
  } finally {
    if (!input.watch) watch.stop()
  }
}

/** TST-2.2: Draft test cases and Draft from requirements (`openChatWithSkill` with the Draft test cases skill). */
export const draftTestCasesWithAgent = (input: DraftInput): Promise<DraftOutcome> => openChatWithSkill(input)

async function draftWithWatch(input: DraftInput, watch: DrawerCloseWatch): Promise<DraftOutcome> {
  if (watch.closed()) return 'closed'
  const client = input.client ?? platform
  const store = chatStoreFor(client, { orgId: input.orgId, projectId: input.projectId })
  const skills = skillsSourceFor(client, input.orgId, input.projectId)
  // the list may be a minute old: the server checks the choice again when the question is sent (skill_not_found)
  // Both before the request is in the box: whoever presses Send at once sends it with its skill.
  await Promise.all([store.open(null), skills.load()])
  const key = `${input.orgId}:${input.projectId}:`
  const before = lastFilled.get(key)
  // the box holds the request as it is sent: without the signs that hold a name in Arabic in its place (names-in-place.ts)
  const request = outOfItsPlace(input.request)
  store.setDraft(draftWith(request, store.snapshot().draft, before?.request))
  store.setTask(input.task ? { task: input.task, request } : null)
  const ref = input.reference
  const referencesOn = input.referencesOn ?? addToChatShown
  if (ref && referencesOn(input.orgId) && !store.snapshot().references.some((r) => r.key === ref.key)) store.addReferences([ref])
  // closed while the chats were read: the request waits in the box, and the drawer stays closed
  if (!watch.closed()) openForQuestion(input.from !== undefined ? { from: input.from } : {})
  const skill = input.source === null ? null : draftSkillOf(skills.snapshot().skills, input.source)
  if (skill) store.chooseSkill(skill)
  // no copy, or none asked for: a skill another button chose must not run this request (one the person chose stays)
  else if (before?.skillId && store.snapshot().skill?.id === before.skillId) store.chooseSkill(null)
  lastFilled.set(key, { request, skillId: skill?.id ?? null })
  return skill ? 'skill' : 'noSkill'
}
