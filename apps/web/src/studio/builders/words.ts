/** What the report of who builds says, in words. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_USUAL_BUILDERS_COLUMNS, type StudioBuildersBy, type StudioBuildersColumn, type StudioBuildersKey, type StudioBuildersSums } from '@nexgile/platform-client'
import { formatDay, formatNumber } from '../../format'
import { studioProjectPath } from '../paths'
import type { ColumnWords } from '../report/ColumnsButton'
import type { Named, TableKind } from '../report/ReportTable'
import { changeOf, timeWords } from '../report/words'
import { dollars } from '../runtimes/runtime-words'

const COLUMN_WORDS = {
  people: ['studio.builders.column.people', 'studio.builders.column.people.more'], projects: ['studio.builders.column.projects', 'studio.builders.column.projects.more'],
  changes: ['studio.builders.column.changes', 'studio.builders.column.changes.more'], agents: ['studio.builders.column.agents', 'studio.builders.column.agents.more'],
  workflows: ['studio.builders.column.workflows', 'studio.builders.column.workflows.more'], documents: ['studio.builders.column.documents', 'studio.builders.column.documents.more'],
  map: ['studio.builders.column.map', 'studio.builders.column.map.more'], releases: ['studio.builders.column.releases', 'studio.builders.column.releases.more'],
  checked: ['studio.builders.column.checked', 'studio.builders.column.checked.more'], tries: ['studio.builders.column.tries', 'studio.builders.column.tries.more'],
  try_cost: ['studio.builders.column.try_cost', 'studio.builders.column.try_cost.more'], tests: ['studio.builders.column.tests', 'studio.builders.column.tests.more'],
  last: ['studio.builders.column.last', 'studio.builders.column.last.more'],
} as const satisfies Record<StudioBuildersColumn, readonly [string, string]>
/** Under which heading somebody chooses the columns, in the order of the table. */
export const COLUMN_NAMES: ColumnWords<StudioBuildersColumn> = {
  groups: [
    { title: 'studio.builders.columns.work', columns: ['people', 'projects', 'changes'] },
    { title: 'studio.builders.columns.built', columns: ['agents', 'workflows', 'documents', 'map'] },
    { title: 'studio.builders.columns.real', columns: ['releases', 'checked', 'tries', 'try_cost', 'tests', 'last'] },
  ],
  words: COLUMN_WORDS, usual: STUDIO_USUAL_BUILDERS_COLUMNS,
}

const BY = {
  person: 'studio.use.by.person', project: 'studio.builders.by.project', unit: 'studio.use.by.unit', day: 'studio.use.by.day', week: 'studio.use.by.week', month: 'studio.use.by.month',
} as const satisfies Record<StudioBuildersBy, string>
export const byWords = (t: TFunction, by: StudioBuildersBy): string => t(BY[by])

export function cellWords(t: TFunction, column: StudioBuildersColumn, sums: StudioBuildersSums): string | null {
  switch (column) {
    case 'agents': case 'workflows': case 'documents': case 'map': {
      const [made, changed] = [formatNumber(sums[column].made), formatNumber(sums[column].changed)]
      if (sums[column].made === 0) return sums[column].changed === 0 ? made : t('studio.builders.cell.changed', { number: changed })
      return sums[column].changed === 0 ? t('studio.builders.cell.made', { number: made }) : t('studio.builders.cell.both', { made, changed })
    }
    case 'try_cost': return dollars(sums.tryCostUsd)
    case 'last': return sums.lastOn === null ? null : formatDay(sums.lastOn)
    default: return formatNumber(sums[column])
  }
}

export function changeWords(t: TFunction, column: StudioBuildersColumn, sums: StudioBuildersSums): { said: string; value: string } | null {
  if (!sums.before || (column !== 'changes' && column !== 'releases' && column !== 'tries')) return null
  const [now, then] = [sums[column], sums.before[column]]
  if (now === 0 && then === 0) return null
  // "new" stands for what somebody made here
  return { said: then === 0 ? t('studio.builders.noneBefore') : changeOf(t, now, then), value: formatNumber(then) }
}

export function nameOf(t: TFunction, about: StudioBuildersKey): Named {
  const id = JSON.stringify(about)
  switch (about.by) {
    case 'person': return { id, name: about.person ? written(about.person.name ?? t('studio.builders.noName')) : t('studio.builders.nobody'), of: about.isYou ? t('studio.builders.you') : '' }
    case 'project': return { id, name: written(about.title), of: '' }
    case 'unit': return { id, name: about.unit ? written(about.unit.name) : t('studio.use.noUnit'), of: '' }
    default: {
      const [name, of = ''] = timeWords(t, about)
      return { id, name, of }
    }
  }
}

/** Somebody did something: every number but the last day says whether. */
export const isUsed = ({ lastOn }: StudioBuildersSums): boolean => lastOn !== null

/** With the way to each project. */
export const buildersTable = (orgSlug: string): TableKind<StudioBuildersBy, StudioBuildersColumn, StudioBuildersKey, StudioBuildersSums> => ({
  byWords, columnWords: COLUMN_WORDS, cellWords, changeWords, isUsed, addsUp: ['people', 'projects', 'changes', 'agents', 'workflows', 'documents', 'map', 'releases', 'checked', 'tries', 'try_cost', 'tests'],
  nameOf: (t, about) => ({ ...nameOf(t, about), ...(about.by === 'project' && { href: studioProjectPath(orgSlug, about.id) }) }),
})
