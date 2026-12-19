/**
 * BRN-3.3: **Link to code with agent** in the toolbar of a design document, the way into the built-in skill **Link
 * design to code** (`builtin/link-design-to-code`, BRN-3): on a spec's design, a system design document or a feature
 * document.
 *
 * Like GRN-3.2's Ask me questions (`openChatWithSkill`), it opens the agent drawer on a new chat with the request
 * filled in and the project's copy of the skill chosen; the chat is on this document, which the editor names to the
 * drawer. Nothing is sent: the person may add which parts to link, then sends it. A project without its copy gets the
 * request alone; **Add built-in skill** on the Skills tab brings the copy back. The drawer also suggests the skill on a
 * design and a system design (AGT-3.2, its category `design`); a feature document suggests the requirements skills, so
 * there the button is the way in.
 *
 * The skill's links are suggestions, so the button shows for a person of the project who may suggest changes to the
 * document (Commenter and up), not on a document shared with them alone, while Ask the agent, the agent's writes and
 * skills are on (`specs.agent_chat`, `specs.agent_writes`, `specs.agent_chat_skills`). Once accepted, each link shows
 * its status in the document and in its Links tab (BRN-3.1), which the links store checks again after a push
 * (`check.nextCheckAt`) without a reload.
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { flagsStore } from '../../../shell/flags'
import type { SpecDocumentContext } from '../../editor/registries'

/** The skill's catalogue source (`@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app). */
export const LINK_DESIGN_TO_CODE_SOURCE = 'builtin/link-design-to-code'

/** The i18n keys of the button and of its request. */
export const LINK_CODE_ACTION_KEY = 'specs.agent.linkCode.action'
export const LINK_CODE_REQUEST_KEY = 'specs.agent.linkCode.request'

/** The kill switches the button needs, all on (the skill asks no questions, so not `specs.agent_questions`). */
export const LINK_CODE_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'] as const

/** The documents the skill links: a spec's design, a system design document, a feature document. */
export const LINK_CODE_KINDS: readonly SpecDocumentKind[] = ['design', 'system_design', 'feature']

/** The three switches are on in the organisation (off only when the platform said so). */
export function linkCodeFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof LINK_CODE_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return LINK_CODE_FLAGS.every((key) => isOn(orgId, key))
}

/** **Link to code with agent** shows on a design document for a person of the project who may suggest changes to it. */
export function linkToCodeShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = linkCodeFlagsOn): boolean {
  return LINK_CODE_KINDS.includes(ctx.kind) && !ctx.shared && ctx.allowed.includes('document.suggest') && flagsOn(ctx.orgId)
}
