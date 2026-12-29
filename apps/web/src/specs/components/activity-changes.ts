/**
 * What a change in a project's history changed, under its sentence (#1865): "Status: Ready → Done", "Changed: the owner, the due date". An entry
 * holds the codes of the fields and never what stands in them: a work item, a test case and a document have their own history with the words.
 */
import type { SpecActivityEntry } from '@nexgile/platform-client'
import { STATUS_KEYS as ITEM_STATUS_KEYS } from '../items/model'
import { BUG_STATUS_KEYS } from '../tests/bugs-model'
import { STATUS_KEYS as CASE_STATUS_KEYS } from '../tests/model'
import { ROLE_KEYS } from './parts'

type Words = Readonly<Record<string, string>>

/** The words of each field code of the audit log's actions; `verb:code` where a code means something else in one of them. */
export const FIELD_KEYS: Words = {
  acceptance: 'specs.project.activity.field.acceptance',
  accepted: 'specs.project.activity.field.accepted',
  action: 'specs.project.activity.field.action',
  alert: 'specs.project.activity.field.alert',
  allowed: 'specs.project.activity.field.allowed',
  allowSamePerson: 'specs.project.activity.field.allowSamePerson',
  answer: 'specs.project.activity.field.answer',
  approverRoles: 'specs.project.activity.field.approverRoles',
  approvers: 'specs.project.activity.field.approvers',
  askedBy: 'specs.project.activity.field.askedBy',
  assignee: 'specs.project.activity.field.assignee',
  assumed: 'specs.project.activity.field.assumed',
  avoid: 'specs.project.activity.field.avoid',
  behaviour_rules: 'specs.project.activity.field.behaviourRules',
  block_at: 'specs.project.activity.field.blockAt',
  blockedReason: 'specs.project.activity.field.blockedReason',
  blockOnAssumptions: 'specs.project.activity.field.blockOnAssumptions',
  blockOnChangedSources: 'specs.project.activity.field.blockOnChangedSources',
  blockOnOpenComments: 'specs.project.activity.field.blockOnOpenComments',
  blockOnOpenPoints: 'specs.project.activity.field.blockOnOpenPoints',
  blockOnPendingSuggestions: 'specs.project.activity.field.blockOnPendingSuggestions',
  bots: 'specs.project.activity.field.bots',
  bug: 'specs.project.activity.field.bug',
  cases: 'specs.project.activity.field.cases',
  category: 'specs.project.activity.field.category',
  code: 'specs.project.activity.field.code',
  code_name: 'specs.project.activity.field.codeName',
  commentOnPr: 'specs.project.activity.field.commentOnPr',
  comments: 'specs.project.activity.field.comments',
  context: 'specs.project.activity.field.context',
  cost: 'specs.project.activity.field.cost',
  criteria: 'specs.project.activity.field.criteria',
  date: 'specs.project.activity.field.date',
  dateStays: 'specs.project.activity.field.dateStays',
  days: 'specs.project.activity.field.days',
  defaultAssignee: 'specs.project.activity.field.assignee',
  deliverable: 'specs.project.activity.field.deliverable',
  dependencies: 'specs.project.activity.field.dependencies',
  description: 'specs.project.activity.field.description',
  detached: 'specs.project.activity.field.detached',
  doneOnMerge: 'specs.project.activity.field.doneOnMerge',
  due: 'specs.project.activity.field.due',
  due_on: 'specs.project.activity.field.due',
  dueDate: 'specs.project.activity.field.due',
  earlierApprovals: 'specs.project.activity.field.earlierApprovals',
  effort: 'specs.project.activity.field.effort',
  effortDays: 'specs.project.activity.field.effort',
  environment: 'specs.project.activity.field.environment',
  exceptions: 'specs.project.activity.field.exceptions',
  export_path: 'specs.project.activity.field.exportPath',
  feature: 'specs.project.activity.field.feature',
  fields: 'specs.project.activity.field.fields',
  fileMatchPattern: 'specs.project.activity.field.fileMatchPattern',
  has_penalty: 'specs.project.activity.field.hasPenalty',
  how_to_check: 'specs.project.activity.field.howToCheck',
  if_wrong: 'specs.project.activity.field.ifWrong',
  importance: 'specs.project.activity.field.importance',
  inclusion: 'specs.project.activity.field.inclusion',
  keepUntil: 'specs.project.activity.field.keepUntil',
  key: 'specs.project.activity.field.key',
  kind: 'specs.project.activity.field.kind',
  label: 'specs.project.activity.field.label',
  labels: 'specs.project.activity.field.labels',
  labelsAdd: 'specs.project.activity.field.labels',
  labelsRemove: 'specs.project.activity.field.labels',
  language: 'specs.project.activity.field.language',
  links: 'specs.project.activity.field.links',
  meaning: 'specs.project.activity.field.meaning',
  model: 'specs.project.activity.field.model',
  moveItems: 'specs.project.activity.field.moveItems',
  name: 'specs.project.activity.field.name',
  need: 'specs.project.activity.field.need',
  needed_by: 'specs.project.activity.field.neededBy',
  needs: 'specs.project.activity.field.needs',
  newDate: 'specs.project.activity.field.newDate',
  note: 'specs.project.activity.field.note',
  order: 'specs.project.activity.field.order',
  other: 'specs.project.activity.field.other',
  outOfScope: 'specs.project.activity.field.outOfScope',
  owner: 'specs.project.activity.field.owner',
  parent: 'specs.project.activity.field.parent',
  paused: 'specs.project.activity.field.paused',
  person: 'specs.project.activity.field.person',
  phase: 'specs.project.activity.field.phase',
  phases: 'specs.project.activity.field.phases',
  pictureInPullRequest: 'specs.project.activity.field.pictureInPullRequest',
  places: 'specs.project.activity.field.places',
  position: 'specs.project.activity.field.order',
  preconditions: 'specs.project.activity.field.preconditions',
  priority: 'specs.project.activity.field.priority',
  pull_request: 'specs.project.activity.field.pullRequest',
  purpose: 'specs.project.activity.field.purpose',
  reason: 'specs.project.activity.field.reason',
  releaseId: 'specs.project.activity.field.releaseId',
  relied_on_by: 'specs.project.activity.field.reliedOnBy',
  remindAfterDays: 'specs.project.activity.field.remindAfterDays',
  repositories: 'specs.project.activity.field.repositories',
  repository: 'specs.project.activity.field.repository',
  requireBreakingChangePlans: 'specs.project.activity.field.requireBreakingChangePlans',
  requireBreakingChangeReasons: 'specs.project.activity.field.requireBreakingChangeReasons',
  required: 'specs.project.activity.field.required',
  requireImpactLookedAt: 'specs.project.activity.field.requireImpactLookedAt',
  requirement_ids: 'specs.project.activity.field.requirementNumbers',
  requirementIds: 'specs.project.activity.field.requirementIds',
  requireRehearsal: 'specs.project.activity.field.requireRehearsal',
  resumed: 'specs.project.activity.field.paused',
  risk: 'specs.project.activity.field.risk',
  rules: 'specs.project.activity.field.rules',
  saidBy: 'specs.project.activity.field.saidBy',
  scope: 'specs.project.activity.field.scope',
  side: 'specs.project.activity.field.side',
  signature: 'specs.project.activity.field.signature',
  source: 'specs.project.activity.field.source',
  source_required: 'specs.project.activity.field.sourceRequired',
  speakerNames: 'specs.project.activity.field.speakerNames',
  spec: 'specs.project.activity.field.spec',
  startDate: 'specs.project.activity.field.startDate',
  starting_text: 'specs.project.activity.field.startingText',
  state: 'specs.project.activity.field.state',
  status: 'specs.project.activity.field.status',
  steps: 'specs.project.activity.field.steps',
  stillFits: 'specs.project.activity.field.stillFits',
  suggestionIds: 'specs.project.activity.field.suggestionIds',
  system: 'specs.project.activity.field.system',
  targetDate: 'specs.project.activity.field.targetDate',
  template: 'specs.project.activity.field.template',
  term: 'specs.project.activity.field.term',
  terminology: 'specs.project.activity.field.terminology',
  test: 'specs.project.activity.field.test',
  text: 'specs.project.activity.field.text',
  ticked: 'specs.project.activity.field.ticked',
  title: 'specs.project.activity.field.title',
  type: 'specs.project.activity.field.type',
  usedBy: 'specs.project.activity.field.usedBy',
  value: 'specs.project.activity.field.value',
  variants: 'specs.project.activity.field.variants',
  visibility: 'specs.project.activity.field.visibility',
  weekly: 'specs.project.activity.field.weekly',
  what: 'specs.project.activity.field.what',
  why: 'specs.project.activity.field.reason',
  wording: 'specs.project.activity.field.wording',
  working_days: 'specs.project.activity.field.workingDays',
  workItems: 'specs.project.activity.field.workItems',
  'specs.project_request.settings_changed:allowed': 'specs.project.activity.field.othersMaySend',
}

