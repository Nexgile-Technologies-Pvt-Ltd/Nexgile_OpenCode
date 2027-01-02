/** The hours in which a system is down as planned: what is planned for it, when it comes next, and the buttons to pause it now or to plan a pause. */
import { useId } from 'react'
import { serverNow } from '@nexgile/ui/server-clock'
import { StopButton } from '../../agents/pages/StopButton.tsx'
import { maySetStops, useStops } from '../../agents/pages/StopsThatHold.tsx'
import { coveredBy } from '../../agents/covered-by.ts'
import type { StopTarget } from '../../agents/words.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { at, type PlannedPause, timesOf } from '../words.ts'
import { PlanDialog } from './PlanDialog.tsx'

const EVERY_MS = 30_000
const SOON_MS = 3_000
/** Somebody reads the page while one begins or ends. */
const everyFor = (last: { plans: readonly PlannedPause[] } | undefined): number => {
  const now = serverNow()
  const isNear = (moment: string | null | undefined): boolean => typeof moment === 'string' && Math.abs(Date.parse(moment) - now) < EVERY_MS
  return last?.plans.some(({ next: [first], stopId, stopUntil, endedEarly }) => isNear(stopUntil) || (first !== undefined && (isNear(first.from) || (stopId === null && !endedEarly && Date.parse(first.from) <= now)))) ? SOON_MS : EVERY_MS
}

export interface PauseCardProps {
  area: { id: string; name: string; roles: readonly string[] }
  me: { id: string }
  /** What is planned here: one connection, by its name, or everything in the area. */
  target: StopTarget | { connection: string }
  /** It shows what is planned for other things of the area too. */
  isForAll?: boolean
}

export function PauseCard({ area, me, target: given, isForAll = false }: PauseCardProps) {
  const { t } = useTexts()
  const target: StopTarget = 'connection' in given ? { covers: 'connection', id: given.connection, name: t('agents.stop.covers.connection', { name: visible(given.connection) }), openRuns: null } : given
  const id = useId()
  const stops = useStops(area.id)
  const known = useAnswer('planned_pauses.list', { params: { area: area.id } }, { every: everyFor })
  const may = maySetStops(area.roles)
  const plans = known.data?.plans.filter((plan) => isForAll || plan.covers === 'area' || (plan.covers === target.covers && plan.id === target.id)) ?? []
  const refresh = (): void => {
    void stops.refresh()
    void known.refresh()
  }
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={id} className="text-title">
            {t('pauses.title')}
          </h2>
          <p className="text-label text-secondary">{t(target.covers === 'area' ? 'pauses.what.area' : 'pauses.what.connection')}</p>
        </div>
        {may && (
          <div className="flex flex-wrap gap-2">
            {known.data && <PlanDialog area={area.id} me={me} target={target} known={known} />}
            {target.covers !== 'area' && <StopButton area={area} me={me} targets={[target]} stops={stops} onStopped={refresh} />}
          </div>
        )}
      </div>
      <KnownPart known={known}>
        {known.data &&
          (plans.length === 0 ? (
            <p className="text-label">{t('pauses.none')}</p>
          ) : (
            <ul className="space-y-3">
              {plans.map((plan) => (
                <li key={plan.planId} className="border-t pt-3 first:border-t-0 first:pt-0">
                  <OnePlan area={area} plan={plan} names={isForAll || plan.covers === 'area'} may={may} at={known.at} heardAt={known.heardAt} refresh={refresh} />
                </li>
              ))}
            </ul>
          ))}
      </KnownPart>
    </section>
  )
}

function OnePlan({ area, plan, names, may, at: knownAt, heardAt, refresh }: { area: PauseCardProps['area']; plan: PlannedPause; /** It says what it pauses. */ names: boolean; may: boolean; at: number | null; heardAt: number | null; refresh(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const id = useId()
  const { planId, next, stopId, stopUntil, endedEarly, timeZone, byName } = plan
  const what = coveredBy(texts, plan, new Map([['area:null', area.name]]))
  const [first, second] = next
  const hasBegun = first !== undefined && heardAt !== null && Date.parse(first.from) <= heardAt
  const coming = hasBegun ? second : first
  const time = (moment: string): string => at(language, moment, timeZone)
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 text-label">
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <p id={id} className="font-medium break-words">
          {names && `${what}: `}
          {timesOf(texts, plan)}
        </p>
        {stopId !== null && <p>{stopUntil === null ? t('pauses.now.open') : t('pauses.now', { until: time(stopUntil) })}</p>}
        {stopId === null && hasBegun && <p>{t(endedEarly ? 'pauses.early' : 'pauses.begins')}</p>}
        {coming && plan.eachWeek && <p>{t('pauses.next', { from: time(coming.from), to: time(coming.to) })}</p>}
        <p className="text-secondary">{t('pauses.by', { who: byName === null ? t('shell.somebody') : visible(byName), at: time(plan.at) })}</p>
        <blockquote className="border-s-2 border-control ps-3 break-words whitespace-pre-line">
          <bdi>{visible(plan.reason)}</bdi>
        </blockquote>
      </div>
      {may && (
        <ReasonDialog
          label={t('pauses.delete')}
          of={id}
          title={t('pauses.delete.title', { what })}
          confirm={t('pauses.delete.now')}
          reasonLabel={t('pauses.delete.reason')}
          send={(reason) => client('planned_pauses.delete', { params: { area: area.id, plan: planId }, body: { reason } })}
          failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'pauses.unsure')}</Notice>)}
          refresh={refresh}
          at={knownAt}
          goesAway
          said={() => t('pauses.delete.done')}
          onDone={refresh}
        >
          <p className="text-label">{t(stopId === null ? 'pauses.delete.more' : 'pauses.delete.moreNow')}</p>
        </ReasonDialog>
      )}
    </div>
  )
}
