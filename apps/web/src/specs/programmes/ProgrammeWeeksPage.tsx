/**
 * The weekly states of a programme, `/o/:orgSlug/specs/:programmeKey/programme/weeks` (SGN-4.2): the page that waits for
 * a person first, then those that were sent, the newest first. The programme's Owners and Admins write one from the
 * numbers of today; the agent writes them too, where an automation asks it to.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, Clock, PenLine, Send } from 'lucide-react'
import type { ProgrammeWeeks, ProgrammeWeekSummary } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useMoreAgain } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { programmeWeeksPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { programmeProblem } from './model'
import { ProgrammeFrame, type ProgrammePlace } from './ProgrammeFrame'
import { WriteAgainDialog } from './WeekDialogs'

/** Weeks of one answer; older ones come with **Show more**. */
export const WEEKS_PAGE = 26

export const WRITER_KEYS = {
  numbers: 'specs.programmes.weeks.writtenBy.numbers',
  agent: 'specs.programmes.weeks.writtenBy.agent',
  person: 'specs.programmes.weeks.writtenBy.person',
} as const

/** Whether it was sent, when and by whom, in words. */
export function WeekState({ week: w }: { week: ProgrammeWeekSummary }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const Icon = w.sentAt ? Send : Clock
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-label-sm text-foreground/70" data-programme-week-state={w.sentAt ? 'sent' : 'waiting'}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {w.sentAt ? (w.sentByName ? t('specs.programmes.weeks.sentBy', { time: dateTime(w.sentAt), name: w.sentByName }) : t('specs.programmes.weeks.sentAt', { time: dateTime(w.sentAt) })) : t('specs.programmes.weeks.waiting')}
      </span>
    </p>
  )
}

export function WeekList({ weeks, mayManage, orgSlug, projectKey, busy, onWrite }: { weeks: readonly ProgrammeWeekSummary[]; mayManage: boolean; orgSlug: string; projectKey: string; busy: boolean; onWrite(): void }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const writeButton = mayManage && (
    <PrimaryButton className="min-h-10 gap-2" disabled={busy} aria-disabled={busy} onClick={onWrite} data-programme-week-write="">
      <PenLine aria-hidden="true" className="size-4 shrink-0" />
      {busy ? t('specs.programmes.weeks.writing') : t('specs.programmes.weeks.write')}
    </PrimaryButton>
  )
  if (weeks.length === 0) {
    return (
      <ProjectEmpty icon={CalendarDays} data-programme-weeks-empty="">
        <div className="flex flex-col items-center gap-4">
          <p className="max-w-xl">{t(mayManage ? 'specs.programmes.weeks.emptyManage' : 'specs.programmes.weeks.empty')}</p>
          {writeButton}
        </div>
      </ProjectEmpty>
    )
  }
  return (
    <section aria-labelledby="programme-weeks-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="programme-weeks-heading" className="text-label-lg font-semibold">{t('specs.programmes.weeks.title')}</h2>
          <p className="max-w-2xl text-label-sm text-muted-foreground">{t('specs.programmes.weeks.intro')}</p>
        </div>
        {writeButton}
      </div>
      <ul className={`${SPECS_PANEL} divide-y divide-border`} data-programme-weeks={weeks.length}>
        {weeks.map(w => (
          <li key={w.id} className="flex min-w-0 flex-col gap-1 px-4 py-3 md:px-5" data-programme-week={w.id}>
            <ShellLink href={programmeWeeksPath(orgSlug, projectKey, w.id)} className="w-fit max-w-full text-label font-semibold underline-offset-4 hover:text-accent hover:underline" data-programme-week-link="">
              {t('specs.programmes.weeks.of', { date: day(w.day) })}
            </ShellLink>
            <WeekState week={w} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function Weeks({ org, project, client }: ProgrammePlace & { client: SpecsClient }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, programmeId: project.id }
  const read = useCallback(() => client.call('specs.programmeWeeks.list', { params: { orgId: org.orgId, programmeId: project.id }, query: { limit: WEEKS_PAGE } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<ProgrammeWeeks>(read, org.orgId, project.id)
  /** What came after the first page; read again from its end when the first page changes. */
  const [older, setOlder] = useState<{ after: string; items: ProgrammeWeekSummary[]; nextCursor: string | null } | null>(null)
  const [asking, setAsking] = useState(false)
  const writing = useOneAction(programmeProblem)
  const more = useOneAction(programmeProblem)
  const first = state.status === 'ready' ? state.value : null
  const shown = first && older && older.after === first.nextCursor ? older : null
  const cursor = (shown ?? first)?.nextCursor
  const readMore = () =>
    void more.run(async () => {
      if (!first?.nextCursor || !cursor) return
      const page = await client.call('specs.programmeWeeks.list', { params, query: { limit: WEEKS_PAGE, cursor } })
      setOlder({ after: first.nextCursor, items: [...(shown?.items ?? []), ...page.items], nextCursor: page.nextCursor })
    })
  useMoreAgain('programme-weeks', first && first.items.length + (shown?.items.length ?? 0), cursor && !more.busy && !more.problem ? readMore : null)
  if (state.status === 'error') return <SpecsProblemNotice problem={programmeProblem(state.error)} onRetry={() => void reload(false)} />
  if (!first) return <SkeletonRows rows={3} label={t('specs.programmes.weeks.loading')} />
  const write = async () => {
    const leadOn = wayFromHere()
    const week = await client.call('specs.programmeWeeks.write', { params })
    leadOn(programmeWeeksPath(org.slug, project.key, week.id))
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-programme-weeks-page={project.key}>
      <WeekList
        weeks={[...first.items, ...(shown?.items ?? [])]}
        mayManage={first.mayManage}
        orgSlug={org.slug}
        projectKey={project.key}
        busy={writing.busy}
        // a page that waits is written anew: asked first, for a person may have changed it
        onWrite={() => (first.items.some(w => !w.sentAt) ? setAsking(true) : void writing.run(write))}
      />
      <SpecsProblemNotice problem={writing.problem ?? more.problem} />
      {cursor && (
        <SecondaryButton
          className="self-center"
          disabled={more.busy}
          onClick={readMore}
          data-programme-weeks-more=""
        >
          {more.busy ? t('specs.programmes.weeks.loading') : t('specs.programmes.weeks.more')}
        </SecondaryButton>
      )}
      {asking && <WriteAgainDialog onClose={() => setAsking(false)} onConfirm={write} />}
    </div>
  )
}

export default function ProgrammeWeeksPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <ProgrammeFrame projectKey={projectKey} client={client} current="weeks" render={place => <Weeks {...place} client={client} />} />
}
