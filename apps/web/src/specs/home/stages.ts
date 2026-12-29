/**
 * The five numbers of a project's home (SHL-2) as words, a bar and an address, without React: how much is written, agreed,
 * done, tested and said. What each one counts is in docs/specs/getting-started.md#the-five-numbers.
 *
 * A number opens the list that it counts, with as many lines as it says. While nothing of a part is done the number is 0, so
 * its cell opens the whole list instead of an empty one.
 */
import { PROJECT_HOME_LIMITS, PROJECT_STAGE_SHOWS, type ProjectStage, type ProjectStageList, type ProjectStageRow, type ProjectStageShow, type ProjectStages } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { designDocPath, designPath, featurePath, featuresPath, feedbackPath, placeHref, specPath, stageListPath, testsPath, workItemsPath, type SpecsRoute } from '../paths'
import type { HomePlace } from './home-model'

/** A sentence of the strings file. A number in it is written the way the reader's language writes it. */
export interface Words {
  key: string
  values?: Record<string, string | number>
}

export interface StageCell {
  stage: ProjectStage
  title: string
  /** `loading`: not known yet; `failed`: this one could not be counted. */
  state: 'loading' | 'unused' | 'failed' | 'counted'
  /** Null: the person cannot open that page. */
  href: string | null
  /** The number, large, and what it is of. */
  number: string | null
  words: Words | null
  /** The line in grey: what waits, or what a part that is not used is for. */
  note: Words | null
  /** 0 to 100; null: no bar, as there is nothing to be a part of. */
  bar: number | null
}

export const STAGES = ['requirements', 'designs', 'work', 'tests', 'feedback'] as const satisfies readonly ProjectStage[]

export const STAGE_TITLES: Record<ProjectStage, string> = {
  requirements: 'specs.project.stages.requirements.title',
  designs: 'specs.project.stages.designs.title',
  work: 'specs.project.stages.work.title',
  tests: 'specs.project.stages.tests.title',
  feedback: 'specs.project.stages.feedback.title',
}
const OF: Record<Exclude<ProjectStage, 'feedback'>, string> = {
  requirements: 'specs.project.stages.requirements.of',
  designs: 'specs.project.stages.designs.of',
  work: 'specs.project.stages.work.of',
  tests: 'specs.project.stages.tests.of',
}
const FOR: Record<ProjectStage, string> = {
  requirements: 'specs.project.stages.requirements.for',
  designs: 'specs.project.stages.designs.for',
  work: 'specs.project.stages.work.for',
  tests: 'specs.project.stages.tests.for',
  feedback: 'specs.project.stages.feedback.for',
}

/** How far the bar goes: full only when everything is done, and never empty once something is. */
export function barOf(done: number, total: number): number | null {
  if (total <= 0) return null
  if (done >= total) return 100
  return done <= 0 ? 0 : Math.min(99, Math.max(2, Math.floor((done / total) * 100)))
}

/** Items that are not canceled, as an address of the list of work items. */
const ITEMS_COUNTED = 'backlog,ready,blocked,in_progress,in_review,done'

/** The pages that open for the person; null: all of them (`OpenPagesContext`). */
type OpenPages = ReadonlySet<SpecsRoute['page']> | null

/** Where a part begins: its page, before there is anything to count. */
const BEGINNINGS: Record<ProjectStage, { page: SpecsRoute['page']; path(orgSlug: string, key: string): string }> = {
  requirements: { page: 'features', path: featuresPath },
  designs: { page: 'design', path: designPath },
  work: { page: 'items', path: (orgSlug, key) => workItemsPath(orgSlug, key) },
  tests: { page: 'tests', path: (orgSlug, key) => testsPath(orgSlug, key) },
  feedback: { page: 'feedback', path: (orgSlug, key) => feedbackPath(orgSlug, key) },
}
const beginning = (stage: ProjectStage, { orgSlug, projectKey }: HomePlace, pages: OpenPages): string | null => {
  const { page, path } = BEGINNINGS[stage]
  return pages === null || pages.has(page) ? path(orgSlug, projectKey) : null
}

const counted = (n: number, key: string): Words | null => (n > 0 ? { key, values: { count: n, n: formatNumber(n) } } : null)

function noteOf(stage: ProjectStage, stages: ProjectStages): Words | null {
  switch (stage) {
    case 'requirements': {
      const s = stages.requirements
      return s.state === 'counted' ? counted(s.waiting, 'specs.project.stages.requirements.waiting') : null
    }
    case 'designs': {
      const s = stages.designs
      return s.state === 'counted' ? (counted(s.waiting, 'specs.project.stages.designs.waiting') ?? counted(s.decided ?? 0, 'specs.project.stages.designs.decided')) : null
    }
    case 'work': {
      const s = stages.work
      if (s?.state !== 'counted') return null
      if (s.inProgress > 0 && s.waiting > 0) return { key: 'specs.project.stages.work.both', values: { inProgress: formatNumber(s.inProgress), blocked: formatNumber(s.waiting) } }
      return counted(s.inProgress, 'specs.project.stages.work.inProgress') ?? counted(s.waiting, 'specs.project.stages.work.blocked')
    }
    case 'tests': {
      const s = stages.tests
      return s?.state === 'counted' ? counted(s.waiting, 'specs.project.stages.tests.waiting') : null
    }
    case 'feedback': {
      const s = stages.feedback
      return s?.state === 'counted' ? counted(s.growing, 'specs.project.stages.feedback.growing') : null
    }
  }
}

