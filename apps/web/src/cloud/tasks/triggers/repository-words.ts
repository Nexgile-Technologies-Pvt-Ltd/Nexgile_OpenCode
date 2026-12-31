/**
 * AUT-3: an event of a repository in words, as its host calls it: a merge request at GitLab, a work item and its tags at Azure DevOps, a build at
 * Bitbucket. Where the host is not known, a pull request, an issue and checks. No React, no window.
 */
import {
  hasEvent, partsOf, valuesOf, type GitPlace, type RepositoryEventField, type RepositoryEventType, type RepositoryFilter, type RepositoryFilterOp, type TaskRepositoryTrigger, type TaskTriggerCheck, type TriggerSystem,
} from '@nexgile/platform-client'
import { formatList } from '../../../format'
import type { Translate } from './trigger-words'

/** A trigger, or what stands in its form. */
export interface HasRules {
  filters: readonly RepositoryFilter[]
}
type Result = 'passed' | 'failed' | 'stopped'
type Host = 'github' | 'gitlab' | 'azure_devops' | 'bitbucket'
/** The hosts in the order of the page, each with its products. */
export const HOSTS: Readonly<Record<Host, readonly GitPlace[]>> = { github: ['github'], gitlab: ['gitlab'], azure_devops: ['azure_devops'], bitbucket: ['bitbucket_cloud', 'bitbucket_server'] }
export const HOST_NAMES = Object.keys(HOSTS) as Host[]
export const isHost = (system: TriggerSystem | null | undefined): system is Host => system != null && Object.hasOwn(HOSTS, system)
const HAS_MERGE_REQUESTS = new Set<TriggerSystem | null>(['gitlab'])
const HAS_WORK_ITEMS = new Set<TriggerSystem | null>(['azure_devops'])

/** Why a host has no such event, for the hosts that stand grey in the form. */
export const LACKS: Readonly<Partial<Record<RepositoryEventType, string>>> = {
  release_published: 'cloud.taskStarts.triggers.lacks.releases',
  deployment_finished: 'cloud.taskStarts.triggers.lacks.deployments',
  issue_opened: 'cloud.taskStarts.triggers.lacks.issues',
  issue_labeled: 'cloud.taskStarts.triggers.lacks.issues',
}
/** Whether one of the host's products has the event; `places`: the products that are connected, null: nobody knows yet. */
export const canHear = (host: Host, type: RepositoryEventType, places: readonly GitPlace[] | null = null): boolean =>
  HOSTS[host].some((place) => hasEvent(place, type) && (places === null || places.includes(place)))

const REQUESTS: Readonly<Partial<Record<RepositoryEventType, { pull: string; merge: string }>>> = {
  pr_opened: { pull: 'cloud.taskStarts.triggers.event.pullOpened', merge: 'cloud.taskStarts.triggers.event.mergeOpened' },
  pr_updated: { pull: 'cloud.taskStarts.triggers.event.pullUpdated', merge: 'cloud.taskStarts.triggers.event.mergeUpdated' },
  pr_merged: { pull: 'cloud.taskStarts.triggers.event.pullMerged', merge: 'cloud.taskStarts.triggers.event.mergeMerged' },
  pr_draft: { pull: 'cloud.taskStarts.triggers.event.pullDraft', merge: 'cloud.taskStarts.triggers.event.mergeDraft' },
  review_given: { pull: 'cloud.taskStarts.triggers.event.pullReviewed', merge: 'cloud.taskStarts.triggers.event.mergeReviewed' },
}
const CHECKS: Readonly<Record<Host, Readonly<Record<Result | 'finished', string>>>> = {
  github: {
    finished: 'cloud.taskStarts.triggers.event.checksFinished', passed: 'cloud.taskStarts.triggers.event.checksPassed', failed: 'cloud.taskStarts.triggers.event.checksFailed', stopped: 'cloud.taskStarts.triggers.event.checksStopped',
  },
  gitlab: {
    finished: 'cloud.taskStarts.triggers.event.pipelineFinished', passed: 'cloud.taskStarts.triggers.event.pipelinePassed', failed: 'cloud.taskStarts.triggers.event.pipelineFailed', stopped: 'cloud.taskStarts.triggers.event.pipelineStopped',
  },
  azure_devops: {
    finished: 'cloud.taskStarts.triggers.event.pipelineFinished', passed: 'cloud.taskStarts.triggers.event.pipelinePassed', failed: 'cloud.taskStarts.triggers.event.pipelineFailed', stopped: 'cloud.taskStarts.triggers.event.pipelineStopped',
  },
  bitbucket: {
    finished: 'cloud.taskStarts.triggers.event.buildFinished', passed: 'cloud.taskStarts.triggers.event.buildPassed', failed: 'cloud.taskStarts.triggers.event.buildFailed', stopped: 'cloud.taskStarts.triggers.event.buildStopped',
  },
}
const DEPLOYMENTS: Readonly<Record<Result | 'finished', string>> = {
  finished: 'cloud.taskStarts.triggers.event.deploymentFinished', passed: 'cloud.taskStarts.triggers.event.deploymentPassed', failed: 'cloud.taskStarts.triggers.event.deploymentFailed', stopped: 'cloud.taskStarts.triggers.event.deploymentStopped',
}

