/**
 * All that waits for the person in a project (SHL-3), `/o/:orgSlug/specs/:projectKey/waits`: the list of the home without its end,
 * all kinds or one of them (`?kind=…`), and what the person put off until their next day (`?show=put_off`), with the way to bring it back.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck } from 'lucide-react'
import { PROJECT_WAIT_KINDS, type ProjectWait, type ProjectWaitKind, type ProjectWaitList, type SpecProjectDetail } from '@nexgile/platform-client'
import { browserTimeZone, formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { PageBar } from '../components/PageBar'
import { useOnlyReadWords } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_LINK_ACTION, SPECS_PANEL } from '../components/specs-styles'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { PROJECT_REFRESH_MS, WithProject } from '../pages/ProjectHomePage'
import { waitsPath } from '../paths'
import { specsProblem } from '../specs-errors'
import type { HomePlace } from './home-model'
import { sayWhoWasFaster, useFocusAfterRow, usePutOffs, type PutOffs } from './use-waits'
import { WaitRows } from './WaitRows'
import { KIND_KEYS } from './waits'

const PAGE = 50

export type WaitsShown = ProjectWaitKind | 'put_off' | null

/** What the address asks for; all of it for a kind that is none. */
export function waitsShownOf(search: string): WaitsShown {
  const query = new URLSearchParams(search)
  if (query.get('show') === 'put_off') return 'put_off'
  return PROJECT_WAIT_KINDS.find((kind) => kind === query.get('kind')) ?? null
}

export interface WaitsListProps {
  shown: WaitsShown
  place: HomePlace
  snapshot: PagedListSnapshot<ProjectWait>
  about: Pick<ProjectWaitList, 'total' | 'putOff' | 'counts' | 'missing'> | null
  puts: PutOffs
  now: number
  locale: string
  onOpen(wait: ProjectWait): void
  onMore(): void
  onRetry(): void
}

