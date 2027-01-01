/**
 * Everything that was done in a project, newest first and by day: who did what, when, and the place it is about (the page **What happened**).
 * The sentences are those of the project's recent activity (`components/ActivityList.tsx`). What a line is about is named from what the page read
 * and from the names that come with the entry; without a name the sentence stands alone. What was deleted has its name and no link.
 * What a program changed on work items without a press can be taken back from here in one step (`TakeBackWork.tsx`): one button for a piece of work.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProgramWork, SpecActivityEntry } from '@nexgile/platform-client'
import { CalendarDays, History } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import { activityRows, activityWords, type ActivityLookup } from '../components/ActivityList'
import { ActivityPlaceLine } from '../components/ActivityPlaceLine'
import { placeKey } from '../components/activity-place'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSettled } from '../components/kept-room'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { dayOf } from './history-model'
import { useVersionTimes } from './parts'
import { doneWords, piecesOf } from './program-work-model'
import type { VersionsClient } from './store'
import { TakeBackWork } from './TakeBackWork'
import { type ActivityFilters, activityQuery, placeOfEntry, searchOfActivity } from './timeline-model'

const PAGE = 50

/** The entries of each day, in their order. */
function byDay(entries: readonly SpecActivityEntry[]): Array<{ day: string; entries: SpecActivityEntry[] }> {
  const days: Array<{ day: string; entries: SpecActivityEntry[] }> = []
  for (const entry of entries) {
    const day = dayOf(entry.at)
    const last = days.at(-1)
    if (last?.day === day) last.entries.push(entry)
    else days.push({ day, entries: [entry] })
  }
  return days
}

interface EverythingDoneProps {
  client: VersionsClient
  orgId: string
  projectId: string
  filters: ActivityFilters
  lookup: ActivityLookup
  at: Parameters<typeof placeOfEntry>[1]
  /** Whether the names and the addresses of what the entries are about are read: a line that gets its link later pushes the others down. */
  isNamed: boolean
  /** The person may change the project's work items. */
  mayTakeBack: boolean
}

export function EverythingDone({ client, orgId, projectId, filters, lookup, at, isNamed, mayTakeBack }: EverythingDoneProps) {
  const { t } = useTranslation()
  const id = useId()
  const { time, day } = useVersionTimes()
  const search = searchOfActivity(filters)
  const [list, pages] = usePagedList<SpecActivityEntry>(`done:${orgId}:${projectId}:${search}`, (cursor) =>
    client.call('specs.activity.list', { params: { orgId, projectId }, query: activityQuery(filters, PAGE, cursor) }))
  useProjectEvents(orgId, projectId, () => void pages.refresh())
  const words = (key: string, values?: Record<string, string>) => t(key, values)
  const problem = list.error ? specsProblem(list.error) : null

  const [taking, setTaking] = useState<string | null>(null)
  const [taken, setTaken] = useState<ProgramWork | null>(null)
  const pieces = useMemo(() => piecesOf(mayTakeBack ? list.items : [], serverNow()), [list.items, mayTakeBack])

  const isSettled = useSettled(isNamed, list.status !== 'loading')

  if (!isSettled) return <SkeletonRows rows={6} label={t('specs.project.activity.loading')} />
  return (
    <>
      {problem && !problem.silent && <SpecsProblemNotice problem={problem} onRetry={() => void (list.status === 'error' ? pages.load() : pages.loadMore())} />}
      {/* always there, so that a screen reader hears what is said in it */}
      <p role="status" className={taken ? 'rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm' : 'sr-only'} data-program-work-done="">
        {taken && doneWords(taken, (key, values) => t(key, values))}
      </p>
      {list.status === 'ready' && list.items.length === 0 && (
        <ProjectEmpty icon={History} data-history-empty="">
          <p className="text-label-sm text-muted-foreground">{t(search ? 'specs.versions.done.none' : 'specs.project.activity.empty')}</p>
        </ProjectEmpty>
      )}
      {byDay(list.items).map((group) => (
        <section key={group.day} className={SPECS_PANEL} aria-labelledby={`${id}-${group.day}`} data-history-day={group.day}>
          <h3 id={`${id}-${group.day}`} className="flex items-center gap-2 rounded-t-xl border-b border-border bg-sunken px-4 py-2.5 text-label-sm font-semibold sm:px-5">
            <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-accent" />
            <time dateTime={group.day}>{day(group.day)}</time>
          </h3>
          <ul role="list" className="divide-y divide-border">
            {activityRows(group.entries, lookup, words, (entry) => placeKey(placeOfEntry(entry, at))).map(({ entry, words: said, changes, count }) => {
              const sentence = t(said.key, said.values)
              const whole = activityWords(entry, lookup, words, (name) => name)
              const wholeSentence = t(whole.key, whole.values)
              const place = placeOfEntry(entry, at)
              return (
                <li key={entry.id} className="flex min-w-0 items-baseline justify-between gap-4 px-4 py-2.5 text-label-sm sm:px-5" data-history-entry={entry.id} data-activity-verb={entry.verb}>
                  <div className="flex min-w-0 flex-col items-start gap-0.5">
                    <span className="min-w-0 wrap-anywhere" title={wholeSentence === sentence ? undefined : wholeSentence}>
                      {sentence}
                      {count > 1 && <span className="text-muted-foreground tabular-nums">{' · '}{t('specs.project.activity.times', { count })}</span>}
                    </span>
                    {changes && <span className="min-w-0 text-muted-foreground wrap-anywhere" data-activity-changes="">{changes}</span>}
                    <ActivityPlaceLine place={place} />
                  </div>
                  <span className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-3 gap-y-1">
                    {pieces.get(entry.id) === 'offered' && (
                      <SecondaryButton
                        className="h-7 px-2 text-label-sm pointer-coarse:min-h-11"
                        aria-label={t('specs.workItems.programWork.takeOf', { program: whole.values.actor ?? '' })}
                        onClick={() => {
                          // the same sentence twice is read out only when it was gone between
                          setTaken(null)
                          setTaking(entry.id)
                        }}
                        data-program-work-take=""
                      >
                        {t('specs.workItems.programWork.take')}
                      </SecondaryButton>
                    )}
                    {pieces.get(entry.id) === 'taken' && <span className="text-muted-foreground" data-program-work-taken="">{t('specs.workItems.programWork.taken')}</span>}
                    <time dateTime={entry.at} className="text-muted-foreground tabular-nums">{time(entry.at)}</time>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {list.status === 'ready' && list.hasMore && (
        <SecondaryButton className="self-center" onClick={() => void pages.loadMore()} disabled={list.loadingMore} data-history-more="">
          {t(list.loadingMore ? 'specs.project.loading' : 'specs.project.activity.loadMore')}
        </SecondaryButton>
      )}
      {taking && (
        <TakeBackWork
          client={client}
          orgId={orgId}
          projectId={projectId}
          entryId={taking}
          nameOf={lookup.person}
          onClose={() => setTaking(null)}
          onTaken={(work) => {
            setTaking(null)
            setTaken(work)
            void pages.refresh()
          }}
          onGone={() => {
            setTaking(null)
            void pages.refresh()
          }}
        />
      )}
    </>
  )
}