function cellOf(stage: ProjectStage, stages: ProjectStages, place: HomePlace, pages: OpenPages): StageCell | null {
  const found = stages[stage]
  // the person has no right to this part: nothing says that it is there
  if (found === null) return null
  const cell = { stage, title: STAGE_TITLES[stage] }
  if (found.state === 'failed') return { ...cell, state: 'failed', href: null, number: null, words: null, note: null, bar: null }
  if (found.state === 'unused') return { ...cell, state: 'unused', href: beginning(stage, place, pages), number: null, words: null, note: { key: FOR[stage] }, bar: null }
  const { orgSlug, projectKey } = place
  const { total, done } = found
  const note = noteOf(stage, stages)
  const bar = barOf(done, total)
  if (stage === 'feedback') return { ...cell, state: 'counted', href: feedbackPath(orgSlug, projectKey, total > 0 ? `?days=${PROJECT_HOME_LIMITS.stageDays}` : ''), number: formatNumber(total), words: { key: 'specs.project.stages.feedback.of' }, note, bar }
  const href =
    stage === 'work'
      ? `${workItemsPath(orgSlug, projectKey)}?status=${done > 0 ? 'done' : ITEMS_COUNTED}`
      : stageListPath(orgSlug, projectKey, stage, done > 0 ? 'done' : 'all')
  return { ...cell, state: 'counted', href, number: formatNumber(done), words: { key: OF[stage], values: { count: total, n: formatNumber(total) } }, note, bar }
}

/** The cells of the row, in the order of the work. `stages` null: not known yet. */
export function stageCells(stages: ProjectStages | null, place: HomePlace, pages: OpenPages = null): StageCell[] {
  if (!stages) return STAGES.map((stage) => ({ stage, title: STAGE_TITLES[stage], state: 'loading', href: null, number: null, words: null, note: null, bar: null }))
  return STAGES.flatMap((stage) => cellOf(stage, stages, place, pages) ?? [])
}

/** Every number as one that could not be counted: the whole answer did not come. */
export const FAILED_STAGES: ProjectStages = {
  requirements: { state: 'failed' },
  designs: { state: 'failed' },
  work: { state: 'failed' },
  tests: { state: 'failed' },
  feedback: { state: 'failed' },
}

// ── the list behind a number ────────────────────────────────────────────────

/** What a list can be narrowed to. A criterion without a test is one that is not done, so tests have no fourth choice. */
export const STAGE_FILTERS: Record<ProjectStageList, ReadonlyArray<{ show: ProjectStageShow; key: string }>> = {
  requirements: [
    { show: 'all', key: 'specs.project.stages.list.all' },
    { show: 'done', key: 'specs.project.stages.list.written' },
    { show: 'open', key: 'specs.project.stages.list.notWritten' },
    { show: 'waiting', key: 'specs.project.stages.list.flagged' },
  ],
  designs: [
    { show: 'all', key: 'specs.project.stages.list.all' },
    { show: 'done', key: 'specs.project.stages.list.agreed' },
    { show: 'open', key: 'specs.project.stages.list.notAgreed' },
    { show: 'waiting', key: 'specs.project.stages.list.noMatch' },
  ],
  tests: [
    { show: 'all', key: 'specs.project.stages.list.all' },
    { show: 'done', key: 'specs.project.stages.list.tested' },
    { show: 'open', key: 'specs.project.stages.list.notTested' },
  ],
}

/** What the address asks for; the whole list for anything it does not know. */
export function showOf(stage: ProjectStageList, search: string): ProjectStageShow {
  const asked = new URLSearchParams(search).get('show')
  const show = PROJECT_STAGE_SHOWS.find((s) => s === asked) ?? 'all'
  return stage === 'tests' && show === 'waiting' ? 'open' : show
}

/** The words of a line's state. */
export function stateOf(stage: ProjectStageList, row: Pick<ProjectStageRow, 'done'>): string {
  const [, done, open] = STAGE_FILTERS[stage]
  return (row.done ? done! : open!).key
}

const KIND_KEYS: Record<ProjectStageRow['kind'], string> = {
  requirements: 'specs.project.stages.kind.requirements',
  bugfix: 'specs.project.stages.kind.bugfix',
  design: 'specs.project.stages.kind.design',
  system_design: 'specs.project.stages.kind.systemDesign',
  feature: 'specs.project.stages.kind.feature',
}

export interface StageRowWords {
  id: string
  href: string
  /** The document's name, or the criterion with its number. */
  name: string
  /** What kind of document it is, or the spec that a criterion is of. */
  second: { key: string } | { text: string }
}

/** One line of a list: its words, and the place of what it is about. */
export function stageRowWords(row: ProjectStageRow, { orgSlug, projectKey }: HomePlace): StageRowWords {
  const own = row.name ?? ''
  const href =
    row.specSlug !== null
      ? specPath(orgSlug, projectKey, row.specSlug, row.kind === 'requirements' || row.kind === 'bugfix' || row.kind === 'design' ? row.kind : undefined)
      : row.kind === 'feature'
        ? featurePath(orgSlug, projectKey, own)
        : designDocPath(orgSlug, projectKey, own)
  const name = row.specName ?? row.title
  if (!row.criterion) return { id: row.documentId, href, name, second: { key: KIND_KEYS[row.kind] } }
  const { id, text } = row.criterion
  return { id: `${row.documentId} ${id}`, href: placeHref(href, id), name: text ? `${id} ${text}` : id, second: { text: name } }
}
