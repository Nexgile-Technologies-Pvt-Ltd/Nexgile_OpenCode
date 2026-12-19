/**
 * BRN-5: **What is left to build** in the toolbar of a spec's design and of a feature document, the way into the
 * built-in skill **What is left to build** (`builtin/what-is-left-to-build`): it reads the document, the connected
 * repository's code and the project's work items, lists what the code already builds (with the files that build it),
 * and proposes work items only for the parts that are neither built nor in a work item.
 *
 * Like BRN-3.3's Link to code with agent (`openChatWithSkill`), it opens the agent drawer on a new chat with the request
 * filled in and the project's copy of the skill chosen; the chat is on this document, which the editor names to the
 * drawer. Nothing is sent: the person may add what to look at, then sends it. A project without its copy gets the
 * request alone; **Add built-in skill** on the Skills tab brings the copy back. The drawer suggests skills by the
 * document's category (a design's are design skills, a feature's requirements skills), so the button is the way in.
 *
 * The skill's result is a work items proposal, which a person may make only with `workItem.write` (an Editor and up):
 * the button shows for those people of the project, not on a document shared with them alone, while Ask the agent, the
 * agent's writes and skills are on (`specs.agent_chat`, `specs.agent_writes`, `specs.agent_chat_skills`). The server
 * checks the same again: `propose_work_items` is refused to a Commenter or a Viewer, and with
 * `specs.agent_extract_work_items` off a proposal from the document is refused (the skill then lists the items in its
 * answer).
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { flagsStore } from '../../../shell/flags'
import type { SpecDocumentContext } from '../../editor/registries'

/** The skill's catalogue source (`@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app). */
export const WHAT_IS_LEFT_TO_BUILD_SOURCE = 'builtin/what-is-left-to-build'

/** The i18n keys of the button and of its request (the question of the skill's rubric). */
export const LEFT_TO_BUILD_ACTION_KEY = 'specs.agent.leftToBuild.action'
export const LEFT_TO_BUILD_REQUEST_KEY = 'specs.agent.leftToBuild.request'

/** The kill switches the button needs, all on (the skill asks no questions, so not `specs.agent_questions`). */
export const LEFT_TO_BUILD_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'] as const

/** The documents the skill compares with the code: a spec's design and a feature document. */
export const LEFT_TO_BUILD_KINDS: readonly SpecDocumentKind[] = ['design', 'feature']

/** The three switches are on in the organisation (off only when the platform said so). */
export function leftToBuildFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof LEFT_TO_BUILD_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return LEFT_TO_BUILD_FLAGS.every((key) => isOn(orgId, key))
}

/** **What is left to build** shows on a design or a feature document for a person of the project who may write work items. */
export function leftToBuildShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = leftToBuildFlagsOn): boolean {
  return LEFT_TO_BUILD_KINDS.includes(ctx.kind) && !ctx.shared && ctx.allowed.includes('workItem.write') && flagsOn(ctx.orgId)
}
