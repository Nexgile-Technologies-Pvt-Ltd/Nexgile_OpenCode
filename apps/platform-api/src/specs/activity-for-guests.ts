/**
 * What the activity of a project tells a guest with a role on all of it (SGN-10, docs/specs/guests.md): what happened in the places
 * that are theirs, and what they did themselves. That another guest was invited, a repository connected, a list of demands made or an
 * automation set up is about things that they do not see and nobody tells them of; an entry holds no name, but its words alone say it.
 *
 * The list says what is shown, not what is hidden: a verb that comes later is not told until somebody adds it here.
 */
import { AUDIT_ACTIONS } from '../audit/catalogue.ts'
import type { SpecsVerb } from './activity.ts'

/** Whole groups: every verb that begins so (`specs.<group>.`). */
const GROUPS = [
  // the documents, and how they are agreed
  'attachment', 'comment', 'contract', 'contents', 'design_category', 'design_document', 'drawing', 'feature_retirement', 'goals', 'looked_after',
  'project_document', 'source', 'spec', 'steering', 'suggestion', 'summary', 'term', 'value_change', 'version', 'word_change',
  // the work, the tests and the open points
  'open_point', 'test_bug', 'test_case', 'test_cases', 'test_execution', 'test_executions', 'test_run', 'work_item', 'work_items',
] as const

/** Single verbs of groups that hold more than a guest sees: the phases of the roadmap, the shares, the connections and sources of the files. */
const VERBS = [
  'specs.document.changed',
  'specs.document.reviewed',
  'specs.knowledge.file_added',
  'specs.knowledge.file_changed',
  'specs.knowledge.file_deleted',
  'specs.knowledge.file_filed',
  'specs.knowledge.file_removed',
  'specs.knowledge.file_renamed',
  'specs.knowledge.folder_created',
  'specs.knowledge.folder_deleted',
  'specs.knowledge.folder_moved',
  'specs.knowledge.folder_renamed',
  'specs.knowledge.note_document_created',
  'specs.phase.approval_added',
  'specs.phase.approval_withdrawn',
  'specs.phase.approved',
  'specs.phase.reopened',
  'specs.phase.review_requested',
  'specs.phase.sent_back',
  'specs.project.archived',
  'specs.project.created',
  'specs.project.restored',
  'specs.project.updated',
] as const satisfies readonly SpecsVerb[]

/** An action of the audit log that each of the two projects hears its own way (`audit/project-feed.ts`). */
const MOVED = ['specs.knowledge.file_moved_out', 'specs.knowledge.file_moved_in'] as const

const isShown = (verb: string): boolean => GROUPS.some((group) => verb.startsWith(`specs.${group}.`)) || (VERBS as readonly string[]).includes(verb)

/** The verbs that a guest of the project is told. */
export const VERBS_FOR_GUESTS: ReadonlyArray<SpecsVerb | (typeof MOVED)[number]> = [
  ...(Object.keys(AUDIT_ACTIONS) as Array<keyof typeof AUDIT_ACTIONS>).filter((verb): verb is SpecsVerb => verb.startsWith('specs.') && isShown(verb)),
  ...MOVED,
]

/** For the test: each group of the list has verbs. */
export const GROUPS_FOR_GUESTS: readonly string[] = GROUPS
