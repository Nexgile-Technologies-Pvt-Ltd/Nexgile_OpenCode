/** AUT-2: one trigger of each kind with every filter that it can have, for the unit tests of the form and of the words. */
import type { TaskTrigger, TaskTriggerType } from '@nexgile/platform-client'
import { SOURCE } from '../../__tests__/fixtures'

export const SPEC = '00000000-0000-4000-8000-0000000000e1'
export const PHASE = '00000000-0000-4000-8000-0000000000e2'
export const THEME = '00000000-0000-4000-8000-0000000000e3'
export const REPOSITORY = '00000000-0000-4000-8000-0000000000e4'

const inProject = { projectId: SOURCE }
const inRepository = { repositoryId: REPOSITORY, requireWriteAccess: true }
const inTracker = { trackerId: SOURCE, types: ['Bug'], words: ['checkout', 'pay'] }

export const FULL: Readonly<Record<TaskTriggerType, TaskTrigger>> = {
  chat_message: { type: 'chat_message', roomId: SOURCE, words: ['error', 'broken'], programs: true, replies: true },
  chat_marked: { type: 'chat_marked', roomId: SOURCE, marks: ['bug', 'eyes'], words: ['checkout'] },
  number_watched: { type: 'number_watched', watchId: SOURCE },
  alarm: { type: 'alarm', ...inProject, tools: ['grafana', 'sentry'], severities: ['critical'], services: ['checkout'], environments: ['production'], words: ['500'], onlyNew: true },
  ticket_labeled: { type: 'ticket_labeled', labels: ['error', 'urgent'], ...inTracker },
  ticket_assigned: { type: 'ticket_assigned', people: ['Mia Member'], ...inTracker },
  ticket_status: { type: 'ticket_status', to: ['In Progress'], from: ['To Do'], ...inTracker },
  code_push: { type: 'code_push', repositoryId: REPOSITORY, branches: ['main', 'hotfix/*'], releaseBranches: { ofReleases: true, patterns: ['release/*'] }, linkedFilesOnly: true, ...inProject },
  document_created: { type: 'document_created', ...inProject, kinds: ['requirements', 'design'] },
  document_edited: { type: 'document_edited', ...inProject, kinds: ['requirements'], quietMinutes: 20 },
  knowledge_file_added: { type: 'knowledge_file_added', ...inProject },
  knowledge_file_changed: { type: 'knowledge_file_changed', ...inProject },
  work_item_created: { type: 'work_item_created', ...inProject, specId: SPEC, labels: ['error'] },
  work_item_labeled: { type: 'work_item_labeled', ...inProject, labels: ['error'], specId: SPEC, phaseId: PHASE, itemTypes: ['bug'] },
  work_item_status: { type: 'work_item_status', ...inProject, from: ['backlog'], to: ['ready', 'done'] },
  feedback_created: { type: 'feedback_created', ...inProject, themeId: THEME },
  test_case_created: { type: 'test_case_created', ...inProject },
  test_case_edited: { type: 'test_case_edited', ...inProject, quietMinutes: 20 },
  test_run_completed: { type: 'test_run_completed', ...inProject, failedOnly: true },
  bug_reported: { type: 'bug_reported', ...inProject },
  review_requested: { type: 'review_requested', ...inProject, phases: ['requirements'] },
  phase_approved: { type: 'phase_approved', ...inProject, phases: ['design'] },
  phase_reopened: { type: 'phase_reopened', ...inProject, phases: ['tasks'] },
  release_frozen: { type: 'release_frozen', ...inProject },
  pr_opened: { type: 'pr_opened', ...inRepository, filters: [{ field: 'base', op: 'equals', value: 'main' }, { field: 'title', op: 'starts_with', value: 'Fix' }, { field: 'draft', op: 'one_of', value: 'no' }] },
  pr_updated: { type: 'pr_updated', ...inRepository, filters: [{ field: 'labels', op: 'one_of', value: 'bug, urgent' }] },
  pr_merged: { type: 'pr_merged', ...inRepository, filters: [{ field: 'head', op: 'pattern', value: '^release/[0-9]+' }] },
  pr_draft: { type: 'pr_draft', ...inRepository, filters: [{ field: 'author', op: 'not_one_of', value: 'mia, eddie' }] },
  review_given: { type: 'review_given', ...inRepository, filters: [{ field: 'result', op: 'one_of', value: 'changes_requested,commented' }] },
  comment_written: { type: 'comment_written', ...inRepository, filters: [{ field: 'text', op: 'contains', value: 'agent' }, { field: 'on', op: 'one_of', value: 'pull_request' }] },
  ci_finished: { type: 'ci_finished', ...inRepository, filters: [{ field: 'result', op: 'one_of', value: 'failed' }, { field: 'branch', op: 'equals', value: 'main' }, { field: 'name', op: 'contains', value: 'test' }] },
  release_published: { type: 'release_published', ...inRepository, filters: [{ field: 'tag', op: 'starts_with', value: 'v4' }] },
  deployment_finished: { type: 'deployment_finished', ...inRepository, filters: [{ field: 'environment', op: 'equals', value: 'production' }, { field: 'result', op: 'one_of', value: 'failed,stopped' }] },
  issue_opened: { type: 'issue_opened', ...inRepository, filters: [{ field: 'text', op: 'contains', value: 'crash' }] },
  issue_labeled: { type: 'issue_labeled', ...inRepository, filters: [{ field: 'labels', op: 'equals', value: 'bug' }] },
}
export const ABOUT = { [SPEC]: 'Refunds without a form', [PHASE]: 'Before the summer', [THEME]: 'Receipts' }