/** The only result that a trigger waits for: it stands in its name. */
function resultOf(trigger: HasRules | null): Result | null {
  const rules = trigger?.filters.filter((rule) => rule.field === 'result') ?? []
  const wanted = rules.length === 1 && (rules[0]!.op === 'one_of' || rules[0]!.op === 'equals') ? partsOf(rules[0]!.value) : []
  const one = wanted.length === 1 ? wanted[0]!.toLowerCase() : null
  return one === 'passed' || one === 'failed' || one === 'stopped' ? one : null
}
export const isNamedByResult = (type: RepositoryEventType): boolean => type === 'ci_finished' || type === 'deployment_finished'

/** "a pipeline failed", "a merge request is opened": what follows "On GitLab:". */
export function eventWords(type: RepositoryEventType, host: Host, trigger: HasRules | null, t: Translate): string {
  const request = REQUESTS[type]
  if (request) return t(HAS_MERGE_REQUESTS.has(host) ? request.merge : request.pull)
  switch (type) {
    case 'ci_finished': return t(CHECKS[host][resultOf(trigger) ?? 'finished'])
    case 'deployment_finished': return t(DEPLOYMENTS[resultOf(trigger) ?? 'finished'])
    case 'comment_written': return t('cloud.taskStarts.triggers.event.commentWritten')
    case 'release_published': return t('cloud.taskStarts.triggers.event.releasePublished')
    case 'issue_opened': return t(HAS_WORK_ITEMS.has(host) ? 'cloud.taskStarts.triggers.event.workItemOpened' : 'cloud.taskStarts.triggers.event.issueOpened')
    default: return t(HAS_WORK_ITEMS.has(host) ? 'cloud.taskStarts.triggers.event.workItemTagged' : 'cloud.taskStarts.triggers.event.issueLabeled')
  }
}

const FIELDS: Readonly<Record<RepositoryEventField, string>> = {
  author: 'cloud.taskStarts.triggers.rule.author',
  title: 'cloud.taskStarts.triggers.rule.title',
  text: 'cloud.taskStarts.triggers.rule.text',
  base: 'cloud.taskStarts.triggers.rule.base',
  head: 'cloud.taskStarts.triggers.rule.head',
  branch: 'cloud.taskStarts.triggers.rule.branch',
  labels: 'cloud.taskStarts.triggers.rule.label',
  draft: 'cloud.taskStarts.triggers.rule.draft',
  result: 'cloud.taskStarts.triggers.rule.result',
  name: 'cloud.taskStarts.triggers.rule.checkName',
  tag: 'cloud.taskStarts.triggers.rule.gitTag',
  environment: 'cloud.taskStarts.triggers.rule.environment',
  on: 'cloud.taskStarts.triggers.rule.on',
}
/** What a field is called: what Azure DevOps calls a tag is a label elsewhere, and whoever starts checks is no author. */
export function fieldWord(type: RepositoryEventType, field: RepositoryEventField, system: TriggerSystem | null, t: Translate): string {
  if (field === 'labels' && HAS_WORK_ITEMS.has(system)) return t('cloud.taskStarts.triggers.rule.workTag')
  if (field === 'author' && isNamedByResult(type)) return t('cloud.taskStarts.triggers.rule.startedBy')
  if (field === 'name' && (system === 'gitlab' || system === 'azure_devops')) return t('cloud.taskStarts.triggers.rule.pipelineName')
  if (field === 'name' && system === 'bitbucket') return t('cloud.taskStarts.triggers.rule.buildName')
  return t(FIELDS[field])
}

export const OPS: Readonly<Record<RepositoryFilterOp, string>> = {
  equals: 'projectSchedules.github.op.equals',
  contains: 'projectSchedules.github.op.contains',
  starts_with: 'projectSchedules.github.op.starts_with',
  one_of: 'projectSchedules.github.op.one_of',
  not_one_of: 'projectSchedules.github.op.not_one_of',
  pattern: 'projectSchedules.github.op.regex',
}

const VALUES: Readonly<Record<string, string>> = {
  passed: 'cloud.taskStarts.triggers.value.passed',
  failed: 'cloud.taskStarts.triggers.value.failed',
  stopped: 'cloud.taskStarts.triggers.value.stopped',
  approved: 'cloud.taskStarts.triggers.value.approved',
  changes_requested: 'cloud.taskStarts.triggers.value.changesRequested',
  commented: 'cloud.taskStarts.triggers.value.commented',
  yes: 'cloud.taskStarts.triggers.value.yes',
  no: 'cloud.taskStarts.triggers.value.no',
}
/** One of the few values of a field, by its name. */
export function valueWord(value: string, system: TriggerSystem | null, t: Translate): string {
  if (value === 'pull_request') return t(HAS_MERGE_REQUESTS.has(system) ? 'cloud.taskStarts.triggers.value.mergeRequest' : 'cloud.taskStarts.triggers.value.pullRequest')
  if (value === 'issue') return t(HAS_WORK_ITEMS.has(system) ? 'cloud.taskStarts.triggers.value.workItem' : 'cloud.taskStarts.triggers.value.issue')
  return Object.hasOwn(VALUES, value) ? t(VALUES[value]!) : value
}