export function WaitsList({ shown, place, snapshot, about, puts, now, locale, onOpen, onMore, onRetry }: WaitsListProps) {
  const { t } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const { orgSlug, projectKey } = place
  const box = useRef<HTMLDivElement>(null)
  const waits = snapshot.items.filter((wait) => !puts.gone.has(wait.id))
  const leave = useFocusAfterRow(waits.map((wait) => wait.id), box, '[aria-current="page"]')
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const isOff = shown === 'put_off'
  const all = about?.counts.reduce((sum, kind) => sum + kind.count, 0) ?? 0
  // the kind that is open stays there when its last line is done
  const kinds = PROJECT_WAIT_KINDS.flatMap((kind) => {
    const count = about?.counts.find((c) => c.kind === kind)?.count ?? 0
    return count > 0 || kind === shown ? [{ only: kind as WaitsShown, label: t(KIND_KEYS[kind]), count }] : []
  })
  const choices = [{ only: null as WaitsShown, label: t('specs.project.waits.all'), count: all }, ...kinds, ...((about?.putOff ?? 0) > 0 || isOff ? [{ only: 'put_off' as WaitsShown, label: t('specs.project.waits.putOffTitle'), count: about?.putOff ?? 0 }] : [])]
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4">
      <nav aria-label={t('specs.project.waits.choose')}>
        <ul data-specs-segments="filter" className="flex w-fit max-w-full min-w-0 flex-wrap gap-1 border border-border bg-sunken">
          {choices.map(({ only, label, count }) => (
            <li key={only ?? 'all'}>
              <ShellLink
                href={waitsPath(orgSlug, projectKey, only)}
                aria-current={only === shown ? 'page' : undefined}
                className={`inline-flex min-h-9 items-center gap-1.5 px-3 text-label-sm font-medium no-underline pointer-coarse:min-h-11 ${only === shown ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                data-waits-only={only ?? 'all'}
              >
                {about ? <span data-waits-count={count}>{t('specs.openPoints.filter.count', { state: label, n: formatNumber(count, { locale }) })}</span> : label}
              </ShellLink>
            </li>
          ))}
        </ul>
      </nav>
      {snapshot.status === 'loading' && <SkeletonRows rows={5} label={t('specs.project.waits.loading')} />}
      {snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.status === 'ready' && about && about.missing.length > 0 && (
        <p role="status" className="min-w-0 text-label-sm wrap-anywhere" data-waits-missing={about.missing.join(' ')}>
          {t('specs.project.waits.missing', { kinds: formatList(about.missing.map((kind) => t(KIND_KEYS[kind])), { locale }) })}{' '}
          <button type="button" onClick={onRetry} className={`${SPECS_LINK_ACTION} text-accent`}>{t('specs.project.waits.tryAgain')}</button>
        </p>
      )}
      {snapshot.status === 'ready' && waits.length === 0 && about?.missing.length === 0 && (
        <ProjectEmpty icon={CircleCheck} data-waits-none="">
          <p className="text-label-sm text-muted-foreground">{onlyRead ?? t(isOff ? 'specs.project.waits.nonePutOff' : shown ? 'specs.project.waits.noneOfKind' : about.putOff > 0 ? 'specs.project.waits.noneToday' : 'specs.project.waits.none')}</p>
        </ProjectEmpty>
      )}
      {waits.length > 0 && (
        <div className={`${SPECS_PANEL} @container min-w-0 px-4 sm:px-5`} data-waits={waits.length} data-ready={snapshot.hasMore ? undefined : ''}>
          <WaitRows
            waits={waits}
            place={place}
            label={t(isOff ? 'specs.project.waits.putOffTitle' : 'specs.project.waits.heading')}
            now={now}
            locale={locale}
            busy={puts.busy}
            put={isOff ? 'back' : 'off'}
            onPut={(wait) => {
              leave(wait.id)
              if (isOff) puts.takeBack(wait)
              else puts.putOff(wait)
            }}
            onOpen={onOpen}
          />
        </div>
      )}
      {puts.problem && <SpecsProblemNotice problem={puts.problem} />}
      {snapshot.status === 'ready' && problem && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.hasMore && (
        <SecondaryButton className="self-center" onClick={onMore} disabled={snapshot.loadingMore} aria-disabled={snapshot.loadingMore} data-waits-more="">
          {t(snapshot.loadingMore ? 'specs.project.waits.loading' : 'specs.project.stages.list.more')}
        </SecondaryButton>
      )}
    </div>
  )
}

function Waits({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const heading = usePageHeadingFocus()
  const actions = useSearchAndAgent(org, project)
  const shown = waitsShownOf(useShellSearch())
  const [about, setAbout] = useState<WaitsListProps['about']>(null)
  const [snapshot, list] = usePagedList<ProjectWait>(`${org.orgId}:${project.id}:${shown}`, async (cursor) => {
    const query = { limit: PAGE, tz: browserTimeZone() ?? 'UTC', ...(cursor ? { cursor } : {}), ...(shown === 'put_off' ? { show: shown } : shown ? { kind: shown } : {}) }
    const page = await client.call('specs.projects.waits', { params: { orgId: org.orgId, projectId: project.id }, query })
    setAbout(page)
    return page
  })
  const refresh = () => list.refresh()
  useProjectEvents(org.orgId, project.id, () => void refresh())
  usePeriodicRefresh(() => void refresh(), PROJECT_REFRESH_MS)
  const at = { client, orgId: org.orgId, projectId: project.id }
  const puts = usePutOffs(at, shown === 'put_off' ? 'put_off' : 'waiting', snapshot.status === 'ready' ? snapshot.items : null, refresh)
  const title = t('specs.project.waits.heading')
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="home" title={title} bar={<PageBar title={title} headingRef={heading} actions={actions} />}>
      <section className="flex min-w-0 flex-col gap-4" aria-label={title} data-waits-page="">
        <p className="max-w-3xl text-label-sm text-foreground/70">{t(shown === 'put_off' ? 'specs.project.waits.putOffIntro' : 'specs.project.waits.intro')}</p>
        <WaitsList
          shown={shown}
          place={{ orgSlug: org.slug, projectKey: project.key }}
          snapshot={snapshot}
          about={about}
          puts={puts}
          now={serverNow()}
          locale={locale}
          onOpen={(wait) => void sayWhoWasFaster(at, wait, t, locale)}
          onMore={() => void list.loadMore()}
          onRetry={() => void (snapshot.status === 'error' ? list.load() : list.refresh())}
        />
      </section>
    </ProjectFrame>
  )
}

export default function WaitsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  // the one list is part of the new screens
  if (!useNewScreens()) return <NotFoundPage />
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Waits key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
