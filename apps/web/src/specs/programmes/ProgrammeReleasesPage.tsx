/**
 * The releases of a programme, `/o/:orgSlug/specs/:programmeKey/programme/releases` (SGN-4.2): the planned ones by their
 * day, then the frozen ones, the newest first, each with how many of its projects are ready. The programme's Owners and
 * Admins plan a new one.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, Lock, Package, Plus } from 'lucide-react'
import type { ProgrammeRelease, ProgrammeReleases } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { programmeReleasesPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { programmeProblem } from './model'
import { ProgrammeFrame, type ProgrammePlace } from './ProgrammeFrame'
import { ProgrammeReleaseForm } from './ReleaseDialogs'

/** When it is planned for, or when and by whom it was frozen. */
export function ReleaseDay({ release: r }: { release: ProgrammeRelease }) {
  const { t } = useTranslation()
  const { dateTime, day } = useVersionTimes()
  const Icon = r.frozenAt ? Lock : CalendarDays
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-label-sm text-foreground/70" data-programme-release-state={r.state}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {r.frozenAt
          ? r.frozenByName
            ? t('specs.releases.list.frozenBy', { time: dateTime(r.frozenAt), name: r.frozenByName })
            : t('specs.releases.list.frozenAt', { time: dateTime(r.frozenAt) })
          : r.date
            ? t('specs.programmes.releases.plannedFor', { date: day(r.date) })
            : t('specs.programmes.releases.plannedNoDay')}
      </span>
    </p>
  )
}

export function ProgrammeReleaseList({ list, orgSlug, projectKey, onNew }: { list: ProgrammeReleases; orgSlug: string; projectKey: string; onNew(): void }) {
  const { t } = useTranslation()
  const newButton = list.mayManage && (
    <PrimaryButton className="min-h-10 gap-2" onClick={onNew} data-programme-release-new="">
      <Plus aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.programmes.releases.new')}
    </PrimaryButton>
  )
  if (list.items.length === 0) {
    return (
      <ProjectEmpty icon={Package} data-programme-releases-empty="">
        <div className="flex flex-col items-center gap-4">
          <p>{t(list.mayManage ? 'specs.programmes.releases.emptyManage' : 'specs.programmes.releases.empty')}</p>
          {newButton}
        </div>
      </ProjectEmpty>
    )
  }
  return (
    <section aria-labelledby="programme-releases-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="programme-releases-heading" className="text-label-lg font-semibold">{t('specs.programmes.releases.title')}</h2>
          <p className="max-w-2xl text-label-sm text-muted-foreground">{t('specs.programmes.releases.intro')}</p>
        </div>
        {newButton}
      </div>
      <ul className={`${SPECS_PANEL} divide-y divide-border`} data-programme-releases={list.items.length}>
        {list.items.map(r => (
          <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 md:px-5" data-programme-release={r.id}>
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <ShellLink href={programmeReleasesPath(orgSlug, projectKey, r.id)} className="w-fit max-w-full text-label font-semibold underline-offset-4 wrap-anywhere hover:text-accent hover:underline" data-programme-release-link="">
                <span {...nameProps(r.name, 100)} />
              </ShellLink>
              <ReleaseDay release={r} />
            </div>
            <p className="text-label-sm">{r.state === 'frozen' ? t('specs.programmes.projectsCount', { count: r.projects }) : t('specs.programmes.releases.ready', { ready: r.ready, count: r.projects })}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Releases({ org, project, client }: ProgrammePlace & { client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.programmeReleases.list', { params: { orgId: org.orgId, programmeId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<ProgrammeReleases>(read, org.orgId, project.id)
  const [planning, setPlanning] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-programme-releases-page={project.key}>
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.releases.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={programmeProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && <ProgrammeReleaseList list={state.value} orgSlug={org.slug} projectKey={project.key} onNew={() => setPlanning(true)} />}
      {planning && (
        <ProgrammeReleaseForm
          orgId={org.orgId}
          programmeId={project.id}
          client={client}
          onClose={() => {
            setPlanning(false)
            void reload(true)
          }}
          onSaved={release => leadOn(programmeReleasesPath(org.slug, project.key, release.id))}
        />
      )}
    </div>
  )
}

export default function ProgrammeReleasesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <ProgrammeFrame projectKey={projectKey} client={client} current="releases" render={place => <Releases {...place} client={client} />} />
}
