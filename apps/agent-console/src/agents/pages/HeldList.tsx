/** The list of the stops that hold: who set each and why, what waits, and how the actions ended that were at work. Operators take them away here. */
import { useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { Answers } from '../../state/answers.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Said } from '../../ui/Voice.tsx'
import { visible } from '../../ui/outside.ts'
import { actionsText } from '../held-actions.ts'
import { coveredBy, type OpenStop } from '../words.ts'
import { maySetStops } from './StopsThatHold.tsx'

/** With it come the words of its field, and a page on which something is stopped is large enough without them. */
const END = { path: 'agents/held/end', load: async () => (await withLateTexts(import('./OtherEnd.tsx'), 'agents.lift', 'agents.stop.until')).OtherEnd }

export interface StopsProps {
  area: { id: string; roles: readonly string[] }
  names?: ReadonlyMap<string, string>
  /** When the stops came. */
  at: number | null
  /** Asks for them anew. One that was taken away is gone then. */
  refresh(): void
}

export function HeldList({ stops, ...rest }: StopsProps & { stops: readonly OpenStop[] }) {
  return (
    <ul className="max-w-3xl space-y-3">
      {stops.map((stop) => (
        <li key={stop.stopId}>
          <OneStop stop={stop} {...rest} />
        </li>
      ))}
    </ul>
  )
}

function OneStop({ area, stop, names, at, refresh: refreshStops }: StopsProps & { stop: OpenStop }) {
  const texts = useTexts()
  const { t } = texts
  const { client, answers } = useConsole()
  const id = useId()
  const times = useTimes(stop.at, stop.at)
  const what = coveredBy(texts, stop, names)
  const actions = actionsText(texts, stop.actions)
  const lift = (reason: string): Promise<unknown> => client('stops.lift', { params: { area: area.id, stop: stop.stopId }, body: { reason } })
  const who = stop.byName === null ? t('shell.somebody') : visible(stop.byName)
  const isPlanned = stop.plan !== null
  const plans = { params: { area: area.id } }
  const refresh = (): void => {
    refreshStops()
    // what is planned says until when it holds now, and can stand on the same page
    if (isPlanned && answers.get(Answers.key('planned_pauses.list', plans)).data !== undefined) void answers.ask('planned_pauses.list', plans)
  }
  return (
    <Notice kind={isPlanned ? 'info' : 'bad'} titleId={id} title={stop.until === null ? t(`agents.stop.held.${stop.form}`, { what }) : t('agents.lift.until', { what, until: times.moment(stop.until) })}>
      <p id={`${id}-by`}>{t(isPlanned ? 'agents.lift.planned' : 'agents.lift.by', { who, at: times.moment(stop.at) })}</p>
      <blockquote className="my-1 border-s-2 border-control ps-3 break-words whitespace-pre-line">
        <bdi>{visible(stop.reason)}</bdi>
      </blockquote>
      {stop.allowsReserve && <p>{t('agents.lift.withReserve')}</p>}
      {stop.waitingRuns !== null && stop.waitingRuns > 0 && <p>{t('agents.lift.waiting', { count: stop.waitingRuns })}</p>}
      {actions && (
        <Said isAside>
          <p>{actions.summary}</p>
          {actions.ends.length > 0 && (
            <ul className="ms-4 list-disc">
              {actions.ends.map((end) => (
                <li key={end}>{end}</li>
              ))}
            </ul>
          )}
          {stop.actions!.unknown > 0 && (
            <p>
              <Link to={areaPath(area.id, 'inbox', 'unknown')} className="font-medium underline underline-offset-2">
                {t('agents.problem.unknown_results.go')}
              </Link>
            </p>
          )}
        </Said>
      )}
      {stop.covers === 'runtime' ? (
        <p className="mt-2">{t('agents.lift.onServer')}</p>
      ) : (
        maySetStops(area.roles) && (
          <div className="mt-3 flex flex-wrap gap-2">
            <ReasonDialog
              label={t('agents.lift')}
              of={`${id} ${id}-by`}
              title={t('agents.lift.title', { what })}
              confirm={t('agents.lift.now')}
              reasonLabel={t('agents.lift.reason')}
              send={lift}
              failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'agents.lift.unsure')}</Notice>)}
              refresh={refresh}
              at={at}
              goesAway
              said={() => t('agents.lift.done', { what })}
              onDone={refresh}
            >
              <p className="text-label">{t('agents.lift.more')}</p>
            </ReasonDialog>
            {stop.form === 'pause' && <OpenPage page={END} area={area.id} stop={stop} what={what} of={`${id} ${id}-by`} timeZone={times.timeZone} at={at} refresh={refresh} />}
          </div>
        )
      )}
    </Notice>
  )
}
