/**
 * Everything that was done in a project, newest first and by day: who did what, when, and the place it is about (the page **What happened**).
 * The sentences are those of the project's recent activity (`components/ActivityList.tsx`). What a line is about is named from what the page read
 * and from the names that come with the entry; without a name the sentence stands alone. What was deleted has its name and no link.
 * What a program changed on work items without a press can be taken back from here in one step (`TakeBackWork.tsx`): one button for a piece of work.
 *
 * What happens while somebody reads does not push their lines down: the first day says how many lines are new, and they come with a press.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProgramWork, SpecActivityEntry } from '@nexgile/platform-client'
import { ArrowUp, CalendarDays, History } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import type { PageAnswer } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'
import { activityRows, activityWords, type ActivityLookup } from '../components/ActivityList'
import { ActivityPlaceLine } from '../components/ActivityPlaceLine'
import { placeKey } from '../components/activity-place'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSettled } from '../components/kept-room'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useAnswerOrder } from '../hooks/answer-order'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { dayOf } from './history-model'
import { useVersionTimes } from './parts'
import { doneWords, piecesOf } from './program-work-model'
import type { VersionsClient } from './store'
import { TakeBackWork } from './TakeBackWork'
import { type ActivityFilters, activityQuery, newerThan, placeOfEntry, searchOfActivity } from './timeline-model'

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
  const read = (cursor?: string) => client.call('specs.activity.list', { params: { orgId, projectId }, query: activityQuery(filters, PAGE, cursor) })
  const [list, pages] = usePagedList<SpecActivityEntry>(`done:${orgId}:${projectId}:${search}`, read)
  const words = (key: string, values?: Record<string, string>) => t(key, values)
  const keyOf = (entry: SpecActivityEntry) => placeKey(placeOfEntry(entry, at))

  /** The newest page of this search, read after the lines that are shown. */
  const [newest, setNewest] = useState<{ of: string; page: PageAnswer<SpecActivityEntry> } | null>(null)
  const fresh = newest?.of === search && list.status === 'ready' ? newerThan(newest.page, list.items) : null
  const freshLines = fresh ? activityRows(fresh.entries, lookup, words, keyOf).length : 0
  const freshCount = `${formatNumber(freshLines)}${fresh?.isAll ? '' : '+'}`
  const order = useAnswerOrder()
  const top = useRef<HTMLHeadingElement>(null)
  useProjectEvents(orgId, projectId, () => {
    // nothing stands there that somebody could be reading
    if (list.status !== 'ready' || list.items.length === 0) return void pages.refresh()
    const counts = order.ask()
    // without an answer the lines stay as they are, and the next thing that happens asks again
    read().then((page) => counts() && setNewest({ of: search, page }), () => undefined)
  })
  const problem = list.error ? specsProblem(list.error) : null

  const [taking, setTaking] = useState<string | null>(null)
  const [taken, setTaken] = useState<ProgramWork | null>(null)
  const pieces = useMemo(() => piecesOf(mayTakeBack ? list.items : [], serverNow()), [list.items, mayTakeBack])

  const isSettled = useSettled(isNamed, list.status !== 'loading')

  if (!isSettled) return <SkeletonRows rows={6} label={t('specs.project.activity.loading')} />
  return (
    <>
      {problem && !problem.silent && <SpecsProblemNotice problem={problem} onRetry={() => void (list.status === 'error' ? pages.load() : freshLines > 0 ? pages.refresh() : pages.loadMore())} />}
      {/* always there, so that a screen reader hears what is said in it */}
      <p role="status" className={taken ? 'rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm' : 'sr-only'} data-program-work-done="">
        {taken && doneWords(taken, (key, values) => t(key, values))}
      </p>
      {list.status === 'ready' && list.items.length === 0 && (
        <ProjectEmpty icon={History} data-history-empty="">
          <p className="text-label-sm text-muted-foreground">{t(search ? 'specs.versions.done.none' : 'specs.project.activity.empty')}</p>
        </ProjectEmpty>
      )}
      <p role="status" className="sr-only">{freshLines > 0 && t('specs.versions.done.hasNew')}</p>
      {byDay(list.items).map((group, nth) => (
        <section key={group.day} className={SPECS_PANEL} aria-labelledby={`${id}-${group.day}`} data-history-day={group.day}>
          <div className="flex items-center justify-between gap-2 rounded-t-xl border-b border-border bg-sunken px-4 py-2.5 text-label-sm sm:px-5">
            <h3 id={`${id}-${group.day}`} ref={nth === 0 ? top : undefined} tabIndex={nth === 0 ? -1 : undefined} className="flex min-w-0 items-center gap-2 rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <time dateTime={group.day}>{day(group.day)}</time>
            </h3>
            {/* taller than the line, and takes no more room than it: nothing below moves when it comes. For a finger it fills the head, so without an edge */}
            {nth === 0 && freshLines > 0 && (
              <SecondaryButton
                className="-my-2 h-7 shrink-0 gap-1 px-2 text-label-sm pointer-coarse:-my-3.5 pointer-coarse:min-h-11 pointer-coarse:border-transparent pointer-coarse:bg-transparent pointer-coarse:text-accent"
                aria-label={t('specs.versions.done.showNew', { count: freshLines, number: freshCount })}
                // the button goes with them: the keyboard then stands above the first one
                onClick={() => void pages.refresh().then(() => pages.getSnapshot().error === null && top.current?.focus())}
                data-history-new={freshLines}
              >
                <ArrowUp aria-hidden="true" className="size-3.5 shrink-0" />
                {t('specs.versions.done.new', { count: freshLines, number: freshCount })}
              </SecondaryButton>
            )}
          </div>
          <ul role="list" className="divide-y divide-border">
            {activityRows(group.entries, lookup, words, keyOf).map(({ entry, words: said, changes, count }) => {
              const sentence = t(said.key, said.values)
              const whole = activityWords(entry, lookup, words, (name) => name)
              const wholeSentence = t(whole.key, whole.values)
              const place = placeOfEntry(entry, at)
              return (
                <li key={entry.id} className="flex min-w-0 items-baseline justify-between gap-4 px-4 py-2.5 text-label-sm sm:px-5" data-history-entry={entry.id} data-activity-verb={entry.verb}>
                  <div className="flex min-w-0 flex-col items-start gap-0.5">
                    <span id={`said-${entry.id}`} className="min-w-0 wrap-anywhere" title={wholeSentence === sentence ? undefined : wholeSentence}>
                      {sentence}
                      {count > 1 && <span className="text-muted-foreground tabular-nums">{' · '}{t('specs.project.activity.times', { count })}</span>}
                    </span>
                    {changes && <span className="min-w-0 text-muted-foreground wrap-anywhere" data-activity-changes="">{changes}</span>}
                    <ActivityPlaceLine place={place} saidBy={`said-${entry.id}`} />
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
