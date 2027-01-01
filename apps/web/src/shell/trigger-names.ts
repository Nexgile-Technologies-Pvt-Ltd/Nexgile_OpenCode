/**
 * The names of the triggers of the catalogue (AUT-2, `packages/platform-client/src/trigger-catalogue.ts`), for the two editors that offer them: an
 * automation of a Specs project (`specs/automations`) and a scheduled task of a Cowork workspace (`cloud/tasks/triggers`). Both say the same.
 */
import type { AUTOMATION_DOCUMENT_KINDS, GitPlace, TriggerGroup, TriggerSystem, TriggerType } from '@nexgile/platform-client'

export const TRIGGER_NAMES: Readonly<Record<TriggerType, string>> = {
  schedule: 'specs.automations.triggerType.schedule',
  once: 'specs.automations.triggerType.once',
  code_push: 'specs.automations.triggerType.codePush',
  document_created: 'specs.automations.triggerType.documentCreated',
  document_edited: 'specs.automations.triggerType.documentEdited',
  work_item_created: 'specs.automations.triggerType.workItemCreated',
  work_item_labeled: 'specs.automations.triggerType.workItemLabeled',
  work_item_status: 'specs.automations.triggerType.workItemStatus',
  knowledge_file_added: 'specs.automations.triggerType.knowledgeFileAdded',
  knowledge_file_changed: 'specs.automations.triggerType.knowledgeFileChanged',
  feedback_created: 'specs.automations.triggerType.feedbackCreated',
  test_case_created: 'specs.automations.triggerType.testCaseCreated',
  test_case_edited: 'specs.automations.triggerType.testCaseEdited',
  test_run_completed: 'specs.automations.triggerType.testRunCompleted',
  bug_reported: 'specs.automations.triggerType.bugReported',
  review_requested: 'specs.automations.triggerType.reviewRequested',
  phase_approved: 'specs.automations.triggerType.phaseApproved',
  phase_reopened: 'specs.automations.triggerType.phaseReopened',
  release_frozen: 'specs.automations.triggerType.releaseFrozen',
  address: 'cloud.taskStarts.address.title',
  github_event: 'cloud.taskStarts.triggers.name.githubEvent',
  chat_message: 'cloud.taskStarts.triggers.name.chatMessage',
  chat_marked: 'cloud.taskStarts.triggers.name.chatMarked',
  number_watched: 'cloud.taskStarts.triggers.name.numberWatched',
  alarm: 'cloud.taskStarts.triggers.name.alarm',
  ticket_labeled: 'cloud.taskStarts.triggers.name.ticketLabeled',
  ticket_assigned: 'cloud.taskStarts.triggers.name.ticketAssigned',
  ticket_status: 'cloud.taskStarts.triggers.name.ticketStatus',
  pr_opened: 'cloud.taskStarts.triggers.name.pullOpened',
  pr_updated: 'cloud.taskStarts.triggers.name.pullUpdated',
  pr_merged: 'cloud.taskStarts.triggers.name.pullMerged',
  pr_draft: 'cloud.taskStarts.triggers.name.pullDraft',
  review_given: 'cloud.taskStarts.triggers.name.reviewGiven',
  comment_written: 'cloud.taskStarts.triggers.name.commentWritten',
  ci_finished: 'cloud.taskStarts.triggers.name.checksFinished',
  release_published: 'cloud.taskStarts.triggers.name.releasePublished',
  deployment_finished: 'cloud.taskStarts.triggers.name.deploymentFinished',
  issue_opened: 'cloud.taskStarts.triggers.name.issueOpened',
  issue_labeled: 'cloud.taskStarts.triggers.name.issueLabeled',
}

export const TRIGGER_GROUP_NAMES: Readonly<Record<TriggerGroup, string>> = {
  time: 'cloud.taskStarts.triggers.group.time',
  outside: 'cloud.taskStarts.triggers.group.outside',
  messages: 'cloud.taskStarts.triggers.group.messages',
  numbers: 'cloud.taskStarts.triggers.group.numbers',
  alarms: 'cloud.taskStarts.triggers.group.alarms',
  tickets: 'cloud.taskStarts.triggers.group.tickets',
  code: 'cloud.taskStarts.triggers.group.code',
  documents: 'cloud.taskStarts.triggers.group.documents',
  work: 'cloud.taskStarts.triggers.group.work',
  tests: 'specs.automations.editor.triggerGroupTests',
  approvals: 'specs.automations.editor.triggerGroupApprovals',
}

/** The kinds of documents that a trigger can be narrowed to, and the phases of a spec, which are four of them. */
export const DOCUMENT_KIND_KEYS: Readonly<Record<(typeof AUTOMATION_DOCUMENT_KINDS)[number], string>> = {
  requirements: 'specs.automations.documentKind.requirements',
  bugfix: 'specs.automations.documentKind.bugfix',
  design: 'specs.automations.documentKind.design',
  tasks: 'specs.automations.documentKind.tasks',
  product: 'specs.automations.documentKind.product',
  steering: 'specs.automations.documentKind.steering',
  system_design: 'specs.automations.documentKind.systemDesign',
  feature: 'specs.automations.documentKind.feature',
}

/** The tools of a team by their own names, which are the same in every language. */
export const SYSTEM_NAMES: Readonly<Record<TriggerSystem, string>> = {
  alertmanager: 'Alertmanager',
  grafana: 'Grafana',
  sentry: 'Sentry',
  datadog: 'Datadog',
  pagerduty: 'PagerDuty',
  jira: 'Jira',
  azure_boards: 'Azure Boards',
  linear: 'Linear',
  github: 'GitHub',
  gitlab: 'GitLab',
  azure_devops: 'Azure DevOps',
  bitbucket: 'Bitbucket',
  slack: 'Slack',
  teams: 'Microsoft Teams',
}

/** The products of the Git hosts by their own names (AUT-3): Bitbucket is two, and they do not have the same. */
export const PLACE_NAMES: Readonly<Record<GitPlace, string>> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  azure_devops: 'Azure DevOps',
  bitbucket_cloud: 'Bitbucket Cloud',
  bitbucket_server: 'Bitbucket Data Center',
}
