/** The five steps of a project in words (docs/agents/projects.md, "The five steps"), and what is read for them. */
import type { TFunction } from 'i18next'
import { useCallback, useState } from 'react'
import { STUDIO_STEPS, type StudioProgress, type StudioProgressList, type StudioStep } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import type { StudioClient } from '../home-store'
import type { ProjectView } from '../paths'
import type { Answer } from '../changes/use-read'
import { useKeptFresh } from '../tests/use-kept'

/** Where each step is done. The other views of a project help with all of them (`ALSO_VIEWS`), or are about the project itself (`MENU_VIEWS`). */
export const STEP_VIEWS: Readonly<Record<StudioStep, ProjectView>> = { procedure: 'picture', rules: 'map', try: 'try', tests: 'tests', release: 'releases' }
export const ALSO_VIEWS: readonly ProjectView[] = ['assistant', 'documents', 'tables', 'code', 'versions', 'git']
/** Few people need these, so the way to them is in the menu of the project. */
export const MENU_VIEWS: readonly ProjectView[] = ['members']

/** The first step that is not done. Null: all of them are. */
export const nextStep = ({ done }: Pick<StudioProgress, 'done'>): StudioStep | null => STUDIO_STEPS.find((step) => !done.includes(step)) ?? null

export const isAtWork = ({ places }: Pick<StudioProgress, 'places'>): boolean => places.some(({ isTest }) => !isTest)

function whereWords(t: TFunction, { places }: StudioProgress): string | null {
  const real = places.filter(({ isTest }) => !isTest)
  const at = real.length > 0 ? real : places
  if (at.length === 0) return null
  const values = { area: at[0]!.area, count: at.length - 1, number: formatNumber(at.length - 1) }
  if (real.length > 0) return values.count === 0 ? t('studio.progress.works', values) : t('studio.progress.worksMore', values)
  return values.count === 0 ? t('studio.progress.inTests', values) : t('studio.progress.inTestsMore', values)
}

/** How far it is, in a few words: the thing that a person would ask about first. */
export function progressWords(t: TFunction, progress: StudioProgress): string {
  const { rules, tests, tries, release, done } = progress
  if (isAtWork(progress)) return whereWords(t, progress)!
  if (release?.isNewest && release.state === 'asked') return t('studio.progress.asked')
  if (release?.isNewest && release.state === 'approved') return t('studio.progress.approved')
  const where = whereWords(t, progress)
  if (where !== null) return where
  if (release?.isNewest) return t('studio.progress.released', { version: release.version })
  // a project can begin with its rules, for example with what the tables of a database mean
  if (!done.includes('procedure') && rules.total === 0) return t('studio.progress.empty')
  if (!done.includes('rules')) return t('studio.progress.rules', { count: rules.total, checked: formatNumber(rules.checked), number: formatNumber(rules.total) })
  if (tests === 'failed') return t('studio.progress.testsFailed')
  if (tests === 'too_old') return t('studio.progress.testsTooOld')
  if (tests === 'passed') return t('studio.progress.tested')
  if (tries > 0) return t('studio.progress.toTest')
  return t(rules.total === 0 ? 'studio.progress.toTryFirst' : 'studio.progress.toTry')
}

/** What is new since the release that works or that is out. Null: nothing. */
export const newerWords = (t: TFunction, { release }: StudioProgress): string | null =>
  release !== null && !release.isNewest && release.state === 'published' ? t('studio.progress.newer', { version: release.version }) : null

/**
 * The projects that changed last, or only `project`. `version` and `place`: when one of them is another one, it is read again, and the last
 * answer stays meanwhile. It is read again too when the person comes back to the window: somebody else may have approved something.
 */
export function useProgress(client: StudioClient, orgId: string, { project, version, place }: { project?: string; version?: number; place?: string } = {}): Answer<StudioProgressList> {
  // it is asked for beside the project itself, so the version that the page opens with is no news
  const [opened, setOpened] = useState(version)
  if (opened === undefined && version !== undefined) setOpened(version)
  const newer = opened === undefined || version === opened ? undefined : version
  const read = useCallback(
    (signal: AbortSignal) => client.call('studio.progress.list', { params: { orgId }, query: project === undefined ? {} : { project } }, { signal }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another version or another view is a reason to look again
    [client, orgId, project, newer, place],
  )
  return useKeptFresh(read)
}
