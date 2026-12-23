/**
 * What a spec touches (IMP-1), without React: the sentence on top, the words for how an entry was found and for what is
 * missing, where an entry opens, which entries are open, and what a mark makes of a report. For IMP-2 which rules have no
 * test, and which are held.
 */
import {
  CODE_USE_KINDS,
  IMPACT_CODE_GROUPS,
  IMPACT_GROUPS,
  type CodeUseKind,
  type ImpactCounts,
  type ImpactEntry,
  type ImpactGroupName,
  type ImpactHeld,
  type ImpactHold,
  type ImpactMark,
  type ImpactMarked,
  type ImpactMissingReason,
  type ImpactName,
  type ImpactOld,
  type ImpactReport,
  type ImpactStart,
  type ImpactTarget,
} from '@nexgile/platform-client'
import { limitsOfRule } from '@nexgile/spec-model/hold-behavior'
import { codeOf, reasonOf } from '../../shell/errors'
import { howKey, NO_GRAPH_KEYS, whatWord } from '../code-uses/model'
import { designDocPath, featurePath, isDocumentKind, openPointPath, projectDocPath, projectPath, specContractPath, specPath, testCasePath, workItemPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type Translate = (key: string, values?: Record<string, unknown>) => string

/** Entries of a group on the page at first, and how many more each time. */
export const SHOWN = 50

// ── the sentence ────────────────────────────────────────────────────────────

/** "Touches 14 files in 3 modules, 2 routes and 6 rules. 2 of these rules have no test." The tab and the Approve dialog say the same. */
export function sentenceOf(counts: ImpactCounts, t: Translate): string {
  const things = (['routes', 'jobs', 'rules', 'specs'] as const).flatMap((what) => (counts[what] > 0 ? [t(COUNT_KEYS[what], { count: counts[what] })] : []))
  if (counts.files > 0) things.unshift(t('specs.impact.count.filesIn', { files: t('specs.impact.count.files', { count: counts.files }), modules: t('specs.impact.count.modules', { count: counts.modules }) }))
  if (things.length === 0) return t('specs.impact.touchesNothing')
  const last = things.pop()!
  const touches = t('specs.impact.touches', { things: things.length > 0 ? t('specs.impact.count.and', { others: things.join(', '), last }) : last })
  const one = counts.rules === 1
  const without = counts.rulesWithoutTest ?? 0
  const unknown = counts.rulesTestUnknown ?? 0
  return [
    touches,
    ...(without > 0 ? [one ? t('specs.impact.ruleWithoutTest') : t('specs.impact.rulesWithoutTest', { count: without })] : []),
    ...(unknown > 0 ? [one ? t('specs.impact.ruleTestUnknown') : t('specs.impact.rulesTestUnknown', { count: unknown })] : []),
  ].join(' ')
}
const COUNT_KEYS = { routes: 'specs.impact.count.routes', jobs: 'specs.impact.count.jobs', rules: 'specs.impact.count.rules', specs: 'specs.impact.count.specs' } as const

// ── words ───────────────────────────────────────────────────────────────────

export const GROUP_KEYS: Readonly<Record<ImpactGroupName, string>> = {
  oddities: 'specs.oddities.impact.group',
  routes: 'specs.impact.group.routes',
  jobs: 'specs.impact.group.jobs',
  code: 'specs.impact.group.code',
  tests: 'specs.impact.group.tests',
  rules: 'specs.impact.group.rules',
  features: 'specs.impact.group.features',
  designs: 'specs.impact.group.designs',
  specs: 'specs.impact.group.specs',
  work_items: 'specs.impact.group.workItems',
  test_cases: 'specs.impact.group.testCases',
  projects: 'specs.impact.group.projects',
}

const WAY_KEYS: Readonly<Record<Exclude<ImpactEntry['how'], CodeUseKind>, string>> = {
  changes: 'specs.impact.how.changes',
  evidence: 'specs.impact.how.evidence',
  same_file: 'specs.impact.how.sameFile',
  linked: 'specs.impact.how.linked',
  links: 'specs.impact.how.links',
  same_feature: 'specs.impact.how.sameFeature',
  checks: 'specs.impact.how.checks',
  same_repository: 'specs.impact.how.sameRepository',
}
/** IMP-7: an oddity is in the code itself; a rule of a document rests on it. */
const ODDITY_WAY_KEYS: Partial<Record<ImpactEntry['how'], string>> = { evidence: 'specs.oddities.impact.evidence', same_file: 'specs.oddities.impact.sameFile' }
const isUse = (how: ImpactEntry['how']): how is CodeUseKind => (CODE_USE_KINDS as readonly string[]).includes(how)

/** Of code: what it does with what it was found from, by the names of the starts ("Changes employees.salary"); of anything else a sentence. */
export function howOf(entry: Pick<ImpactEntry, 'how' | 'steps' | 'from'>, starts: readonly Pick<ImpactStart, 'name'>[], t: Translate, group?: ImpactGroupName): string {
  if (!isUse(entry.how)) return t((group === 'oddities' ? ODDITY_WAY_KEYS[entry.how] : undefined) ?? WAY_KEYS[entry.how])
  const how = t(howKey(entry.how, entry.steps <= 1, undefined))
  const names = [...new Set(entry.from.flatMap((i) => (starts[i] ? [starts[i].name] : [])))]
  return names.length > 0 ? t('specs.impact.how.from', { how, names: names.slice(0, 3).join(', ') + (names.length > 3 ? ', …' : '') }) : how
}

const isCode = (group: ImpactGroupName) => (IMPACT_CODE_GROUPS as readonly string[]).includes(group)
const DOCUMENT_KEYS: Readonly<Record<string, string>> = {
  requirements: 'specs.impact.what.requirements',
  bugfix: 'specs.impact.what.bugfix',
  design: 'specs.impact.what.design',
  tasks: 'specs.impact.what.tasks',
  system_design: 'specs.impact.what.systemDesign',
  feature: 'specs.impact.what.feature',
  contract: 'specs.impact.what.contract',
}
/** What an entry is: the kind of code or document, a rule's id, what was said of an oddity. The status of a work item has words of its own (`STATUS_KEYS`). */
export function entryWhat(group: ImpactGroupName, what: string, t: Translate): string {
  if (isCode(group)) return what ? whatWord(what, t) : ''
  // nobody said yet whether it stays
  if (group === 'oddities') return t(what === 'keep' ? 'specs.oddities.impact.keep' : what === 'fix' ? 'specs.oddities.impact.fix' : 'specs.oddities.impact.undecided')
  return group === 'designs' && Object.hasOwn(DOCUMENT_KEYS, what) ? t(DOCUMENT_KEYS[what]!) : group === 'rules' ? what : ''
}

const STILL_TO_COME = 'specs.impact.missing.starting'
export const MISSING_KEYS: Readonly<Record<ImpactMissingReason, string>> = {
  ...NO_GRAPH_KEYS,
  no_repository: 'specs.impact.missing.noRepository',
  asleep: 'specs.impact.missing.asleep',
  starting: STILL_TO_COME,
  building: STILL_TO_COME,
  not_fetched: 'specs.impact.missing.notFetched',
  too_many_repositories: 'specs.codeUses.unavailable.tooMany',
  repository_removed: 'specs.impact.missing.removed',
  start_failed: 'specs.codeUses.unavailable.startFailed',
  old_version: 'specs.impact.missing.oldVersion',
  no_answer: 'specs.codeUses.unavailable.noAnswer',
  newer: 'specs.impact.missing.newer',
  too_many_starts: 'specs.impact.missing.tooManyStarts',
  late: 'specs.impact.missing.late',
  more: 'specs.impact.missing.more',
}
/** What starting the agent's machine may mend. */
const WAKES: ReadonlySet<ImpactMissingReason> = new Set(['asleep', 'not_fetched', 'start_failed'])
/** Its code could not be looked at at all, or not for every start: the report's numbers are too low. */
const COMPLETE: ReadonlySet<ImpactMissingReason> = new Set(['newer'])

export interface MissingLine {
  key: string
  repositories: string[]
}
/** What a report could not look at, each sentence once with the repositories it is about. */
export function missingOf(missing: ImpactReport['missing']): { lines: MissingLine[]; wakes: boolean; isPartly: boolean } {
  const lines = new Map<string, MissingLine>()
  for (const { reason, repository } of missing) {
    const key = MISSING_KEYS[reason]
    const line = lines.get(key) ?? { key, repositories: [] }
    if (repository && !line.repositories.includes(repository)) line.repositories.push(repository)
    lines.set(key, line)
  }
  return { lines: [...lines.values()], wakes: missing.some((m) => WAKES.has(m.reason)), isPartly: missing.some((m) => !COMPLETE.has(m.reason)) }
}

const OLD_KEYS = { starts: 'specs.impact.old.starts', design: 'specs.impact.old.design', files: 'specs.impact.old.files', commits: 'specs.impact.old.commits' } as const
export const oldWords = (old: ImpactOld, t: Translate): string[] => old.why.map((why) => t(OLD_KEYS[why], { count: why === 'commits' ? old.commits : old.files }))

// ── the entries ─────────────────────────────────────────────────────────────

export const mineOf = (marks: readonly ImpactMark[]): ImpactMark | null => marks.find((m) => m.isMine && !m.isChanged) ?? null
/** Nobody marked it as it is now. */
export const isOpen = (entry: Pick<ImpactEntry, 'marks'>): boolean => !entry.marks.some((m) => !m.isChanged)
export const openOf = (report: Pick<ImpactReport, 'groups'>): number => IMPACT_GROUPS.reduce((sum, name) => sum + report.groups[name].entries.filter(isOpen).length, 0)
export const isEmpty = (report: Pick<ImpactReport, 'groups'>): boolean => IMPACT_GROUPS.every((name) => report.groups[name].total === 0)

/** The report with the marks an answer has; as it was for an answer about another report. */
export function withMarks(report: ImpactReport, answer: ImpactMarked): ImpactReport {
  if (answer.reportId !== report.id) return report
  const marks = new Map(answer.entries.map((e) => [e.key, e.marks]))
  const groups = Object.fromEntries(IMPACT_GROUPS.map((name) => [name, { ...report.groups[name], entries: report.groups[name].entries.map((e) => (marks.has(e.key) ? { ...e, marks: marks.get(e.key)! } : e)) }])) as ImpactReport['groups']
  return { ...report, groups, open: openOf({ groups }) }
}

// ── rules without a test (IMP-2) ────────────────────────────────────────────

type HeldEntry = ImpactEntry & { hold: ImpactHold }
/** The rules that no test is known to hold, and those that an item holds. A rule of another project is among the first only when it is known to have no test. */
export function rulesOfHolds({ counts, groups }: Pick<ImpactReport, 'counts' | 'groups'>): { open: ImpactEntry[]; held: HeldEntry[] } {
  // null: the person may not read tests, and is told nothing about them
  const mayKnow = counts.rulesWithoutTest !== null
  const { entries } = groups.rules
  return {
    open: entries.filter((e) => e.hold === null && (e.tested === false || (e.tested === null && mayKnow && e.project === null))),
    held: entries.filter((e): e is HeldEntry => e.hold !== null),
  }
}
/** Rules of another project are held there. */
export const mayBeHeld = (entry: Pick<ImpactEntry, 'project'>): boolean => entry.project === null
export const chosenAtFirst = (report: Pick<ImpactReport, 'counts' | 'groups'>): ReadonlySet<string> => new Set(rulesOfHolds(report).open.filter((e) => mayBeHeld(e) && e.tested === false).map((e) => e.key))

/** "99.99, 100.00 and 100.01": the values on both sides of each limit the rule names, as the work item has them; empty without one. */
export const valuesOfRule = (rule: Pick<ImpactEntry, 'name'>, t: Translate): string =>
  limitsOfRule(rule.name).map(({ values: [below, at, above] }) => t('specs.impact.count.and', { others: `${below}, ${at}`, last: above })).join('; ')

/** The report with the items that hold its rules now; as it was for an answer about another report. */
export function withHolds(report: ImpactReport, answer: ImpactHeld): ImpactReport {
  if (answer.reportId !== report.id) return report
  const holds = new Map(answer.entries.map((e) => [e.key, e.hold]))
  const { rules } = report.groups
  return { ...report, groups: { ...report.groups, rules: { ...rules, entries: rules.entries.map((e) => (holds.has(e.key) ? { ...e, hold: holds.get(e.key)! } : e)) } } }
}

/** Where an entry opens in Nexgile; null for code, and for what has no page of its own. */
export function entryHref(target: ImpactTarget | null, orgSlug: string): string | null {
  if (!target) return null
  const { kind, project: key, name, spec, number, documentKind } = target
  if (kind === 'project') return projectPath(orgSlug, key)
  if (kind === 'work_item') return number === null ? null : workItemPath(orgSlug, key, `${key}-${number}`)
  if (kind === 'test_case') return number === null ? null : testCasePath(orgSlug, key, number)
  if (kind === 'open_point') return number === null ? null : openPointPath(orgSlug, key, number)
  if (kind === 'spec') return spec === null ? null : specPath(orgSlug, key, spec)
  if (spec !== null) return documentKind === 'contract' ? specContractPath(orgSlug, key, spec, target.id) : specPath(orgSlug, key, spec, documentKind !== null && isDocumentKind(documentKind) ? documentKind : null)
  if (name === null) return null
  if (documentKind === 'feature') return featurePath(orgSlug, key, name)
  return documentKind === 'system_design' ? designDocPath(orgSlug, key, name) : projectDocPath(orgSlug, key, name)
}

// ── the starting points ─────────────────────────────────────────────────────

/** The names with another one at the end; null when it is there already. */
export function withName(names: readonly ImpactName[], added: ImpactName): ImpactName[] | null {
  return names.some((n) => n.name === added.name && n.match === added.match) ? null : [...names, added]
}
/** The names with the thing that was chosen for one of them. */
export const withChoice = (names: readonly ImpactName[], name: string, match: string): ImpactName[] => names.map((n) => (n.name === name && n.match === undefined ? { name, match } : n))

// ── what went wrong ─────────────────────────────────────────────────────────

export interface ImpactProblem extends SpecsProblem {
  /** Somebody had it looked at again meanwhile, or the entry is gone: the page reads the report again. */
  stale?: boolean
}
export function impactProblem(error: unknown): ImpactProblem {
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'newer_report') return { key: 'specs.impact.errors.newer', stale: true }
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'rule_gone') return { key: 'specs.impact.errors.ruleGone' }
  if (codeOf(error) === 'feature_disabled') return { key: 'specs.impact.errors.off' }
  const problem = specsProblem(error)
  return problem.gone ? { key: 'specs.impact.errors.gone', stale: true } : problem
}

/** The approval the address asks about; null for the newest report. */
export const approvalOf = (search: string): string | null => {
  const id = new URLSearchParams(search).get('approval')
  return id && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null
}
