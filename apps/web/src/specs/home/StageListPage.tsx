/**
 * The list behind a number of the home (SHL-2), `/o/:orgSlug/specs/:projectKey/progress/requirements|designs|tests?show=…`: a
 * line for each requirement, design or acceptance criterion that the number counts, with its state and the way to it. The
 * choices above it say how many lines each has. Work and feedback have lists of their own (work items, the inbox).
 *
 * The lines are read again when something of the project changes; somebody far down the list stays there.
 */
import { useCallback, useContext, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bug, FileText, FlaskConical, Layers3, ListChecks, Network, Palette, type LucideIcon } from 'lucide-react'
import type { ProjectStageList, ProjectStageRow, ProjectStageRows, ProjectStageShow, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { usePageHeadingFocus } from '../../shell/page-heading'
import NotFoundPage from '../../shell/NotFoundPage'
import { OpenPagesContext } from '../areas/places'
import { PageBar } from '../components/PageBar'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import type { ProjectTab } from '../components/project-places'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { RowList } from '../components/RowList'
import type { RowWords } from '../components/ListRow'
import { SPECS_LINK } from '../components/specs-styles'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designPath, stageListPath, testsPath, type SpecsRoute } from '../paths'
import { specsProblem } from '../specs-errors'
import type { HomePlace } from './home-model'
import { showOf, STAGE_FILTERS, STAGE_TITLES, stageRowWords, stateOf } from './stages'

const PAGE = 100
const ICONS: Record<ProjectStageList, LucideIcon> = { requirements: FileText, designs: Network, tests: FlaskConical }
const ROW_ICONS: Record<ProjectStageRow['kind'] | 'criterion', LucideIcon> = { requirements: FileText, bugfix: Bug, feature: Layers3, design: Palette, system_design: Network, criterion: ListChecks }
const TABS: Record<ProjectStageList, ProjectTab> = { requirements: 'specs', designs: 'design', tests: 'tests' }
const OWN_PAGES: Record<ProjectStageList, { page: SpecsRoute['page']; path(orgSlug: string, key: string): string; key: string } | null> = {
  requirements: null,
  designs: { page: 'design', path: designPath, key: 'specs.project.stages.designs.open' },
  tests: { page: 'tests', path: (orgSlug, key) => testsPath(orgSlug, key), key: 'specs.project.stages.tests.open' },
}
const INTRO: Record<ProjectStageList, string> = {
  requirements: 'specs.project.stages.requirements.intro',
  designs: 'specs.project.stages.designs.intro',
  tests: 'specs.project.stages.tests.intro',
}
/** What a line says beside its state when something waits. A criterion without a test says that already. */
const WAITING: Partial<Record<ProjectStageList, string>> = { requirements: 'specs.project.stages.list.flag', designs: 'specs.project.stages.list.noMatch' }