/** The verbs that change something that is there already: what was made or deleted lists every field, or none. */
const CHANGES = /(?:^|[._])(?:updated|changed|edited|renamed)$/

/** Whose statuses an entry names, by the kind of thing it is about. */
const STATUSES: Readonly<Record<string, Words>> = { work_item: ITEM_STATUS_KEYS, test_case: CASE_STATUS_KEYS, test_bug: BUG_STATUS_KEYS }

const word = (words: Words | undefined, code: unknown): string | null => (words && typeof code === 'string' && Object.hasOwn(words, code) ? words[code]! : null)

/** The second line of an entry, or null when its sentence says it all. */
export function changesOfEntry(entry: SpecActivityEntry, t: (key: string, values?: Record<string, string>) => string): string | null {
  const { verb, objectType, data } = entry
  const said: string[] = []
  const fromTo = (what: string, words: Words | undefined, from: unknown, to: unknown): boolean => {
    const [before, now] = [word(words, from), word(words, to)]
    if (!before || !now || before === now) return false
    said.push(t('specs.project.activity.changedFromTo', { what: t(what), from: t(before), to: t(now) }))
    return true
  }
  const isStatusSaid = fromTo('specs.tests.field.status', STATUSES[objectType], data.statusFrom, data.statusTo)
  if (CHANGES.test(verb)) {
    fromTo('specs.members.role', ROLE_KEYS, data.from, data.to)
    const codes = [data.fields, data.changed].find(Array.isArray) as unknown[] | undefined
    const keys = new Set((codes ?? []).flatMap((code) => (isStatusSaid && code === 'status' ? [] : word(FIELD_KEYS, `${verb}:${String(code)}`) ?? word(FIELD_KEYS, code) ?? [])))
    if (keys.size > 0) said.push(t('specs.project.activity.changedWhat', { what: [...keys].map((key) => t(key)).join(', ') }))
  }
  return said.length > 0 ? said.join(' · ') : null
}
