import type { TFunction } from 'i18next'
import type { UrlFilterKey, ViewFilters } from './model/query-url'

/** What each filter of the work items is called; the words that were typed (`q`) are said themselves. */
const NAMES: Readonly<Record<Exclude<UrlFilterKey, 'q'>, string>> = {
  status: 'specs.workItems.field.status',
  statusId: 'specs.workItems.field.status',
  priority: 'specs.workItems.field.priority',
  type: 'specs.workItems.field.type',
  assignee: 'specs.workItems.field.assignee',
  label: 'specs.workItems.field.labels',
  labeled: 'specs.workItems.field.labels',
  phase: 'specs.workItems.field.phase',
  specId: 'specs.workItems.field.spec',
  parent: 'specs.workItems.field.parent',
  hasPullRequest: 'specs.help.filter.pullRequest',
  linked: 'specs.views.filters.linked',
  linkedTo: 'specs.views.filters.linkedTo',
  blocked: 'specs.views.filters.blocked',
  reworded: 'specs.views.filters.reworded',
  due: 'specs.views.filters.due',
  dates: 'specs.views.filters.due',
  updatedSince: 'specs.help.filter.changed',
  fromPast: 'specs.pastWork.mark',
}

/** The names of the filters that are on, each once. */
export function filterNames(filters: ViewFilters, t: TFunction): string[] {
  const keys = (Object.keys(NAMES) as Array<keyof typeof NAMES>).filter(key => filters[key] !== undefined && filters[key] !== 'with').map(key => NAMES[key])
  return [...new Set(keys)].map(key => t(key))
}
