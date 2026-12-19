/**
 * BRN-7: **Compare with old specs** in the toolbar of a feature document, the way into the built-in skill **Compare old
 * specs** (`builtin/compare-old-specs`): it reads the old specs the team keeps as knowledge files (those in a knowledge
 * folder named "Old specs", or the ones the person names) beside this document, and comments on the document's passage
 * wherever an old spec says otherwise, citing the old file and section.
 *
 * Like SYNC-2.2's Check design against requirements (`openChatWithSkill`), it opens the agent drawer on a new chat with
 * the request filled in and the project's copy of the skill chosen; the chat is on this document, which the editor names
 * to the drawer. Nothing is sent: the person may name the old specs to compare, then sends it. A project without its
 * copy gets the request alone; **Add built-in skill** on the Skills tab brings the copy back. The skill is a Knowledge
 * skill, so the drawer suggests it on the Knowledge page and on a knowledge file (AGT-3.2's chips), not on a feature
 * document, whose chips are requirements skills: the button is the way in there.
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
export const COMPARE_OLD_SPECS_SOURCE = 'builtin/compare-old-specs'

/** The i18n keys of the button and of its request. */
export const COMPARE_OLD_SPECS_ACTION_KEY = 'specs.agent.compareOldSpecs.action'
export const COMPARE_OLD_SPECS_REQUEST_KEY = 'specs.agent.compareOldSpecs.request'

/** The kill switches the button needs, all on (the skill asks no questions, so not `specs.agent_questions`). */
export const COMPARE_OLD_SPECS_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'] as const

/** The documents the button compares with the old specs: a feature document. */
export const COMPARE_OLD_SPECS_KINDS: readonly SpecDocumentKind[] = ['feature']

/** The three switches are on in the organisation (off only when the platform said so). */
export function compareOldSpecsFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof COMPARE_OLD_SPECS_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return COMPARE_OLD_SPECS_FLAGS.every((key) => isOn(orgId, key))
}

/** **Compare with old specs** shows on a feature document for a person of the project who may comment on it. */
export function compareOldSpecsShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = compareOldSpecsFlagsOn): boolean {
  return COMPARE_OLD_SPECS_KINDS.includes(ctx.kind) && !ctx.shared && ctx.allowed.includes('document.comment') && flagsOn(ctx.orgId)
}