const quoted = (text: string, t: Translate): string => t('cloud.taskStarts.triggers.quoted', { text })
/** Words of somebody else stand between quotation marks; names of branches, tags and people do not. */
const isText = (field: RepositoryEventField): boolean => field === 'title' || field === 'text' || field === 'labels' || field === 'name'

/** One value or several: "failed", "mia or eddie", "“error” or “urgent”". */
function valuesIn(type: RepositoryEventType, field: RepositoryEventField, values: readonly string[], system: TriggerSystem | null, t: Translate, all: 'or' | 'and'): string {
  const isFew = valuesOf(type, field) !== null
  const words = values.map((value) => (isFew ? valueWord(value.toLowerCase(), system, t) : isText(field) ? quoted(value, t) : value))
  return all === 'or' ? formatList(words, { type: 'disjunction' }) : formatList(words)
}

/** What one of two values says without the name of its field: "no draft", "on an issue". */
function shortWords(field: RepositoryEventField, values: readonly string[], system: TriggerSystem | null, t: Translate): string | null {
  const one = values.length === 1 ? values[0]!.toLowerCase() : null
  if (field === 'draft' && one) return one === 'yes' ? t('cloud.taskStarts.triggers.rule.isDraft') : t('cloud.taskStarts.triggers.rule.isNoDraft')
  if (field !== 'on' || !one) return null
  if (one === 'pull_request') return t(HAS_MERGE_REQUESTS.has(system) ? 'cloud.taskStarts.triggers.rule.onMerge' : 'cloud.taskStarts.triggers.rule.onPull')
  return t(HAS_WORK_ITEMS.has(system) ? 'cloud.taskStarts.triggers.rule.onWorkItem' : 'cloud.taskStarts.triggers.rule.onIssue')
}

/** A row in words: "branch main", "text contains “agent”", "author is not mia". */
export function ruleWords(type: RepositoryEventType, { field, op, value }: RepositoryFilter, system: TriggerSystem | null, t: Translate): string {
  const name = fieldWord(type, field, system, t)
  if (op === 'contains') return t('cloud.taskStarts.triggers.rule.contains', { field: name, values: quoted(value, t) })
  if (op === 'starts_with') return t('cloud.taskStarts.triggers.rule.starts', { field: name, values: quoted(value, t) })
  if (op === 'pattern') return t('cloud.taskStarts.triggers.rule.fits', { field: name, values: quoted(value, t) })
  const parts = op === 'equals' ? [value] : partsOf(value)
  const short = op === 'not_one_of' ? null : shortWords(field, parts, system, t)
  if (short) return short
  const values = valuesIn(type, field, parts, system, t, 'or')
  if (op === 'not_one_of') return t('cloud.taskStarts.triggers.rule.isNot', { field: name, values })
  if (field === 'branch') return t('cloud.taskStarts.triggers.filter.branches', { values })
  if (field === 'labels' && !HAS_WORK_ITEMS.has(system)) return t('cloud.taskStarts.triggers.filter.labels', { values })
  return t('cloud.taskStarts.triggers.rule.is', { field: name, values })
}
/** All that narrows a trigger, in the order of its form; the one result stands in its name already. */
export const repositoryFilterWords = (trigger: TaskRepositoryTrigger, system: TriggerSystem | null, t: Translate): string[] => [
  ...trigger.filters.filter((rule) => !(rule.field === 'result' && isNamedByResult(trigger.type) && isHost(system) && resultOf(trigger))).map((rule) => ruleWords(trigger.type, rule, system, t)),
  ...(trigger.requireWriteAccess ? [t('cloud.taskStarts.triggers.rule.writers')] : []),
]

const isField = (filter: string): filter is RepositoryEventField => Object.hasOwn(FIELDS, filter)
/** What an event had for a row, or that it had nothing there. Null: it is none of the rows. */
export function repositoryCheckWords(type: RepositoryEventType, { filter, found }: TaskTriggerCheck, isMet: boolean, system: TriggerSystem | null, t: Translate): string | null {
  if (filter === 'requireWriteAccess') {
    if (!found[0]) return t(isMet ? 'cloud.taskStarts.triggers.rule.writers' : 'cloud.taskStarts.triggers.found.nobodyKnown')
    return t(isMet ? 'cloud.taskStarts.triggers.found.mayWrite' : 'cloud.taskStarts.triggers.found.mayNotWrite', { name: found[0] })
  }
  if (!isField(filter)) return null
  const field = fieldWord(type, filter, system, t)
  const there = found.filter((one) => one !== '')
  return there.length === 0 ? t('cloud.taskStarts.triggers.rule.none', { field }) : shortWords(filter, there, system, t) ?? t('cloud.taskStarts.triggers.rule.is', { field, values: valuesIn(type, filter, there, system, t, 'and') })
}
