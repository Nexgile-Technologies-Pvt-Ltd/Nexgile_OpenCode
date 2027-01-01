/**
 * Passing on what somebody looks after (SGN-9, docs/specs/handover.md), without React: what the choices of the dialog
 * send, and the words of each kind, of what stayed and of each refusal.
 */
import type { HandoverGroup, HandoverKind, HandoverPerson, HandoverRefusal, Member, PassOnResult } from '@nexgile/platform-client'
import { KIND_KEYS as CONNECTION_KIND_KEYS } from '../../settings/pages/connection-model'
import { codeOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'

export const HANDOVER_FLAG = 'specs.handover'

/**
 * What the dialog is for: `pass`: somebody who stays a member gives things away; `remove`: they are removed with it;
 * `left`: what nobody looks after since they left or gave it to nobody.
 */
export type HandoverMode = 'pass' | 'remove' | 'left'

/** Where things go: to a person, to nobody (the home page of the project shows them), or not decided now. */
export type Target = 'person' | 'nobody' | 'later'
/** A group's own choice; `same`: as everything else. */
export type GroupTarget = Target | 'same'

export interface Choice<T extends string = Target> {
  target: T
  person: Member | null
}

export type GroupChoices = Partial<Record<HandoverKind, Choice<GroupTarget>>>

/** The targets of the choice for everything: what already has nobody is not given to nobody once more. */
export function targetsOf(mode: HandoverMode): readonly Target[] {
  return mode === 'left' ? ['person', 'later'] : mode === 'remove' ? ['later', 'person', 'nobody'] : ['person', 'nobody', 'later']
}

/** Workspaces change hands once their owner left: before that there is nothing to choose. */
export function waitsForLeaving(kind: HandoverKind, mode: HandoverMode): boolean {
  return kind === 'workspace' && mode === 'pass'
}

/** Whether "nobody" is an answer for a group: some things of a member always have somebody. */
export function mayBeNobodys(group: Pick<HandoverGroup, 'nobody'>, mode: HandoverMode): boolean {
  return mode === 'remove' || (mode === 'pass' && group.nobody)
}

/** The targets a group offers besides `same`. */
export function groupTargetsOf(group: Pick<HandoverGroup, 'kind' | 'nobody'>, mode: HandoverMode): readonly Target[] {
  if (waitsForLeaving(group.kind, mode)) return []
  return targetsOf(mode).filter(target => target !== 'nobody' || mayBeNobodys(group, mode))
}

/** Where a group goes: `null` nobody, `undefined` it is not decided (or its person is not chosen yet). */
export function goesTo(group: Pick<HandoverGroup, 'kind' | 'nobody'>, mode: HandoverMode, all: Choice, own: Choice<GroupTarget> | undefined): string | null | undefined {
  if (waitsForLeaving(group.kind, mode)) return undefined
  const choice = own && own.target !== 'same' ? own : all
  if (choice.target === 'person') return choice.person?.userId
  return choice.target === 'nobody' && mayBeNobodys(group, mode) ? null : undefined
}

/** A person is to be chosen still, for everything or for a group: the first such group, or `all`. */
export function personMissing(groups: readonly HandoverGroup[], mode: HandoverMode, all: Choice, choices: GroupChoices): HandoverKind | 'all' | null {
  const choosable = groups.filter(group => !waitsForLeaving(group.kind, mode))
  if (all.target === 'person' && !all.person && choosable.some(group => (choices[group.kind]?.target ?? 'same') === 'same')) return 'all'
  return choosable.find(group => choices[group.kind]?.target === 'person' && !choices[group.kind]?.person)?.kind ?? null
}

/** What the request names, and how many things that are. */
export function toSend(groups: readonly HandoverGroup[], mode: HandoverMode, all: Choice, choices: GroupChoices): { groups: Array<{ kind: HandoverKind; to: string | null }>; count: number } {
  const out: Array<{ kind: HandoverKind; to: string | null }> = []
  let count = 0
  for (const group of groups) {
    const to = goesTo(group, mode, all, choices[group.kind])
    if (to === undefined) continue
    out.push({ kind: group.kind, to })
    count += group.count
  }
  return { groups: out, count }
}

export const thingsCount = (groups: readonly Pick<HandoverGroup, 'count'>[]): number => groups.reduce((sum, group) => sum + group.count, 0)

const CONNECTION_KEYS: ReadonlyMap<string, string> = new Map([
  ['ai', 'specs.handover.connection.ai'],
  ['git:github', 'web.gitHost.github'],
  ['git:gitlab', 'web.gitHost.gitlab'],
  ['git:azure_devops', 'specs.handover.connection.azureRepos'],
  ['git:bitbucket', 'web.gitHost.bitbucket'],
  ['git:generic', 'specs.handover.connection.git'],
  ...Object.entries(CONNECTION_KIND_KEYS).map(([kind, key]) => [`knowledge:${kind}`, key] as const),
])

/** What a connection leads to, as a key ("Jira Cloud"): names repeat, such as "acme" on GitHub and in Jira. Null: nothing the app has a word for. */
export const connectionKey = (ref: string | null): string | null => (ref === null ? null : (CONNECTION_KEYS.get(ref) ?? null))

/** Each kind with its count, as `_one` and `_other`. */
export const KIND_KEYS: Readonly<Record<HandoverKind, string>> = {
  project: 'specs.handover.kinds.project',
  spec: 'specs.handover.kinds.spec',
  feature: 'specs.handover.kinds.feature',
  design: 'specs.handover.kinds.design',
  work_item: 'specs.handover.kinds.workItem',
  open_point: 'specs.handover.kinds.openPoint',
  assumption: 'specs.handover.kinds.assumption',
  approval_step: 'specs.handover.kinds.approvalStep',
  change_request: 'specs.handover.kinds.changeRequest',
  review_request: 'specs.handover.kinds.reviewRequest',
  deputy: 'specs.handover.kinds.deputy',
  demand: 'specs.handover.kinds.demand',
  term: 'specs.handover.kinds.term',
  knowledge_file: 'specs.handover.kinds.knowledgeFile',
  theme: 'specs.handover.kinds.theme',
  bug: 'specs.handover.kinds.bug',
  test_case: 'specs.handover.kinds.testCase',
  test_run: 'specs.handover.kinds.testRun',
  test_to_run: 'specs.handover.kinds.testToRun',
  urgent_fix: 'specs.handover.kinds.urgentFix',
  difference: 'specs.handover.kinds.difference',
  parity_check: 'specs.handover.kinds.parityCheck',
  cutover_step: 'specs.handover.kinds.cutoverStep',
  closing_point: 'specs.handover.kinds.closingPoint',
  feature_retirement: 'specs.handover.kinds.featureRetirement',
  merge_row: 'specs.handover.kinds.mergeRow',
  rule_check: 'specs.handover.kinds.ruleCheck',
  code_finding: 'specs.handover.kinds.codeFinding',
  company_source: 'specs.handover.kinds.companySource',
  security_contact: 'specs.handover.kinds.securityContact',
  request_contact: 'specs.handover.kinds.requestContact',
  saved_view: 'specs.handover.kinds.savedView',
  automation: 'specs.handover.kinds.automation',
  approval_template: 'specs.handover.kinds.approvalTemplate',
  standard: 'specs.handover.kinds.standard',
  standard_rule: 'specs.handover.kinds.standardRule',
  studio_agent: 'specs.handover.kinds.studioAgent',
  studio_outside_agent: 'specs.handover.kinds.studioOutsideAgent',
  studio_skill: 'specs.handover.kinds.studioSkill',
  studio_decision_table: 'specs.handover.kinds.studioDecisionTable',
  studio_test_set: 'specs.handover.kinds.studioTestSet',
  connection: 'specs.handover.kinds.connection',
  workspace: 'specs.handover.kinds.workspace',
}

/** What the new person of a group has to know: these run with that person's rights, so they say yes first. */
export const KIND_NOTE_KEYS: Partial<Readonly<Record<HandoverKind, string>>> = {
  automation: 'specs.handover.notes.automation',
  connection: 'specs.handover.notes.connection',
}

export const REFUSAL_KEYS: Readonly<Record<HandoverRefusal, string>> = {
  no_role: 'specs.handover.stayed.noRole',
  role_too_low: 'specs.handover.stayed.roleTooLow',
  not_org_admin: 'specs.handover.stayed.notOrgAdmin',
  org_viewer: 'specs.handover.stayed.orgViewer',
  may_not_approve: 'specs.handover.stayed.mayNotApprove',
  set_in_tracker: 'specs.handover.stayed.setInTracker',
  still_member: 'specs.handover.stayed.stillMember',
  owners_only: 'specs.handover.stayed.ownersOnly',
  needs_somebody: 'specs.handover.stayed.needsSomebody',
  refused: 'specs.handover.stayed.refused',
}

export const TARGET_KEYS: Readonly<Record<HandoverMode, Readonly<Record<Target, string>>>> = {
  pass: { person: 'specs.handover.target.person', nobody: 'specs.handover.target.nobody', later: 'specs.handover.target.keep' },
  remove: { person: 'specs.handover.target.person', nobody: 'specs.handover.target.nobody', later: 'specs.handover.target.askOwners' },
  left: { person: 'specs.handover.target.person', nobody: 'specs.handover.target.nobody', later: 'specs.handover.target.later' },
}

/** The sentences of a result: only what there is some of. */
export function resultLines(result: Pick<PassOnResult, 'passed' | 'asked' | 'nobody' | 'more'>): Array<{ key: string; count: number }> {
  return [
    { key: 'specs.handover.result.passed', count: result.passed },
    { key: 'specs.handover.result.asked', count: result.asked },
    { key: 'specs.handover.result.nobody', count: result.nobody },
  ].filter(line => line.count > 0)
}

/** The path of a person's things: their id, or `deleted` for people whose account is gone. */
export const fromOf = (person: Pick<HandoverPerson, 'userId'>): string => person.userId ?? 'deleted'

/** Who things were with, for a person whose name is not known any more. */
export function whoKey(person: Pick<HandoverPerson, 'userId'>): string {
  return person.userId === null ? 'specs.handover.deletedPeople' : 'specs.handover.somebody'
}

/** The words of a refused list, passing on or answer. */
export function handoverProblem(error: unknown): SettingsProblem {
  const problem = settingsProblem(error)
  // the only thing a person can get wrong here is whom they chose, who left since the list was read
  if (codeOf(error) === 'validation_failed') return { key: 'specs.handover.errors.person' }
  if (problem.gone) return { ...problem, key: 'specs.handover.errors.gone' }
  return problem
}
