/**
 * The goals of workstreams that a number of the company map measures, on the page of that number (USE-6, docs/cloud/workstream-goals.md): how each one stands, and in whose name it is asked. Only of
 * workspaces in which this person may be. A goal is set, changed and ended on its own page, in its workspace.
 */
import { useId } from 'react'
import type { NumberGoal } from '@nexgile/platform-client'
import { WholeAmounts } from '@nexgile/ui/whole-amounts'
import { NotRead } from '../../cloud/data/parts'
import { LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { formatDateTime } from '../../format'
import { Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../studio/layout'
import { useMapText } from '../../studio/ontology/map-text'
import { QUIET_MS } from './WatchCard'
import type { WatchPlace } from './WatchRow'
import { daysWords, goalWords, overDays } from './words'

export function GoalCards({ place: { orgId, slug, client }, id, title, revision }: { place: WatchPlace; id: string; title: string; revision: number }) {
  const t = useMapText()
  const headId = useId()
  const { value, error, reading, again } = useAnswer(`${orgId} ${id} ${revision}`, async (signal) => (await client.call('companyMapWatched.goals', { params: { orgId, numberId: id } }, { signal })).goals)
  usePeriodicRefresh(() => { if (!reading) again() }, QUIET_MS)
  if (value) return <>{value.map((goal) => <GoalCard key={goal.id} goal={goal} title={title} slug={slug} />)}</>
  if (error === null) return <div data-answer-waits="" />
  return <section aria-labelledby={headId} className={CARD} data-goal-card="failed"><h2 id={headId} className={SECTION_TITLE}>{t('companyMap.watched.goal.all')}</h2><NotRead error={error} reading={reading} onRetry={again} /></section>
}

export function GoalCard({ goal, title, slug }: { goal: NumberGoal; title: string; slug: string }) {
  const t = useMapText()
  const headId = useId()
  const { value, target, began, share, isReached } = goalWords(t, goal)
  const over = overDays(t, goal)
  return (
    <section aria-labelledby={headId} className={CARD} data-goal-card={goal.id}>
      <h2 id={headId} className={`${SECTION_TITLE} wrap-anywhere`}>{t('companyMap.watched.goal.title', { name: goal.workstream })}</h2>
      <p className="text-label wrap-anywhere">{t('companyMap.watched.goal.by', { number: title, days: daysWords(t, goal.days, false) })}</p>
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span dir="auto" className={value === null ? 'text-label text-secondary' : 'text-title font-semibold tabular-nums'} data-goal-value=""><WholeAmounts>{value ?? t('companyMap.watched.goal.noValue')}</WholeAmounts></span>
          <span className="text-label-sm text-secondary wrap-anywhere" data-goal-target=""><WholeAmounts>{target}</WholeAmounts></span>
        </p>
        {share !== null && <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-fill-hover" data-goal-share={Math.round(share * 100)}><div className={`h-full rounded-full ${isReached ? 'bg-success' : 'bg-info'}`} style={{ inlineSize: `${share * 100}%` }} /></div>}
        {began !== null && goal.measuredAt !== null && <p className="text-label-sm text-secondary wrap-anywhere"><WholeAmounts>{t(over === null ? 'companyMap.watched.goal.measured' : 'companyMap.watched.goal.measuredOver', { began, time: formatDateTime(goal.measuredAt), over: over ?? '' })}</WholeAmounts></p>}
      </div>
      {goal.isOther && <Notice><p className="wrap-anywhere" data-goal-other="">{t('companyMap.watched.goal.other')}</p></Notice>}
      {goal.message !== null && <p className="text-label-sm wrap-anywhere" data-goal-message="">{t('companyMap.watched.goal.message', { message: goal.message })}</p>}
      {goal.isPaused && <p className="text-label-sm text-secondary" data-goal-paused="">{t('companyMap.watched.goal.paused')}</p>}
      <p className="text-label-sm text-secondary wrap-anywhere" data-goal-rights="">{goal.person === null ? t('companyMap.watched.goal.nobody') : t('companyMap.watched.goal.rights', { name: goal.person })}</p>
      <p><ShellLink href={`/o/${encodeURIComponent(slug)}${goal.path}`} className={`${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} data-goal-open="">{t('companyMap.watched.goal.open')}</ShellLink></p>
    </section>
  )
}
