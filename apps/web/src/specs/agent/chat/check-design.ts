/**
 * SYNC-2.2: **Check design against requirements** in the toolbar of a design, the way into the built-in skill
 * **Requirements and design in step** (`builtin/requirements-and-design-in-step`, SYNC-2.1): it compares the design with
 * the requirements it must meet (a spec's requirements or bug report; for a system design document, the feature
 * documents it links to) and comments on the design wherever the two disagree, without repeating an open thread.
 *
 * Like GRN-4.3's Review with agent (`openChatWithSkill`), it opens the agent drawer on a new chat with the request filled
 * in and the project's copy of the skill chosen; the chat is on this document, which the editor names to the drawer.
 * Nothing is sent: the person may add what to look at, then sends it. A project without its copy gets the request alone;
 * **Add built-in skill** on the Skills tab brings the copy back. The same check runs by itself with the Recommended
 * automation **Requirements and design in step**, whose own kill switch (`specs.design_in_step`) does not hide this
 * button.
 *
 * The skill's findings are comments, so the button shows for a person of the project who may comment on the document
 * (Commenter and up; a Viewer may not), not on a document shared with them alone, while Ask the agent, the agent's
 * writes and skills are on (`specs.agent_chat`, `specs.agent_writes`, `specs.agent_chat_skills`). The server checks the
 * same again: a turn's `comment_on_document` is refused for a Viewer, and not offered while the writes are off.
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { flagsStore } from '../../../shell/flags'
import type { SpecDocumentContext } from '../../editor/registries'

/** The skill's catalogue source (`@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app). */
export const REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE = 'builtin/requirements-and-design-in-step'

/** The i18n keys of the button and of its request (the question of the skill's rubric). */
export const CHECK_DESIGN_ACTION_KEY = 'specs.agent.checkDesign.action'
export const CHECK_DESIGN_REQUEST_KEY = 'specs.agent.checkDesign.request'

/** The kill switches the button needs, all on (the skill asks no questions, so not `specs.agent_questions`). */
export const CHECK_DESIGN_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'] as const

/** The designs the skill checks: a spec's design and a system design document. */
export const CHECK_DESIGN_KINDS: readonly SpecDocumentKind[] = ['design', 'system_design']

/** The three switches are on in the organisation (off only when the platform said so). */
export function checkDesignFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof CHECK_DESIGN_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return CHECK_DESIGN_FLAGS.every((key) => isOn(orgId, key))
}

/** **Check design against requirements** shows on a design for a person of the project who may comment on it. */
export function checkDesignShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = checkDesignFlagsOn): boolean {
  return CHECK_DESIGN_KINDS.includes(ctx.kind) && !ctx.shared && ctx.allowed.includes('document.comment') && flagsOn(ctx.orgId)
}
