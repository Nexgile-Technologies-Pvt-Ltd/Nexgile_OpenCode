/**
 * AUT-3: what happens in a repository and can start a task of Cowork, the same at every Git host: a pull request (a merge request at GitLab) that is
 * opened, gets new commits, is merged or becomes a draft, a review, a comment, checks that finished (a pipeline, a build), a release, a deployment,
 * an issue. A push is a trigger of its own (`code_push`). The page chooses from these lists, the server matches with them, and a run gets the same
 * fields whatever the host is.
 *
 * Filters are compared as those of a task's GitHub event (`@nexgile/shared/threads/github-events`): text without regard to capital letters, a list
 * separated by commas, a pattern as it is written. Pure.
 */
export const REPOSITORY_EVENT_TYPES = [
  'pr_opened', 'pr_updated', 'pr_merged', 'pr_draft', 'review_given', 'comment_written', 'ci_finished', 'release_published', 'deployment_finished', 'issue_opened', 'issue_labeled',
] as const
export type RepositoryEventType = (typeof REPOSITORY_EVENT_TYPES)[number]
export const isRepositoryEventType = (type: string): type is RepositoryEventType => (REPOSITORY_EVENT_TYPES as readonly string[]).includes(type)

/** What a filter reads of an event. `author`: who opened, wrote, reviewed or started it. `on`: where a comment stands. */
export const REPOSITORY_EVENT_FIELDS = ['author', 'title', 'text', 'base', 'head', 'branch', 'labels', 'draft', 'result', 'name', 'tag', 'environment', 'on'] as const
export type RepositoryEventField = (typeof REPOSITORY_EVENT_FIELDS)[number]

const OF_PULL_REQUEST = ['author', 'title', 'text', 'base', 'head', 'labels', 'draft'] as const
/** The fields of each event, those that are asked for most first. */
export const FIELDS_OF_EVENT: Readonly<Record<RepositoryEventType, readonly RepositoryEventField[]>> = {
  pr_opened: OF_PULL_REQUEST,
  pr_updated: OF_PULL_REQUEST,
  pr_merged: ['base', 'head', 'author', 'title', 'text', 'labels'],
  pr_draft: ['author', 'title', 'text', 'base', 'head', 'labels'],
  review_given: ['result', 'author', 'text', 'title', 'base', 'head', 'labels'],
  comment_written: ['text', 'author', 'on', 'title'],
  ci_finished: ['result', 'branch', 'name', 'author'],
  release_published: ['tag', 'title', 'text', 'author'],
  deployment_finished: ['environment', 'result', 'branch', 'author'],
  issue_opened: ['author', 'title', 'text', 'labels'],
  issue_labeled: ['labels', 'author', 'title', 'text'],
}

/** The values of a field that has only a few. */
export const FIELD_VALUES: Readonly<Partial<Record<RepositoryEventType, Partial<Record<RepositoryEventField, readonly string[]>>>>> = {
  pr_opened: { draft: ['yes', 'no'] },
  pr_updated: { draft: ['yes', 'no'] },
  review_given: { result: ['approved', 'changes_requested', 'commented'] },
  comment_written: { on: ['pull_request', 'issue'] },
  ci_finished: { result: ['passed', 'failed', 'stopped'] },
  deployment_finished: { result: ['passed', 'failed', 'stopped'] },
}
export const valuesOf = (type: RepositoryEventType, field: RepositoryEventField): readonly string[] | null => FIELD_VALUES[type]?.[field] ?? null

export const REPOSITORY_FILTER_OPS = ['equals', 'contains', 'starts_with', 'one_of', 'not_one_of', 'pattern'] as const
export type RepositoryFilterOp = (typeof REPOSITORY_FILTER_OPS)[number]
/** How a field can be compared: one that has only a few values is one of them, or none. */
export const opsOf = (type: RepositoryEventType, field: RepositoryEventField): readonly RepositoryFilterOp[] => (valuesOf(type, field) ? ['one_of', 'not_one_of'] : REPOSITORY_FILTER_OPS)
export const REPOSITORY_FILTERS_MAX = 10

export interface RepositoryFilter {
  field: RepositoryEventField
  op: RepositoryFilterOp
  value: string
}
export type FieldValues = Partial<Record<RepositoryEventField, string | readonly string[]>>

/** The parts of a list that is separated by commas. */
export const partsOf = (value: string): string[] => value.split(',').map((one) => one.trim()).filter(Boolean)

/**
 * Whether a filter fits an event. A field with several values (labels) fits when one of them does; `not_one_of` when none does.
 * `pattern`: how a pattern is looked for in a text; without it a pattern fits nothing.
 */
export function filterFits(filter: RepositoryFilter, values: FieldValues, pattern?: (pattern: string, text: string) => boolean): boolean {
  const had = values[filter.field]
  const texts = had === undefined ? [] : typeof had === 'string' ? [had] : had
  const wanted = filter.value.trim().toLowerCase()
  switch (filter.op) {
    case 'equals': return texts.some((one) => one.toLowerCase() === wanted)
    case 'contains': return texts.some((one) => one.toLowerCase().includes(wanted))
    case 'starts_with': return texts.some((one) => one.toLowerCase().startsWith(wanted))
    case 'one_of':
    case 'not_one_of': {
      const list = new Set(partsOf(filter.value).map((one) => one.toLowerCase()))
      return texts.some((one) => list.has(one.toLowerCase())) === (filter.op === 'one_of')
    }
    case 'pattern': return pattern ? texts.some((one) => pattern(filter.value, one)) : false
  }
}

/** What is wrong with a filter of this event, or null. Whether a pattern can be read is asked where patterns are run. */
export function filterProblem(type: RepositoryEventType, { field, op, value }: RepositoryFilter): 'field' | 'op' | 'value' | null {
  if (!FIELDS_OF_EVENT[type].includes(field)) return 'field'
  if (!opsOf(type, field).includes(op)) return 'op'
  const values = valuesOf(type, field)
  const parts = op === 'one_of' || op === 'not_one_of' ? partsOf(value) : [value.trim()].filter(Boolean)
  return parts.length === 0 || (values && !parts.every((one) => values.includes(one.toLowerCase()))) ? 'value' : null
}

/** Where a repository lies: Bitbucket is two products, and they do not have the same. */
export const GIT_PLACES = ['github', 'gitlab', 'azure_devops', 'bitbucket_cloud', 'bitbucket_server'] as const
export type GitPlace = (typeof GIT_PLACES)[number]

/**
 * What a host does not have. Azure DevOps and Bitbucket know no release of a repository, only tags. Bitbucket's own issues were taken away on
 * 20 August 2026, and Data Center never had any: they are tickets of Jira there. Data Center keeps no list of deployments that a program could ask for.
 */
export const NOT_AT: Readonly<Partial<Record<RepositoryEventType, readonly GitPlace[]>>> = {
  release_published: ['azure_devops', 'bitbucket_cloud', 'bitbucket_server'],
  deployment_finished: ['bitbucket_server'],
  issue_opened: ['bitbucket_cloud', 'bitbucket_server'],
  issue_labeled: ['bitbucket_cloud', 'bitbucket_server'],
}
export const hasEvent = (place: GitPlace, type: string): boolean => !isRepositoryEventType(type) || !NOT_AT[type]?.includes(place)

/** What a host calls it: the words of the page follow it. */
export const callsItMerge = (place: GitPlace | null): boolean => place === 'gitlab'
