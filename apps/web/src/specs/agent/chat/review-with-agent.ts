/**
 * GRN-4.3: **Review with agent** in the toolbar of a document, the way into the two built-in review skills (GRN-4):
 *
 * - on a requirements, bugfix or feature document, **Review requirements** (`builtin/review-requirements`, GRN-4.1);
 * - on a spec's design or a system design document, **Review design** (`builtin/review-design`, GRN-4.2).
 *
 * On a spec's requirements and bugfix documents it sits beside SAG-08's **Analyze requirements**, which stays: Analyze
 * runs the deterministic checks and lists the agent's findings in its own Analyze tab, while a review leaves a comment
 * on each passage that would block building, for the team to discuss and resolve in the document
 * (`docs/specs/agent-jobs.md` says where the two differ).
 *
 * Like GRN-3.2's Ask me questions (`openChatWithSkill`), it opens the agent drawer on a new chat with the request filled
 * in and the project's copy of the document's review skill chosen; the chat is on this document, which the editor names
 * to the drawer. Nothing is sent: the person may add what to look at, then sends it. A project without its copy gets the
 * request alone; **Add built-in skill** on the Skills tab brings the copy back.
 *
 * A review's findings are comments, so the button shows for a person of the project who may comment on the document
 * (Commenter and up; a Viewer may not), not on a document shared with them alone, while Ask the agent, the agent's
 * writes and skills are on (`specs.agent_chat`, `specs.agent_writes`, `specs.agent_chat_skills`). The server checks the
 * same again: a turn's `comment_on_document` is refused for a Viewer, and not offered while the writes are off.
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { flagsStore } from '../../../shell/flags'
import type { SpecDocumentContext } from '../../editor/registries'

/** The catalogue sources of the two skills (`@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app). */
export const REVIEW_REQUIREMENTS_SOURCE = 'builtin/review-requirements'
export const REVIEW_DESIGN_SOURCE = 'builtin/review-design'

/** The i18n keys of the button and of its request (the question of both skills' rubrics). */
export const REVIEW_ACTION_KEY = 'specs.agent.review.action'
export const REVIEW_REQUEST_KEY = 'specs.agent.review.request'

/** The kill switches the button needs, all on (the skills ask no questions, so not `specs.agent_questions`). */
export const REVIEW_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'] as const

/** Which of the two skills reviews a document's kind. */
export type ReviewSkillKind = 'requirements' | 'design'

/** The review skill of a document's kind, or null for a kind neither reviews. */
export function reviewKindOf(kind: SpecDocumentKind): ReviewSkillKind | null {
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

/** The skill's catalogue source, by kind. */
export const REVIEW_SKILLS: Readonly<Record<ReviewSkillKind, { source: string }>> = {
  requirements: { source: REVIEW_REQUIREMENTS_SOURCE },
  design: { source: REVIEW_DESIGN_SOURCE },
}

/** The three switches are on in the organisation (off only when the platform said so). */
export function reviewFlagsOn(orgId: string, isOn: (orgId: string, key: (typeof REVIEW_FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return REVIEW_FLAGS.every((key) => isOn(orgId, key))
}

/** **Review with agent** shows on a document one of the skills reviews, for a person of the project who may comment on it. */
export function reviewWithAgentShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared'>, flagsOn: (orgId: string) => boolean = reviewFlagsOn): boolean {
  return reviewKindOf(ctx.kind) !== null && !ctx.shared && ctx.allowed.includes('document.comment') && flagsOn(ctx.orgId)
}
