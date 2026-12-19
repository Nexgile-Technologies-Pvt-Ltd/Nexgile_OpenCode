/**
 * GRN-3.2: **Ask me questions** in the toolbar of a document, the way into the two built-in Quick Q&A skills (GRN-3):
 *
 * - on a requirements, bugfix or feature document, **Quick requirements Q&A** (`builtin/quick-requirements-qa`);
 * - on a spec's design or a system design document, **Quick design Q&A** (`builtin/quick-design-qa`).
 *
 * Like TST-2.2's Draft test cases (`openChatWithSkill`), it opens the agent drawer on a new chat with the request filled
 * in (8090's own prompt for its Quick Q&A skills, with this document named) and the project's copy of the skill
 * chosen; the chat is on this document, which the editor names to the drawer. Nothing is sent: the person may add what
 * to focus on, then sends it. A project without its copy gets the request alone; **Add built-in skill** on the Skills
 * tab brings the copy back. Both skills are also among the drawer's suggested skills on these documents (AGT-3.2, by
 * category).
 *
 * Shown to a person of the project who may suggest changes to the document (the skill's answers become suggestions:
 * Commenter and up), not on a document shared with them alone, while Ask the agent, the agent's writes, question cards
 * and skills are on (`specs.agent_chat`, `specs.agent_writes`, `specs.agent_questions`, `specs.agent_chat_skills`).
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { flagsStore } from '../../../shell/flags'
import type { SpecDocumentContext } from '../../editor/registries'

/** The catalogue sources of the two skills (`@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app). */
export const QUICK_REQUIREMENTS_QA_SOURCE = 'builtin/quick-requirements-qa'
export const QUICK_DESIGN_QA_SOURCE = 'builtin/quick-design-qa'

/** The kill switches the button needs, all on. */
export const QA_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_questions', 'specs.agent_chat_skills'] as const

/** Which of the two skills a document's kind asks with. */
export type QaSkillKind = 'requirements' | 'design'

/** The Q&A skill of a document's kind, or null for a kind neither asks about. */
export function qaKindOf(kind: SpecDocumentKind): QaSkillKind | null {
  switch (kind) {
    case 'requirements':
    case 'bugfix':
    case 'feature':
      return 'requirements'
    case 'design':
    case 'system_design':
      return 'design'
    default:
      return null
  }
}

/** The skill's catalogue source and the i18n key of its request, by kind. */
export const QA_SKILLS: Readonly<Record<QaSkillKind, { source: string; requestKey: string }>> = {
  requirements: { source: QUICK_REQUIREMENTS_QA_SOURCE, requestKey: 'specs.agent.qa.requestRequirements' },
  design: { source: QUICK_DESIGN_QA_SOURCE, requestKey: 'specs.agent.qa.requestDesign' },
}

/** The four switches are on in the organisation (off only when the platform said so). */
export function qaFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof QA_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return QA_FLAGS.every((key) => isOn(orgId, key))
}

/** **Ask me questions** shows on a document one of the skills asks about, for a person of the project who may suggest changes to it. */
export function askMeQuestionsShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = qaFlagsOn): boolean {
  return qaKindOf(ctx.kind) !== null && !ctx.shared && ctx.allowed.includes('document.suggest') && flagsOn(ctx.orgId)
}