const TONES = { good: 'bg-success-tint text-success', neutral: 'bg-foreground/[0.06] text-secondary', wait: 'bg-info-tint text-info' } as const
const Chip = ({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) => (
  <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-caption whitespace-nowrap ${TONES[tone]}`} data-stage-chip={tone}>{children}</span>
)

export interface StageListProps {
  stage: ProjectStageList
  show: ProjectStageShow
  place: HomePlace
  snapshot: PagedListSnapshot<ProjectStageRow>
  counts: ProjectStageRows['counts'] | null
  onMore(): void
  onRetry(): void
}

export function StageList({ stage, show, place, snapshot, counts, onMore, onRetry }: StageListProps) {
  const { t } = useTranslation()
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const { orgSlug, projectKey } = place
  const rowOf = useCallback(
    (row: ProjectStageRow): RowWords => {
      const words = stageRowWords(row, { orgSlug, projectKey })
      const Icon = ROW_ICONS[row.criterion ? 'criterion' : row.kind]
      const waits = row.waiting ? WAITING[stage] : row.decided && 'specs.project.stages.list.decided'
      const state = <Chip key="state" tone={row.done ? 'good' : 'neutral'}>{t(stateOf(stage, row))}</Chip>
      return {
        id: words.id,
        href: words.href,
        name: words.name,
        symbol: <Icon aria-hidden="true" className="size-4" />,
        second: 'key' in words.second ? t(words.second.key) : words.second.text,
        chips: waits ? [state, <Chip key="waits" tone="wait">{t(waits)}</Chip>] : [state],
      }
    },
    [orgSlug, projectKey, stage, t],
  )
  return (
    <>
      <nav aria-label={t('specs.project.stages.list.choose')}>
        <ul data-specs-segments="filter" className="flex w-fit max-w-full min-w-0 flex-wrap gap-1 border border-border bg-sunken">
          {STAGE_FILTERS[stage].map((f) => (
            <li key={f.show}>
              <ShellLink
                href={stageListPath(orgSlug, projectKey, stage, f.show)}
                aria-current={f.show === show ? 'page' : undefined}
                className={`inline-flex min-h-9 items-center gap-1.5 px-3 text-label-sm font-medium no-underline ${f.show === show ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                data-stage-show={f.show}
              >
                {counts ? <span data-stage-count={counts[f.show]}>{t('specs.openPoints.filter.count', { state: t(f.key), n: formatNumber(counts[f.show]) })}</span> : t(f.key)}
              </ShellLink>
            </li>
          ))}
        </ul>
      </nav>
      {snapshot.status === 'loading' && <SkeletonRows rows={5} label={t('specs.project.stages.list.loading')} />}
      {snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && (
        <ProjectEmpty icon={ICONS[stage]} data-stage-empty="">
          <p className="text-label-sm text-muted-foreground">{t(counts?.all === 0 ? 'specs.project.stages.unused' : 'specs.project.stages.list.none')}</p>
        </ProjectEmpty>
      )}
      {snapshot.status === 'ready' && snapshot.items.length > 0 && (
        <div data-stage-rows={snapshot.items.length} data-ready={snapshot.hasMore ? undefined : ''}>
          <RowList items={snapshot.items} rowOf={rowOf} label={t(STAGE_TITLES[stage])} />
        </div>
      )}
      {snapshot.status === 'ready' && problem && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.hasMore && (
        <SecondaryButton className="self-center" onClick={onMore} disabled={snapshot.loadingMore} aria-disabled={snapshot.loadingMore} data-stage-more="">
          {t(snapshot.loadingMore ? 'specs.project.stages.list.loading' : 'specs.project.stages.list.more')}
        </SecondaryButton>
      )}
    </>
  )
}

function Stage({ org, project, client, stage }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; stage: ProjectStageList }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const actions = useSearchAndAgent(org, project)
  const show = showOf(stage, useShellSearch())
  const place: HomePlace = { orgSlug: org.slug, projectKey: project.key }
  const [counts, setCounts] = useState<ProjectStageRows['counts'] | null>(null)
  const [snapshot, list] = usePagedList<ProjectStageRow>(`${org.orgId}:${project.id}:${stage}:${show}`, async (cursor) => {
    const page = await client.call('specs.projects.stage', { params: { orgId: org.orgId, projectId: project.id, stage }, query: { show, limit: PAGE, ...(cursor ? { cursor } : {}) } })
    setCounts(page.counts)
    return page
  })
  useProjectEvents(org.orgId, project.id, () => void list.refresh())
  // the page of the part itself, where something new is begun
  const pages = useContext(OpenPagesContext)
  const own = OWN_PAGES[stage]
  const mayOpen = own && (pages === null || pages.has(own.page))
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={TABS[stage]} title={t(STAGE_TITLES[stage])} bar={<PageBar title={t(STAGE_TITLES[stage])} headingRef={heading} actions={actions} />}>
      <section className="flex min-w-0 flex-col gap-4" aria-label={t(STAGE_TITLES[stage])} data-stage-page={stage}>
        <p className="max-w-3xl text-label-sm text-foreground/70">
          {t(INTRO[stage])}{' '}
          {mayOpen && <ShellLink href={own.path(org.slug, project.key)} className={SPECS_LINK}>{t(own.key)}</ShellLink>}
        </p>
        <StageList stage={stage} show={show} place={place} snapshot={snapshot} counts={counts} onMore={() => void list.loadMore()} onRetry={() => void (snapshot.status === 'error' ? list.load() : list.refresh())} />
      </section>
    </ProjectFrame>
  )
}

export default function StageListPage({ projectKey, stage, client = platform }: { projectKey: string; stage: ProjectStageList; client?: SpecsClient }) {
  // the numbers and their lists are part of the new screens
  if (!useNewScreens()) return <NotFoundPage />
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Stage key={`${org.orgId}:${project.id}:${stage}`} org={org} project={project} client={client} stage={stage} />} />
}
